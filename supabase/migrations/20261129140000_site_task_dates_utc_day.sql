-- =====================================================================
-- Site tasks saved one day early (2026-11-29)
-- =====================================================================
--   The bug: "امتى تبدا" with start = today (29/11) saved 28/11 — the task
--   showed "لم تبدأ — ما بداش يوم".
--
--   Why: the task scheduler (trigger tasks_private.sched_normalize) keeps
--   a task's day as midnight UTC — it reads the day with
--   tasks_private.sched_day(p) = (p at time zone 'UTC')::date. Some site
--   task functions wrote midnight Tripoli instead:
--       29/11::timestamp at time zone 'Africa/Tripoli' = 28/11 22:00 UTC
--   so the scheduler read 28/11 and stored that.
--
--   Fix: in public.create_site_task, set_site_task_dates and
--   set_site_task_contractor, wherever the live definition writes
--   "::timestamp at time zone 'Africa/Tripoli'" it now writes 'UTC'.
--   A function that doesn't write that way is left alone (the live
--   create_site_task doesn't — first run stopped on it).
--   Reading a day back, (start_date at time zone 'Africa/Tripoli')::date,
--   is right either way: 29/11 00:00 UTC is 29/11 02:00 in Tripoli.
--
--   The last statement lists each function and what it writes now.
--   Tasks already saved a day early are not moved — fix them from
--   "امتى تبدا".
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

do $$
declare
  f       record;
  v_def   text;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('create_site_task', 'set_site_task_dates', 'set_site_task_contractor')
  loop
    v_def := pg_get_functiondef(f.sig);
    if position('::timestamp at time zone ''Africa/Tripoli''' in v_def) > 0 then
      execute replace(v_def, '::timestamp at time zone ''Africa/Tripoli''', '::timestamp at time zone ''UTC''');
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

-- what each one writes now (Tripoli writes left should be 0)
select p.oid::regprocedure::text as function,
       (select count(*) from regexp_matches(pg_get_functiondef(p.oid), '::timestamp at time zone ''Africa/Tripoli''', 'g')) as tripoli_writes,
       (select count(*) from regexp_matches(pg_get_functiondef(p.oid), '::timestamp at time zone ''UTC''', 'g')) as utc_writes
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('create_site_task', 'set_site_task_dates', 'set_site_task_contractor')
 order by 1;
