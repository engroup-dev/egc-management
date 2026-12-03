-- =====================================================================
-- The admin's home: the sites today — and engineers' postponements are
-- final (2026-11-25)
-- =====================================================================
-- 1. public.admin_site_overview() — one call for the admin's home:
--      today_workers, week_avg, prev_week_avg
--      tasks_active, tasks_late, tasks_no_contractor
--      engineers: [{id, name, tasks, late, missing}]   (short list)
--      attention: [{kind, …}]  missing / drop / zero / no_contractor
--    over the site tasks (tasks.site_task_engineer) of the projects he
--    sees: all for the admin, his team's projects for anyone else.
-- 2. An engineer's postponement is accepted and stays — the admin only
--    watches (decided 2026-11-25): no "refuse" any more.
--      decide_postpone refuses to undo an engineer's
--      task_postpones: can_refuse is always false
--      postpones_to_decide: only contractors' requests waiting on me
-- Needs 20261125120000 … 20261125250000.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. The overview
-- ---------------------------------------------------------------------
create or replace function public.admin_site_overview()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_admin boolean := public.sec_is_admin();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_out   jsonb;
begin
  if v_me is null or not public.sec_is_company() then
    return null;
  end if;

  with st as (            -- the site tasks he sees
    select e.task_id, e.engineer_id, e.set_at, t.title, t.project_id, p.name as project_name,
           s.category::text as cat,
           (t.start_date at time zone 'Africa/Tripoli')::date as start_day,
           (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
           exists (select 1 from tasks.task_site_contractors sc where sc.task_id = e.task_id) as has_contractor
      from tasks.site_task_engineer e
      join tasks.tasks t on t.id = e.task_id
      join tasks.statuses s on s.id = t.status_id
      left join public.projects p on p.id = t.project_id
     where public._task_live(t.id)
       and (v_admin or tasks._on_team(t.project_id, v_me))
  ),
  open_t as (
    select st.*,
           ((st.cat = 'active' and st.due_day < v_today)
            or (st.cat = 'not_started' and st.start_day < v_today)) as late
      from st
     where st.cat in ('not_started', 'active')
  ),
  daily as (              -- workers per day, his site tasks, last 14 days
    select w.day, sum(w.workers) as n
      from tasks.task_daily_workers w
     where w.day >= v_today - 13
       and w.task_id in (select task_id from st)
     group by w.day
  ),
  per_task as (           -- the drop: last 7 days vs the 7 before
    select w.task_id,
           avg(w.workers) filter (where w.day >= v_today - 6) as now_avg,
           avg(w.workers) filter (where w.day <  v_today - 6) as prev_avg,
           count(*) filter (where w.day >= v_today - 6 and w.workers = 0) as zeros
      from tasks.task_daily_workers w
     where w.day >= v_today - 13
       and w.task_id in (select task_id from open_t)
     group by w.task_id
  ),
  eng as (
    select o.engineer_id,
           count(*) as tasks,
           count(*) filter (where o.late) as late,
           (select count(*)
              from tasks._site_card_tasks(o.engineer_id, v_today) c
             where exists (select 1 from tasks._task_contractors(c.task_id) tc
                            where not exists (select 1 from tasks.task_daily_workers w
                                               where w.task_id = c.task_id and w.contractor_id = tc.contractor_id
                                                 and w.day = v_today))) as missing
      from open_t o
     group by o.engineer_id
  )
  select jsonb_build_object(
    'today', v_today,
    'today_workers', (select n from daily where day = v_today),
    'week_avg', (select round(avg(n), 1) from daily where day >= v_today - 6),
    'prev_week_avg', (select round(avg(n), 1) from daily where day < v_today - 6),
    'tasks_active', (select count(*) from open_t where cat = 'active'),
    'tasks_late', (select count(*) from open_t where late),
    'tasks_no_contractor', (select count(*) from open_t where not has_contractor),
    'engineers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.engineer_id,
               'name', contracts._person_name(u.first_name, u.last_name),
               'tasks', g.tasks, 'late', g.late, 'missing', g.missing)
             order by g.missing desc, g.late desc, u.first_name)
        from eng g
        left join public.users u on u.id = g.engineer_id), '[]'::jsonb),
    'attention', coalesce((
      select jsonb_agg(a.x order by a.ord)
        from (
          -- an engineer still missing today's workers (from 11:00)
          select 1 as ord, jsonb_build_object(
                   'kind', 'missing', 'engineer', contracts._person_name(u.first_name, u.last_name),
                   'count', g.missing) as x
            from eng g left join public.users u on u.id = g.engineer_id
           where g.missing > 0
             and (now() at time zone 'Africa/Tripoli')::time >= time '11:00'
             and extract(isodow from v_today) <> 5
          union all
          -- 30%+ fewer workers this week
          select 2, jsonb_build_object(
                   'kind', 'drop', 'task_id', o.task_id, 'title', o.title, 'project', o.project_name,
                   'prev', round(pt.prev_avg, 1), 'now', round(pt.now_avg, 1),
                   'pct', round(100 * (pt.now_avg - pt.prev_avg) / pt.prev_avg))
            from per_task pt join open_t o on o.task_id = pt.task_id
           where pt.prev_avg > 0 and pt.now_avg is not null
             and pt.now_avg <= pt.prev_avg * 0.7
          union all
          -- days nobody came, this week
          select 3, jsonb_build_object(
                   'kind', 'zero', 'task_id', o.task_id, 'title', o.title, 'project', o.project_name,
                   'days', pt.zeros)
            from per_task pt join open_t o on o.task_id = pt.task_id
           where pt.zeros > 0
          union all
          -- handed out with no contractor for more than 2 days
          select 4, jsonb_build_object(
                   'kind', 'no_contractor', 'task_id', o.task_id, 'title', o.title, 'project', o.project_name,
                   'engineer', contracts._person_name(u.first_name, u.last_name),
                   'days', (v_today - (o.set_at at time zone 'Africa/Tripoli')::date))
            from open_t o left join public.users u on u.id = o.engineer_id
           where not o.has_contractor
             and o.set_at < now() - interval '2 days'
        ) a), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;

revoke all on function public.admin_site_overview() from public, anon;
grant execute on function public.admin_site_overview() to authenticated;

-- ---------------------------------------------------------------------
-- 2. An engineer's postponement is final
-- ---------------------------------------------------------------------
do $$
declare
  v_def text;
  v_old text := 'if not public.sec_is_admin() then
      raise exception ''رفض تأجيل المهندس للأدمن بس'' using errcode = ''42501'';
    end if;';
begin
  select pg_get_functiondef('public.decide_postpone(uuid, boolean, text)'::regprocedure) into v_def;
  if position('تأجيل المهندس يتقبل ويقعد' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'decide_postpone: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old,
    'raise exception ''تأجيل المهندس يتقبل ويقعد — الأدمن يراقب بس'' using errcode = ''42501'';');
end $$;

do $$
declare
  v_def text;
  v_old text := '''can_refuse'', (p.party = ''engineer'' and p.status = ''approved'' and v_admin)';
begin
  select pg_get_functiondef('public.task_postpones(uuid)'::regprocedure) into v_def;
  if position('''can_refuse'', false' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'task_postpones: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old, '''can_refuse'', false');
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
     and p.party = 'contractor' and p.status = 'pending'
     and (exists (select 1 from contracts.agreement_items i
                    join contracts.agreements a on a.id = i.agreement_id
                   where i.task_id = p.task_id and i.removed_in_version is null
                     and contracts._can_decide(a, auth.uid()))
          or (not exists (select 1 from contracts.agreement_items i
                           where i.task_id = p.task_id and i.removed_in_version is null)
              and (public._postpone_decider(p.task_id) = auth.uid()
                   or (exists (select 1 from tasks.task_site_contractors sc where sc.task_id = p.task_id)
                       and tasks._on_team(t.project_id, auth.uid())))));
$$;

notify pgrst, 'reload schema';

commit;
