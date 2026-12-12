-- =====================================================================
-- Client app: fixes from the 2026-12-12 review (before it goes to prod)
-- =====================================================================
-- Runs after 20261209100000 … 20261212100000. Changes:
--   1. manage_client_app: one company-wide permission for everything that
--      writes in the client app, on top of (not instead of) the per-project
--      view_project_finance check the functions already had (requests, receive / reject / cancel,
--      publish, statement, cash receipt, templates, the storage folders).
--      Granted to whoever may record incomes in treasury today
--      (view_treasury): same roles, departments and user overrides, deny
--      overrides included.
--   2. A client can't change his own app switches (expense_visibility,
--      show_deposits, allow_own_payment) on public.clients, whose existing
--      policies let a client update his own row.
--   3. client_payment_receive: records the income and marks the payment
--      received in ONE transaction, replacing the two-step
--      addIncome + client_payment_confirm (which could record the money
--      twice). The payment row and the client's notification now carry
--      the amount and method that were actually recorded.
--   4. One income links to at most one payment, and an income linked to a
--      payment can't be deleted underneath it.
--   5. Permission checks come before "not found" (no probing for ids);
--      publish_client_snapshots only names projects to someone allowed.
--   6. No function of the client app is executable by anon / PUBLIC.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Permission: manage_client_app
-- ---------------------------------------------------------------------
insert into public.permission_catalog (name, area, description, is_project_scoped, is_active)
values ('manage_client_app', 'Finance',
        'إدارة تطبيق الزبائن: طلبات الدفع، تأكيد الاستلام والرفض والإلغاء، نشر البيانات وكشف الحساب وإيصالات الاستلام.',
        false, true)
on conflict (name) do nothing;

-- Same holders as view_treasury (who records incomes today).
insert into public.role_permission_grants (role_id, permission_id, allowed, scope, granted_at, note)
select g.role_id, n.id, g.allowed, g.scope, now(), 'mirrors view_treasury (client app, 2026-12-12)'
  from public.role_permission_grants g
  join public.permission_catalog t on t.id = g.permission_id and t.name = 'view_treasury'
  cross join (select id from public.permission_catalog where name = 'manage_client_app') n
on conflict (role_id, permission_id) do nothing;

insert into public.department_permission_grants (department_id, permission_id, allowed, scope, granted_at, note)
select g.department_id, n.id, g.allowed, g.scope, now(), 'mirrors view_treasury (client app, 2026-12-12)'
  from public.department_permission_grants g
  join public.permission_catalog t on t.id = g.permission_id and t.name = 'view_treasury'
  cross join (select id from public.permission_catalog where name = 'manage_client_app') n
on conflict (department_id, permission_id) do nothing;

insert into public.user_permission_grants (user_id, permission_id, allowed, scope, granted_at, note)
select g.user_id, n.id, g.allowed, g.scope, now(), 'mirrors view_treasury (client app, 2026-12-12)'
  from public.user_permission_grants g
  join public.permission_catalog t on t.id = g.permission_id and t.name = 'view_treasury'
  cross join (select id from public.permission_catalog where name = 'manage_client_app') n
on conflict (user_id, permission_id) do nothing;

-- ---------------------------------------------------------------------
-- 2. A client can't change his own app switches
-- ---------------------------------------------------------------------
-- public.clients lets a client update his own row (existing policies), so
-- without this a client could turn on the breakdown, deposits or paying by
-- himself. Only signed-in non-company callers are refused; service-role
-- and postgres updates (auth.uid() null) pass.
create or replace function public.tg_clients_app_switches_guard()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if auth.uid() is not null
     and not public.sec_is_company()
     and (new.expense_visibility, new.show_deposits, new.allow_own_payment)
         is distinct from (old.expense_visibility, old.show_deposits, old.allow_own_payment) then
    raise exception 'لا يمكن تعديل إعدادات تطبيق الزبائن من حساب الزبون' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists clients_app_switches_guard on public.clients;
