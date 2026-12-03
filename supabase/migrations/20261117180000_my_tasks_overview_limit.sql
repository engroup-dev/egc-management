-- =====================================================================
-- my_tasks_overview(p_late_limit) — fixes and a list length
-- =====================================================================
-- Replaces 20261117170000's version:
--   * days_late came back as an interval ("61 days") because
--     tasks.start_date is a timestamp — now a whole number of days;
--   * p_late_limit: the home shows 5, the "all late tasks" screen asks
--     for more. Counts are always over everything.
-- Same rules otherwise: leaf, live tasks in projects where
-- can_i('view_project_tasks', project) — per person, per project.
-- =====================================================================

begin;

drop function if exists public.my_tasks_overview();

create function public.my_tasks_overview(p_late_limit int default 5)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if auth.uid() is null or not public.sec_is_company() then
    return null;
  end if;

  return (
    with projects as (
      select p.id, p.name
        from public.projects p
       where public.can_i('view_project_tasks', p.id)
    ),
    work as (
      select k.id, k.title, k.start_date::date as start_day, k.project_id,
             pr.name as project_name, s.category
        from tasks.tasks k
        join projects pr on pr.id = k.project_id
        join tasks.statuses s on s.id = k.status_id
       where not k.is_archived
         and not k.is_template
         and s.category in ('not_started', 'active')
         and not exists (select 1 from tasks.tasks c
                          where c.parent_task_id = k.id and not c.is_archived)
    ),
    late as (
      select w.* from work w
       where w.category = 'not_started' and w.start_day < v_today
    )
    select jsonb_build_object(
             'in_progress', (select count(*) from work where category = 'active'),
             'not_started', (select count(*) from work
                              where category = 'not_started'
                                and (start_day is null or start_day >= v_today)),
             'late',        (select count(*) from late),
             'late_tasks',  coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id',           l.id,
                        'title',        l.title,
                        'project_id',   l.project_id,
                        'project_name', l.project_name,
                        'start_date',   l.start_day,
                        'days_late',    v_today - l.start_day,
                        'assignees',    (select string_agg(contracts._person_name(u.first_name, u.last_name), '، ')
                                           from tasks.task_assignees ta
                                           join public.users u on u.id = ta.user_id
                                          where ta.task_id = l.id))
                      order by l.start_day, l.title)
                 from (select * from late
                        order by start_day, title
                        limit greatest(coalesce(p_late_limit, 5), 0)) l), '[]'::jsonb))
  );
end $$;

revoke execute on function public.my_tasks_overview(int) from public, anon;
grant execute on function public.my_tasks_overview(int) to authenticated;

notify pgrst, 'reload schema';

commit;
