-- =====================================================================
-- «مشتريات» — an engineer buys from a shop, finance pays the shop (2026-12-13)
-- =====================================================================
-- Engineer app, per project («مشتريات»): photograph the shop's invoice,
-- pick the shop (or add a new one with its bank account), enter the total,
-- the phase and a note, send. Desktop, finance → «المشتريات»: see it, print
-- it (request details + the invoice photo), approve or reject with a reason.
-- Approving creates the project expense through the desktop's own
-- addExpense (it also moves the project's counters and balances), then
-- purchase_approve() links that expense to the request.
--
--   permission  create_project_purchases (per project; admins by role,
--               engineers from «صلاحيات تطبيق الهاتف»)
--   finance     public.can_i('view_project_finance', project)
--   storage     private bucket purchase-invoices, <project>/<user>/<file>
--   shops       public.vendors; a bank account number exists once
--               (public._norm_bank: digits and letters only). A shop added
--               by an engineer is usable at once, its account unapproved
--               until finance approves it (bank_account_approved).
--
--   engineer    purchase_banks(), purchase_vendors(search),
--               purchase_vendor_by_bank(number), purchase_add_vendor(...),
--               purchase_default_phase(project), purchase_submit(...),
--               project_purchases(project)
--   finance     purchase_requests_finance(status), purchase_approve(id, expense),
--               purchase_reject(id, reason), purchase_set_phase(id, phase)
--
-- Run on STAGING (EGC Clone) first. Safe to run again.
-- =====================================================================

begin;

-- 1. Permission ---------------------------------------------------------
insert into public.permission_catalog (name, area, description, is_project_scoped, is_active)
select 'create_project_purchases', 'Project', 'طلبات الشراء من المحلات (تصوير الفاتورة وإرسالها للمالية)', true, true
 where not exists (select 1 from public.permission_catalog where name = 'create_project_purchases');

update public.permission_catalog
   set is_active = true, is_project_scoped = true, area = 'Project'
 where name = 'create_project_purchases';

-- admins / managers have it on every project through their role
insert into public.role_permission_grants (role_id, permission_id, allowed, scope)
select r.id, p.id, true, 'all_projects'
  from public.roles r
  cross join public.permission_catalog p
 where p.name = 'create_project_purchases'
   and (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
        or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%مدير عام%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%إدارة%')
   and not exists (select 1 from public.role_permission_grants g
                    where g.role_id = r.id and g.permission_id = p.id);

-- 2. One bank account number, one shop -----------------------------------
create or replace function public._norm_bank(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^0-9A-Za-z]', '', 'g')), '');
$$;

-- Unique only if the shops already there allow it; otherwise the functions
-- below still refuse a second shop with the same number, and the check at
-- the end lists the duplicates for finance to merge.
do $$
begin
  if not exists (
    select 1 from public.vendors
     where merged_into_id is null and public._norm_bank(bank_number) is not null
     group by public._norm_bank(bank_number) having count(*) > 1
  ) then
    create unique index if not exists vendors_bank_number_once
      on public.vendors (public._norm_bank(bank_number))
      where merged_into_id is null and public._norm_bank(bank_number) is not null;
  else
    raise notice 'vendors: duplicate bank numbers exist — unique index not created';
  end if;
end $$;

-- 3. Requests ------------------------------------------------------------
create table if not exists public.purchase_requests (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects (id) on delete cascade,
  vendor_id     uuid not null references public.vendors (id),
  total         numeric(14, 3) not null check (total > 0),
  phase         public.phase_type not null,
  note          text,
  files         text[] not null default '{}',
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reject_reason text,
  expense_id    uuid references public.project_expenses (id) on delete set null,
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now(),
  reviewed_by   uuid,
  reviewed_at   timestamptz
);
create index if not exists purchase_requests_project_idx on public.purchase_requests (project_id, created_at desc);
create index if not exists purchase_requests_status_idx on public.purchase_requests (status, created_at desc);

-- read and written only through the functions below
alter table public.purchase_requests enable row level security;
revoke all on public.purchase_requests from anon, authenticated;

-- 4. Invoice photos --------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('purchase-invoices', 'purchase-invoices', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "purchase invoices: upload own" on storage.objects;
create policy "purchase invoices: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'purchase-invoices'
              and public.sec_is_company()
              and (storage.foldername(name))[2] = auth.uid()::text);

drop policy if exists "purchase invoices: company reads" on storage.objects;
create policy "purchase invoices: company reads" on storage.objects
  for select to authenticated
  using (bucket_id = 'purchase-invoices' and public.sec_is_company());

-- 5. Engineer side ---------------------------------------------------------
create or replace function public.purchase_banks()
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select case when not public.sec_is_company() then '[]'::jsonb else
    coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
                from lookups.banks b), '[]'::jsonb) end;
