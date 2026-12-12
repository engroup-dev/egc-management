-- =====================================================================
-- Client app — the finance page "تطبيق الزبائن" (desktop)
-- Run after 20261209100000 / 110000 / 120000. Safe to run again.
-- =====================================================================
-- One row per project that has a client:
--   client, cash and bank balance (LYD), last publish, open requests,
--   the latest request and its state (أُرسل / شافه / ...).
-- Finance fills cash and/or bank amounts on many rows and sends them in
-- one go (a cash amount and a bank amount on one row = two requests),
-- and publishes the numbers of many projects in one go.
-- Messages come from templates; the desktop fills {اسم الزبون},
-- {المشروع}, {المبلغ}, {طريقة الدفع}, {آخر موعد} per row before sending.
-- Every row and action is limited to projects where the user has
-- view_project_finance.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Message templates
-- ---------------------------------------------------------------------
create table if not exists public.client_payment_templates (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  body        text not null,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.client_payment_templates enable row level security;
revoke all on public.client_payment_templates from anon, authenticated;

insert into public.client_payment_templates (name, body)
select 'طلب دفعة',
       'السيد/ة {اسم الزبون}، نرجو التكرم بسداد دفعة بقيمة {المبلغ} د.ل لمشروع {المشروع} {طريقة الدفع}، وذلك قبل {آخر موعد}. مع خالص الشكر.'
 where not exists (select 1 from public.client_payment_templates);

create or replace function public.client_payment_templates_list()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case when not public.sec_is_company() then '[]'::jsonb else
    coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'body', t.body)
                               order by t.created_at)
                from public.client_payment_templates t), '[]'::jsonb)
  end;
$$;
grant execute on function public.client_payment_templates_list() to authenticated;

create or replace function public.client_payment_template_save(p_id uuid, p_name text, p_body text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if not public.sec_is_company() then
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
grant execute on function public.client_payment_template_save(uuid, text, text) to authenticated;

create or replace function public.client_payment_template_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public.sec_is_company() then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  delete from public.client_payment_templates where id = p_id;
end;
$$;
grant execute on function public.client_payment_template_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 2. The page's rows
-- ---------------------------------------------------------------------
create or replace function public.client_app_rows()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(r order by r->>'client_name', r->>'project_name'), '[]'::jsonb)
    from (
      select jsonb_build_object(
               'project_id', p.id,
               'project_name', p.name,
               'project_serial', p.serial_number,
               'project_status', p.status::text,
               'client_id', c.id,
               'client_name', trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')),
               'client_phone', c.phone_number,
               'has_login', c.user_id is not null,
               'cash', (select sum(a.balance) from public.accounts a
                         where a.owner_type::text = 'project' and a.owner_id = p.id
                           and a.type::text = 'cash' and a.currency::text = 'LYD'),
               'bank', (select sum(a.balance) from public.accounts a
                         where a.owner_type::text = 'project' and a.owner_id = p.id
                           and a.type::text = 'bank' and a.currency::text = 'LYD'),
               'last_published', (select max(s.published_at) from public.client_snapshots s
                                   where s.project_id = p.id),
               'open_requests', (select count(*) from public.client_payments cp
                                  where cp.project_id = p.id
                                    and cp.status in ('sent', 'seen', 'submitted', 'rejected')),
               'latest_request', (select jsonb_build_object(
                                           'amount', cp.amount, 'method', cp.method, 'status', cp.status,
                                           'created_at', cp.created_at, 'seen_at', cp.seen_at)
                                    from public.client_payments cp
                                   where cp.project_id = p.id and cp.status <> 'cancelled'
                                   order by cp.created_at desc
                                   limit 1)
             ) as r
        from public.projects p
        join public.clients c on c.id = p.client_id
       where p.status::text <> 'cancelled'
         and public.can_i('view_project_finance', p.id)
    ) x;
