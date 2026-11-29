-- =====================================================================
-- A postponement moves the tasks linked after it too (2026-11-25)
-- =====================================================================
-- Postponements wrote the task's start / due dates straight into
-- tasks.tasks. The board's scheduler (tasks.update_task_schedule and the
-- statement trigger behind it) computes the dates from its INPUTS — the
-- start of a free task, the waiting gap (start_lag_days) of a task linked
-- after another, and the number of days (duration_days) — and then moves
-- every task linked after it and every parent above it. Written dates
-- were either left alone by it (the linked tasks didn't follow) or put
-- back (a linked task's start comes from the one before it).
--
-- Now a postponement changes the inputs, the way the desktop does, and
-- the scheduler moves the rest:
--   before starting (start and end move):
--     linked after another task → its waiting gap + N days
--     free                      → its start + N working days
--   while working (only the end moves):
--     has a number of days      → that number + N
--     otherwise                 → its due date + N working days
--   the admin refusing an engineer's postponement → the same, back.
-- The request keeps the dates the task really got.
--   public._postpone_apply(task, days, move_start, old_start, old_due)
--   request_postpone / decide_postpone use it (patched in place).
-- Needs 20261122130000_postponements.sql (and 20261125150000).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public._postpone_apply(
  p_task_id    uuid,
  p_days       int,
  p_move_start boolean,
  p_old_start  timestamptz default null,
  p_old_due    timestamptz default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  t        tasks.tasks%rowtype;
  v_linked boolean;
  v_back   boolean := p_days < 0;
begin
  select * into t from tasks.tasks where id = p_task_id for update;
  if not found then
    return;
  end if;
  v_linked := exists (select 1 from tasks.task_dependencies d where d.blocked_task_id = p_task_id);

  if p_move_start then
    if v_linked then
      -- its start follows the task before it: wait longer (or less, back)
      update tasks.tasks
         set start_lag_days = greatest(0, coalesce(start_lag_days, 0) + p_days)
       where id = p_task_id;
    elsif v_back then
      update tasks.tasks
         set start_date = coalesce(p_old_start, start_date),
             due_date   = case when duration_days is null then coalesce(p_old_due, due_date) else due_date end
       where id = p_task_id;
    else
      -- the number of days stays; the scheduler puts the end after it
      update tasks.tasks
         set start_date = public._shift_work_days(start_date, p_days),
             due_date   = case when duration_days is null
                               then public._shift_work_days(due_date, p_days) else due_date end
       where id = p_task_id;
    end if;
  else
    if t.duration_days is not null then
      update tasks.tasks set duration_days = greatest(1, duration_days + p_days) where id = p_task_id;
    elsif v_back then
      update tasks.tasks set due_date = coalesce(p_old_due, due_date) where id = p_task_id;
    else
      update tasks.tasks set due_date = public._shift_work_days(due_date, p_days) where id = p_task_id;
    end if;
  end if;
end $$;
revoke all on function public._postpone_apply(uuid, int, boolean, timestamptz, timestamptz) from public, anon, authenticated;

-- request_postpone: the engineer's own (accepted at once)
do $$
declare
  v_def text;
  v_old text := 'update tasks.tasks set start_date = v_start, due_date = v_due where id = p_task_id;';
begin
  select pg_get_functiondef('public.request_postpone(uuid, int, text)'::regprocedure) into v_def;
  if position('_postpone_apply' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'request_postpone: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old,
    'perform public._postpone_apply(p_task_id, p_days, v_start is distinct from t.start_date);
    -- the dates it really got (the scheduler may have moved them)
    update tasks.postpone_requests r
       set new_start = x.start_date, new_due = x.due_date
      from tasks.tasks x
     where r.id = v_id and x.id = p_task_id;');
end $$;

-- decide_postpone: a contractor's, approved — and the admin refusing an
-- engineer's (back)
do $$
declare
  v_def text;
  v_ok  text := 'update tasks.tasks set start_date = v_start, due_date = v_due where id = p.task_id;';
  v_no  text := 'update tasks.tasks set start_date = p.old_start, due_date = p.old_due where id = p.task_id;';
begin
  select pg_get_functiondef('public.decide_postpone(uuid, boolean, text)'::regprocedure) into v_def;
  if position('_postpone_apply' in v_def) > 0 then
    return;
  end if;
  if position(v_ok in v_def) = 0 or position(v_no in v_def) = 0 then
    raise exception 'decide_postpone: expected text not found — not patched';
  end if;
  v_def := replace(v_def, v_ok,
    'perform public._postpone_apply(p.task_id, p.days, p.new_start is distinct from p.old_start);
      select x.start_date, x.due_date into v_start, v_due from tasks.tasks x where x.id = p.task_id;');
  v_def := replace(v_def, v_no,
    'perform public._postpone_apply(p.task_id, -p.days, p.new_start is distinct from p.old_start,
                                    p.old_start, p.old_due);');
  execute v_def;
end $$;

notify pgrst, 'reload schema';

commit;