$$;

create or replace function public._purchase_vendor_json(v public.vendors)
returns jsonb
language sql
stable
set search_path to ''
as $$
  select jsonb_build_object(
    'id', v.id, 'name', v.vendor_name, 'phone', v.phone_number,
    'bank_name', v.bank_name, 'bank_number', v.bank_number, 'bank_holder', v.bank_holder_name,
    'bank_approved', coalesce(v.bank_account_approved, false));
$$;

create or replace function public.purchase_vendors(p_search text default null)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select case when not public.sec_is_company() then '[]'::jsonb else
    coalesce((
      select jsonb_agg(public._purchase_vendor_json(v) order by v.vendor_name)
        from public.vendors v
       where v.id in (
         select x.id from public.vendors x
          where x.merged_into_id is null
            and (nullif(btrim(p_search), '') is null
                 or x.vendor_name ilike '%' || btrim(p_search) || '%'
                 or public._norm_bank(x.bank_number) = public._norm_bank(p_search)
                 or x.phone_number ilike '%' || btrim(p_search) || '%')
          order by x.vendor_name
          limit 40)), '[]'::jsonb) end;
$$;

/** The shop that already has this account number, or null. */
create or replace function public.purchase_vendor_by_bank(p_bank_number text)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select case when not public.sec_is_company() or public._norm_bank(p_bank_number) is null then null else
    (select public._purchase_vendor_json(v)
       from public.vendors v
      where v.merged_into_id is null
        and public._norm_bank(v.bank_number) = public._norm_bank(p_bank_number)
      order by v.created_at
      limit 1) end;
$$;

/** A new shop from the engineer: usable at once, its account unapproved.
 *  If the account number exists already, that shop comes back instead
 *  ('existing': true) and nothing is created. */
create or replace function public.purchase_add_vendor(
  p_name text, p_bank_id uuid, p_bank_number text, p_bank_holder text, p_phone text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_existing jsonb;
  v_bank_name text;
  v_row public.vendors;
begin
  if auth.uid() is null or not public.sec_is_company() then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  if nullif(btrim(p_name), '') is null then
    raise exception 'اكتب اسم المحل' using errcode = '22023';
  end if;
  if public._norm_bank(p_bank_number) is null then
    raise exception 'اكتب رقم حساب المحل' using errcode = '22023';
  end if;

  v_existing := public.purchase_vendor_by_bank(p_bank_number);
  if v_existing is not null then
    return v_existing || jsonb_build_object('existing', true);
  end if;

  select b.name into v_bank_name from lookups.banks b where b.id = p_bank_id;

  insert into public.vendors (vendor_name, phone_number, bank_id, bank_name, bank_number,
                              bank_holder_name, bank_account_approved, is_shop)
  values (btrim(p_name), nullif(btrim(p_phone), ''), p_bank_id, v_bank_name, btrim(p_bank_number),
          nullif(btrim(p_bank_holder), ''), false, true)
  returning * into v_row;

  return public._purchase_vendor_json(v_row) || jsonb_build_object('existing', false);
end;
$$;

/** The phase of the project's latest expense (the form's default). */
create or replace function public.purchase_default_phase(p_project_id uuid)
returns text
language sql
stable security definer
set search_path to ''
as $$
  select coalesce((
    select e.phase::text from public.project_expenses e
     where e.project_id = p_project_id and e.deleted_at is null
     order by e.created_at desc limit 1), 'construction')
   where public.sec_is_company();
$$;

create or replace function public.purchase_submit(
  p_project_id uuid, p_vendor_id uuid, p_total numeric, p_phase text,
  p_note text, p_files text[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.can_i('create_project_purchases', p_project_id) then
    raise exception 'ليس لديك صلاحية المشتريات في هذا المشروع' using errcode = '42501';
  end if;
  if coalesce(p_total, 0) <= 0 then
    raise exception 'اكتب إجمالي الفاتورة' using errcode = '22023';
  end if;
  if coalesce(array_length(p_files, 1), 0) = 0 then
    raise exception 'صوّر الفاتورة أولاً' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_files) f
              where split_part(f, '/', 1) <> p_project_id::text
                 or split_part(f, '/', 2) <> auth.uid()::text) then
    raise exception 'ملف غير صالح' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vendors v where v.id = p_vendor_id and v.merged_into_id is null) then
    raise exception 'المحل غير موجود' using errcode = 'P0002';
  end if;

  insert into public.purchase_requests (project_id, vendor_id, total, phase, note, files, created_by)
  values (p_project_id, p_vendor_id, round(p_total, 3), p_phase::public.phase_type,
          nullif(btrim(p_note), ''), p_files, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public._purchase_json(r public.purchase_requests)
returns jsonb
language sql
stable
set search_path to ''
as $$
  select jsonb_build_object(
    'id', r.id, 'project_id', r.project_id,
    'project_name', (select p.name from public.projects p where p.id = r.project_id),
    'total', r.total, 'phase', r.phase, 'note', r.note, 'files', to_jsonb(r.files),
    'status', r.status, 'reject_reason', r.reject_reason, 'expense_id', r.expense_id,
    'created_at', r.created_at, 'reviewed_at', r.reviewed_at,
    'created_by', r.created_by,
    'created_by_name', (select trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, ''))
                          from public.users u where u.id = r.created_by),
    'reviewed_by_name', (select trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, ''))
                           from public.users u where u.id = r.reviewed_by),
    'vendor', (select public._purchase_vendor_json(v) from public.vendors v where v.id = r.vendor_id));
