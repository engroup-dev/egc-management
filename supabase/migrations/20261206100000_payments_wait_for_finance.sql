-- =====================================================================
-- An engineer's payment waits for finance again (2026-12-02)
-- =====================================================================
--   Since 20261125240000 a payment made from the phone ("دفعة جديدة",
--   contracts.create_agreement_payment) was approved the moment the
--   engineer made it. Decided now: it goes as "pending" and counts only
--   when finance accepts it (desktop: دفعات المقاولين — قبول / رفض).
--     * the remaining already counts a pending payment, so it can't be
--       paid twice;
--     * a second payment on the same agreement waits until finance
--       decides the first one (the guard was always there);
--     * the phone already says "تم إرسال الدفعة وهي بانتظار القبول".
--   Not touched: the payment made when the engineer approves an item's
--   completion (approve_item_completion) — still approved at once.
--   Patched in its live definition; if the line isn't found, nothing is
--   applied — send its definition.
--   The last statement: payments made today and their state.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

do $$
declare
  v_def text := pg_get_functiondef(
    'contracts.create_agreement_payment(uuid, numeric, text, public.payment_method, text, text, text, boolean)'::regprocedure);
  v_old constant text := '''approved'', null, v_me);';
  v_new constant text := '''pending'', null, v_me);';
begin
  if position(v_new in v_def) > 0 then
    return; -- already pending
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'create_agreement_payment: "%" not found — stopped, nothing applied. Send its definition.', v_old;
  end if;
  v_def := replace(v_def, v_old, v_new);
  v_def := replace(v_def, '-- Approved the moment the engineer makes it (2026-11-25).',
                          '-- Waits for finance to accept it (2026-12-02).');
  execute v_def;
end $$;

notify pgrst, 'reload schema';

commit;

-- check: the function now makes "pending" payments (expect true)
select position('''pending'', null, v_me);' in pg_get_functiondef(
         'contracts.create_agreement_payment(uuid, numeric, text, public.payment_method, text, text, text, boolean)'::regprocedure)) > 0
       as engineer_payments_wait_for_finance;
