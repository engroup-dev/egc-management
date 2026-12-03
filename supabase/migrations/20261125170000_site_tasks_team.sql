-- =====================================================================
-- Site tasks belong to the project's team, not only to who handed them
-- (2026-11-25)
-- =====================================================================
-- A project can have several engineers (public.team_assignments). Every
-- task handed to a contractor in a project is now seen and followed by
-- ALL the engineers on that project's team — not only the one who
-- handed it:
--   * "المهام" (my_site_tasks): his + every one handed in his projects,
--     with who handed it ("mine", "handed_by_name").
--   * "المقاولين" tab (my_work_tasks): the same.
--   * moving it (ابدأ / كملت), the workers count, the 11:00 reminder,
--     the workers report: tasks._site_followed now includes them.
--   * a contractor's postponement on such a task: any of them may see
--     and decide it (the notification still goes to who handed it).
-- The engineer's points stay with who handed the task.
--   tasks._on_team(project, user)
-- Needs 20261125120000 … 20261125160000.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function tasks._on_team(p_project_id uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select p_project_id is not null and p_user is not null
     and exists (select 1 from public.team_assignments ta
                  where ta.project_id = p_project_id and ta.person_id = p_user);
$$;
revoke all on function tasks._on_team(uuid, uuid) from public, anon, authenticated;

-- What an engineer follows on site: + every site task in his projects
create or replace function tasks._site_followed(p_user uuid)
returns table (task_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  select ta.task_id from tasks.task_assignees ta where ta.user_id = p_user
  union
  select i.task_id
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
   where i.removed_in_version is null and a.created_by = p_user and i.task_id is not null
  union
  select sc.task_id from tasks.task_site_contractors sc where sc.added_by = p_user
  union
  select sc.task_id
    from tasks.task_site_contractors sc
    join tasks.tasks t on t.id = sc.task_id
    join public.team_assignments tm on tm.project_id = t.project_id and tm.person_id = p_user
$$;

-- "المهام"
create or replace function public.my_site_tasks(p_when text default 'now')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', x.id, 'title', x.title,
             'project_id', x.project_id, 'project_name', x.project_name,
             'category', x.cat,
             'start_date', x.start_day, 'due_date', x.due_day,
             'contractor_id', x.contractor_id, 'contractor_name', x.contractor_name,
             'speciality', x.speciality, 'speciality_id', x.speciality_id,
             'mine', x.added_by = v_me,
             'handed_by_name', contracts._person_name(hb.first_name, hb.last_name),
             'workers_today', x.workers_today,
             'late_days', case
                            when x.cat = 'active' and x.due_day < v_today then v_today - x.due_day
                            when x.cat = 'not_started' and x.start_day < v_today then v_today - x.start_day
                          end,
             'late_kind', case
                            when x.cat = 'active' and x.due_day < v_today then 'finish'
                            when x.cat = 'not_started' and x.start_day < v_today then 'start'
                          end)
           order by x.project_name nulls last,
                    case x.cat when 'active' then 0 when 'not_started' then 1 else 2 end,
                    coalesce(x.due_day, x.start_day) nulls last, x.title)
      from (
        select distinct on (t.id)
               t.id, t.title, t.project_id, p.name as project_name, s.category::text as cat,
               (t.start_date at time zone 'Africa/Tripoli')::date as start_day,
               (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
               sc.contractor_id, contracts._person_name(c.first_name, c.last_name) as contractor_name,
               sp.name as speciality, sc.speciality_id, sc.added_by,
               (select sum(w.workers) from tasks.task_daily_workers w
                 where w.task_id = t.id and w.day = v_today) as workers_today,
               t.completed_at
          from tasks.task_site_contractors sc
          join tasks.tasks t on t.id = sc.task_id
          join tasks.statuses s on s.id = t.status_id
          join public.contractors c on c.id = sc.contractor_id
          left join public.projects p on p.id = t.project_id
          left join public.specialities sp on sp.id = sc.speciality_id
         -- what he handed, and everything handed in the projects he is on the team of
         where (sc.added_by = v_me or tasks._on_team(t.project_id, v_me))
           and public._task_live(t.id)
           and case p_when
                 when 'now' then s.category::text = 'active'
                                 or (s.category::text = 'not_started'
                                     and (t.start_date is null
                                          or (t.start_date at time zone 'Africa/Tripoli')::date <= v_today + 2))
                 when 'upcoming' then s.category::text = 'not_started'
                                      and (t.start_date at time zone 'Africa/Tripoli')::date > v_today + 2
                 when 'done' then s.category::text in ('done', 'closed')
                                  and (t.completed_at is null or t.completed_at > now() - interval '60 days')
                 else false
               end
         order by t.id, sc.added_at
      ) x
      left join public.users hb on hb.id = x.added_by), '[]'::jsonb);
end $$;


-- "المقاولين" tab: + the site tasks of his projects
do $$
declare
  v_def text;
  v_old text := 'and sc.added_by = v_me';
begin
  select pg_get_functiondef('public.my_work_tasks(text, text)'::regprocedure) into v_def;
  if position('tasks._on_team' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'my_work_tasks: expected text not found — run 20261125140000 first';
  end if;
  execute replace(v_def, v_old, 'and (sc.added_by = v_me or tasks._on_team(k.project_id, v_me))');
end $$;

-- Postponements on a site task: the project's engineers too
do $$
declare
  v_def text;
  v_old text := '(a.id is null and public._postpone_decider(p.task_id) = v_uid)';
begin
  select pg_get_functiondef('public.decide_postpone(uuid, boolean, text)'::regprocedure) into v_def;
  if position('tasks._on_team' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'decide_postpone: expected text not found — run 20261125150000 first';
  end if;
  execute replace(v_def, v_old,
    '(a.id is null and (public._postpone_decider(p.task_id) = v_uid
                          or tasks._on_team(t.project_id, v_uid)))');
end $$;

do $$
declare
  v_def text;
  v_old text := '(a.id is null and public._postpone_decider(p_task_id) = v_uid)';
begin
  select pg_get_functiondef('public.task_postpones(uuid)'::regprocedure) into v_def;
  if position('tasks._on_team' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'task_postpones: expected text not found — run 20261125150000 first';
  end if;
  execute replace(v_def, v_old,
    '(a.id is null and (public._postpone_decider(p_task_id) = v_uid
                          or tasks._on_team(t.project_id, v_uid)))');
end $$;

create or replace function public.postpones_to_decide()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(public._postpone_row(p) || jsonb_build_object(
           'task_title', t.title, 'project_name', pr.name)
         order by p.created_at desc), '[]'::jsonb)
    from tasks.postpone_requests p
    join tasks.tasks t on t.id = p.task_id
    left join public.projects pr on pr.id = t.project_id
   where public._task_live(p.task_id)
     and ((p.party = 'contractor' and p.status = 'pending'
           and (exists (select 1 from contracts.agreement_items i
                          join contracts.agreements a on a.id = i.agreement_id
                         where i.task_id = p.task_id and i.removed_in_version is null
                           and contracts._can_decide(a, auth.uid()))
                or (not exists (select 1 from contracts.agreement_items i
                                 where i.task_id = p.task_id and i.removed_in_version is null)
                    and (public._postpone_decider(p.task_id) = auth.uid()
                         or (exists (select 1 from tasks.task_site_contractors sc where sc.task_id = p.task_id)
                             and tasks._on_team(t.project_id, auth.uid()))))))
       or (p.party = 'engineer' and p.status = 'approved' and public.sec_is_admin()
           and p.created_at > now() - interval '7 days'));
$$;

notify pgrst, 'reload schema';

commit;
