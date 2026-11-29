-- =====================================================================
-- The engineer's projects list: the projects he is on the team of
-- =====================================================================
-- public.my_team_projects_overview() — same shape as
-- my_projects_overview() (20261117160000_manager_dashboard.sql), but the
-- projects are the caller's team assignments (public.team_assignments),
-- the list engineers have always had, now with progress for the new
-- list design. Also per project:
--   late       open leaf tasks late to start or past due (red on the row)
--   completed_at  the day it was really finished
-- Cancelled projects are left out, and a completed one only stays for a
-- week after it was really finished, then drops off the list.
--
-- public.projects.completed_at (new) — the ACTUAL finish, stamped by a
-- trigger the moment the status becomes 'completed' (and cleared if it
-- is reopened). end_date / estimated_due_date stay the PLANNED dates set
-- at the start; planned vs actual is the project's delay, which the
-- reports can measure later. Projects already completed before this
-- have no stamp: they count as finished long ago and are not listed.
--
-- Read-only. Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

alter table public.projects add column if not exists completed_at timestamptz;

create or replace function public._projects_stamp_completed()
returns trigger
language plpgsql
set search_path to ''
as $fn$
begin
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    new.completed_at := now();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  end if;
  return new;
end $fn$;

drop trigger if exists projects_stamp_completed on public.projects;
create trigger projects_stamp_completed
  before insert or update of status on public.projects
  for each row execute function public._projects_stamp_completed();

create or replace function public.my_team_projects_overview()
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  with today as (select (now() at time zone 'Africa/Tripoli')::date as d)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id',          p.id,
           'name',        p.name,
           'code',        p.code,
           'address',     p.address,
           'status',      p.status,
           'due_date',    p.estimated_due_date,
           'completed_at', p.completed_at,
           'late',        coalesce(t.late, 0),
           'tasks_total', coalesce(t.total, 0),
           'tasks_done',  coalesce(t.done, 0),
           'progress',    case when coalesce(t.total, 0) = 0 then 0
                               else round(100.0 * t.done / t.total) end)
         order by p.name), '[]'::jsonb)
    from public.projects p
    left join lateral (
      select count(*) as total,
             count(*) filter (where s.category = 'done') as done,
             count(*) filter (where s.category in ('not_started', 'active')
                                and (k.due_date::date < (select d from today)
                                     or (s.category = 'not_started'
                                         and k.start_date::date < (select d from today)))) as late
        from tasks.tasks k
        join tasks.statuses s on s.id = k.status_id
       where k.project_id = p.id
         and not k.is_archived
         and not k.is_template
         and not exists (select 1 from tasks.tasks c
                          where c.parent_task_id = k.id and not c.is_archived)
    ) t on true
   where public.sec_is_company()
     and p.status <> 'cancelled'
     and not (p.status = 'completed'
              and (p.completed_at is null
                   or (p.completed_at at time zone 'Africa/Tripoli')::date < (select d from today) - 7))
     and exists (select 1 from public.team_assignments ta
                  where ta.project_id = p.id and ta.person_id = auth.uid());
$$;

revoke all on function public.my_team_projects_overview() from public, anon;
grant execute on function public.my_team_projects_overview() to authenticated;

notify pgrst, 'reload schema';

commit;