create trigger clients_app_switches_guard
  before update of expense_visibility, show_deposits, allow_own_payment on public.clients
  for each row execute function public.tg_clients_app_switches_guard();

-- ---------------------------------------------------------------------
-- 3. Receive a payment: income + link in one transaction
-- ---------------------------------------------------------------------
-- Same ledger steps as the desktop's addIncome (useBookProjects.ts), in the
-- same order, but atomic and with rows locked:
--   income numbered from projects.income_counter; income_counter and
--   invoice_counter + 1; the project's account of that method and currency
--   + amount (balance, total_transactions); project_balances + amount.
-- The payment row takes the amount and method actually recorded, so the
-- client is told what finance recorded. (The requested amount isn't kept
-- separately.)
drop function if exists public.client_payment_confirm(uuid, uuid, text);
drop function if exists public.client_payment_confirm(uuid, uuid);

create or replace function public.client_payment_receive(
  p_payment_id   uuid,
  p_amount       numeric,
  p_method       text,
  p_income_date  date,
  p_client_name  text default null,
  p_description  text default null,
  p_handed_by    text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := auth.uid();
  cp       public.client_payments%rowtype;
  v_serial numeric;
  v_acc    uuid;
  v_bal    uuid;
  v_income uuid;
  v_user   uuid;
  v_name   text;
begin
  if v_me is null or not public.can_i('manage_client_app') then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'المبلغ يجب أن يكون أكبر من صفر' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('cash', 'bank') then
    raise exception 'طريقة الدفع غير صحيحة' using errcode = '22023';
  end if;
  if p_income_date is null then
    raise exception 'تاريخ الإيداع مطلوب' using errcode = '22023';
  end if;

  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة' using errcode = 'P0002';
  end if;
  if not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع' using errcode = '42501';
  end if;
  if cp.status not in ('sent', 'seen', 'submitted') then
    raise exception 'لا يمكن تأكيد هذه الدفعة (حالتها: %)', cp.status using errcode = '22023';
  end if;

  -- Lock the ledger rows before writing anything; a missing one stops here.
  select p.income_counter into v_serial
    from public.projects p where p.id = cp.project_id for update;

  select a.id into v_acc
    from public.accounts a
   where a.owner_id = cp.project_id
     and a.owner_type = 'project'::public.owner_type
     and a.type = p_method::public.account_type
     and a.currency = cp.currency::public.currency_type
   for update;
  if v_acc is null then
    raise exception 'لا يوجد حساب % للمشروع بعملة %', case p_method when 'cash' then 'نقدي' else 'مصرفي' end, cp.currency
      using errcode = '22023';
  end if;

  select b.id into v_bal
    from public.project_balances b
   where b.project_id = cp.project_id
     and b.currency = cp.currency::public.currency_type
   for update;
  if v_bal is null then
    raise exception 'لا يوجد رصيد للمشروع بعملة %', cp.currency using errcode = '22023';
  end if;

  insert into public.project_incomes
    (project_id, description, amount, income_date, created_by, fund, payment_method,
     serial_number, client_name, currency)
  values
    (cp.project_id, nullif(trim(p_description), ''), p_amount, p_income_date, v_me,
     'client'::public.fund_type, p_method::public.account_type,
     coalesce(v_serial, 0), nullif(trim(p_client_name), ''), cp.currency::public.currency_type)
  returning id into v_income;

  update public.projects
     set income_counter  = coalesce(income_counter, 0) + 1,
         invoice_counter = coalesce(invoice_counter, 0) + 1
   where id = cp.project_id;

  update public.accounts
     set balance            = balance + p_amount,
         total_transactions = total_transactions + p_amount
   where id = v_acc;

  update public.project_balances
     set balance            = balance + p_amount,
         total_transactions = total_transactions + p_amount
   where id = v_bal;

  update public.client_payments
     set status        = 'received',
         income_id     = v_income,
         amount        = p_amount,
         method        = p_method,
         handed_by     = case when p_method = 'cash' then nullif(trim(p_handed_by), '') end,
         decided_at    = now(),
         decided_by    = v_me,
         reject_reason = null
   where id = cp.id;

  select c.user_id into v_user from public.clients c where c.id = cp.client_id;
  select p.name into v_name from public.projects p where p.id = cp.project_id;
  if v_user is not null then
    perform notify.emit('client.payment_received', jsonb_build_object('type', 'user', 'id', v_user),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'project', 'entity_id', cp.project_id, 'project_id', cp.project_id,
        'dedup_suffix', cp.id::text,
        'payload', jsonb_build_object('amount', p_amount, 'text', coalesce(v_name, ''))));
  end if;

  return v_income;