$$;

/** The project's requests, newest first (engineer app). */
create or replace function public.project_purchases(p_project_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select case
    when not (public.can_i('create_project_purchases', p_project_id)
              or public.can_i('view_project_finance', p_project_id)) then '[]'::jsonb
    else coalesce((select jsonb_agg(public._purchase_json(r) order by r.created_at desc)
                     from public.purchase_requests r
                    where r.project_id = p_project_id), '[]'::jsonb) end;
$$;

-- 6. Finance side ----------------------------------------------------------
create or replace function public.purchase_requests_finance(p_status text default null)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce((
    select jsonb_agg(public._purchase_json(r) order by r.created_at desc)
      from public.purchase_requests r
     where (p_status is null or r.status = p_status)
       and public.can_i('view_project_finance', r.project_id)), '[]'::jsonb);
$$;

create or replace function public._purchase_for_finance(p_id uuid)
returns public.purchase_requests
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.purchase_requests;
begin
  select * into v_row from public.purchase_requests where id = p_id for update;
  if not found then
    raise exception 'الطلب غير موجود' using errcode = 'P0002';
  end if;
  if auth.uid() is null or not public.can_i('view_project_finance', v_row.project_id) then
    raise exception 'ليس لديك صلاحية مالية هذا المشروع' using errcode = '42501';
  end if;
  return v_row;
end;
$$;

create or replace function public.purchase_set_phase(p_id uuid, p_phase text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.purchase_requests := public._purchase_for_finance(p_id);
begin
  if v_row.status <> 'pending' then
    raise exception 'تمت مراجعة هذا الطلب' using errcode = '22023';
  end if;
  update public.purchase_requests set phase = p_phase::public.phase_type where id = p_id;
end;
$$;

/** After the desktop created the project expense (addExpense): link it. */
create or replace function public.purchase_approve(p_id uuid, p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.purchase_requests := public._purchase_for_finance(p_id);
begin
  if v_row.status <> 'pending' then
    raise exception 'تمت مراجعة هذا الطلب' using errcode = '22023';
  end if;
  if not exists (select 1 from public.project_expenses e
                  where e.id = p_expense_id and e.project_id = v_row.project_id) then
    raise exception 'المصروف غير موجود في هذا المشروع' using errcode = 'P0002';
  end if;

  update public.purchase_requests
     set status = 'approved', expense_id = p_expense_id, reject_reason = null,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id;

  begin
    perform notify.emit('purchase.reviewed', jsonb_build_object('type', 'user', 'id', v_row.created_by),
      jsonb_build_object(
        'actor', auth.uid(), 'entity_type', 'purchase', 'entity_id', p_id, 'project_id', v_row.project_id,
        'dedup_suffix', p_id::text,
        'payload', jsonb_build_object(
          'title', 'وافقت المالية على طلب الشراء',
          'text', concat_ws(' · ', (select v.vendor_name from public.vendors v where v.id = v_row.vendor_id),
                            to_char(v_row.total, 'FM999G999G990D###') || ' د.ل'))));
  exception when others then
    null; -- a notification never stops the approval
  end;
end;
$$;

create or replace function public.purchase_reject(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.purchase_requests := public._purchase_for_finance(p_id);
begin
  if v_row.status <> 'pending' then
    raise exception 'تمت مراجعة هذا الطلب' using errcode = '22023';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'اكتب سبب الرفض' using errcode = '22023';
  end if;

  update public.purchase_requests
     set status = 'rejected', reject_reason = btrim(p_reason),
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id;

  begin
    perform notify.emit('purchase.reviewed', jsonb_build_object('type', 'user', 'id', v_row.created_by),
      jsonb_build_object(
        'actor', auth.uid(), 'entity_type', 'purchase', 'entity_id', p_id, 'project_id', v_row.project_id,
        'dedup_suffix', p_id::text,
        'payload', jsonb_build_object(
          'title', 'رفضت المالية طلب الشراء',
          'text', btrim(p_reason))));
  exception when others then
    null;
  end;
end;
$$;

-- 7. Notification: the engineer hears back -----------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('purchase.reviewed', 'مراجعة طلب شراء', 'finance', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   '{{payload.title}}', '{{payload.text}}', 'purchase', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

delete from notify.deep_links where app_id = 'company_rn' and entity_type = 'purchase';
insert into notify.deep_links (entity_type, app_id, party_type, path_template, list_path) values
  ('purchase', 'company_rn', 'company', '/(root)/(company)/(tabs)/projects/{{project_id}}/purchases',
   '/(root)/(company)/(tabs)/projects');

-- 8. Grants ------------------------------------------------------------------
revoke all on function public._norm_bank(text) from public, anon;
revoke all on function public._purchase_vendor_json(public.vendors) from public, anon, authenticated;
revoke all on function public._purchase_json(public.purchase_requests) from public, anon, authenticated;
revoke all on function public._purchase_for_finance(uuid) from public, anon, authenticated;
revoke all on function public.purchase_banks() from public, anon;
revoke all on function public.purchase_vendors(text) from public, anon;
revoke all on function public.purchase_vendor_by_bank(text) from public, anon;
revoke all on function public.purchase_add_vendor(text, uuid, text, text, text) from public, anon;
revoke all on function public.purchase_default_phase(uuid) from public, anon;
revoke all on function public.purchase_submit(uuid, uuid, numeric, text, text, text[]) from public, anon;
revoke all on function public.project_purchases(uuid) from public, anon;
revoke all on function public.purchase_requests_finance(text) from public, anon;
revoke all on function public.purchase_set_phase(uuid, text) from public, anon;
revoke all on function public.purchase_approve(uuid, uuid) from public, anon;
revoke all on function public.purchase_reject(uuid, text) from public, anon;
grant execute on function public._norm_bank(text) to authenticated;
grant execute on function public.purchase_banks() to authenticated;
grant execute on function public.purchase_vendors(text) to authenticated;
grant execute on function public.purchase_vendor_by_bank(text) to authenticated;
grant execute on function public.purchase_add_vendor(text, uuid, text, text, text) to authenticated;
grant execute on function public.purchase_default_phase(uuid) to authenticated;
grant execute on function public.purchase_submit(uuid, uuid, numeric, text, text, text[]) to authenticated;
grant execute on function public.project_purchases(uuid) to authenticated;
grant execute on function public.purchase_requests_finance(text) to authenticated;
grant execute on function public.purchase_set_phase(uuid, text) to authenticated;
grant execute on function public.purchase_approve(uuid, uuid) to authenticated;
grant execute on function public.purchase_reject(uuid, text) to authenticated;

notify pgrst, 'reload schema';

commit;

-- Check: every column true; duplicate_bank_numbers lists shops sharing a
-- number (finance merges them; then run this file again for the index).
select to_regclass('public.purchase_requests') is not null                        as requests_table,
       exists (select 1 from storage.buckets where id = 'purchase-invoices')       as invoices_bucket,
       exists (select 1 from public.permission_catalog
                where name = 'create_project_purchases' and is_active)             as permission,
       to_regclass('public.vendors_bank_number_once') is not null                  as bank_number_once,
       (select string_agg(n || ': ' || names, ' | ') from (
          select public._norm_bank(bank_number) n, string_agg(vendor_name, '، ') names
            from public.vendors
           where merged_into_id is null and public._norm_bank(bank_number) is not null
           group by 1 having count(*) > 1) d)                                      as duplicate_bank_numbers;
