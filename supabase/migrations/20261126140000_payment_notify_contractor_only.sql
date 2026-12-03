-- =====================================================================
-- Payment notifications: the contractor only (2026-11-26)
-- =====================================================================
-- Decided: a payment's notification goes to the contractor it was made
-- for — nobody else (the admin has nothing to do with it; payments are
-- approved the moment the engineer makes them, 20261125240000).
-- The payment rules live only in the live database (not in these files),
-- so this works on whatever is there:
--   every watch rule on contracts.payments
--     · for the contractor (its event is the contractor's — approved /
--       declined — or its event's audience includes 'contractor')
--         → recipients: the payment's contractor, only
--     · any other (for the office: "a new payment waiting", …)
--         → its event type is switched off (notify.watch_rules has no
--           on/off of its own; notify.event_types.is_active does it)
-- The last statement lists the rules on contracts.payments as they are
-- after the change, so you can see what happened.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- for the contractor → the payment's contractor only
update notify.watch_rules w
   set recipients = '{"type": "party", "party_type": "contractor", "path": "new.contractor_id"}'::jsonb
  from notify.event_types et
 where w.source_table = 'contracts.payments'
   and et.key = w.event_key
   and (w.event_key in ('contractor_payment.approved', 'contractor_payment.declined')
        or 'contractor' = any (et.audience));

-- anything else on payments (meant for the office) → its event off
update notify.event_types et
   set is_active = false, updated_at = now()
 where et.key in (
         select w.event_key
           from notify.watch_rules w
          where w.source_table = 'contracts.payments')
   and not (et.key in ('contractor_payment.approved', 'contractor_payment.declined')
            or 'contractor' = any (et.audience));

-- the contractor's events: for the contractor only
update notify.event_types
   set audience = array['contractor'], updated_at = now()
 where key in ('contractor_payment.approved', 'contractor_payment.declined');

commit;

-- what is there now
select w.event_key, w.db_event, et.is_active as event_on, w.recipients, et.audience
  from notify.watch_rules w
  left join notify.event_types et on et.key = w.event_key
 where w.source_table = 'contracts.payments'
 order by w.event_key;
