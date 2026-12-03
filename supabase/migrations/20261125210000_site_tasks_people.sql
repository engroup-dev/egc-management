-- =====================================================================
-- Who is on a site task: its responsible engineer and its contractor
-- (2026-11-25)
-- =====================================================================
-- The admin (and anyone looking at a board's tasks) sees under each site
-- task who the responsible engineer is and which contractor works it.
--   site_tasks_people(task ids) → task_id, engineer_name, contractor_name
--   (only the tasks that have a responsible engineer or a contractor).
-- Needs 20261125180000_site_task_engineer.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.site_tasks_people(p_task_ids uuid[])
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'task_id', x.task_id,
           'engineer_name', x.engineer_name,
           'contractor_name', x.contractor_name)), '[]'::jsonb)
    from (
      select tid as task_id,
             (select contracts._person_name(u.first_name, u.last_name)
                from tasks.site_task_engineer e
                join public.users u on u.id = e.engineer_id
               where e.task_id = tid) as engineer_name,
             (select string_agg(tc.contractor_name, '، ')
                from tasks._task_contractors(tid) tc) as contractor_name
        from unnest(p_task_ids) as tid
    ) x
   where public.sec_is_company()
     and (x.engineer_name is not null or x.contractor_name is not null);
$$;

revoke all on function public.site_tasks_people(uuid[]) from public, anon;
grant execute on function public.site_tasks_people(uuid[]) to authenticated;

notify pgrst, 'reload schema';

commit;
