-- =====================================================================
-- Engineer home: my tasks, and the work of the contractors I agreed with
-- =====================================================================
--   public.my_work_tasks(p_scope, p_when)
--     p_scope  'mine'        tasks assigned to me (tasks.task_assignees)
--              'contractors' tasks paid through an agreement I made, on a
--                            project where I still hold the agreements
--                            permission (else the admin follows them)
--                            (contracts.agreement_items.task_id, live
--                            items, agreements.created_by = me)
--     p_when   'now'         in progress, or not started and starting by the
--                            day after tomorrow (late ones included), or
--                            due by today, or with no dates at all
--              'upcoming'    not started, starting in 3 to 7 days
--              'requested'   (contractors) said "كملت", waiting on me
--   Live tasks only (public._task_live — 20261121120000_live_tasks_only.sql,
--   which must run first).
--   (decided 2026-11-21: tomorrow and the day after belong to "now", so
--   the engineer sees them coming; further than a week is not shown.)
--
--   Open tasks only (not_started / active). Each row carries its status
--   row (for the list's tick box), project, dates, days late, and for
--   contractor work the contractor's name and whether they already said
--   "كملت" (a pending completion request).
--
-- Read-only. Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.my_work_tasks(p_scope text, p_when text default 'now')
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
             'id', x.id,
             'title', x.title,
             'project_id', x.project_id,
             'project_name', x.project_name,
             'start_date', x.start_day,
             'due_date', x.due_day,
             'days_late', case
                            when x.due_day < v_today then v_today - x.due_day
                            when x.category = 'not_started' and x.start_day < v_today then v_today - x.start_day
                          end,
             'late_kind', case
                            when x.due_day < v_today then 'overdue'
                            when x.category = 'not_started' and x.start_day < v_today then 'late_start'
                          end,
             'status', x.status,
             'contractor_id', x.contractor_id,
             'contractor_name', x.contractor_name,
             'requested', x.requested)
           order by x.contractor_name nulls first,
                    coalesce(x.due_day, x.start_day) nulls last, x.title)
      from (
        select k.id, k.title, k.project_id, p.name as project_name,
               k.start_date::date as start_day, k.due_date::date as due_day,
               s.category::text as category, to_jsonb(s) as status,
               c.contractor_id, c.contractor_name,
               coalesce(c.requested, false) as requested
          from tasks.tasks k
          join tasks.statuses s on s.id = k.status_id
          left join public.projects p on p.id = k.project_id
          left join lateral (
            select a.contractor_id,
                   contracts._person_name(ct.first_name, ct.last_name) as contractor_name,
                   exists (select 1 from contracts.item_completion_requests r
                            where r.agreement_item_id = i.id and r.status = 'pending') as requested
              from contracts.agreement_items i
              join contracts.agreements a on a.id = i.agreement_id
              join public.contractors ct on ct.id = a.contractor_id
             where i.task_id = k.id
               and i.removed_in_version is null
               and a.created_by = v_me
               -- still his: the same rule that lets him approve and pay
               -- (contracts._can_decide). Taken off the project → the
               -- admin follows these until a new engineer is set.
               and public.can_i('view_project_agreements', a.project_id)
             limit 1
          ) c on p_scope = 'contractors'
         where public._task_live(k.id)
           and s.category in ('not_started', 'active')
           and case p_scope
                 when 'mine' then exists (select 1 from tasks.task_assignees ta
                                           where ta.task_id = k.id and ta.user_id = v_me)
                 when 'contractors' then c.contractor_id is not null
                 else false
               end
           and case p_when
                 when 'now' then s.category = 'active'
                                 or k.start_date::date <= v_today + 2
                                 or k.due_date::date <= v_today
                                 or (k.start_date is null and k.due_date is null)
                 -- a contractor of mine said "كملت": on my home until I decide,
                 -- whatever its dates
                 when 'requested' then coalesce(c.requested, false)
                 when 'upcoming' then s.category = 'not_started'
                                      and k.start_date::date >= v_today + 3
                                      and k.start_date::date <= v_today + 7
                 else false
               end
         limit 300
      ) x), '[]'::jsonb);
end $$;

revoke all on function public.my_work_tasks(text, text) from public, anon;
grant execute on function public.my_work_tasks(text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
