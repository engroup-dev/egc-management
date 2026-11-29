-- =====================================================================
-- Approving an item when the agreement is already paid (2026-11-29)
-- =====================================================================
--   The bug: the contractor was paid the whole agreement (payments made by
--   hand), one item's task was still open. He finished it, the engineer
--   pressed "موافق — صرف" and got "المبلغ أكبر من المتبقي في الاتفاقية (0)":
--   approving always made a payment of the item's price, so a fully paid
--   agreement could never close its last task.
--
--   Now approving an item pays only what the agreement still owes:
--     remaining >= price   → a payment of the price (as before)
--     0 < remaining < price → a payment of the remaining
--     remaining <= 0       → no payment: the item is marked settled
--                            (agreement_items.settled_at), the request
--                            approved, the task closed. Returns null.
--   "Paid" for an item (contracts._item_is_paid) = it has a payment, or it
--   was settled this way — so it stops showing as open work.
--
--   The live approve_item_completion is checked first: if it is not the one
--   this replaces (from 20261116120000), nothing is applied.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

do $$
declare
  v_def text := pg_get_functiondef(
    'contracts.approve_item_completion(uuid, boolean, public.payment_method, text, text, text)'::regprocedure);
begin
  if v_def not like '%مستحقات إنجاز البند%'
     or v_def not like '%contracts._add_payment(%a, i.price,%'
     or v_def not like '%contracts._done_status(r.task_id)%' then
    raise exception 'item-done-when-paid: the live approve_item_completion is not the expected one — stopped, nothing applied. Send its definition.';
  end if;
end $$;

alter table contracts.agreement_items
  add column if not exists settled_at timestamptz;
comment on column contracts.agreement_items.settled_at is
  'Approved done with no payment, because the agreement was already paid in full (20261129120000).';

create or replace function contracts._item_is_paid(p_item_id uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select exists (
           select 1 from contracts.payments p
            where p.agreement_item_id = p_item_id and p.status <> 'declined')
      or exists (
           select 1 from contracts.agreement_items i
            where i.id = p_item_id and i.settled_at is not null);
$$;

create or replace function contracts.approve_item_completion(
  p_request_id uuid,
  p_deduct_penalties boolean default true,
  p_method public.payment_method default 'cash',
  p_bank_name text default null,
  p_bank_number text default null,
  p_bank_holder_name text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := contracts._me();
  r        contracts.item_completion_requests%rowtype;
  a        contracts.agreements%rowtype;
  i        contracts.agreement_items%rowtype;
  v_left   numeric;
  v_amount numeric;
  v_pay    uuid;
  v_done   uuid;
begin
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  -- Agreement first, then the request: the same order payments take.
  select * into a from contracts.agreements where id = r.agreement_id for update;
  select * into r from contracts.item_completion_requests where id = p_request_id for update;
  if r.status <> 'pending' then
    raise exception 'هذا الطلب تمت معالجته مسبقاً' using errcode = '22023';
  end if;
  if not contracts._can_decide(a, v_me) then
    raise exception 'ليس لديك صلاحية اعتماد هذا البند' using errcode = '42501';
  end if;

  select * into i from contracts.agreement_items where id = r.agreement_item_id;
  if i.removed_in_version is not null then
    raise exception 'البند تغيّر بعد طلب الاعتماد، ارفض الطلب ليرسله المقاول من جديد' using errcode = '22023';
  end if;
  if contracts._item_is_paid(i.id) then
    raise exception 'هذا البند تم دفعه مسبقاً' using errcode = '22023';
  end if;

  -- what the agreement still owes (same sum as _add_payment's check)
  select a.total - a.opening_paid
         - coalesce(sum(p.amount) filter (where p.status in ('approved', 'pending')), 0)
    into v_left
    from contracts.payments p
   where p.agreement_id = a.id;
  v_left   := coalesce(v_left, a.total - a.opening_paid);
  v_amount := least(i.price, greatest(v_left, 0));

  if v_amount > 0 then
    v_pay := contracts._add_payment(
      a, v_amount, left('مستحقات إنجاز البند: ' || i.description, 300),
      p_method, p_bank_name, p_bank_number, p_bank_holder_name,
      p_deduct_penalties, 'approved', i.id, v_me);
  else
    -- already paid in full: close the item without a payment
    update contracts.agreement_items set settled_at = now() where id = i.id;
  end if;

  update contracts.item_completion_requests
     set status = 'approved', decided_by = v_me, decided_at = now(), payment_id = v_pay
   where id = r.id;

  -- Close the task; the guard trigger lets exactly this task through.
  v_done := contracts._done_status(r.task_id);
  if v_done is not null then
    perform set_config('contracts.item_approval', r.task_id::text, true);
    update tasks.tasks
       set status_id = v_done, completed_at = coalesce(completed_at, now())
     where id = r.task_id and status_id is distinct from v_done;
    perform set_config('contracts.item_approval', '', true);
  end if;

  return v_pay;
end $$;

revoke execute on function contracts._item_is_paid(uuid) from public, anon, authenticated;
revoke execute on function contracts.approve_item_completion(uuid, boolean, public.payment_method, text, text, text) from public, anon;

notify pgrst, 'reload schema';

commit;
