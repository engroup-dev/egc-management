-- =====================================================================
-- Engineer points, simple: register tasks + finish them on time (2026-11-28)
-- =====================================================================
--   Agreed with management: the rating stops depending on many cases
--   (late start, answering "كملت" within 48h, postponements, lies). Two
--   things count, per month:
--
--   1. REGISTERING site tasks (he is the engineer of, created that month)
--        each task              +1
--        each one above 6 in a week (Sat–Thu)  +1 more  (so +2)
--        target: 6 a week = 1 per working day of the month so far
--        (Fridays off). Only for someone on a project team.
--   2. FINISHING the site tasks due that month
--        closed on or before the due day   +3
--        closed after it                   +1
--        not closed and the due day passed  0  (counts against him)
--        not due yet                        not counted
--        (a cancelled task — category "closed" — is not counted)
--
--   possible = registering target + 3 × finishing tasks counted
--   earned   = registering points + finishing points + the admin's points
--   rating   = 5 × earned / possible, between 0 and 5 (0 if nothing counted)
--   An admin exemption (perf_task_overrides.exempt_points) still removes a
--   task from both counts.
--
--   Same jsonb keys as before so the phone and desktop keep working;
--   the old breakdown keys come back 0 and new keys are added:
--   registered, registered_points, registered_target, bonus_tasks,
--   on_time, late_done, overdue_open.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public._engineer_points(p_uid uuid, p_month date, p_detail boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_today   date := (now() at time zone 'Africa/Tripoli')::date;
  v_from    date := date_trunc('month', coalesce(p_month, v_today))::date;
  v_to      date := (v_from + interval '1 month')::date - 1;
  v_end     date := least(v_to, v_today);
  v_team    boolean := exists (select 1 from tasks._count_projects(p_uid));
  v_target  int := 0;
  v_reg     int := 0;
  v_reg_pts int := 0;
  v_bonus   int := 0;
  v_fin_pts int := 0;
  v_fin_n   int := 0;
  v_on_time int := 0;
  v_late    int := 0;
  v_overdue int := 0;
  v_adj     numeric := 0;
  v_earned  numeric;
  v_total   numeric;
  v_possible numeric;
  v_rating  numeric;
  v_rows    jsonb := '[]'::jsonb;
  r         record;
begin
  -- 1. registering: the target is one per working day so far (6 a week)
  if v_team and v_end >= v_from then
    select count(*) into v_target
      from generate_series(v_from, v_end, interval '1 day') g
     where extract(isodow from g) <> 5;
  end if;

  select coalesce(sum(w.n), 0), coalesce(sum(w.n + greatest(w.n - 6, 0)), 0), coalesce(sum(greatest(w.n - 6, 0)), 0)
    into v_reg, v_reg_pts, v_bonus
    from (
      select count(*) as n
        from tasks.site_task_engineer e
        join tasks.tasks t on t.id = e.task_id
        left join public.perf_task_overrides o on o.task_id = t.id
       where e.engineer_id = p_uid
         and not t.is_template and not t.is_archived
         and not coalesce(o.exempt_points, false)
         and (t.created_at at time zone 'Africa/Tripoli')::date between v_from and v_to
       -- the week starts on Saturday
       group by (t.created_at at time zone 'Africa/Tripoli')::date
                - ((extract(isodow from (t.created_at at time zone 'Africa/Tripoli')::date)::int + 1) % 7)
    ) w;

  -- 2. finishing the tasks due this month
  for r in
    select t.id, t.title, pr.name as project_name,
           (t.created_at at time zone 'Africa/Tripoli')::date as reg_day,
           (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
           case when s.category::text = 'done' then (coalesce(t.completed_at, t.updated_at) at time zone 'Africa/Tripoli')::date end as done_day,
           s.category::text as cat,
           coalesce(o.exempt_points, false) as exempt, o.reason as exempt_reason
      from tasks.site_task_engineer e
      join tasks.tasks t on t.id = e.task_id
      join tasks.statuses s on s.id = t.status_id
      left join public.projects pr on pr.id = t.project_id
      left join public.perf_task_overrides o on o.task_id = t.id
     where e.engineer_id = p_uid
       and not t.is_template and not t.is_archived
       and t.due_date is not null
       and (t.due_date at time zone 'Africa/Tripoli')::date between v_from and v_to
       and s.category::text <> 'closed'
     order by t.due_date
  loop
    declare
      v_pts  int;
      v_max  int;
      v_late_days int;
    begin
      if r.done_day is not null then
        v_max := 3;
        v_pts := case when r.done_day <= r.due_day then 3 else 1 end;
        v_late_days := greatest(r.done_day - r.due_day, 0);
      elsif r.due_day < v_today then
        v_max := 3; v_pts := 0; v_late_days := v_today - r.due_day;
      else
        v_max := null; v_pts := null; v_late_days := null;  -- not due yet
      end if;

      if v_max is not null and not r.exempt then
        v_fin_n := v_fin_n + 1;
        v_fin_pts := v_fin_pts + v_pts;
        if r.done_day is not null and v_pts = 3 then v_on_time := v_on_time + 1;
        elsif r.done_day is not null then v_late := v_late + 1;
        else v_overdue := v_overdue + 1;
        end if;
      end if;

      if p_detail then
        v_rows := v_rows || jsonb_build_object(
          'task_id', r.id, 'title', r.title, 'project_name', r.project_name,
          'registered_on', r.reg_day,
          'start_date', null, 'started_on', null, 'start_late', null,
          'start_points', null, 'start_max', null,
          'due_date', r.due_day, 'done_on', r.done_day, 'finish_late', v_late_days,
          'finish_points', v_pts, 'finish_max', v_max,
          'postponed', false, 'custom_total', null,
          'exempt', r.exempt, 'lie', false,
          'exempt_reason', case when r.exempt then r.exempt_reason end);
      end if;
    end;
  end loop;

  -- the admin's points for this month
  select coalesce(sum(a.amount), 0) into v_adj
    from public.perf_adjustments a
   where a.user_id = p_uid and a.kind = 'points' and a.status = 'active' and a.month = v_from;

  v_earned   := v_reg_pts + v_fin_pts;
  v_total    := v_earned + v_adj;
  v_possible := v_target + 3 * v_fin_n;
  v_rating   := case when v_possible > 0
                     then least(5, greatest(0, round(5 * v_total / v_possible, 1)))
                     else 0 end;

  return jsonb_build_object(
    'month', v_from,
    'earned', v_total,
    'earned_work', v_earned,
    'adjust_points', v_adj,
    'possible', v_possible,
    'percent', case when v_possible > 0 then least(100, greatest(0, round(100 * v_total / v_possible))) end,
    'rating', v_rating,
    'tasks', v_fin_n,
    -- the new breakdown
    'registered', v_reg,
    'registered_points', v_reg_pts,
    'registered_target', v_target,
    'bonus_tasks', v_bonus,
    'on_time', v_on_time,
    'late_done', v_late,
    'overdue_open', v_overdue,
    -- old keys, kept so older app builds don't break
    'late_starts', 0,
    'late_finishes', v_late + v_overdue,
    'postponements', 0,
    'requests', 0,
    'requests_on_time', 0,
    'money_due', (select coalesce(sum(a.amount), 0) from public.perf_adjustments a
                   where a.user_id = p_uid and a.kind = 'money' and a.status = 'active'),
    'rows', case when p_detail then v_rows end);
end $$;

notify pgrst, 'reload schema';

commit;

-- check: this month for everyone with points
-- select (x ->> 'name') as name, x ->> 'registered' as reg, x ->> 'registered_target' as target,
--        x ->> 'on_time' as on_time, x ->> 'rating' as rating
--   from jsonb_array_elements(public.engineers_points(null)) x;
