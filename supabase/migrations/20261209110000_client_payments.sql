-- =====================================================================
-- Client app — phase 2: payment requests and receipts
-- =====================================================================
-- One row per payment between a client and the company:
--   kind 'request' : finance asked the client for a payment
--   kind 'client'  : the client paid on his own and uploaded the receipt
-- Methods: cash or bank (bank transfer). A receipt (photos) is uploaded
-- for bank payments.
--
-- status: sent → seen → submitted → received   (or rejected / cancelled)
--   sent       finance sent it, the client has not opened it
--   seen       the client pressed "تم الاطلاع"
--   submitted  the client uploaded a receipt, waiting for finance
--   received   finance confirmed (the deposit is recorded by finance)
--   rejected   finance refused the receipt (reason given); can resubmit
--   cancelled  finance withdrew the request
--
-- The table is closed (RLS, no policy): only the functions below.
-- Receipt photos: private bucket client-receipts, path <user id>/<file>.
-- =====================================================================

create table if not exists public.client_payments (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects(id) on delete cascade,
  client_id      uuid not null references public.clients(id) on delete cascade,
  kind           text not null check (kind in ('request', 'client')),
  amount         numeric not null check (amount > 0),
  currency       text not null default 'LYD',
  method         text not null check (method in ('cash', 'bank')),
  due_date       date,
  message        text,
  status         text not null default 'sent'
                 check (status in ('sent', 'seen', 'submitted', 'received', 'rejected', 'cancelled')),
  receipt_paths  text[] not null default '{}',
  client_note    text,
  reject_reason  text,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  seen_at        timestamptz,
  submitted_at   timestamptz,
  decided_at     timestamptz,
  decided_by     uuid
);

create index if not exists client_payments_client_idx on public.client_payments (client_id, created_at desc);
create index if not exists client_payments_project_idx on public.client_payments (project_id, created_at desc);

alter table public.client_payments enable row level security;
revoke all on public.client_payments from anon, authenticated;

-- ---------------------------------------------------------------------
-- Receipts bucket (private). The client writes and reads only his own
-- folder; company accounts read all (finance reviews them).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('client-receipts', 'client-receipts', false)
on conflict (id) do update set public = false;

drop policy if exists client_receipts_insert_own on storage.objects;
create policy client_receipts_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'client-receipts'
              and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists client_receipts_read on storage.objects;
create policy client_receipts_read on storage.objects
  for select to authenticated
  using (bucket_id = 'client-receipts'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.sec_is_company()));

-- ---------------------------------------------------------------------
-- Notification to the client
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('client.payment_requested', 'طلب دفعة', 'client', 'alert', 'high', array['client'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'لديك طلب دفعة: {{payload.amount | money}} د.ل',
   '{{payload.text}}', 'project', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- ---------------------------------------------------------------------
-- The signed-in client's id (null for anyone else)
-- ---------------------------------------------------------------------
create or replace function public._my_client_id()
returns uuid
language sql
stable
security definer
set search_path to ''
as $$
  select c.id from public.clients c where c.user_id = auth.uid() limit 1;
$$;
revoke all on function public._my_client_id() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Client: his payments, newest first
-- ---------------------------------------------------------------------
create or replace function public.client_payments_list()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', cp.id,
           'project_id', cp.project_id,
           'project_name', p.name,
           'kind', cp.kind,
           'amount', cp.amount,
           'currency', cp.currency,
           'method', cp.method,
           'due_date', cp.due_date,
           'message', cp.message,
           'status', cp.status,
           'receipt_paths', cp.receipt_paths,
           'client_note', cp.client_note,
           'reject_reason', cp.reject_reason,
           'created_at', cp.created_at,
           'seen_at', cp.seen_at,
           'submitted_at', cp.submitted_at,
           'decided_at', cp.decided_at
         ) order by cp.created_at desc), '[]'::jsonb)
    from public.client_payments cp
    join public.projects p on p.id = cp.project_id
   where cp.client_id = public._my_client_id()
     and cp.status <> 'cancelled';
$$;
grant execute on function public.client_payments_list() to authenticated;