end;
$$;
grant execute on function public.client_payment_receive(uuid, numeric, text, date, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. One income ↔ one payment, and no deleting it underneath
-- ---------------------------------------------------------------------
create unique index if not exists client_payments_income_id_key
  on public.client_payments (income_id) where income_id is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'client_payments_income_id_fkey') then
    -- not valid: rows written by earlier test runs aren't re-checked; new ones are.
    alter table public.client_payments
      add constraint client_payments_income_id_fkey
      foreign key (income_id) references public.project_incomes(id) on delete restrict not valid;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Reject / cancel: permission first, then the row
-- ---------------------------------------------------------------------
create or replace function public.client_payment_reject(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me  uuid := auth.uid();
  cp    public.client_payments%rowtype;
  v_user uuid;
begin
  if v_me is null or not public.can_i('manage_client_app') then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن' using errcode = '42501';
  end if;
  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة' using errcode = 'P0002';
  end if;
  if not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع' using errcode = '42501';
  end if;
  if cp.status <> 'submitted' then
    raise exception 'لا يوجد إيصال قيد المراجعة لرفضه';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'يرجى كتابة سبب الرفض';
  end if;

  update public.client_payments
     set status        = 'rejected',
         reject_reason = trim(p_reason),
         decided_at    = now(),
         decided_by    = v_me
   where id = cp.id;

  select c.user_id into v_user from public.clients c where c.id = cp.client_id;
  if v_user is not null then
    perform notify.emit('client.payment_rejected', jsonb_build_object('type', 'user', 'id', v_user),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'project', 'entity_id', cp.project_id, 'project_id', cp.project_id,
        'dedup_suffix', cp.id::text || '-' || extract(epoch from now())::bigint::text,
        'payload', jsonb_build_object('amount', cp.amount, 'text', trim(p_reason))));
  end if;
end;
$$;

