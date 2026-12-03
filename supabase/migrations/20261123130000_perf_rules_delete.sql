-- =====================================================================
-- Cancel a saved rules version that hasn't started yet (2026-11-23)
-- =====================================================================
-- A version starting next month (or later) can be cancelled before it
-- starts; the current month's version too (that month then counts with
-- the version before it). Older versions, and the very first one, stay.
-- Needs 20261123120000_performance_module.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.perf_delete_rules(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_month date;
  v_now   date := date_trunc('month', (now() at time zone 'Africa/Tripoli')::date)::date;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  select effective_month into v_month from public.perf_rules where id = p_id;
  if v_month is null then
    raise exception 'النسخة غير موجودة' using errcode = 'P0002';
  end if;
  if v_month < v_now or v_month = '2000-01-01' then
    raise exception 'هذي النسخة اتحسب بيها شهر فات — ما تتلغاش' using errcode = '22023';
  end if;
  delete from public.perf_rules where id = p_id;
end $$;

revoke all on function public.perf_delete_rules(uuid) from public, anon;
grant execute on function public.perf_delete_rules(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
