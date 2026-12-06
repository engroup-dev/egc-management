-- =====================================================================
-- "وين ضاعت النقاط" — the breakdown on the engineer's page (2026-12-01)
-- =====================================================================
--   perf_engineer_detail() (the desktop's engineer page) gets two more
--   lists, so the admin sees exactly where the points went:
--     reg_weeks     each week (Sat–Thu) of the month: the working days of
--                   it counted so far, the tasks expected, registered,
--                   and the points
--     workers_rows  each day the 17:00 check ran for him: on how many
--                   projects, how many missing and which, the points
--   Nothing else changes; the numbers come from the same tables and the
--   admin's numbers (perf_points) as the totals.
--   Needs 20261130110000_points_control_panel.sql and
--   20261201110000_points_and_add_task_by_permission.sql.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

create or replace function public.perf_engineer_detail(p_user_id uuid, p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_from  date := date_trunc('month', coalesce(p_month, v_today))::date;
  v_to    date := (v_from + interval '1 month')::date - 1;
  v_end   date := least(v_to, v_today);
  v_rec   boolean := notify._site_recorder_any(p_user_id)
                     and exists (select 1 from tasks._count_projects(p_user_id));
begin
  if not public._perf_can('view_performance_section') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return public._engineer_points(p_user_id, p_month, true) || jsonb_build_object(
    'user_id', p_user_id,
    'name', notify.user_name(p_user_id),
    'site_recorder', v_rec,
    'adjustments', coalesce((
      select jsonb_agg(to_jsonb(a) || jsonb_build_object(
               'task_title', t.title,
               'created_by_name', notify.user_name(a.created_by),
               'cancelled_by_name', notify.user_name(a.cancelled_by),
               'deducted_by_name', notify.user_name(a.deducted_by))
             order by a.created_at desc)
        from public.perf_adjustments a
        left join tasks.tasks t on t.id = a.task_id
       where a.user_id = p_user_id
         and (a.kind = 'money' or a.month = v_from)),
      '[]'::jsonb),

    -- registering, week by week (weeks start on Saturday)
    'reg_weeks', case when v_end < v_from then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
               'week_start', w.week_start,
               'from_day', w.d1, 'to_day', w.d2,
               'days', w.days,
               'expected', case when v_rec then round(w.days * pp.weekly_target / 6.0) else 0 end,
               'registered', coalesce(n.n, 0),
               'points', coalesce(n.n, 0) * pp.reg_task
                         + greatest(coalesce(n.n, 0) - pp.weekly_target, 0) * pp.reg_bonus,
               'max', case when v_rec then round(w.days * pp.weekly_target / 6.0) * pp.reg_task else 0 end)
             order by w.week_start)
        from (
          select g::date - ((extract(isodow from g)::int + 1) % 7) as week_start,
                 min(g::date) as d1, max(g::date) as d2,
                 count(*) filter (where extract(isodow from g) <> 5) as days
            from generate_series(v_from, v_end, interval '1 day') g
           group by 1
        ) w
        cross join lateral public.perf_points_for(least(w.week_start + 5, v_end)) pp
        left join lateral (
          select count(*) as n
            from tasks.site_task_engineer e
            join tasks.tasks t on t.id = e.task_id
            left join public.perf_task_overrides o on o.task_id = t.id
           where e.engineer_id = p_user_id
             and not t.is_template and not t.is_archived
             and not coalesce(o.exempt_points, false)
             and (t.created_at at time zone 'Africa/Tripoli')::date between w.d1 and w.d2
        ) n on true), '[]'::jsonb) end,

    -- the workers: each day the 17:00 check ran for him
    'workers_rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', k.day,
               'projects', k.projects,
               'missing', k.missing,
               'missing_names', k.missing_names,
               'points', case when k.missing = 0 then pp.workers_day else pp.workers_missed end,
               'max', greatest(pp.workers_day, 0))
             order by k.day desc)
        from tasks.workers_day_check k
        cross join lateral public.perf_points_for(k.day) pp
       where k.user_id = p_user_id and k.day between v_from and v_end), '[]'::jsonb));
end $$;

notify pgrst, 'reload schema';

commit;