create or replace function public.client_payment_cancel(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := auth.uid();
  cp   public.client_payments%rowtype;
begin
  if v_me is null or not public.can_i('manage_client_app') then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن' using errcode = '42501';
  end if;
  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة' using errcode = 'P0002';
  end if;
  if not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع' using errcode = '42501';
  end if;
  if cp.status in ('received', 'cancelled') then
    raise exception 'لا يمكن إلغاء هذه الدفعة (حالتها: %)', cp.status;
  end if;

  update public.client_payments
     set status     = 'cancelled',
         decided_at = now(),
         decided_by = v_me
   where id = cp.id;
end;
$$;

-- publish_client_snapshots: same as 20261210110000, but refuses up front,
-- so project names only reach someone allowed to publish.
create or replace function public.publish_client_snapshots(p_project_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id      uuid;
  v_done    int := 0;
  v_ids     jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.can_i('manage_client_app') then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن' using errcode = '42501';
  end if;
  if p_project_ids is null then
    return jsonb_build_object('published', 0, 'published_ids', v_ids, 'skipped', v_skipped);
  end if;
  foreach v_id in array p_project_ids loop
    begin
      perform public.publish_client_snapshot(v_id);
      v_done := v_done + 1;
      v_ids := v_ids || to_jsonb(v_id);
    exception when others then
      v_skipped := v_skipped || jsonb_build_object(
        'project', case when public.can_i('view_project_finance', v_id)
                        then (select p.name from public.projects p where p.id = v_id)
                        else v_id::text end,
        'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('published', v_done, 'published_ids', v_ids, 'skipped', v_skipped);
end;
$$;

-- ---------------------------------------------------------------------
-- Writes gated by manage_client_app (final definitions, check swapped)
-- ---------------------------------------------------------------------
-- publish_client_snapshot: final definition from 20261209100000_client_snapshots.sql; only the permission check changed.
create or replace function public.publish_client_snapshot(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me        uuid := auth.uid();
  v_bal       record;
  v_material  numeric;
  v_labor     numeric;
  v_maps      numeric;
  v_sum       numeric;
  v_breakdown jsonb := '[]'::jsonb;
  v_row       public.client_snapshots;
  v_client    uuid;
  v_name      text;
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  if not (public.can_i('manage_client_app') and public.can_i('view_project_finance', p_project_id)) then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن';
  end if;

  select pb.total_transactions, pb.total_expense, pb.total_percentage, pb.balance
    into v_bal
    from public.project_balances pb
   where pb.project_id = p_project_id and pb.currency::text = 'LYD';

  if not found then
    raise exception 'لا يوجد رصيد بالدينار لهذا المشروع';
  end if;

  select coalesce(sum(e.total_amount) filter (where e.expense_type::text = 'material'), 0),
         coalesce(sum(e.total_amount) filter (where e.expense_type::text = 'labor'), 0)
    into v_material, v_labor
    from public.project_expenses e
   where e.project_id = p_project_id
     and e.deleted_at is null
     and coalesce(e.is_percentage, false) = false
     and coalesce(e.currency::text, 'LYD') = 'LYD'
     and coalesce(e.status::text, '') not in ('deleted', 'cancelled');

  select coalesce(sum(m.amount), 0)
    into v_maps
    from public.project_maps m
   where m.project_id = p_project_id
     and coalesce(m.status::text, '') not in ('deleted', 'cancelled');

  v_sum := v_material + v_labor + v_maps;
  if v_sum > 0 then
    select coalesce(jsonb_agg(jsonb_build_object('key', k, 'label', l, 'percent', p) order by p desc), '[]'::jsonb)
      into v_breakdown
      from (values
              ('material', 'مواد البناء',     round(100 * v_material / v_sum, 1)),
              ('labor',    'العمالة',         round(100 * v_labor    / v_sum, 1)),
              ('maps',     'خرائط وتصاميم',   round(100 * v_maps     / v_sum, 1))
           ) as t(k, l, p)
     where p > 0;
  end if;

  insert into public.client_snapshots (project_id, currency, deposits, expenses, net, breakdown, published_by)
  values (p_project_id, 'LYD',
          coalesce(v_bal.total_transactions, 0),
          coalesce(v_bal.total_expense, 0) + coalesce(v_bal.total_percentage, 0),
          coalesce(v_bal.balance, 0),
          v_breakdown, v_me)
  returning * into v_row;

  select c.user_id, p.name into v_client, v_name
    from public.projects p
    left join public.clients c on c.id = p.client_id
   where p.id = p_project_id;

  if v_client is not null then
    perform notify.emit('client.data_updated', jsonb_build_object('type', 'user', 'id', v_client),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'project', 'entity_id', p_project_id, 'project_id', p_project_id,
        'dedup_suffix', v_row.id::text,
        'payload', jsonb_build_object('text', coalesce(v_name, ''))));
  end if;

  return jsonb_build_object('published_at', v_row.published_at, 'notified', v_client is not null);
end;
$$;

-- _client_payment_request_insert: final definition from 20261209130000_client_app_finance_page.sql; only the permission check changed.
create or replace function public._client_payment_request_insert(
  p_project_id uuid,
  p_amount     numeric,
  p_method     text,
  p_due_date   date,
  p_message    text,
  out o_id           uuid,
  out o_user         uuid,
  out o_project_name text
)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := auth.uid();
  v_client uuid;
begin
  if v_me is null or not (public.can_i('manage_client_app') and public.can_i('view_project_finance', p_project_id)) then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'يجب أن يكون المبلغ أكبر من صفر';
  end if;
  if p_method not in ('cash', 'bank') then
    raise exception 'طريقة الدفع غير صحيحة';
  end if;

  select p.client_id, c.user_id, p.name into v_client, o_user, o_project_name
    from public.projects p
    left join public.clients c on c.id = p.client_id
   where p.id = p_project_id;
  if v_client is null then
    raise exception 'هذا المشروع غير مرتبط بزبون';
  end if;

  insert into public.client_payments (project_id, client_id, kind, amount, method, due_date, message, created_by)
  values (p_project_id, v_client, 'request', p_amount, p_method, p_due_date, nullif(trim(p_message), ''), v_me)
  returning id into o_id;
end;
$$;

-- client_payment_template_save: final definition from 20261209130000_client_app_finance_page.sql; only the permission check changed.
create or replace function public.client_payment_template_save(p_id uuid, p_name text, p_body text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if not public.can_i('manage_client_app') then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_body), '') = '' then
    raise exception 'يرجى كتابة اسم القالب ونصه';
  end if;
  if p_id is null then
    insert into public.client_payment_templates (name, body, created_by)
    values (trim(p_name), trim(p_body), auth.uid())
    returning id into v_id;
  else
    update public.client_payment_templates
       set name = trim(p_name), body = trim(p_body), updated_at = now()
     where id = p_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- client_payment_template_delete: final definition from 20261209130000_client_app_finance_page.sql; only the permission check changed.
create or replace function public.client_payment_template_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public.can_i('manage_client_app') then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  delete from public.client_payment_templates where id = p_id;
end;
$$;

-- set_client_statement: final definition from 20261210110000_client_statements.sql; only the permission check changed.
create or replace function public.set_client_statement(p_project_id uuid, p_path text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_snap uuid;
  v_old  text;
begin
  if not (public.can_i('manage_client_app') and public.can_i('view_project_finance', p_project_id)) then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> p_project_id::text then
    raise exception 'مسار الملف غير صحيح';
  end if;

  select s.id into v_snap
    from public.client_snapshots s
   where s.project_id = p_project_id
   order by s.published_at desc
   limit 1;
  if v_snap is null then
    raise exception 'لم تُنشر بيانات لهذا المشروع بعد';
  end if;

  select s.statement_path into v_old
    from public.client_snapshots s
   where s.project_id = p_project_id
     and s.statement_path is not null
     and s.statement_path <> p_path
   order by s.published_at desc
   limit 1;

  -- Only one file is kept: older rows forget theirs.
  update public.client_snapshots
     set statement_path = null
   where project_id = p_project_id and statement_path is not null;
  update public.client_snapshots set statement_path = p_path where id = v_snap;

  return v_old;
end;
$$;

-- set_client_cash_receipt: final definition from 20261210130000_client_cash_receipt.sql; only the permission check changed.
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
  if auth.uid() is null or not (public.can_i('manage_client_app') and public.can_i('view_project_finance', cp.project_id)) then
    raise exception 'ليست لديك صلاحية على تطبيق الزبائن';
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

-- ---------------------------------------------------------------------
-- Storage: company access only with manage_client_app
-- ---------------------------------------------------------------------
-- Before: any company account could read every client's receipts and
-- statements, and upload into or delete from any project's folder.
drop policy if exists client_receipts_read on storage.objects;
create policy client_receipts_read on storage.objects
  for select to authenticated
  using (bucket_id = 'client-receipts'
         and ((storage.foldername(name))[1] = auth.uid()::text
              or public.can_i('manage_client_app')));

drop policy if exists client_statements_insert on storage.objects;
create policy client_statements_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'client-statements' and public.can_i('manage_client_app'));

drop policy if exists client_statements_delete on storage.objects;
create policy client_statements_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'client-statements' and public.can_i('manage_client_app'));

drop policy if exists client_statements_read on storage.objects;
create policy client_statements_read on storage.objects
  for select to authenticated
  using (bucket_id = 'client-statements'
         and (public.can_i('manage_client_app')
              or public._client_owns_project((storage.foldername(name))[1])));

-- ---------------------------------------------------------------------
-- 6. Nothing of the client app executable by anon / PUBLIC
-- ---------------------------------------------------------------------
-- Functions here are created with Supabase's default grant to anon.
-- authenticated keeps the grants the earlier files gave it (helpers that
-- storage policies call, such as _client_owns_project, need them).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'client_app_rows', 'client_cash_receipts', 'client_cash_receipts_finance', 'client_home',
         '_client_owns_project', 'client_payment_cancel', 'client_payment_receive', 'client_payment_reject',
         '_client_payment_request_insert', 'client_payment_seen', 'client_payments_finance_list',
         'client_payments_list', 'client_payments_mark_seen', 'client_payment_template_delete',
         'client_payment_template_save', 'client_payment_templates_list', 'client_snapshot_last',
         'client_statement_paths', 'client_submit_receipt', 'create_client_payment_request',
         'create_client_payment_requests', 'link_client_login', '_my_client_id',
         'publish_client_snapshot', 'publish_client_snapshots', 'set_client_app_settings',
         'set_client_cash_receipt', 'set_client_expense_visibility', 'set_client_statement',
         'tg_clients_app_switches_guard')
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Check: every column true
-- ---------------------------------------------------------------------
select
  exists (select 1 from public.permission_catalog where name = 'manage_client_app' and not is_project_scoped) as permission_row,
  (select count(*) from public.role_permission_grants g join public.permission_catalog c on c.id = g.permission_id where c.name = 'manage_client_app')
    = (select count(*) from public.role_permission_grants g join public.permission_catalog c on c.id = g.permission_id where c.name = 'view_treasury') as role_grants_mirror_treasury,
  exists (select 1 from pg_trigger where tgname = 'clients_app_switches_guard') as switches_guard,
  to_regprocedure('public.client_payment_receive(uuid,numeric,text,date,text,text,text)') is not null as receive_fn,
  to_regprocedure('public.client_payment_confirm(uuid,uuid,text)') is null as old_confirm_gone,
  exists (select 1 from pg_indexes where indexname = 'client_payments_income_id_key') as income_unique,
  not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('client_app_rows', 'client_cash_receipts', 'client_cash_receipts_finance', 'client_home',
         '_client_owns_project', 'client_payment_cancel', 'client_payment_receive', 'client_payment_reject',
         '_client_payment_request_insert', 'client_payment_seen', 'client_payments_finance_list',
         'client_payments_list', 'client_payments_mark_seen', 'client_payment_template_delete',
         'client_payment_template_save', 'client_payment_templates_list', 'client_snapshot_last',
         'client_statement_paths', 'client_submit_receipt', 'create_client_payment_request',
         'create_client_payment_requests', 'link_client_login', '_my_client_id',
         'publish_client_snapshot', 'publish_client_snapshots', 'set_client_app_settings',
         'set_client_cash_receipt', 'set_client_expense_visibility', 'set_client_statement',
         'tg_clients_app_switches_guard')
       and has_function_privilege('anon', p.oid, 'execute')) as no_anon_execute,
  position('manage_client_app' in pg_get_functiondef('public.set_client_statement(uuid,text)'::regprocedure)) > 0 as statement_gated;