-- ---------------------------------------------------------------------
-- Client: "تم الاطلاع"
-- ---------------------------------------------------------------------
create or replace function public.client_payment_seen(p_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.client_payments
     set status = 'seen', seen_at = now()
   where id = p_id
     and client_id = public._my_client_id()
     and status = 'sent';
$$;
grant execute on function public.client_payment_seen(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Client: upload a receipt — for a request (p_payment_id), or a payment
-- of his own (p_payment_id null: needs project, amount, method)
-- ---------------------------------------------------------------------
create or replace function public.client_submit_receipt(
  p_payment_id uuid,
  p_project_id uuid,
  p_amount     numeric,
  p_note       text,
  p_paths      text[]
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_client uuid := public._my_client_id();
  v_id     uuid;
  v_path   text;
begin
  if v_client is null then
    raise exception 'هذا الحساب ليس حساب عميل';
  end if;
  if p_paths is null or cardinality(p_paths) = 0 then
    raise exception 'يرجى إرفاق صورة الإيصال';
  end if;
  foreach v_path in array p_paths loop
    if split_part(v_path, '/', 1) <> auth.uid()::text then
      raise exception 'مسار الصورة غير صحيح';
    end if;
  end loop;

  if p_payment_id is not null then
    update public.client_payments
       set receipt_paths = p_paths,
           client_note   = nullif(trim(p_note), ''),
           status        = 'submitted',
           submitted_at  = now(),
           seen_at       = coalesce(seen_at, now()),
           reject_reason = null
     where id = p_payment_id
       and client_id = v_client
       and status in ('sent', 'seen', 'rejected')
    returning id into v_id;
    if v_id is null then
      raise exception 'لا يمكن رفع إيصال لهذا الطلب حالياً';
    end if;
    return v_id;
  end if;

  if p_project_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'يرجى اختيار المشروع وإدخال المبلغ';
  end if;
  if not exists (select 1 from public.projects p where p.id = p_project_id and p.client_id = v_client) then
    raise exception 'هذا المشروع غير مسجل باسمك';
  end if;

  insert into public.client_payments
    (project_id, client_id, kind, amount, method, status, receipt_paths, client_note, created_by, seen_at, submitted_at)
  values
    (p_project_id, v_client, 'client', p_amount, 'bank', 'submitted', p_paths,
     nullif(trim(p_note), ''), auth.uid(), now(), now())
  returning id into v_id;
  return v_id;
end;
$$;
grant execute on function public.client_submit_receipt(uuid, uuid, numeric, text, text[]) to authenticated;

-- ---------------------------------------------------------------------
-- Finance (desktop, later): ask a client for a payment
-- ---------------------------------------------------------------------
create or replace function public.create_client_payment_request(
  p_project_id uuid,
  p_amount     numeric,
  p_method     text,
  p_due_date   date,
  p_message    text
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := auth.uid();
  v_client uuid;
  v_user   uuid;
  v_name   text;
  v_id     uuid;
begin
  if v_me is null or not public.can_i('view_project_finance', p_project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'يجب أن يكون المبلغ أكبر من صفر';
  end if;
  if p_method not in ('cash', 'bank') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;

  select p.client_id, c.user_id, p.name into v_client, v_user, v_name
    from public.projects p
    left join public.clients c on c.id = p.client_id
   where p.id = p_project_id;
  if v_client is null then
    raise exception 'هذا المشروع غير مرتبط بزبون';
  end if;

  insert into public.client_payments (project_id, client_id, kind, amount, method, due_date, message, created_by)
  values (p_project_id, v_client, 'request', p_amount, p_method, p_due_date, nullif(trim(p_message), ''), v_me)
  returning id into v_id;

  if v_user is not null then
    perform notify.emit('client.payment_requested', jsonb_build_object('type', 'user', 'id', v_user),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'project', 'entity_id', p_project_id, 'project_id', p_project_id,
        'dedup_suffix', v_id::text,
        'payload', jsonb_build_object('amount', p_amount, 'text', coalesce(v_name, ''))));
  end if;
  return v_id;
end;
$$;
grant execute on function public.create_client_payment_request(uuid, numeric, text, date, text) to authenticated;

-- ---------------------------------------------------------------------
-- Check: expect true, true, true, true
-- ---------------------------------------------------------------------
select
  to_regclass('public.client_payments') is not null as payments_table,
  exists (select 1 from storage.buckets where id = 'client-receipts' and not public) as private_bucket,
  exists (select 1 from notify.event_types where key = 'client.payment_requested') as event_type,
  to_regprocedure('public.client_submit_receipt(uuid,uuid,numeric,text,text[])') is not null as submit_fn;
