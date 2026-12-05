-- =====================================================================
-- Opening money for the 3 agreements made while it wasn't recorded (2026-12-03)
-- =====================================================================
--   Applied on production 2026-12-03, after 20261202120000_agreement_fill_opening.sql.
--   Between 2026-11-29 and the trigger, a contractor's FIRST agreement in a
--   project didn't count what he was paid there before it. Only these three
--   had money paid BEFORE the agreement (amount and count of the payments
--   made before its created_at). The other rows the trigger file's check
--   lists are agreement payments that finance recorded as expenses AFTER
--   the agreement — fixing those would count the same money twice.
--     احمد الطيرة  · حسن عثمان حسن   · 203,900 in 7 payments
--     حي لبنان     · ورشة بالراس علي · 52,000 in 3 payments
--     فندق 1200    · خالد جويلي      · 40,000 in 1 payment
--   Safe to re-run: only touches a row still at opening_paid = 0 whose total
--   covers the opening money plus what was approved in the app.
-- =====================================================================

update contracts.agreements a
   set opening_paid = v.paid, opening_payments = v.n
  from (values ('c053af1b-7fb1-4a16-b151-f27c247b9230'::uuid, 203900::numeric, 7),
               ('d87b1a59-2e22-41e5-9fe9-ef98f28365b1'::uuid,  52000::numeric, 3),
               ('b2f4dc4a-cf3d-4f25-8baa-9f647c8b88cc'::uuid,  40000::numeric, 1)) v(id, paid, n)
 where a.id = v.id and a.opening_paid = 0
   and a.total >= v.paid + coalesce((select sum(p.amount) from contracts.payments p
                                      where p.agreement_id = a.id and p.status::text = 'approved'), 0)
returning a.id, a.title, a.total, a.opening_paid, a.opening_payments;