$$;
grant execute on function public.client_app_rows() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Send many requests at once.
--    p_items: [{project_id, amount, method ('cash'|'bank'), due_date, message}]
--    All or nothing: one bad row and nothing is sent.
--    ONE notification per client: a client with several requests (several
--    projects, or cash + bank) gets "لديك N طلبات دفع" once and finds them
--    all in the payments tab. A client with one request gets the usual one.
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('client.payment_requests', 'طلبات دفع', 'client', 'alert', 'high', array['client'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'لديك {{payload.count}} طلبات دفع بإجمالي {{payload.amount | money}} د.ل',
   '{{payload.text}}', 'project', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- Checks + insert, no notification. Internal: not callable from the apps.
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
  if v_me is null or not public.can_i('view_project_finance', p_project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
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
revoke all on function public._client_payment_request_insert(uuid, numeric, text, date, text) from public, anon, authenticated;

-- The single request (from 20261209110000), now on top of the helper.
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
  r record;
begin
  select * into r from public._client_payment_request_insert(p_project_id, p_amount, p_method, p_due_date, p_message);
  if r.o_user is not null then
    perform notify.emit('client.payment_requested', jsonb_build_object('type', 'user', 'id', r.o_user),
      jsonb_build_object(
        'actor', auth.uid(), 'entity_type', 'project', 'entity_id', p_project_id, 'project_id', p_project_id,
        'dedup_suffix', r.o_id::text,
        'payload', jsonb_build_object('amount', p_amount, 'text', coalesce(r.o_project_name, ''))));
  end if;
  return r.o_id;
end;
$$;
grant execute on function public.create_client_payment_request(uuid, numeric, text, date, text) to authenticated;

create or replace function public.create_client_payment_requests(p_items jsonb)
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  it    jsonb;
  r     record;
  g     record;
  n     int := 0;
  v_me  uuid := auth.uid();
  v_sent jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return 0;
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    select * into r from public._client_payment_request_insert(
      (it->>'project_id')::uuid,
      (it->>'amount')::numeric,
      it->>'method',
      nullif(it->>'due_date', '')::date,
      it->>'message');
    if r.o_user is not null then
      v_sent := v_sent || jsonb_build_object(
        'user_id', r.o_user, 'request_id', r.o_id, 'project_id', it->>'project_id',
        'project_name', r.o_project_name, 'amount', (it->>'amount')::numeric);
    end if;
    n := n + 1;
  end loop;

  -- One notification per client.
  for g in
    select s.user_id,
           count(*)                                         as cnt,
           sum(s.amount)                                    as total,
           string_agg(distinct coalesce(s.project_name, ''), '، ') as names,
           (array_agg(s.project_id order by s.project_id))[1] as first_project,
           (array_agg(s.request_id order by s.request_id))[1] as first_request
      from jsonb_to_recordset(v_sent)
             as s(user_id uuid, request_id uuid, project_id uuid, project_name text, amount numeric)
     group by s.user_id
  loop
    if g.cnt = 1 then
      perform notify.emit('client.payment_requested', jsonb_build_object('type', 'user', 'id', g.user_id),
        jsonb_build_object(
          'actor', v_me, 'entity_type', 'project', 'entity_id', g.first_project, 'project_id', g.first_project,
          'dedup_suffix', g.first_request::text,
          'payload', jsonb_build_object('amount', g.total, 'text', g.names)));
    else
      perform notify.emit('client.payment_requests', jsonb_build_object('type', 'user', 'id', g.user_id),
        jsonb_build_object(
          'actor', v_me, 'entity_type', 'project', 'entity_id', g.first_project, 'project_id', g.first_project,
          'dedup_suffix', g.first_request::text,
          'payload', jsonb_build_object('count', g.cnt, 'amount', g.total, 'text', g.names)));
    end if;
  end loop;

  return n;
end;
$$;
grant execute on function public.create_client_payment_requests(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Publish many projects at once. A project that cannot be published
--    (no LYD balance, no permission) is skipped and named back.
-- ---------------------------------------------------------------------
create or replace function public.publish_client_snapshots(p_project_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id      uuid;
  v_done    int := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if p_project_ids is null then
    return jsonb_build_object('published', 0, 'skipped', v_skipped);
  end if;
  foreach v_id in array p_project_ids loop
    begin
      perform public.publish_client_snapshot(v_id);
      v_done := v_done + 1;
    exception when others then
      v_skipped := v_skipped || jsonb_build_object(
        'project', (select p.name from public.projects p where p.id = v_id),
        'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('published', v_done, 'skipped', v_skipped);
end;
$$;
grant execute on function public.publish_client_snapshots(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- Check: expect true, true, true, true, true
-- ---------------------------------------------------------------------
select
  exists (select 1 from notify.event_types where key = 'client.payment_requests') as one_notify_event,
  to_regclass('public.client_payment_templates') is not null as templates_table,
  to_regprocedure('public.client_app_rows()') is not null as rows_fn,
  to_regprocedure('public.create_client_payment_requests(jsonb)') is not null as bulk_requests,
  to_regprocedure('public.publish_client_snapshots(uuid[])') is not null as bulk_publish;
