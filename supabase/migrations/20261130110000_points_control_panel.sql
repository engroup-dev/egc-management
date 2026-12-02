-- =====================================================================
-- Engineer points: the admin sets every number + workers points
-- (2026-11-30)
-- =====================================================================
--   Agreed with management: the admin controls how many points each
--   thing is worth, from a "النقاط" tab on the rules page; and writing
--   the day's workers counts too.
--
--   public.perf_points — the numbers, one version per day saved (a change
--   counts from the day it is saved; what came before keeps the numbers of
--   its own day — the same way as the penalty rules):
--     reg_task        each site task he registers          default  1
--     weekly_target   tasks a week (Sat–Thu) expected      default  6
--     reg_bonus       extra for each task above the target default  1
--     done_on_time    finished on or before its due day    default  3
--     done_late       finished after its due day           default  1
--     overdue_open    due day passed, not finished         default  0
--     workers_day     a day the 17:00 check found his
--                     projects' workers written            default  1
--     workers_missed  a day it found them not written      default -1
--   Negative numbers take points off.
--
--   public._engineer_points(uid, month, detail) — rewritten on these:
--     registering: each task with the numbers of the day it was made;
--                  above the target in a week: + reg_bonus each;
--                  expected = weekly_target / 6 per working day so far
--     finishing:   each task with the numbers of the day it was finished
--                  (today while open)
--     workers:     each day the 17:00 check ran for him
--                  (tasks.workers_day_check)
--     possible = expected × reg_task + done_on_time × tasks counted
--                + workers_day × days checked   (with today's numbers)
--     rating   = 5 × earned / possible, between 0 and 5
--   Same jsonb keys as before + workers_days, workers_missed_days,
--   workers_points, and the numbers used ('points_rules').
--
--   public.perf_points_list()            the versions, newest first
--   public.perf_save_points(jsonb, note) from today (manage_performance)
--   public.perf_delete_points(id)        only today's, to undo
-- Needs 20261128180000_workers_day_check.sql and the performance module.
-- Run on STAGING first.
-- =====================================================================

begin;

create table if not exists public.perf_points (
  id              uuid primary key default gen_random_uuid(),
  effective_day   date not null unique,
  reg_task        int not null default 1  check (reg_task between -100 and 100),
  weekly_target   int not null default 6  check (weekly_target between 0 and 60),
  reg_bonus       int not null default 1  check (reg_bonus between -100 and 100),
  done_on_time    int not null default 3  check (done_on_time between -100 and 100),
  done_late       int not null default 1  check (done_late between -100 and 100),
  overdue_open    int not null default 0  check (overdue_open between -100 and 100),
  workers_day     int not null default 1  check (workers_day between -100 and 100),
  workers_missed  int not null default -1 check (workers_missed between -100 and 100),
  note            text,
  created_by      uuid,
  created_at      timestamptz not null default now()
);
alter table public.perf_points enable row level security;
drop policy if exists perf_points_read on public.perf_points;
create policy perf_points_read on public.perf_points for select to authenticated using (true);
grant select on public.perf_points to authenticated;

insert into public.perf_points (effective_day, note)
values ('2000-01-01', 'الأرقام الأولى (2026-11-30)')
on conflict (effective_day) do nothing;

-- The numbers a day is counted with: the newest version started by then.
create or replace function public.perf_points_for(p_day date)
returns public.perf_points
language sql
stable
security definer
set search_path to ''
as $$
  select p.* from public.perf_points p
   where p.effective_day <= coalesce(p_day, (now() at time zone 'Africa/Tripoli')::date)
   order by p.effective_day desc
   limit 1;
$$;
revoke all on function public.perf_points_for(date) from public, anon;
grant execute on function public.perf_points_for(date) to authenticated;

create or replace function public.perf_points_list()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
           'created_by_name', (select btrim(u.first_name || ' ' || coalesce(u.last_name, ''))
                                 from public.users u where u.id = p.created_by))
         order by p.effective_day desc), '[]'::jsonb)
    from public.perf_points p
   where public._perf_can('view_performance_section');
$$;
revoke all on function public.perf_points_list() from public, anon;
grant execute on function public.perf_points_list() to authenticated;

