-- =====================================================================
-- The engineer's note travels with the payment to finance (2026-11-23)
-- =====================================================================
-- At "موافق — صرف" the engineer picks the photos that go to finance (they
-- are the payment's attachments, entity "payment") and may write a note.
-- The note used to be left only as a comment on the task — finance never
-- saw it. Now it is kept on the payment itself:
--   contracts.payments.engineer_note
--   contracts.set_payment_note(payment, note) — by whoever made / approved
--   the payment, right after it (the app calls it once the payment exists).
-- The desktop shows the note and the chosen files on the payment, and
-- prints them with the voucher.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

alter table contracts.payments add column if not exists engineer_note text;

create or replace function contracts.set_payment_note(p_payment_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := auth.uid();
begin
  update contracts.payments
     set engineer_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
   where id = p_payment_id
     and (approved_by = v_me or created_by = v_me);
  if not found then
    raise exception 'ما تقدرش تكتب ملاحظة على الدفعة هذي' using errcode = '42501';
  end if;
end $$;

revoke all on function contracts.set_payment_note(uuid, text) from public, anon;
grant execute on function contracts.set_payment_note(uuid, text) to authenticated;

notify pgrst, 'reload schema';

commit;
