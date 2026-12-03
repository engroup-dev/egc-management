-- =====================================================================
-- Contractor project screen: name + own payments, past RLS
-- =====================================================================
-- The field app's contractor project screen (hooks/contracts/useProjects.ts,
-- useContracorProjectsExpenses) read projects and contracts.payments
-- directly. A contractor who isn't on the project team can't read the
-- project row, so `.single()` failed ("Cannot coerce the result to a
-- single JSON object"); contracts.payments is RLS-protected from
-- contractors too, so their agreement payments never showed.
--
-- One definer function: the project's name and the caller's own
-- payments in it. The contractor is worked out from the caller's
-- account, and only a project they have an agreement, a payment, an
-- expense or a team role in answers at all.
-- =====================================================================

begin;

create or replace function contracts.my_contractor_project(p_project_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_contractor uuid;
begin
  select c.id into v_contractor from public.contractors c where c.user_id = auth.uid();
  if v_contractor is null then
    return null;
  end if;
  if not (exists (select 1 from contracts.agreements a
                   where a.project_id = p_project_id and a.contractor_id = v_contractor)
          or exists (select 1 from contracts.payments p
                      where p.project_id = p_project_id and p.contractor_id = v_contractor)
          or exists (select 1 from public.project_expenses pe
                      where pe.project_id = p_project_id and pe.contractor_id = v_contractor
                        and pe.deleted_at is null)
          or exists (select 1 from public.project_contractor_roles r
                      where r.project_id = p_project_id and r.contractor_id = v_contractor)) then
    return null;
  end if;

  return jsonb_build_object(
    'project_name', (select pr.name from public.projects pr where pr.id = p_project_id),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',              p.id,
               'payments_number', p.payments_number,
               'amount',          p.amount,
               'penalty_amount',  p.penalty_amount,
               'grand_total',     p.grand_total,
               'payments_reason', p.payments_reason,
               'currency',        p.currency,
               'status',          p.status,
               'created_at',      p.created_at)
             order by p.created_at desc)
        from contracts.payments p
       where p.project_id = p_project_id
         and p.contractor_id = v_contractor
         and p.status <> 'declined'), '[]'::jsonb));
end $$;

revoke execute on function contracts.my_contractor_project(uuid) from public, anon;
grant execute on function contracts.my_contractor_project(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