create or replace function public.perf_save_points(p_points jsonb, p_note text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  b public.perf_points := public.perf_points_for(v_today);
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية تعديل النقاط' using errcode = '42501';
  end if;
  insert into public.perf_points as r
    (effective_day, reg_task, weekly_target, reg_bonus, done_on_time, done_late, overdue_open,
     workers_day, workers_missed, note, created_by)
  values
    (v_today,
     coalesce((p_points ->> 'reg_task')::int, b.reg_task),
     coalesce((p_points ->> 'weekly_target')::int, b.weekly_target),
     coalesce((p_points ->> 'reg_bonus')::int, b.reg_bonus),
     coalesce((p_points ->> 'done_on_time')::int, b.done_on_time),
     coalesce((p_points ->> 'done_late')::int, b.done_late),
     coalesce((p_points ->> 'overdue_open')::int, b.overdue_open),
     coalesce((p_points ->> 'workers_day')::int, b.workers_day),
     coalesce((p_points ->> 'workers_missed')::int, b.workers_missed),
     nullif(btrim(coalesce(p_note, '')), ''),
     auth.uid())
  on conflict (effective_day) do update
    set reg_task = excluded.reg_task, weekly_target = excluded.weekly_target,
        reg_bonus = excluded.reg_bonus, done_on_time = excluded.done_on_time,
        done_late = excluded.done_late, overdue_open = excluded.overdue_open,
        workers_day = excluded.workers_day, workers_missed = excluded.workers_missed,
        note = excluded.note, created_by = excluded.created_by, created_at = now();
end $$;
revoke all on function public.perf_save_points(jsonb, text) from public, anon;
grant execute on function public.perf_save_points(jsonb, text) to authenticated;

-- Undo today's change (an older version can't be removed: it was counted).
create or replace function public.perf_delete_points(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_day date;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية تعديل النقاط' using errcode = '42501';
  end if;
  select effective_day into v_day from public.perf_points where id = p_id;
  if v_day is null then
    return;
  end if;
  if v_day < (now() at time zone 'Africa/Tripoli')::date or v_day = '2000-01-01' then
    raise exception 'هذي الأرقام انحسبت بيها أيام فاتت — ما تنمسحش، احفظ أرقام جديدة بدلها' using errcode = '22023';
  end if;
  delete from public.perf_points where id = p_id;
end $$;
revoke all on function public.perf_delete_points(uuid) from public, anon;
grant execute on function public.perf_delete_points(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- The points, on the admin's numbers
-- ---------------------------------------------------------------------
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
  rl        public.perf_points := public.perf_points_for(v_end);
  v_team    boolean := exists (select 1 from tasks._count_projects(p_uid));
  v_days    int := 0;
  v_target  numeric := 0;
  v_reg     int := 0;
  v_reg_pts numeric := 0;
  v_bonus   int := 0;
  v_fin_pts numeric := 0;
  v_fin_n   int := 0;
  v_on_time int := 0;
  v_late    int := 0;
  v_overdue int := 0;
  v_w_days  int := 0;
  v_w_miss  int := 0;
  v_w_pts   numeric := 0;
  v_adj     numeric := 0;
  v_earned  numeric;
  v_total   numeric;
  v_possible numeric;
  v_rating  numeric;
  v_rows    jsonb := '[]'::jsonb;
  r         record;
begin
  -- 1. registering: expected = weekly_target / 6 per working day so far
  if v_team and v_end >= v_from then
    select count(*) into v_days
      from generate_series(v_from, v_end, interval '1 day') g
     where extract(isodow from g) <> 5;
    v_target := round(v_days * rl.weekly_target / 6.0);
  end if;

  -- each task with its day's numbers; above the week's target: the bonus
  for r in
    select w.week_start, w.n, w.pts, pp.weekly_target as wk_target, pp.reg_bonus as wk_bonus
      from (
        select (t.created_at at time zone 'Africa/Tripoli')::date
                 - ((extract(isodow from (t.created_at at time zone 'Africa/Tripoli')::date)::int + 1) % 7) as week_start,
               count(*) as n,
               sum((public.perf_points_for((t.created_at at time zone 'Africa/Tripoli')::date)).reg_task) as pts
          from tasks.site_task_engineer e
          join tasks.tasks t on t.id = e.task_id
          left join public.perf_task_overrides o on o.task_id = t.id
         where e.engineer_id = p_uid
           and not t.is_template and not t.is_archived
           and not coalesce(o.exempt_points, false)
           and (t.created_at at time zone 'Africa/Tripoli')::date between v_from and v_to
         group by 1
      ) w
      cross join lateral public.perf_points_for(least(w.week_start + 5, v_end)) pp
  loop
    v_reg     := v_reg + r.n;
    v_reg_pts := v_reg_pts + r.pts + greatest(r.n - r.wk_target, 0) * r.wk_bonus;
    v_bonus   := v_bonus + greatest(r.n - r.wk_target, 0);
  end loop;

  -- 2. finishing the tasks due this month, each with its day's numbers
  for r in
    select t.id, t.title, pr.name as project_name,
           (t.created_at at time zone 'Africa/Tripoli')::date as reg_day,
           (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
           case when s.category::text = 'done' then (coalesce(t.completed_at, t.updated_at) at time zone 'Africa/Tripoli')::date end as done_day,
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
      dr     public.perf_points := public.perf_points_for(coalesce(r.done_day, v_today));
      v_pts  int;
      v_max  int;
      v_late_days int;
    begin
      if r.done_day is not null then
        v_max := rl.done_on_time;
        v_pts := case when r.done_day <= r.due_day then dr.done_on_time else dr.done_late end;
        v_late_days := greatest(r.done_day - r.due_day, 0);
      elsif r.due_day < v_today then
        v_max := rl.done_on_time; v_pts := dr.overdue_open; v_late_days := v_today - r.due_day;
      else
        v_max := null; v_pts := null; v_late_days := null;  -- not due yet
      end if;

      if v_max is not null and not r.exempt then
        v_fin_n := v_fin_n + 1;
        v_fin_pts := v_fin_pts + v_pts;
        if r.done_day is not null and r.done_day <= r.due_day then v_on_time := v_on_time + 1;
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

  -- 3. the workers: each day the 17:00 check ran for him
  select count(*) filter (where k.missing = 0),
         count(*) filter (where k.missing > 0),
         coalesce(sum(case when k.missing = 0 then (public.perf_points_for(k.day)).workers_day
                           else (public.perf_points_for(k.day)).workers_missed end), 0)
    into v_w_days, v_w_miss, v_w_pts
    from tasks.workers_day_check k
   where k.user_id = p_uid and k.day between v_from and v_end;

  -- the admin's points for this month
  select coalesce(sum(a.amount), 0) into v_adj
    from public.perf_adjustments a
   where a.user_id = p_uid and a.kind = 'points' and a.status = 'active' and a.month = v_from;

  v_earned   := v_reg_pts + v_fin_pts + v_w_pts;
  v_total    := v_earned + v_adj;
  v_possible := greatest(v_target * rl.reg_task, 0)
                + greatest(rl.done_on_time, 0) * v_fin_n
                + greatest(rl.workers_day, 0) * (v_w_days + v_w_miss);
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
    'registered', v_reg,
    'registered_points', v_reg_pts,
    'registered_target', v_target,
    'bonus_tasks', v_bonus,
    'on_time', v_on_time,
    'late_done', v_late,
    'overdue_open', v_overdue,
    'workers_days', v_w_days,
    'workers_missed_days', v_w_miss,
    'workers_points', v_w_pts,
    'points_rules', to_jsonb(rl) - 'id' - 'note' - 'created_by' - 'created_at',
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

-- check: this month's points for the engineers on project teams
-- (straight from _engineer_points — engineers_points() needs a signed-in admin)
select btrim(u.first_name || ' ' || coalesce(u.last_name, '')) as name,
       p ->> 'rating' as rating,
       (p ->> 'registered') || ' / ' || (p ->> 'registered_target') as registered,
       p ->> 'workers_days' as workers_ok,
       p ->> 'workers_missed_days' as workers_missed,
       (p ->> 'earned') || ' / ' || (p ->> 'possible') as points
  from public.users u
  cross join lateral (select public._engineer_points(u.id, null, false) as p) x
 where u.party_type = 'company'::public.party_type_enum
   and u.status <> 'inactive'::public.user_status_enum
   and exists (select 1 from tasks._count_projects(u.id))
 order by (p ->> 'rating')::numeric desc nulls last;
