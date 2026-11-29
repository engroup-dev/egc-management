-- =====================================================================
-- Contractor project screen: their agreements and items
-- =====================================================================
-- Adds 'agreements' to contracts.my_contractor_project(): each of the
-- caller's agreements in the project with its totals and its live
-- items — what each item pays, the task it pays for, and where its
-- completion stands (latest request, payment). The contractor reports
-- an item done from there (request_item_completion), the engineer
-- approves, and it shows as paid.
--
-- Same access rule as before: the contractor is worked out from the
-- caller's account and only sees their own work.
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
    'agreements', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',        a.id,
               'title',     a.title,
               'total',     a.total,
               'paid',      a.opening_paid + coalesce(m.approved, 0),
               'pending',   coalesce(m.pending, 0),
               'remaining', a.total - a.opening_paid - coalesce(m.approved, 0) - coalesce(m.pending, 0),
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id',          i.id,
                          'description', i.description,
                          'quantity',    i.quantity,
                          'unit_name',   u.name,
                          'unit_price',  coalesce(i.unit_price, i.price),
                          'price',       i.price,
                          'task_id',     i.task_id,
                          'task_title',  t.title,
                          'request', (
                            select jsonb_build_object(
                                     'status', r.status, 'requested_at', r.requested_at,
                                     'reject_reason', r.reject_reason)
                              from contracts.item_completion_requests r
                             where r.agreement_item_id = i.id
                             order by r.requested_at desc
                             limit 1),
                          'payment', (
                            select jsonb_build_object(
                                     'payments_number', p.payments_number, 'amount', p.amount,
                                     'penalty_amount', p.penalty_amount, 'grand_total', p.grand_total,
                                     'status', p.status)
                              from contracts.payments p
                             where p.agreement_item_id = i.id and p.status <> 'declined'
                             order by p.created_at desc
                             limit 1))
                        order by i.sort_order)
                   from contracts.agreement_items i
                   left join lookups.units u on u.id = i.unit_id
                   left join tasks.tasks t on t.id = i.task_id
                  where i.agreement_id = a.id and i.removed_in_version is null), '[]'::jsonb))
             order by a.created_at)
        from contracts.agreements a
        left join lateral (
          select sum(p.amount) filter (where p.status = 'approved') as approved,
                 sum(p.amount) filter (where p.status = 'pending')  as pending
            from contracts.payments p
           where p.agreement_id = a.id
        ) m on true
       where a.project_id = p_project_id and a.contractor_id = v_contractor), '[]'::jsonb),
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
