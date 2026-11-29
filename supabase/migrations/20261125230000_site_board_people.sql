-- =====================================================================
-- The desktop task lists: who is on each site task, a board at a time
-- (2026-11-25)
-- =====================================================================
-- The desktop shows under each task's title its responsible engineer
-- and contractor. One call per board (every row of the board shares it).
--   site_board_people(board) → task_id, engineer_name, contractor_name
-- Needs 20261125180000_site_task_engineer.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.site_board_people(p_board_id uuid)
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
      select t.id as task_id,
             (select contracts._person_name(u.first_name, u.last_name)
                from tasks.site_task_engineer e
                join public.users u on u.id = e.engineer_id
               where e.task_id = t.id) as engineer_name,
             (select string_agg(tc.contractor_name, '، ')
                from tasks._task_contractors(t.id) tc) as contractor_name
        from tasks.tasks t
       where t.board_id = p_board_id
         and not t.is_archived
    ) x
   where public.sec_is_company()
     and (x.engineer_name is not null or x.contractor_name is not null);
$$;

revoke all on function public.site_board_people(uuid) from public, anon;
grant execute on function public.site_board_people(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
