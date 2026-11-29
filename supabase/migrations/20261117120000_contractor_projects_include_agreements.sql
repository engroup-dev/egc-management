-- =====================================================================
-- Contractor home: projects from agreements too
-- =====================================================================
-- The field app's contractor home (hooks/contracts/useContractor.ts)
-- lists projects from get_my_contractor_project_expenses(), which only
-- read the old project_expenses — a contractor whose work here is an
-- agreement saw 0 projects.
--
-- Per project, the money now comes from:
--   * the agreements, when the contractor has one there:
--       total = agreements' total, paid = opening_paid (what they took as
--       expenses before the agreement, already counted into it) +
--       approved payments. Expenses are not added on top — they're the
--       opening_paid already.
--   * otherwise the old expenses, exactly as before.
--
-- Agreements and payments are RLS-protected from contractors, so this
-- runs as definer — and therefore works out the contractor from the
-- caller's own account. p_contractor_id is only honoured for company
-- staff (same signature, so the app needs no change).
-- =====================================================================

begin;

create or replace function public.get_my_contractor_project_expenses(p_contractor_id uuid)
returns table(project_id uuid, project_name text, project_code text,
              total_amount numeric, amount_paid numeric, not_paid numeric)
language plpgsql
stable security definer
set search_path to ''
as $$
#variable_conflict use_column
declare
  v_contractor uuid;
begin
  if auth.uid() is null then
    return;
  end if;
  if public.sec_is_company() then
    v_contractor := p_contractor_id;
  else
    select c.id into v_contractor from public.contractors c where c.user_id = auth.uid();
  end if;
  if v_contractor is null then
    return;
  end if;

  return query
  with agr as (
    select a.project_id,
           sum(a.total) as total,
           sum(a.opening_paid) + coalesce(sum(pp.approved), 0) as paid
      from contracts.agreements a
      left join lateral (
        select sum(p.amount) as approved
          from contracts.payments p
         where p.agreement_id = a.id and p.status = 'approved'
      ) pp on true
     where a.contractor_id = v_contractor
     group by a.project_id
  ),
  exp as (
    select pe.project_id,
           sum(pe.total_amount) as total,
           sum(pe.amount_paid)  as paid
      from public.project_expenses pe
     where pe.contractor_id = v_contractor and pe.deleted_at is null
     group by pe.project_id
  ),
  merged as (
    select coalesce(agr.project_id, exp.project_id) as pid,
           coalesce(agr.total, exp.total)           as total,
           coalesce(agr.paid,  exp.paid)            as paid
      from agr
      full join exp on exp.project_id = agr.project_id
  )
  select pr.id, pr.name, pr.code, m.total, m.paid, m.total - m.paid
    from merged m
    join public.projects pr on pr.id = m.pid
   order by m.total desc;
end $$;

revoke execute on function public.get_my_contractor_project_expenses(uuid) from public, anon;
grant execute on function public.get_my_contractor_project_expenses(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
