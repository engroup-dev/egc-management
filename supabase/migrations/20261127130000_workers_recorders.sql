-- =====================================================================
-- Who wrote the workers — the engineer on each row (2026-11-27)
-- =====================================================================
--   project_workers_report(from, to, project)
--       + recorded_by_id, recorded_at on each row
-- Needs 20261126150000_project_workers.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.project_workers_report(p_from date, p_to date, p_project_id uuid default null)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_admin boolean := public.sec_is_admin();
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  if p_to < p_from or p_to - p_from > 92 then
    raise exception 'اختار مدة لين 3 شهور' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'day', w.day,
             'project_id', w.project_id, 'project_name', p.name,
             'contractor_id', w.contractor_id,
             'contractor_name', contracts._person_name(c.first_name, c.last_name),
             'trade', tasks._contractor_trade(w.contractor_id),
             'workers', w.workers,
             'recorded_by', contracts._person_name(u.first_name, u.last_name),
             'recorded_by_id', w.recorded_by,
             'recorded_at', w.recorded_at)
           order by w.day, p.name, c.first_name)
      from tasks.project_daily_workers w
      join public.projects p on p.id = w.project_id
      join public.contractors c on c.id = w.contractor_id
      left join public.users u on u.id = w.recorded_by
     where w.day between p_from and p_to
       and (p_project_id is null or w.project_id = p_project_id)
       and (v_admin or tasks._on_team(w.project_id, v_me))), '[]'::jsonb);
end $$;

-- the engineers table was dropped (2026-11-27): only the name on each row
drop function if exists public.project_workers_engineers(date, date);

notify pgrst, 'reload schema';

commit;
