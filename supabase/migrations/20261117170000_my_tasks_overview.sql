-- =====================================================================
-- my_tasks_overview(): the admin home's task box, per person
-- =====================================================================
-- Management asked for the admin home to be about the WORK inside the
-- projects, not the projects themselves (2026-11-17): how many tasks are
-- in progress, how many haven't started, and how many should have
-- started by now and haven't — with that last list, so someone can act.
--
-- Counted: leaf tasks only (a parent task is the sum of its subtasks, so
-- counting both would count the same work twice), live (not archived,
-- not template), in projects where can_i('view_project_tasks', project)
-- — every permission layer, per person, against each project.
--
--   in_progress — status category 'active' (in progress / on hold)
--   not_started — category 'not_started', start date today or later, or none
--   late        — category 'not_started' and start date already passed
-- Done and cancelled tasks aren't counted.
-- =====================================================================

begin;

create or replace function public.my_tasks_overview()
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
      select k.id, k.title, k.start_date, k.project_id, pr.name as project_name, s.category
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
      select w.*
        from work w
       where w.category = 'not_started' and w.start_date < v_today
    )
    select jsonb_build_object(
             'in_progress', (select count(*) from work where category = 'active'),
             'not_started', (select count(*) from work
                              where category = 'not_started'
                                and (start_date is null or start_date >= v_today)),
             'late',        (select count(*) from late),
             'late_tasks',  coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id',           l.id,
                        'title',        l.title,
                        'project_id',   l.project_id,
                        'project_name', l.project_name,
                        'start_date',   l.start_date,
                        'days_late',    v_today - l.start_date,
                        'assignees',    (select string_agg(contracts._person_name(u.first_name, u.last_name), '، ')
                                           from tasks.task_assignees ta
                                           join public.users u on u.id = ta.user_id
                                          where ta.task_id = l.id))
                      order by l.start_date, l.title)
                 from (select * from late order by start_date limit 30) l), '[]'::jsonb))
  );
end $$;

revoke execute on function public.my_tasks_overview() from public, anon;
grant execute on function public.my_tasks_overview() to authenticated;

notify pgrst, 'reload schema';

commit;
