-- =====================================================================
-- A payment the engineer makes is approved at once (2026-11-25)
-- =====================================================================
-- Payments are manual now (agreements no longer tied to tasks). A manual
-- payment used to wait as "pending" for finance to accept — decided:
-- it is approved the moment the engineer makes it, as before. Finance
-- still sees every payment (and can decline one).
--   contracts.create_agreement_payment: status 'approved', approved by
--   the engineer, now. The "a pending payment is waiting" guard stays
--   for the old ones still pending.
-- Same body otherwise (20261116120000_item_completion_payments.sql).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

do $$
declare
  v_def text;
  v_old text := '''pending'', null, v_me);';
begin
  select pg_get_functiondef(
           'contracts.create_agreement_payment(uuid, numeric, text, public.payment_method, text, text, text, boolean)'::regprocedure)
    into v_def;
  if position('''approved'', null, v_me);' in v_def) > 0 then
    return; -- already
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'create_agreement_payment: expected text not found — not patched';
  end if;
  v_def := replace(v_def, v_old, '''approved'', null, v_me);');
  v_def := replace(v_def, '-- Manual payments still go to finance for approval.',
                          '-- Approved the moment the engineer makes it (2026-11-25).');
  execute v_def;
end $$;

notify pgrst, 'reload schema';

commit;
