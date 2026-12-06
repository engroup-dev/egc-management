-- =====================================================================
-- Whoever accepts a contractor payment needn't be in employees (2026-12-02)
-- =====================================================================
--   Finance accepting a pending payment on the desktop (دفعات المقاولين →
--   قبول) failed with 409:
--     payments_approved_by_fkey — "Key is not present in table employees"
--   contracts.payments.approved_by pointed at public.employees, so an
--   account with no employee record (an admin, a finance user added only
--   as a user) couldn't accept anything — and now every engineer's
--   payment waits for finance (20261202110000).
--   Now approved_by points at public.users, like expense_payments'
--   created_by. Nothing reads the approver through this key (the desktop
--   looks the name up itself), so nothing else changes.
--   NOT VALID: the existing rows aren't re-checked (they were all valid
--   against employees); new and changed rows are.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

alter table contracts.payments drop constraint if exists payments_approved_by_fkey;
alter table contracts.payments
  add constraint payments_approved_by_fkey
  foreign key (approved_by) references public.users(id)
  on update cascade on delete set null
  not valid;

notify pgrst, 'reload schema';

commit;

-- check: the key now points at public.users
select conname, confrelid::regclass as points_at
  from pg_constraint
 where conname = 'payments_approved_by_fkey';
