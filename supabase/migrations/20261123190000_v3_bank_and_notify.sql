-- =====================================================================
-- Paying an item from the desktop too, and the right amount in the
-- contractor's notification (2026-11-23)
-- =====================================================================
-- 1. approve_item_completion_v3 takes the bank details (the desktop pays
--    by bank transfer too; without them a bank payment was refused).
-- 2. When the engineer postpones the project's penalties AND there is a
--    delay penalty, the delay is put on the payment right after it is
--    made — so "تم اعتماد الدفعة" was written with the amount before it.
--    Now, before the transaction ends, that notification is rewritten
--    from the final payment (its push reads the text when it is sent,
--    after commit) — the contractor is told what he really gets.
-- Same body as before otherwise (the own-agreement check of
-- 20261123180000 included).
-- Needs 20261123180000_lie_edit_own_agreement.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

drop function if exists contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, text, public.payment_method);

create or replace function contracts.approve_item_completion_v3(
  p_request_id       uuid,
  p_delay_amount     numeric default null,
  p_delay_note       text default null,
  p_lie              jsonb default '[]'::jsonb,
  p_penalty_choice   text default null,
  p_method           public.payment_method default 'cash',
  p_bank_name        text default null,
  p_bank_number      text default null,
  p_bank_holder_name text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me   uuid := contracts._me();
  r      contracts.item_completion_requests%rowtype;
  a      contracts.agreements%rowtype;
  x      contracts.penalties%rowtype;
  pay    contracts.payments%rowtype;
  e      jsonb;
  v_amt  numeric;
  v_note text;
  v_pay  uuid;
begin
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = r.agreement_id;
  if not contracts._can_decide(a, v_me) then
    raise exception 'ليس لديك صلاحية اعتماد هذا البند' using errcode = '42501';
  end if;

  -- lie penalties of this agreement: kept / changed / cancelled
  for e in select * from jsonb_array_elements(coalesce(p_lie, '[]'::jsonb)) loop
    select * into x from contracts.penalties where id = (e ->> 'id')::uuid for update;
    if not found or x.kind <> 'lie' or x.status <> 'approved' or x.deducted_in_payment_id is not null
       or x.project_id <> a.project_id or x.contractor_id <> a.contractor_id then
      raise exception 'غرامة الكذب هذي ما تخصش الدفعة' using errcode = '22023';
    end if;
    -- another agreement's lie penalty: not this engineer's to change
    if not exists (select 1 from contracts.agreement_items ii
                    where ii.id = x.agreement_item_id and ii.agreement_id = a.id) then
      raise exception 'غرامة الكذب هذي على اتفاقية ثانية — يعدّلها صاحبها ولا الأدمن' using errcode = '42501';
    end if;
    v_amt  := round(coalesce((e ->> 'amount')::numeric, x.amount), 2);
    v_note := nullif(btrim(coalesce(e ->> 'note', '')), '');
    if v_amt < 0 then
      raise exception 'المبلغ لا يكون بالسالب' using errcode = '22023';
    end if;
    if v_amt = x.amount then
      continue; -- kept
    end if;
    if coalesce(length(v_note), 0) < 3 then
      raise exception 'اكتب سبب تعديل غرامة الكذب' using errcode = '22023';
    end if;
    if v_amt = 0 then
      update contracts.penalties
         set status = 'cancelled', cancel_reason = v_note, cancelled_by = v_me, cancelled_at = now(), updated_at = now()
       where id = x.id;
    else
      update contracts.penalties
         set amount = v_amt,
             reason = left(x.reason || ' — عدّلها المهندس: ' || v_note, 300),
             calc = coalesce(x.calc, '{}'::jsonb) || jsonb_build_object('was', x.amount, 'change_note', v_note),
             updated_at = now()
       where id = x.id;
    end if;
  end loop;

  -- pay: manual + kept lie taken or postponed as chosen; delay taken
  v_pay := contracts.approve_item_completion_v2(
    p_request_id, p_penalty_choice, p_delay_amount, p_delay_note,
    p_method, p_bank_name, p_bank_number, p_bank_holder_name);

  -- the contractor's "تم اعتماد الدفعة" written from the final payment
  select * into pay from contracts.payments where id = v_pay;
  update notify.notifications n
     set body_ar = notify.render(et.body_template,
                     jsonb_build_object(
                       'new', to_jsonb(pay),
                       'project', (select jsonb_build_object('id', pr.id, 'name', pr.name, 'code', pr.code)
                                     from public.projects pr where pr.id = pay.project_id))),
         updated_at = now()
    from notify.event_types et
   where et.key = n.event_key
     and n.event_key = 'contractor_payment.approved'
     and n.entity_id = v_pay;

  return v_pay;
end $$;

revoke all on function contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, text, public.payment_method, text, text, text) from public, anon;
grant execute on function contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, text, public.payment_method, text, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
