-- =====================================================================
-- Payment accepted / declined by finance → the contractor AND the
-- engineer who made it (2026-12-02)
-- =====================================================================
--   With 20261202110000 an engineer's payment waits for finance. When
--   finance accepts (or declines) it, the notification went to the
--   contractor only (20261126140000). Now also to the engineer who made
--   the payment (contracts.payments.created_by).
--     * the rules on contracts.payments for contractor_payment.approved /
--       .declined: recipients = the contractor + the payment's maker
--     * those two event types: audience contractor + company (a company
--       account is the engineer)
--   Finance itself (whoever accepts) gets nothing — it's their own act.
--   The rules live only in the live database, so this changes whatever
--   is there; the last statement shows them after the change — check
--   that both rules are there, on "update", and both events are on.
-- Needs 20261202110000_manual_payments_need_finance.sql.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

update notify.watch_rules w
   set recipients = '[
         {"type": "party", "party_type": "contractor", "path": "new.contractor_id"},
         {"type": "user", "path": "new.created_by"}
       ]'::jsonb,
       updated_at = now()
 where w.source_table = 'contracts.payments'
   and w.event_key in ('contractor_payment.approved', 'contractor_payment.declined');

update notify.event_types
   set audience = array['contractor', 'company'], updated_at = now()
 where key in ('contractor_payment.approved', 'contractor_payment.declined');

commit;

-- what is there now: both rules, their trigger, the events, their text
select w.event_key, w.db_event, w.condition, w.recipients,
       et.is_active as event_on, et.audience,
       to_jsonb(et) - 'key' - 'audience' - 'is_active' - 'created_at' - 'updated_at' as event_details
  from notify.watch_rules w
  left join notify.event_types et on et.key = w.event_key
 where w.source_table = 'contracts.payments'
 order by w.event_key;
