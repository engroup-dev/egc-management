-- =====================================================================
-- Rules start the moment they are saved — not next month (2026-11-24)
-- =====================================================================
-- Decision: a change to the rules counts for everything that happens
-- after it; what happened before stays as it was.
--   * perf_rules.effective_month is now any DAY (the day the change was
--     saved), not the first of a month. The name stays, the meaning is
--     "effective from".
--   * perf_rules_for(day) = the newest version that started on or
--     before that day.
--   * perf_save_rules: always from today. Saving twice the same day
--     replaces that day's version.
--   * perf_delete_rules: only a version that hasn't started.
--   * Engineer points: each task with the rules of the day it was
--     finished (or today while open) — not one rule set for the whole
--     month. The "كملت" answers and the default rating: today's rules
--     (a past month: its last day's).
--   * A version already waiting for a later month (saved before this
--     change) starts today, so the admin's last change counts now.
-- Unchanged, already by day: the delay penalty (rules of the day the
-- contractor said "كملت"), the lie penalty and postponement days
-- (today's rules), and every penalty already written keeps its amount.
-- Needs 20261123120000 … 20261123160000 (the performance module).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- 1. Any day, not only the first of a month
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.perf_rules'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%date_trunc%'
  loop
    execute format('alter table public.perf_rules drop constraint %I', c.conname);
  end loop;
end $$;

-- 2. The rules of a day
create or replace function public.perf_rules_for(p_day date)
returns public.perf_rules
language sql
stable
security definer
set search_path to ''
as $$
  select r.*
    from public.perf_rules r
   where r.effective_month <= coalesce(p_day, (now() at time zone 'Africa/Tripoli')::date)
   order by r.effective_month desc
   limit 1;
$$;

-- 3. Saving: from today
do $$
declare
  v_def text;
begin
  select pg_get_functiondef('public.perf_save_rules(date, jsonb, text)'::regprocedure) into v_def;
  if position('v_month date := (now() at time zone ''Africa/Tripoli'')::date;' in v_def) > 0 then
    return; -- already patched
  end if;
  if position('v_month date := date_trunc(''month'', p_month)::date;' in v_def) = 0
     or position('v_now   date := date_trunc(''month'', (now() at time zone ''Africa/Tripoli'')::date)::date;' in v_def) = 0 then
    raise exception 'perf_save_rules: expected text not found — not patched';
  end if;
  v_def := replace(v_def, 'v_month date := date_trunc(''month'', p_month)::date;',
                          'v_month date := (now() at time zone ''Africa/Tripoli'')::date; -- always from today');
  v_def := replace(v_def, 'v_now   date := date_trunc(''month'', (now() at time zone ''Africa/Tripoli'')::date)::date;',
                          'v_now   date := (now() at time zone ''Africa/Tripoli'')::date;');
  execute v_def;
end $$;

-- 4. Cancelling: only what hasn't started
create or replace function public.perf_delete_rules(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_day   date;
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  select effective_month into v_day from public.perf_rules where id = p_id;
  if v_day is null then
    raise exception 'النسخة غير موجودة' using errcode = 'P0002';
  end if;
  if v_day <= v_today or v_day = '2000-01-01' then
    raise exception 'هذي القواعد بدت — ما تتلغاش. غيّرها من جديد لو تبي' using errcode = '22023';
  end if;
  delete from public.perf_rules where id = p_id;
end $$;

-- 5. Engineer points: each task with the rules of its day
do $$
declare
  v_def text;
  v_a   text := '    -- this task''s worth: the rules, or the admin''s own number split the';
  v_b   text := '  -- contractors'' "كملت"';
begin
  select pg_get_functiondef('public._engineer_points(uuid, date, boolean)'::regprocedure) into v_def;
  if position('rl := public.perf_rules_for(coalesce(v_done, v_today));' in v_def) > 0 then
    return; -- already patched
  end if;
  if position(v_a in v_def) = 0 or position(v_b in v_def) = 0 then
    raise exception '_engineer_points: expected text not found — not patched';
  end if;
  v_def := replace(v_def, v_a,
    '    -- the rules of the day the task was finished (today while open):' || chr(10) ||
    '    -- a change counts from when it was made' || chr(10) ||
    '    rl := public.perf_rules_for(coalesce(v_done, v_today));' || chr(10) || chr(10) || v_a);
  v_def := replace(v_def, v_b,
    '  -- today''s rules (a past month: its last day''s)' || chr(10) ||
    '  rl := public.perf_rules_for(least(v_to, v_today));' || chr(10) || chr(10) || v_b);
  execute v_def;
end $$;

-- 6. A version saved before for a later month starts today
do $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if (select count(*) from public.perf_rules where effective_month > v_today) = 1
     and not exists (select 1 from public.perf_rules where effective_month = v_today) then
    update public.perf_rules set effective_month = v_today where effective_month > v_today;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
