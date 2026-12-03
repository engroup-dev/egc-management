-- =====================================================================
-- Milestone payments: one agreement item ↔ one task, paid on approval
-- =====================================================================
-- Flow:
--   1. An agreement item is linked to the (sub)task it pays for
--      (agreement_items.task_id). Linked tasks must be leaves.
--   2. The contractor (or the engineer for them) asks for approval:
--      request_item_completion(task) → item_completion_requests row.
--   3. The engineer approves: approve_item_completion(request,
--      deduct_penalties) — in one transaction it creates an APPROVED
--      payment for exactly the item's price, optionally deducts the
--      contractor's due penalties, and marks the task done.
--      Or rejects: reject_item_completion(request, reason).
--   4. A linked task can't be moved to a "done" status any other way
--      until its item is paid (trigger on tasks.tasks).
--   5. A paid item can't be edited or removed; unpaid ones can.
--
-- Also fixes, found while reading the live definitions:
--   * create_agreement_payment had a second overload (from the loose
--     fix_*.sql files) with no permission check that inserted
--     'approved' payments for any caller. Dropped; the one remaining
--     version keeps the original checks and adds p_deduct_penalties.
--   * create_agreement / edit_agreement had no permission check, and
--     edit_agreement re-inserted every item on each edit without ever
--     setting removed_in_version — every edit duplicated the items.
--     Rewritten to the versioning rules src/utils/agreements/versions.ts
--     reads (unchanged items kept, edited = removed + replacement row).
--   * create_agreement wrote the phone to contractors.phone, a column
--     that doesn't exist (it's phone_number).
--
-- Runs as one transaction: any error leaves the database untouched.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Columns and constraints
-- ---------------------------------------------------------------------

alter table contracts.agreement_items
  add column if not exists task_id uuid references tasks.tasks(id) on delete set null;

-- One live item per task, across every agreement.
create unique index if not exists agreement_items_task_live_uidx
  on contracts.agreement_items (task_id)
  where task_id is not null and removed_in_version is null;

alter table contracts.payments
  add column if not exists agreement_item_id uuid references contracts.agreement_items(id);

-- An item is paid at most once; a declined payment frees it again.
create unique index if not exists payments_agreement_item_uidx
  on contracts.payments (agreement_item_id)
  where agreement_item_id is not null and status <> 'declined';

create table if not exists contracts.item_completion_requests (
  id                uuid primary key default gen_random_uuid(),
  agreement_item_id uuid not null references contracts.agreement_items(id) on delete cascade,
  agreement_id      uuid not null references contracts.agreements(id) on delete cascade,
  task_id           uuid not null references tasks.tasks(id) on delete cascade,
  project_id        uuid not null references public.projects(id),
  contractor_id     uuid not null references public.contractors(id),
  -- The agreement's creator: the notification rule's recipient column.
  engineer_id       uuid references public.employees(id),
  requested_by      uuid not null,
  requested_at      timestamptz not null default now(),
  note              text,
  status            text not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected')),
  decided_by        uuid references public.employees(id),
  decided_at        timestamptz,
  reject_reason     text,
  payment_id        uuid references contracts.payments(id)
);

create unique index if not exists item_completion_one_pending_uidx
  on contracts.item_completion_requests (agreement_item_id)
  where status = 'pending';
create index if not exists item_completion_task_idx
  on contracts.item_completion_requests (task_id);
create index if not exists item_completion_engineer_pending_idx
  on contracts.item_completion_requests (engineer_id)
  where status = 'pending';

-- Read-only for clients; every write goes through the RPCs below.
alter table contracts.item_completion_requests enable row level security;
drop policy if exists item_completion_read on contracts.item_completion_requests;
create policy item_completion_read on contracts.item_completion_requests
  for select to authenticated
  using (
    public.sec_is_company()
    or exists (select 1 from public.contractors c
                where c.id = contractor_id and c.user_id = auth.uid())
  );
grant select on contracts.item_completion_requests to authenticated;

-- ---------------------------------------------------------------------
-- 2. Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------

