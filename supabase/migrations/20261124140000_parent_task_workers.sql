-- =====================================================================
-- Workers on a main task = the workers on its subtasks (2026-11-24)
-- =====================================================================
-- The contractor and the workers belong to the task the work is paid
-- for — the subtask. A main task (one with live subtasks) used to say
-- "اختار المقاول" as if it had nobody. Now:
--   * task_site_workers(main task) returns its subtasks, each with its
--     contractor(s) and today's number — the main task page shows and
--     fills them there ("parent": true).
--   * tasks_workers_today (the space tour column) sums a main task's
--     subtasks.
--   * add_task_site_contractor refuses a main task: put the contractor
--     on the subtask.
-- Needs 20261124120000_site_workers.sql and 20261124130000_workers_today.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- The tasks the work is really on: the live subtasks with no live
-- subtasks of their own (any depth), or the task itself when it has none.
create or replace function tasks._work_leaves(p_task uuid)
returns table (task_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  with recursive down as (
    select t.id, 0 as depth from tasks.tasks t where t.id = p_task
    union all
    select c.id, down.depth + 1
      from down
      join tasks.tasks c on c.parent_task_id = down.id
     where down.depth < 10 and public._task_live(c.id)
  )
  select d.id
    from down d
   where not exists (select 1 from tasks.tasks c
                      where c.parent_task_id = d.id and public._task_live(c.id))
$$;
revoke all on function tasks._work_leaves(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The task page
-- ---------------------------------------------------------------------
create or replace function public.task_site_workers(p_task_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me     uuid := auth.uid();
  v_day    date := tasks._today();
  v_parent boolean;
begin
  if v_me is null or not public.sec_is_company() then
    return null;
  end if;

  v_parent := exists (select 1 from tasks.tasks c
                       where c.parent_task_id = p_task_id and public._task_live(c.id));

  if v_parent then
    return jsonb_build_object(
      'today', v_day,
      'parent', true,
      'can_edit', false,
      'contractors', '[]'::jsonb,
      'children', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'task_id', t.id,
                 'title', t.title,
                 'category', s.category::text,
                 'can_edit', tasks._site_can(t.id, v_me),
                 'contractors', coalesce((
                   select jsonb_agg(jsonb_build_object(
                            'contractor_id', tc.contractor_id,
                            'name', tc.contractor_name,
                            'via', tc.via,
                            'today', (select w.workers from tasks.task_daily_workers w
                                       where w.task_id = t.id and w.contractor_id = tc.contractor_id
                                         and w.day = v_day))
                          order by tc.contractor_name)
                     from tasks._task_contractors(t.id) tc), '[]'::jsonb))
               order by t.title)
          from tasks._work_leaves(p_task_id) l
          join tasks.tasks t on t.id = l.task_id
          join tasks.statuses s on s.id = t.status_id), '[]'::jsonb),
      'history', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'day', w.day,
                 'contractor_id', w.contractor_id,
                 'name', contracts._person_name(c.first_name, c.last_name) || ' — ' || t.title,
                 'workers', w.workers)
               order by w.day desc, t.title)
          from tasks._work_leaves(p_task_id) l
          join tasks.task_daily_workers w on w.task_id = l.task_id
          join tasks.tasks t on t.id = w.task_id
          join public.contractors c on c.id = w.contractor_id
         where w.day >= v_day - 13), '[]'::jsonb));
  end if;

  return jsonb_build_object(
    'today', v_day,
    'parent', false,
    'can_edit', tasks._site_can(p_task_id, v_me),
    'contractors', coalesce((
      select jsonb_agg(jsonb_build_object(
               'contractor_id', tc.contractor_id,
               'name', tc.contractor_name,
               'via', tc.via,
               'today', (select w.workers from tasks.task_daily_workers w
                          where w.task_id = p_task_id and w.contractor_id = tc.contractor_id and w.day = v_day),
               'yesterday', (select w.workers from tasks.task_daily_workers w
                              where w.task_id = p_task_id and w.contractor_id = tc.contractor_id and w.day = v_day - 1))
             order by tc.contractor_name)
        from tasks._task_contractors(p_task_id) tc), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', w.day,
               'contractor_id', w.contractor_id,
               'name', contracts._person_name(c.first_name, c.last_name),
               'workers', w.workers)
             order by w.day desc, c.first_name)
        from tasks.task_daily_workers w
        join public.contractors c on c.id = w.contractor_id
       where w.task_id = p_task_id and w.day >= v_day - 13), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- Putting a contractor on a task: not on a main task
-- ---------------------------------------------------------------------
create or replace function public.add_task_site_contractor(p_task_id uuid, p_contractor_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if not public.sec_is_company() or v_me is null then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  if not (public.sec_is_admin()
          or exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_me)
          or tasks._site_can(p_task_id, v_me)) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  if exists (select 1 from tasks.tasks c where c.parent_task_id = p_task_id and public._task_live(c.id)) then
    raise exception 'هذي مهمة رئيسية — حط المقاول على المهمة الفرعية' using errcode = '22023';
  end if;
  if exists (select 1 from contracts.agreement_items i
              where i.task_id = p_task_id and i.removed_in_version is null) then
    raise exception 'المهمة هذي عليها اتفاقية — مقاولها هو مقاول الاتفاقية' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'المقاول مش موجود' using errcode = 'P0002';
  end if;
  insert into tasks.task_site_contractors (task_id, contractor_id, added_by)
  values (p_task_id, p_contractor_id, v_me)
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------------
-- The space tour column: a main task = the sum of its subtasks
-- ---------------------------------------------------------------------
create or replace function public.tasks_workers_today(p_task_ids uuid[])
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_day date := tasks._today();
begin
  if not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', x.task_id,
             'contractors', x.n_contractors,
             'counted', x.n_counted,
             'today', x.today,
             'yesterday', x.yesterday,
             'by_contractor', x.by_contractor))
      from (
        select tid as task_id,
               (select count(*) from tasks._work_leaves(tid) l
                  cross join lateral tasks._task_contractors(l.task_id) tc) as n_contractors,
               (select count(*) from tasks._work_leaves(tid) l
                  join tasks.task_daily_workers w on w.task_id = l.task_id and w.day = v_day) as n_counted,
               (select sum(w.workers) from tasks._work_leaves(tid) l
                  join tasks.task_daily_workers w on w.task_id = l.task_id and w.day = v_day) as today,
               (select sum(w.workers) from tasks._work_leaves(tid) l
                  join tasks.task_daily_workers w on w.task_id = l.task_id and w.day = v_day - 1) as yesterday,
               (select jsonb_agg(jsonb_build_object(
                         'name', tc.contractor_name
                                 || case when l.task_id <> tid then ' — ' || lt.title else '' end,
                         'workers', w.workers)
                       order by lt.title, tc.contractor_name)
                  from tasks._work_leaves(tid) l
                  join tasks.tasks lt on lt.id = l.task_id
                  cross join lateral tasks._task_contractors(l.task_id) tc
                  left join tasks.task_daily_workers w
                         on w.task_id = l.task_id and w.contractor_id = tc.contractor_id and w.day = v_day) as by_contractor
          from unnest(p_task_ids) as tid
      ) x
     where x.n_contractors > 0 or x.n_counted > 0 or x.yesterday is not null), '[]'::jsonb);
end $$;

notify pgrst, 'reload schema';

commit;
