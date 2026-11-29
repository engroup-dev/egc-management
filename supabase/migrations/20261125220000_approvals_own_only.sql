-- =====================================================================
-- "الموافقات" / "تحتاج قرارك": only the engineer's own, only live tasks
-- (2026-11-25)
-- =====================================================================
-- contracts.my_pending_approvals listed every waiting "كملت" the person
-- COULD decide — for the admin that was every contractor in the company
-- (view_all_project_agreements), and it kept requests whose task had
-- been deleted. The admin got "تحتاج قرارك" for work that isn't his to
-- decide, and for tasks that no longer exist.
-- Now:
--   * only the requests on agreements he made himself (the agreement's
--     engineer decides — the admin can still decide from the task page
--     when needed, nothing is taken away);
--   * only live tasks and items still in the agreement.
-- Same output otherwise (20261117160000_manager_dashboard.sql).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function contracts.my_pending_approvals()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'request_id',      r.id,
             'requested_at',    r.requested_at,
             'note',            r.note,
             'task_id',         r.task_id,
             'task_title',      t.title,
             'item_id',         i.id,
             'description',     i.description,
             'price',           i.price,
             'agreement_id',    a.id,
             'agreement_title', a.title,
             'contractor_name', contracts._person_name(c.first_name, c.last_name),
             'project_id',      a.project_id,
             'project_name',    pr.name)
           order by r.requested_at)
      from contracts.item_completion_requests r
      join contracts.agreements a       on a.id = r.agreement_id
      join contracts.agreement_items i  on i.id = r.agreement_item_id
      join public.contractors c         on c.id = a.contractor_id
      join public.projects pr           on pr.id = a.project_id
      left join tasks.tasks t           on t.id = r.task_id
     where r.status = 'pending'
       -- his own agreements only
       and a.created_by = v_me
       and contracts._can_decide(a, v_me)
       -- the work still exists
       and i.removed_in_version is null
       and (r.task_id is null or public._task_live(r.task_id))), '[]'::jsonb);
end $$;

notify pgrst, 'reload schema';

commit;