-- Paid = has a payment that wasn't declined.
create or replace function contracts._item_is_paid(p_item_id uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select exists (
    select 1 from contracts.payments p
     where p.agreement_item_id = p_item_id and p.status <> 'declined');
$$;

-- The task an item input points at, validated; null when none given.
create or replace function contracts._item_task(p_item jsonb, p_project_id uuid)
returns uuid
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v uuid;
begin
  begin
    v := nullif(p_item ->> 'task_id', '')::uuid;
  exception when others then
    raise exception 'رقم المهمة غير صالح' using errcode = '22023';
  end;
  if v is null then
    return null;
  end if;
  if not exists (select 1 from tasks.tasks t
                  where t.id = v and t.project_id = p_project_id
                    and not t.is_archived and not t.is_template) then
    raise exception 'المهمة المختارة غير موجودة في هذا المشروع' using errcode = '22023';
  end if;
  if exists (select 1 from tasks.tasks c where c.parent_task_id = v and not c.is_archived) then
    raise exception 'المهمة المختارة فيها مهام فرعية — اربط البند بالمهمة الفرعية نفسها'
      using errcode = '22023';
  end if;
  return v;
end $$;

-- Inserts one item row from a client item object; returns its id.
create or replace function contracts._insert_item(
  p_agreement_id uuid, p_item jsonb, p_sort int, p_version int,
  p_replaces uuid, p_project_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  l    record;
  v_id uuid;
begin
  select * into l from contracts._item_line(p_item);
  insert into contracts.agreement_items (
    agreement_id, description, note, quantity, unit_id, unit_price, price,
    sort_order, added_in_version, replaces_item_id, task_id)
  values (
    p_agreement_id,
    contracts._text(coalesce(p_item ->> 'description', p_item ->> 'custom_title'), 'وصف البند', 2, 120),
    nullif(btrim(p_item ->> 'note'), ''),
    l.o_quantity, l.o_unit_id, l.o_unit_price, l.o_price,
    p_sort, p_version, p_replaces,
    contracts._item_task(p_item, p_project_id))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'المهمة مربوطة مسبقاً ببند آخر في اتفاقية أخرى' using errcode = '23505';
end $$;

-- The first "done" status of the task's board (or the default set).
create or replace function contracts._done_status(p_task_id uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $$
  select s.id
    from tasks.tasks t
    join tasks.boards b on b.id = t.board_id
    join tasks.statuses s
      on s.status_set_id = coalesce(
           b.status_set_id,
           (select ss.id from tasks.status_sets ss
             where ss.is_default order by ss.created_at limit 1))
   where t.id = p_task_id and s.category = 'done'
   order by s.sort_order
   limit 1;
$$;

-- Creates a payment on an agreement the caller has already locked
-- (select ... for update). Shared by manual payments and item approvals.
create or replace function contracts._add_payment(
  a                  contracts.agreements,
  p_amount           numeric,
  p_reason           text,
  p_method           public.payment_method,
  p_bank_name        text,
  p_bank_number      text,
  p_bank_holder_name text,
  p_deduct_penalties boolean,
  p_status           text,
  p_item_id          uuid,
  p_me               uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_reason     text;
  v_bank       boolean := p_method = 'bank';
  v_approved   numeric;
  v_pending    numeric;
  v_used       int;
  v_remaining  numeric;
  v_pen_ids    uuid[];
  v_pen_total  numeric;
  v_pen_reason text;
  v_id         uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'المبلغ يجب أن يكون أكبر من صفر' using errcode = '22023';
  end if;
  v_reason := contracts._text(p_reason, 'سبب الدفعة', 15, 300);
  if p_method is null then
    raise exception 'اختر طريقة الدفع' using errcode = '22023';
  end if;
  if v_bank and (coalesce(btrim(p_bank_name), '') = ''
                 or coalesce(btrim(p_bank_number), '') = ''
                 or coalesce(btrim(p_bank_holder_name), '') = '') then
    raise exception 'أكمل بيانات الحساب البنكي' using errcode = '22023';
  end if;

  select coalesce(sum(amount) filter (where status = 'approved'), 0),
         coalesce(sum(amount) filter (where status = 'pending'), 0),
         count(*) filter (where status <> 'declined')
    into v_approved, v_pending, v_used
    from contracts.payments
   where agreement_id = a.id;

  v_remaining := a.total - a.opening_paid - v_approved - v_pending;
  if p_amount > v_remaining then
    raise exception 'المبلغ (%) أكبر من المتبقي في الاتفاقية (%)', p_amount, v_remaining
      using errcode = '22023';
  end if;

  -- FOR UPDATE: two payments to the same contractor (different
  -- agreements) can't both deduct the same penalty.
  with locked as (
    select x.id, x.amount, x.reason, x.created_at
      from contracts.penalties x
     where x.project_id = a.project_id
       and x.contractor_id = a.contractor_id
       and x.status = 'approved'
       and x.deducted_in_payment_id is null
     for update
  )
  select array_agg(id order by created_at),
         coalesce(sum(amount), 0),
         string_agg(reason, ' • ' order by created_at)
    into v_pen_ids, v_pen_total, v_pen_reason
    from locked;

  if v_pen_total > 0 then
    if coalesce(p_deduct_penalties, true) then
      if v_pen_total > p_amount then
        raise exception 'الغرامات المستحقة على المقاول (%) أكبر من مبلغ الدفعة (%)', v_pen_total, p_amount
          using errcode = '22023';
      end if;
    else
      -- Postponing is allowed only while the agreement still owes the
      -- contractor enough to cover the penalties later.
      if v_remaining - p_amount < v_pen_total then
        raise exception 'لا يمكن تأجيل الغرامة: المتبقي بعد هذه الدفعة (%) لا يغطي الغرامات (%)',
          v_remaining - p_amount, v_pen_total
          using errcode = '22023';
      end if;
      v_pen_ids := null;
      v_pen_total := 0;
      v_pen_reason := null;
    end if;
  end if;

  -- grand_total is a generated column (amount - penalty_amount).
  insert into contracts.payments (
    project_id, contractor_id, agreement_id, agreement_item_id,
    payments_number, prev_amount, amount, penalty_amount, penalty_reason,
    payments_reason, currency, method, bank_name, bank_number,
    bank_holder_name, status, created_by, approved_by, approved_at)
  values (
    a.project_id, a.contractor_id, a.id, p_item_id,
    (a.opening_payments + v_used + 1)::text,
    a.opening_paid + v_approved,
    p_amount, v_pen_total, v_pen_reason, v_reason, 'LYD', p_method,
    case when v_bank then btrim(p_bank_name) end,
    case when v_bank then btrim(p_bank_number) end,
    case when v_bank then btrim(p_bank_holder_name) end,
    p_status, p_me,
    case when p_status = 'approved' then p_me end,
    case when p_status = 'approved' then now() end)
  returning id into v_id;

  if v_pen_ids is not null then
    update contracts.penalties
       set deducted_in_payment_id = v_id, updated_at = now()
     where id = any (v_pen_ids);
  end if;

  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 3. Agreements: create / edit (permission-checked, versioned)
-- ---------------------------------------------------------------------

drop function if exists contracts.create_agreement(uuid, uuid, text, text, text, jsonb, text);
create function contracts.create_agreement(
  p_project_id uuid, p_contractor_id uuid, p_title text, p_description text,
  p_note text, p_items jsonb, p_contractor_phone text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := contracts._me();
  v_id    uuid;
  v_item  jsonb;
  v_sort  int := 0;
  v_total numeric;
  v_title text;
  v_desc  text := nullif(btrim(p_description), '');
  v_note  text := nullif(btrim(p_note), '');
begin
  if not (public.can_i('view_project_agreements', p_project_id)
          or public.can_i('view_all_project_agreements', p_project_id)) then
    raise exception 'ليس لديك صلاحية إنشاء اتفاقية في هذا المشروع' using errcode = '42501';
  end if;
  v_title := contracts._text(p_title, 'عنوان الاتفاقية', 1, 200);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'أضف بنداً واحداً على الأقل' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors where id = p_contractor_id) then
    raise exception 'المقاول غير موجود' using errcode = 'P0002';
  end if;

  -- Serialises two creates for the same pair so the check below holds.
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text || p_contractor_id::text, 0));
  if exists (select 1 from contracts.agreements
              where project_id = p_project_id and contractor_id = p_contractor_id) then
    raise exception 'يوجد اتفاقية سابقة بالفعل مع هذا المقاول في هذا المشروع' using errcode = '23505';
  end if;

  insert into contracts.agreements (
    project_id, contractor_id, title, description, note, total, current_version, created_by)
  values (p_project_id, p_contractor_id, v_title, v_desc, v_note, 0, 1, v_me)
  returning id into v_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_sort := v_sort + 1;
    perform contracts._insert_item(v_id, v_item, v_sort, 1, null, p_project_id);
  end loop;

  select coalesce(sum(price), 0) into v_total
    from contracts.agreement_items where agreement_id = v_id;
  update contracts.agreements set total = v_total where id = v_id;

  insert into contracts.agreement_versions (
    agreement_id, version_no, title, description, note, total, created_by)
  values (v_id, 1, v_title, v_desc, v_note, v_total, v_me);

  if coalesce(btrim(p_contractor_phone), '') <> '' then
    update public.contractors
       set phone_number = btrim(p_contractor_phone)
     where id = p_contractor_id
       and coalesce(btrim(phone_number), '') = '';
  end if;

  return v_id;
end $$;

drop function if exists contracts.edit_agreement(uuid, text, text, text, jsonb, text);
create function contracts.edit_agreement(
  p_agreement_id uuid, p_title text, p_description text, p_note text,
  p_items jsonb, p_change_note text default null)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me        uuid := contracts._me();
  a           contracts.agreements%rowtype;
  v_ver       int;
  v_item      jsonb;
  v_old       contracts.agreement_items%rowtype;
  l           record;
  v_sort      int := 0;
  v_title     text;
  v_desc      text := nullif(btrim(p_description), '');
  v_note      text := nullif(btrim(p_note), '');
  v_new_desc  text;
  v_new_note  text;
  v_new_task  uuid;
  v_same_core boolean;
  v_same_all  boolean;
  v_total     numeric;
  v_committed numeric;
begin
  select * into a from contracts.agreements where id = p_agreement_id for update;
  if not found then
    raise exception 'الاتفاقية غير موجودة' using errcode = 'P0002';
  end if;
  -- Anyone with edit_project_agreements, or the engineer who wrote it.
  if not (public.can_i('edit_project_agreements', a.project_id)
          or (a.created_by = v_me and public.can_i('view_project_agreements', a.project_id))) then
    raise exception 'ليس لديك صلاحية تعديل هذه الاتفاقية' using errcode = '42501';
  end if;
  v_title := contracts._text(p_title, 'عنوان الاتفاقية', 1, 200);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'الاتفاقية لازم يكون فيها بند واحد على الأقل' using errcode = '22023';
  end if;
  v_ver := a.current_version + 1;

  -- Every id sent must be a live item of this agreement.
  if exists (
    select 1 from jsonb_array_elements(p_items) e
     where nullif(e ->> 'id', '') is not null
       and not exists (select 1 from contracts.agreement_items i
                        where i.id = (e ->> 'id')::uuid
                          and i.agreement_id = a.id
                          and i.removed_in_version is null)) then
    raise exception 'أحد البنود تغيّر من شاشة أخرى، حدّث الصفحة وأعد المحاولة' using errcode = '40001';
  end if;

  -- Pass 1: live items the client dropped are removed in this version.
  for v_old in
    select * from contracts.agreement_items i
     where i.agreement_id = a.id and i.removed_in_version is null
       and not exists (select 1 from jsonb_array_elements(p_items) e
                        where nullif(e ->> 'id', '')::uuid = i.id)
  loop
    if contracts._item_is_paid(v_old.id) then
      raise exception 'لا يمكن حذف البند "%" لأنه تم دفعه', v_old.description using errcode = '22023';
    end if;
    if exists (select 1 from contracts.item_completion_requests r
                where r.agreement_item_id = v_old.id and r.status = 'pending') then
      raise exception 'البند "%" عليه طلب اعتماد قيد الانتظار، اعتمده أو ارفضه أولاً', v_old.description
        using errcode = '22023';
    end if;
    update contracts.agreement_items set removed_in_version = v_ver where id = v_old.id;
  end loop;

  -- Pass 2: in the client's order — keep, replace, or add.
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_sort := v_sort + 1;

    if nullif(v_item ->> 'id', '') is null then
      perform contracts._insert_item(a.id, v_item, v_sort, v_ver, null, a.project_id);
      continue;
    end if;

    select * into v_old from contracts.agreement_items where id = (v_item ->> 'id')::uuid;
    select * into l from contracts._item_line(v_item);
    v_new_desc := contracts._text(coalesce(v_item ->> 'description', v_item ->> 'custom_title'), 'وصف البند', 2, 120);
    v_new_note := nullif(btrim(v_item ->> 'note'), '');
    -- Clients that don't know about task links don't send task_id:
    -- keep the existing link rather than dropping it.
    v_new_task := case when v_item ? 'task_id'
                       then contracts._item_task(v_item, a.project_id)
                       else v_old.task_id end;

    -- "Core" = what the money and the link depend on.
    v_same_core := v_old.description = v_new_desc
               and v_old.quantity = l.o_quantity
               and v_old.price = l.o_price
               and v_old.task_id is not distinct from v_new_task;
    v_same_all := v_same_core
              and v_old.note is not distinct from v_new_note
              and v_old.unit_id is not distinct from l.o_unit_id;

    if v_same_all then
      update contracts.agreement_items set sort_order = v_sort where id = v_old.id;
    elsif contracts._item_is_paid(v_old.id) then
      if not v_same_core then
        raise exception 'لا يمكن تعديل البند "%" لأنه تم دفعه', v_old.description using errcode = '22023';
      end if;
      update contracts.agreement_items set sort_order = v_sort where id = v_old.id;
    else
      if exists (select 1 from contracts.item_completion_requests r
                  where r.agreement_item_id = v_old.id and r.status = 'pending') then
        raise exception 'البند "%" عليه طلب اعتماد قيد الانتظار، اعتمده أو ارفضه أولاً', v_old.description
          using errcode = '22023';
      end if;
      update contracts.agreement_items set removed_in_version = v_ver where id = v_old.id;
      perform contracts._insert_item(
        a.id, v_item || jsonb_build_object('task_id', v_new_task),
        v_sort, v_ver, v_old.id, a.project_id);
    end if;
  end loop;

  select coalesce(sum(price), 0) into v_total
    from contracts.agreement_items
   where agreement_id = a.id and removed_in_version is null;
  select coalesce(sum(amount), 0) into v_committed
    from contracts.payments
   where agreement_id = a.id and status in ('approved', 'pending');
  if v_total < a.opening_paid + v_committed then
    raise exception 'إجمالي الاتفاقية بعد التعديل (%) أقل من المدفوع عليها (%)',
      v_total, a.opening_paid + v_committed
      using errcode = '22023';
  end if;

  update contracts.agreements
     set title = v_title, description = v_desc, note = v_note,
         total = v_total, current_version = v_ver, updated_at = now()
   where id = a.id;

  insert into contracts.agreement_versions (
    agreement_id, version_no, title, description, note, total, change_note, created_by)
  values (a.id, v_ver, v_title, v_desc, v_note, v_total, nullif(btrim(p_change_note), ''), v_me);

  return v_ver;
end $$;

-- ---------------------------------------------------------------------
-- 4. Manual payments: one version, with the original checks
-- ---------------------------------------------------------------------

drop function if exists contracts.create_agreement_payment(uuid, numeric, text, text, text, text, text, boolean);
drop function if exists contracts.create_agreement_payment(uuid, numeric, text, public.payment_method, text, text, text);
create function contracts.create_agreement_payment(
  p_agreement_id uuid, p_amount numeric, p_reason text, p_method public.payment_method,
  p_bank_name text default null, p_bank_number text default null,
  p_bank_holder_name text default null, p_deduct_penalties boolean default true)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := contracts._me();
  a    contracts.agreements%rowtype;
begin
  -- Locking the agreement row serialises payments on it.
  select * into a from contracts.agreements where id = p_agreement_id for update;
  if not found then
    raise exception 'الاتفاقية غير موجودة' using errcode = 'P0002';
  end if;
  if not (public.can_i('view_all_project_agreements', a.project_id)
          or (a.created_by = v_me and public.can_i('view_project_agreements', a.project_id))) then
    raise exception 'ليس لديك صلاحية إضافة دفعة على هذه الاتفاقية' using errcode = '42501';
  end if;
  if exists (select 1 from contracts.payments
              where agreement_id = a.id and status = 'pending') then
    raise exception 'توجد دفعة قيد الانتظار على هذه الاتفاقية، انتظر قبولها أو رفضها أولاً'
      using errcode = '22023';
  end if;
  -- Manual payments still go to finance for approval.
  return contracts._add_payment(
    a, p_amount, p_reason, p_method, p_bank_name, p_bank_number,
    p_bank_holder_name, p_deduct_penalties, 'pending', null, v_me);
end $$;

-- ---------------------------------------------------------------------
-- 5. Completion requests: ask / approve / reject
-- ---------------------------------------------------------------------

create or replace function contracts.request_item_completion(p_task_id uuid, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  i     contracts.agreement_items%rowtype;
  a     contracts.agreements%rowtype;
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'سجّل الدخول أولاً' using errcode = '42501';
  end if;
  select * into i from contracts.agreement_items
   where task_id = p_task_id and removed_in_version is null;
  if not found then
    raise exception 'هذه المهمة غير مربوطة ببند في اتفاقية' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = i.agreement_id for update;

  if not (exists (select 1 from public.contractors c
                   where c.id = a.contractor_id and c.user_id = v_uid)
          or exists (select 1 from tasks.task_assignees ta
                      where ta.task_id = p_task_id and ta.user_id = v_uid)
          or a.created_by = v_uid
          or public.can_i('view_all_project_agreements', a.project_id)) then
    raise exception 'ليس لديك صلاحية على هذه المهمة' using errcode = '42501';
  end if;
  if contracts._item_is_paid(i.id) then
    raise exception 'هذا البند تم دفعه مسبقاً' using errcode = '22023';
  end if;

  -- Pressing "done" twice returns the same request.
  select id into v_id from contracts.item_completion_requests
   where agreement_item_id = i.id and status = 'pending';
  if found then
    return v_id;
  end if;

  insert into contracts.item_completion_requests (
    agreement_item_id, agreement_id, task_id, project_id, contractor_id,
    engineer_id, requested_by, note)
  values (
    i.id, a.id, p_task_id, a.project_id, a.contractor_id,
    a.created_by, v_uid, nullif(btrim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function contracts._can_decide(a contracts.agreements, p_me uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select public.can_i('view_all_project_agreements', a.project_id)
      or (a.created_by = p_me and public.can_i('view_project_agreements', a.project_id));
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
  v_me   uuid := contracts._me();
  r      contracts.item_completion_requests%rowtype;
  a      contracts.agreements%rowtype;
  i      contracts.agreement_items%rowtype;
  v_pay  uuid;
  v_done uuid;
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

  v_pay := contracts._add_payment(
    a, i.price, left('مستحقات إنجاز البند: ' || i.description, 300),
    p_method, p_bank_name, p_bank_number, p_bank_holder_name,
    p_deduct_penalties, 'approved', i.id, v_me);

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

create or replace function contracts.reject_item_completion(p_request_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := contracts._me();
  r        contracts.item_completion_requests%rowtype;
  a        contracts.agreements%rowtype;
  v_reason text;
begin
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = r.agreement_id for update;
  select * into r from contracts.item_completion_requests where id = p_request_id for update;
  if r.status <> 'pending' then
    raise exception 'هذا الطلب تمت معالجته مسبقاً' using errcode = '22023';
  end if;
  if not contracts._can_decide(a, v_me) then
    raise exception 'ليس لديك صلاحية على هذا الطلب' using errcode = '42501';
  end if;
  v_reason := contracts._text(p_reason, 'سبب الرفض', 3, 300);

  update contracts.item_completion_requests
     set status = 'rejected', decided_by = v_me, decided_at = now(), reject_reason = v_reason
   where id = r.id;
end $$;

-- What the task screens show: item, price, contractor, latest request
-- and payment, for each of the given tasks that is linked to an item.
create or replace function contracts.task_item_payment_info(p_task_ids uuid[])
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'task_id',          i.task_id,
           'item_id',          i.id,
           'description',      i.description,
           'quantity',         i.quantity,
           'unit_name',        u.name,
           'unit_price',       coalesce(i.unit_price, i.price),
           'price',            i.price,
           'agreement_id',     a.id,
           'agreement_title',  a.title,
           'engineer_id',      a.created_by,
           'contractor_id',    a.contractor_id,
           'contractor_name',  contracts._person_name(c.first_name, c.last_name),
           'request', (
             select jsonb_build_object(
                      'id', r.id, 'status', r.status, 'requested_at', r.requested_at,
                      'note', r.note, 'reject_reason', r.reject_reason, 'decided_at', r.decided_at)
               from contracts.item_completion_requests r
              where r.agreement_item_id = i.id
              order by r.requested_at desc
              limit 1),
           'payment', (
             select jsonb_build_object(
                      'id', p.id, 'payments_number', p.payments_number, 'amount', p.amount,
                      'penalty_amount', p.penalty_amount, 'grand_total', p.grand_total,
                      'status', p.status, 'created_at', p.created_at)
               from contracts.payments p
              where p.agreement_item_id = i.id and p.status <> 'declined'
              order by p.created_at desc
              limit 1))), '[]'::jsonb)
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
    join public.contractors c on c.id = a.contractor_id
    left join lookups.units u on u.id = i.unit_id
   where i.task_id = any (p_task_ids)
     and i.removed_in_version is null
     and (public.sec_is_company() or c.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- 6. Guard: a linked task reaches "done" only through approval
-- ---------------------------------------------------------------------

create or replace function contracts.tg_guard_item_task_done()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.status_id is distinct from old.status_id
     and coalesce(current_setting('contracts.item_approval', true), '') <> new.id::text
     and exists (select 1 from tasks.statuses s
                  where s.id = new.status_id and s.category = 'done')
     and exists (select 1 from contracts.agreement_items i
                  where i.task_id = new.id and i.removed_in_version is null
                    and not contracts._item_is_paid(i.id)) then
    raise exception 'هذه المهمة مربوطة ببند في اتفاقية ولم يُدفع بعد. اضغط "كملت" لإرسال طلب اعتماد للمهندس، وتُقفل المهمة تلقائياً بعد موافقته'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists c_guard_item_payment on tasks.tasks;
create trigger c_guard_item_payment
  before update of status_id on tasks.tasks
  for each row execute function contracts.tg_guard_item_task_done();

-- ---------------------------------------------------------------------
-- 7. agreement_detail: items carry their task link and paid state;
--    payments carry the item they paid. Otherwise the live definition.
-- ---------------------------------------------------------------------

create or replace function contracts.agreement_detail(p_agreement_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select case when auth.uid() is null or public.sec_is_company() then (
select jsonb_build_object(
    'agreement', (
      select jsonb_build_object(
               'id',               a.id,
               'project_id',       a.project_id,
               'project_name',     pr.name,
               'contractor_id',    a.contractor_id,
               'contractor_name',  contracts._person_name(c.first_name, c.last_name),
               'title',            a.title,
               'description',      a.description,
               'note',             a.note,
               'total',            a.total,
               'current_version',  a.current_version,
               'opening_paid',     a.opening_paid,
               'opening_payments', a.opening_payments,
               'paid',             a.opening_paid + coalesce(p.approved, 0),
               'pending',          coalesce(p.pending, 0),
               'has_pending',      coalesce(p.pending_count, 0) > 0,
               'remaining',        a.total - a.opening_paid - coalesce(p.approved, 0) - coalesce(p.pending, 0),
               'created_by',       a.created_by,
               'created_by_name',  contracts._person_name(e.first_name, e.last_name),
               'created_at',       a.created_at,
               'updated_at',       a.updated_at)
        from contracts.agreements a
        join public.contractors c on c.id = a.contractor_id
        join public.projects pr on pr.id = a.project_id
        left join public.employees e on e.id = a.created_by
        left join lateral (
          select sum(amount) filter (where status = 'approved') as approved,
                 sum(amount) filter (where status = 'pending')  as pending,
                 count(*) filter (where status = 'pending')     as pending_count
            from contracts.payments
           where agreement_id = a.id
        ) p on true
       where a.id = p_agreement_id),
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'version_no',       v.version_no,
               'title',            v.title,
               'description',      v.description,
               'note',             v.note,
               'total',            v.total,
               'change_note',      v.change_note,
               'created_by_name',  contracts._person_name(e.first_name, e.last_name),
               'created_at',       v.created_at)
             order by v.version_no)
        from contracts.agreement_versions v
        left join public.employees e on e.id = v.created_by
       where v.agreement_id = p_agreement_id), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',                  i.id,
               'description',         i.description,
               'note',                i.note,
               'quantity',            i.quantity,
               'unit_id',             i.unit_id,
               'unit_name',           u.name,
               'unit_price',          coalesce(i.unit_price, i.price),
               'price',               i.price,
               'sort_order',          i.sort_order,
               'added_in_version',    i.added_in_version,
               'removed_in_version',  i.removed_in_version,
               'replaces_item_id',    i.replaces_item_id,
               'task_id',             i.task_id,
               'task_title',          t.title,
               'is_paid',             contracts._item_is_paid(i.id),
               'request_status',      (select r.status
                                         from contracts.item_completion_requests r
                                        where r.agreement_item_id = i.id
                                        order by r.requested_at desc
                                        limit 1))
             order by i.sort_order, i.added_in_version)
        from contracts.agreement_items i
        left join lookups.units u on u.id = i.unit_id
        left join tasks.tasks t on t.id = i.task_id
       where i.agreement_id = p_agreement_id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',                p.id,
               'payments_number',   p.payments_number,
               'amount',            p.amount,
               'prev_amount',       p.prev_amount,
               'penalty_amount',    p.penalty_amount,
               'penalty_reason',    p.penalty_reason,
               'grand_total',       p.grand_total,
               'payments_reason',   p.payments_reason,
               'method',            p.method,
               'bank_name',         p.bank_name,
               'bank_number',       p.bank_number,
               'bank_holder_name',  p.bank_holder_name,
               'status',            p.status,
               'agreement_item_id', p.agreement_item_id,
               'created_by',        p.created_by,
               'created_by_name',   contracts._person_name(e.first_name, e.last_name),
               'created_at',        p.created_at,
               'edit_count',        p.edit_count,
               'updated_at',        p.updated_at)
             order by p.created_at desc)
        from contracts.payments p
        left join public.employees e on e.id = p.created_by
       where p.agreement_id = p_agreement_id), '[]'::jsonb),
    'attachments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',               att.id,
               'file_path',        att.file_path,
               'file_name',        att.file_name,
               'mime_type',        att.mime_type,
               'created_at',       att.created_at,
               'uploaded_by_name', contracts._person_name(u.first_name, u.last_name))
             order by att.created_at)
        from public.attachments att
        left join public.users u on u.id = att.uploaded_by
       where att.entity_type = 'agreement' and att.entity_id = p_agreement_id), '[]'::jsonb))
  where exists (select 1 from contracts.agreements where id = p_agreement_id)
  ) end;
