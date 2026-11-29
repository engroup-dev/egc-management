-- =====================================================================
-- Paying an item: which penalties the engineer is asked about, and what
-- the contractor sees he will get (2026-11-23)
-- =====================================================================
-- At "موافق — صرف":
--   * the delay penalty (suggested) and every lie penalty due on this
--     project → the engineer keeps, changes or cancels each (a reason
--     when he changes or cancels);
--   * manual penalties (and the lie ones he kept) → one question: take
--     them from this payment, or postpone them — postponing only while
--     the agreement's remainder after this payment still covers them
--     (otherwise taking them is the only way). He doesn't cancel manual
--     ones here — that's done on its own.
--   * the delay penalty belongs to this payment: always taken from it.
--   contracts.approve_item_completion_v3(request, delay_amount, delay_note,
--     lie_changes, penalty_choice, method) — lie_changes: [{id, amount,
--     note}], amount 0 cancels it. Then pays with v2.
--
-- The contractor's card (my_contractor_work) now carries the money:
--   lie_due      lie penalties on this piece of work, not yet taken
--   delay_due    the delay penalty it would get now (the engineer may
--                still change it)
--   project_due  other penalties due on this project — the engineer
--                takes them from a payment there, or postpones them
--   received / penalty_taken  once paid: what reached him, what was taken
-- Needs 20261123160000 and everything before it.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

drop function if exists contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, public.payment_method);
create or replace function contracts.approve_item_completion_v3(
  p_request_id     uuid,
  p_delay_amount   numeric default null,
  p_delay_note     text default null,
  p_lie            jsonb default '[]'::jsonb,
  p_penalty_choice text default null,
  p_method         public.payment_method default 'cash')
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
  e      jsonb;
  v_amt  numeric;
  v_note text;
begin
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = r.agreement_id;
  if not contracts._can_decide(a, v_me) then
    raise exception 'ليس لديك صلاحية اعتماد هذا البند' using errcode = '42501';
  end if;

  for e in select * from jsonb_array_elements(coalesce(p_lie, '[]'::jsonb)) loop
    select * into x from contracts.penalties where id = (e ->> 'id')::uuid for update;
    if not found or x.kind <> 'lie' or x.status <> 'approved' or x.deducted_in_payment_id is not null
       or x.project_id <> a.project_id or x.contractor_id <> a.contractor_id then
      raise exception 'غرامة الكذب هذي ما تخصش الدفعة' using errcode = '22023';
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

  -- manual + kept lie ones: taken or postponed as he chose (v2 refuses
  -- to pay without a choice when any are due, and refuses postponing
  -- when the agreement's remainder can't cover them)
  return contracts.approve_item_completion_v2(p_request_id, p_penalty_choice, p_delay_amount, p_delay_note, p_method);
end $$;

revoke all on function contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, text, public.payment_method) from public, anon;
grant execute on function contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, text, public.payment_method) to authenticated;

-- ---------------------------------------------------------------------
-- The contractor's work: + the money he can expect
-- ---------------------------------------------------------------------
create or replace function contracts.my_contractor_work(p_when text default 'now')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'item_id', w.item_id, 'task_id', w.task_id,
             'title', w.title, 'parent_title', w.parent_title,
             'project_name', w.project_name,
             'agreement_id', w.agreement_id, 'agreement_title', w.agreement_title,
             'price', w.price, 'step', w.step, 'reject_reason', w.reject_reason,
             'reject_request_id', w.reject_request_id,
             'fix_due', w.fix_due,
             'start_date', w.start_day, 'due_date', w.due_day,
             'late_days', case
                            when w.fix_due is not null and w.step in ('not_started', 'active')
                              then case when w.fix_due < v_today then v_today - w.fix_due end
                            when w.step in ('not_started', 'active') and w.due_day < v_today
                              then v_today - w.due_day
                            when w.step = 'not_started' and w.start_day < v_today
                              then v_today - w.start_day
                          end,
             -- money
             'lie_due', (select coalesce(sum(x.amount), 0) from contracts.penalties x
                          where x.agreement_item_id = w.item_id and x.kind = 'lie'
                            and x.status = 'approved' and x.deducted_in_payment_id is null),
             'delay_due', case when w.step <> 'paid' then
                            coalesce((contracts._item_delay(w.item_id,
                                       (select q.requested_at from contracts.item_completion_requests q
                                         where q.agreement_item_id = w.item_id and q.status = 'pending'
                                         limit 1)) ->> 'suggested')::numeric, 0)
                          else 0 end,
             'project_due', (select coalesce(sum(x.amount), 0)
                               from contracts.penalties x
                               join contracts.agreements ag on ag.id = w.agreement_id
                              where x.project_id = ag.project_id and x.contractor_id = ag.contractor_id
                                and x.status = 'approved' and x.deducted_in_payment_id is null
                                and x.agreement_item_id is distinct from w.item_id),
             'received', (select pay.grand_total from contracts.payments pay
                           where pay.agreement_item_id = w.item_id and pay.status = 'approved' limit 1),
             'penalty_taken', (select pay.penalty_amount from contracts.payments pay
                                where pay.agreement_item_id = w.item_id and pay.status = 'approved' limit 1))
           order by case w.step when 'active' then 0 when 'not_started' then 1
                                when 'waiting' then 2 else 3 end,
                    coalesce(w.fix_due, w.due_day, w.start_day) nulls last, w.project_name, w.sort_order)
      from contracts._contractor_items(v_uid) w
     where w.task_id is not null
       and case p_when
             when 'now' then w.step in ('not_started', 'active')
                             and (w.step = 'active'
                                  or w.fix_due is not null
                                  or w.start_day <= v_today + 2
                                  or w.due_day <= v_today
                                  or (w.start_day is null and w.due_day is null))
             when 'upcoming' then w.step = 'not_started'
                                  and w.fix_due is null
                                  and w.start_day >= v_today + 3
                                  and w.start_day <= v_today + 7
             when 'waiting' then w.step = 'waiting'
             when 'done' then w.step in ('waiting', 'paid')
             else false
           end), '[]'::jsonb);
end $$;

notify pgrst, 'reload schema';

commit;
