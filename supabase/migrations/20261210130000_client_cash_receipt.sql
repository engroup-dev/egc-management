-- =====================================================================
-- Cash receipt PDF for the client (2026-12-10)
-- =====================================================================
-- When finance confirms a CASH payment in «تطبيق الزبائن ← الدفعات»,
-- the desktop prints the existing deposit receipt (pdf-service
-- income/pdf, the same paper as «طباعة إيصال» on an income), with the
-- payment reason finance can edit, and stores it. The client opens it
-- from «الدفعات ← مكتملة». Cash only (decided 2026-12-10).
--
--   storage : bucket client-statements (20261210110000),
--             <project id>/receipts/<payment id>-<time>.pdf — the
--             existing read policy already limits it to the project's
--             client (and company accounts).
--   column  : client_payments.cash_receipt_path
--   desktop : set_client_cash_receipt() after upload (returns the
--             previous file to delete), client_cash_receipts_finance()
--   app     : client_cash_receipts() — the client's own receipts
-- Separate functions on purpose: the payment list functions are not
-- redefined here.
-- =====================================================================

alter table public.client_payments
  add column if not exists cash_receipt_path text;

-- ---------------------------------------------------------------------
-- Desktop: attach the uploaded receipt to the confirmed payment
-- ---------------------------------------------------------------------
create or replace function public.set_client_cash_receipt(p_payment_id uuid, p_path text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  cp    public.client_payments%rowtype;
  v_old text;
begin
  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة';
  end if;
  if auth.uid() is null or not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
  end if;
  if cp.status <> 'received' or cp.income_id is null then
    raise exception 'لا يُصدر الإيصال إلا بعد تأكيد الاستلام';
  end if;
  if p_path is null or p_path not like cp.project_id::text || '/receipts/%' then
    raise exception 'مسار الملف غير صحيح';
  end if;

  v_old := cp.cash_receipt_path;
  update public.client_payments set cash_receipt_path = p_path where id = cp.id;
  return case when v_old is distinct from p_path then v_old end;
end;
$$;
grant execute on function public.set_client_cash_receipt(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Desktop: receipts of the payments finance can see
-- ---------------------------------------------------------------------
create or replace function public.client_cash_receipts_finance(p_payment_ids uuid[])
returns table (payment_id uuid, cash_receipt_path text)
language sql
stable
security definer
set search_path to ''
as $$
  select cp.id, cp.cash_receipt_path
    from public.client_payments cp
   where cp.id = any(p_payment_ids)
     and cp.cash_receipt_path is not null
     and public.can_i('view_project_finance', cp.project_id);
$$;
grant execute on function public.client_cash_receipts_finance(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- Client app: his own receipts
-- ---------------------------------------------------------------------
create or replace function public.client_cash_receipts()
returns table (payment_id uuid, cash_receipt_path text)
language sql
stable
security definer
set search_path to ''
as $$
  select cp.id, cp.cash_receipt_path
    from public.client_payments cp
   where cp.client_id = public._my_client_id()
     and cp.status = 'received'
     and cp.cash_receipt_path is not null;
$$;
grant execute on function public.client_cash_receipts() to authenticated;

-- ---------------------------------------------------------------------
-- Check: expect true, true, true, true
-- ---------------------------------------------------------------------
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'client_payments'
             and column_name = 'cash_receipt_path') as receipt_column,
  to_regprocedure('public.set_client_cash_receipt(uuid,text)') is not null as set_fn,
  to_regprocedure('public.client_cash_receipts_finance(uuid[])') is not null as finance_fn,
  to_regprocedure('public.client_cash_receipts()') is not null as client_fn;