$$;

-- ---------------------------------------------------------------------
-- 8. Who may call what
-- ---------------------------------------------------------------------

revoke execute on function contracts._item_is_paid(uuid) from public, anon, authenticated;
revoke execute on function contracts._item_task(jsonb, uuid) from public, anon, authenticated;
revoke execute on function contracts._insert_item(uuid, jsonb, int, int, uuid, uuid) from public, anon, authenticated;
revoke execute on function contracts._done_status(uuid) from public, anon, authenticated;
revoke execute on function contracts._can_decide(contracts.agreements, uuid) from public, anon, authenticated;
revoke execute on function contracts._add_payment(contracts.agreements, numeric, text, public.payment_method, text, text, text, boolean, text, uuid, uuid) from public, anon, authenticated;
revoke execute on function contracts.tg_guard_item_task_done() from public, anon, authenticated;

revoke execute on function contracts.create_agreement(uuid, uuid, text, text, text, jsonb, text) from public, anon;
revoke execute on function contracts.edit_agreement(uuid, text, text, text, jsonb, text) from public, anon;
revoke execute on function contracts.create_agreement_payment(uuid, numeric, text, public.payment_method, text, text, text, boolean) from public, anon;
revoke execute on function contracts.request_item_completion(uuid, text) from public, anon;
revoke execute on function contracts.approve_item_completion(uuid, boolean, public.payment_method, text, text, text) from public, anon;
revoke execute on function contracts.reject_item_completion(uuid, text) from public, anon;
revoke execute on function contracts.task_item_payment_info(uuid[]) from public, anon;

grant execute on function contracts.create_agreement(uuid, uuid, text, text, text, jsonb, text) to authenticated;
grant execute on function contracts.edit_agreement(uuid, text, text, text, jsonb, text) to authenticated;
grant execute on function contracts.create_agreement_payment(uuid, numeric, text, public.payment_method, text, text, text, boolean) to authenticated;
grant execute on function contracts.request_item_completion(uuid, text) to authenticated;
grant execute on function contracts.approve_item_completion(uuid, boolean, public.payment_method, text, text, text) to authenticated;
grant execute on function contracts.reject_item_completion(uuid, text) to authenticated;
grant execute on function contracts.task_item_payment_info(uuid[]) to authenticated;

-- PostgREST picks up the new and dropped functions.
notify pgrst, 'reload schema';

commit;
