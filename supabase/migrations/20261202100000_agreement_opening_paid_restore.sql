-- =====================================================================
-- A new agreement counts what the contractor already took (2026-12-02)
-- =====================================================================
--   The phone's "اتفاقية جديدة" shows "استلم هذا المقاول X في N دفعات في
--   هذا المشروع" (contracts.contractor_project_money: his old project
--   expenses) and asks for a total above it — that money is part of the
--   agreement, already paid. But since the last update nothing writes
--   it into the agreement (opening_paid / opening_payments stay 0), so a
--   new agreement shows "مدفوع 0" and the old money sits as unpaid.
--
--   Fix, independent of which create_agreement version is live: a
--   trigger on a new agreement fills opening_paid / opening_payments
--   from the same numbers the phone shows — only for the contractor's
--   FIRST agreement in the project (as counts_as_opening), and only when
--   nothing set them already.
--
--   Agreements made while it was broken are NOT changed here — the last
--   statement lists them (old money vs. the agreement's total) so each
--   one is fixed knowingly; see the note at the end.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

create or replace function contracts._agreement_fill_opening()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(new.opening_paid, 0) = 0 and new.contractor_id is not null
     and not exists (select 1 from contracts.agreements g
                      where g.project_id = new.project_id
                        and g.contractor_id = new.contractor_id
                        and g.id <> new.id) then
    select coalesce(sum(e.amount_paid), 0),
           (select count(*) from public.expense_payments ep
              join public.project_expenses e2 on e2.id = ep.expense_id
             where e2.project_id = new.project_id and e2.contractor_id = new.contractor_id
               and e2.deleted_at is null)
      into new.opening_paid, new.opening_payments
      from public.project_expenses e
     where e.project_id = new.project_id and e.contractor_id = new.contractor_id
       and e.deleted_at is null;
  end if;
  return new;
end $$;
revoke all on function contracts._agreement_fill_opening() from public, anon, authenticated;

drop trigger if exists aa_fill_opening on contracts.agreements;
create trigger aa_fill_opening
  before insert on contracts.agreements
  for each row execute function contracts._agreement_fill_opening();

commit;

-- agreements whose contractor took money here before, but the agreement
-- counts none of it (opening_paid = 0) — made while this was broken
select p.name as project,
       contracts._person_name(c.first_name, c.last_name) as contractor,
       a.title, a.created_at::date as made_on,
       a.total,
       x.old_paid, x.old_payments,
       coalesce((select sum(pay.amount) from contracts.payments pay
                  where pay.agreement_id = a.id and pay.status::text = 'approved'), 0) as paid_in_app,
       a.id as agreement_id
  from contracts.agreements a
  join public.projects p on p.id = a.project_id
  left join public.contractors c on c.id = a.contractor_id
  cross join lateral (
    select coalesce(sum(e.amount_paid), 0) as old_paid,
           (select count(*) from public.expense_payments ep
              join public.project_expenses e2 on e2.id = ep.expense_id
             where e2.project_id = a.project_id and e2.contractor_id = a.contractor_id
               and e2.deleted_at is null) as old_payments
      from public.project_expenses e
     where e.project_id = a.project_id and e.contractor_id = a.contractor_id
       and e.deleted_at is null) x
 where a.opening_paid = 0 and x.old_paid > 0
 order by a.created_at desc;

-- To fix ONE of them (its total already includes the old money, like the
-- phone asks — e.g. an item "في منظومة قديمة"), put its agreement_id here:
--   update contracts.agreements a
--      set opening_paid = x.old_paid, opening_payments = x.old_payments
--     from (select <old_paid> as old_paid, <old_payments> as old_payments) x
--    where a.id = '<agreement_id>' and a.total >= x.old_paid;
