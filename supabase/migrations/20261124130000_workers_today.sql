-- =====================================================================
-- Today's workers for a list of tasks — the desktop space tour column
-- (2026-11-24)
-- =====================================================================
-- tasks_workers_today(task ids) → per task: today's and yesterday's
-- total, how many contractors work it and how many were counted today,
-- and the number per contractor. Any company user may read it.
-- Needs 20261124120000_site_workers.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.tasks_workers_today(p_task_ids uuid[])
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_day date := tasks._today();
begin
  if not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', x.task_id,
             'contractors', x.n_contractors,
             'counted', x.n_counted,
             'today', x.today,
             'yesterday', x.yesterday,
             'by_contractor', x.by_contractor))
      from (
        select tid as task_id,
               (select count(*) from tasks._task_contractors(tid)) as n_contractors,
               (select count(*) from tasks.task_daily_workers w where w.task_id = tid and w.day = v_day) as n_counted,
               (select sum(w.workers) from tasks.task_daily_workers w where w.task_id = tid and w.day = v_day) as today,
               (select sum(w.workers) from tasks.task_daily_workers w where w.task_id = tid and w.day = v_day - 1) as yesterday,
               (select jsonb_agg(jsonb_build_object('name', tc.contractor_name, 'workers', w.workers)
                                 order by tc.contractor_name)
                  from tasks._task_contractors(tid) tc
                  left join tasks.task_daily_workers w
                         on w.task_id = tid and w.contractor_id = tc.contractor_id and w.day = v_day) as by_contractor
          from unnest(p_task_ids) as tid
      ) x
     where x.n_contractors > 0 or x.n_counted > 0 or x.yesterday is not null), '[]'::jsonb);
end $$;

revoke all on function public.tasks_workers_today(uuid[]) from public, anon;
grant execute on function public.tasks_workers_today(uuid[]) to authenticated;

notify pgrst, 'reload schema';

commit;
