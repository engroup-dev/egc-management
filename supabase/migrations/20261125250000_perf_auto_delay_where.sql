-- =====================================================================
-- "وقّفها / شغّلها" (the automatic delay penalty) — fix (2026-11-25)
-- =====================================================================
-- perf_set_auto_delay updated public.perf_settings with no WHERE (the
-- table has one row). Requests from the app go through PostgREST, where
-- an UPDATE without WHERE is refused ("UPDATE requires a WHERE clause"),
-- so the switch failed. Now it names the row.
-- Needs 20261125120000_site_tasks.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.perf_set_auto_delay(p_on boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  insert into public.perf_settings (id) values (true) on conflict (id) do nothing;
  update public.perf_settings
     set auto_delay_penalty = coalesce(p_on, true), changed_by = auth.uid(), changed_at = now()
   where id = true;
end $$;

notify pgrst, 'reload schema';

commit;
