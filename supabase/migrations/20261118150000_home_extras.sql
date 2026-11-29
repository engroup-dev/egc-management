-- =====================================================================
-- Admin home: the rest of the picture (on top of my_tasks_overview)
-- =====================================================================
-- Two read-only functions, scoped per person exactly like
-- my_tasks_overview: leaf, live, non-template tasks in projects where
-- can_i('view_project_tasks', project).
--
--   my_home_extras()        — counts + "needs attention" + "needs you"
--     overdue      open tasks past their due date
--     due_week     open tasks due today … today+6
--     attention    up to 3 projects with the most late tasks (late to
--                  start + past due), with their progress
--     decisions    completion requests this person can decide
--                  (contracts.my_pending_approvals) and shop orders
--                  priced and waiting for approval (approve_order)
--
--   my_tasks_list(kind, limit) — the list behind each home number:
--     'in_progress' | 'not_started' | 'late_start' | 'overdue' | 'due_week'
--
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public._my_open_leaf_tasks()
returns table (id uuid, title text, project_id uuid, project_name text,
               start_day date, due_day date, category text)
language sql
stable security definer
set search_path to ''
as $$
  select k.id, k.title, k.project_id, p.name, k.start_date::date, k.due_date::date, s.category::text
    from tasks.tasks k
    join public.projects p on p.id = k.project_id
    join tasks.statuses s on s.id = k.status_id
   where not k.is_archived
     and not k.is_template
     and s.category in ('not_started', 'active')
     and public.can_i('view_project_tasks', p.id)
     and not exists (select 1 from tasks.tasks c where c.parent_task_id = k.id and not c.is_archived);
$$;

create or replace function public.my_home_extras()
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
    with w as (select * from public._my_open_leaf_tasks()),
    per_project as (
      select w.project_id, w.project_name,
             count(*) filter (where w.category = 'not_started' and w.start_day < v_today) as late_start,
             count(*) filter (where w.due_day < v_today) as overdue
        from w group by w.project_id, w.project_name
    ),
    ranked as (
      select pp.*, pp.late_start + pp.overdue as score
        from per_project pp
       where pp.late_start + pp.overdue > 0
       order by pp.late_start + pp.overdue desc, pp.project_name
       limit 3
    )
    select jsonb_build_object(
      'overdue',  (select count(*) from w where due_day < v_today),
      'due_week', (select count(*) from w where due_day between v_today and v_today + 6),
      'attention', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', r.project_id, 'name', r.project_name,
                 'late_start', r.late_start, 'overdue', r.overdue,
                 'progress', (
                   select case when count(*) = 0 then 0
                               else round(100.0 * count(*) filter (where s.category = 'done') / count(*)) end
                     from tasks.tasks k
                     join tasks.statuses s on s.id = k.status_id
                    where k.project_id = r.project_id
                      and not k.is_archived and not k.is_template
                      and s.category <> 'closed'
                      and not exists (select 1 from tasks.tasks c where c.parent_task_id = k.id and not c.is_archived)))
               order by r.score desc, r.project_name)
          from ranked r), '[]'::jsonb),
      'decisions', jsonb_build_object(
        'approvals', jsonb_array_length(coalesce(contracts.my_pending_approvals(), '[]'::jsonb)),
        'orders', (select count(*) from public.shop_orders o
                    where o.status = 'quoted'
                      and public.can_i('approve_order', o.project_id)))
    )
  );
end $$;

create or replace function public.my_tasks_list(p_kind text, p_limit int default 200)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if auth.uid() is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'title', x.title,
             'project_id', x.project_id, 'project_name', x.project_name,
             'start_date', x.start_day, 'due_date', x.due_day,
             'days_late', case p_kind
                            when 'late_start' then v_today - x.start_day
                            when 'overdue'    then v_today - x.due_day
                          end,
             'assignees', (select string_agg(contracts._person_name(u.first_name, u.last_name), '، ')
                             from tasks.task_assignees ta
                             join public.users u on u.id = ta.user_id
                            where ta.task_id = x.id))
           order by x.sort_day nulls last, x.title)
      from (
        select w.*,
               case when p_kind in ('overdue', 'due_week') then w.due_day else w.start_day end as sort_day
          from public._my_open_leaf_tasks() w
         where case p_kind
                 when 'in_progress' then w.category = 'active'
                 when 'not_started' then w.category = 'not_started' and (w.start_day is null or w.start_day >= v_today)
                 when 'late_start'  then w.category = 'not_started' and w.start_day < v_today
                 when 'overdue'     then w.due_day < v_today
                 when 'due_week'    then w.due_day between v_today and v_today + 6
                 else false
               end
         order by sort_day nulls last, w.title
         limit greatest(coalesce(p_limit, 200), 0)
      ) x), '[]'::jsonb);
end $$;

revoke all on function public._my_open_leaf_tasks() from public, anon;
revoke all on function public.my_home_extras() from public, anon;
revoke all on function public.my_tasks_list(text, int) from public, anon;
grant execute on function public.my_home_extras() to authenticated;
grant execute on function public.my_tasks_list(text, int) to authenticated;

notify pgrst, 'reload schema';

commit;
