-- =====================================================================
-- "المهام": the trade's id with each task (2026-11-25)
-- =====================================================================
-- The engineer's "المهام" now groups the tasks by contractor + trade,
-- each card with its own "+" (same contractor, trade, project). The card
-- needs the trade's id to fill the new task: my_site_tasks returns
-- speciality_id too. Nothing else changes.
-- Needs 20261125120000_site_tasks.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.my_site_tasks(p_when text default 'now')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', x.id, 'title', x.title,
             'project_id', x.project_id, 'project_name', x.project_name,
             'category', x.cat,
             'start_date', x.start_day, 'due_date', x.due_day,
             'contractor_id', x.contractor_id, 'contractor_name', x.contractor_name,
             'speciality', x.speciality, 'speciality_id', x.speciality_id,
             'workers_today', x.workers_today,
             'late_days', case
                            when x.cat = 'active' and x.due_day < v_today then v_today - x.due_day
                            when x.cat = 'not_started' and x.start_day < v_today then v_today - x.start_day
                          end,
             'late_kind', case
                            when x.cat = 'active' and x.due_day < v_today then 'finish'
                            when x.cat = 'not_started' and x.start_day < v_today then 'start'
                          end)
           order by x.project_name nulls last,
                    case x.cat when 'active' then 0 when 'not_started' then 1 else 2 end,
                    coalesce(x.due_day, x.start_day) nulls last, x.title)
      from (
        select distinct on (t.id)
               t.id, t.title, t.project_id, p.name as project_name, s.category::text as cat,
               (t.start_date at time zone 'Africa/Tripoli')::date as start_day,
               (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
               sc.contractor_id, contracts._person_name(c.first_name, c.last_name) as contractor_name,
               sp.name as speciality, sc.speciality_id,
               (select sum(w.workers) from tasks.task_daily_workers w
                 where w.task_id = t.id and w.day = v_today) as workers_today,
               t.completed_at
          from tasks.task_site_contractors sc
          join tasks.tasks t on t.id = sc.task_id
          join tasks.statuses s on s.id = t.status_id
          join public.contractors c on c.id = sc.contractor_id
          left join public.projects p on p.id = t.project_id
          left join public.specialities sp on sp.id = sc.speciality_id
         where sc.added_by = v_me
           and public._task_live(t.id)
           and case p_when
                 when 'now' then s.category::text = 'active'
                                 or (s.category::text = 'not_started'
                                     and (t.start_date is null
                                          or (t.start_date at time zone 'Africa/Tripoli')::date <= v_today + 2))
                 when 'upcoming' then s.category::text = 'not_started'
                                      and (t.start_date at time zone 'Africa/Tripoli')::date > v_today + 2
                 when 'done' then s.category::text in ('done', 'closed')
                                  and (t.completed_at is null or t.completed_at > now() - interval '60 days')
                 else false
               end
         order by t.id, sc.added_at
      ) x), '[]'::jsonb);
end $$;


notify pgrst, 'reload schema';

commit;
