-- =====================================================================
-- Client app — per-client switches (run after 20261209100000 and 110000)
-- =====================================================================
--   clients.show_deposits      (default true)  off → the client sees no
--                                               deposits figure
--   clients.allow_own_payment  (default false) on  → the client may add a
--                                               payment of his own
--                                               ("إضافة دفعة")
-- With expense_visibility 'hidden' and show_deposits off the client sees
-- the net balance only. The server removes what is hidden; the app only
-- follows.
-- client_home() also returns each project's status (active / paused /
-- completed): a paused project tells the client to pay to resume work.
-- =====================================================================

alter table public.clients add column if not exists show_deposits boolean not null default true;
alter table public.clients add column if not exists allow_own_payment boolean not null default false;

-- ---------------------------------------------------------------------
-- Desktop: all of a client's app switches in one call
-- ---------------------------------------------------------------------
create or replace function public.set_client_app_settings(
  p_client_id          uuid,
  p_expense_visibility text,
  p_show_deposits      boolean,
  p_allow_own_payment  boolean
)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public.can_i('manage_clients', null) then
    raise exception 'ليست لديك صلاحية إدارة الزبائن';
  end if;
  if p_expense_visibility not in ('hidden', 'total', 'breakdown') then
    raise exception 'قيمة غير صحيحة';
  end if;
  update public.clients
     set expense_visibility = p_expense_visibility,
         show_deposits      = coalesce(p_show_deposits, true),
         allow_own_payment  = coalesce(p_allow_own_payment, false)
   where id = p_client_id;
end;
$$;
grant execute on function public.set_client_app_settings(uuid, text, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- client_home(): + show_deposits / allow_own_payment, deposits removed
-- when off
-- ---------------------------------------------------------------------
create or replace function public.client_home()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with me as (
    select c.id, c.first_name, c.last_name, c.phone_number,
           c.expense_visibility as vis, c.show_deposits as dep, c.allow_own_payment as own
      from public.clients c
     where c.user_id = auth.uid()
     limit 1
  )
  select case when not exists (select 1 from me) then null else
    jsonb_build_object(
      'client', (select jsonb_build_object('first_name', first_name, 'last_name', last_name,
                                           'phone', phone_number, 'expense_visibility', vis,
                                           'show_deposits', dep, 'allow_own_payment', own) from me),
      'projects', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p.id,
                 'name', p.name,
                 'status', p.status::text,
                 'snapshot', (
                   select jsonb_build_object(
                            'published_at', s.published_at,
                            'net', s.net,
                            'deposits', case when me.dep then s.deposits else null end,
                            'expenses', case when me.vis = 'hidden' then null else s.expenses end,
                            'breakdown', case when me.vis = 'breakdown' then s.breakdown else null end)
                     from public.client_snapshots s
                    where s.project_id = p.id
                    order by s.published_at desc
                    limit 1)
               ) order by p.created_at desc)
          from public.projects p, me
         where p.client_id = me.id
           and p.status::text <> 'cancelled'
      ), '[]'::jsonb)
    )
  end
  from (select 1) x;
$$;
grant execute on function public.client_home() to authenticated;

-- ---------------------------------------------------------------------
-- client_submit_receipt(): a payment of his own only when allowed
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

  if not exists (select 1 from public.clients c where c.id = v_client and c.allow_own_payment) then
    raise exception 'إضافة الدفعات غير متاحة لحسابك';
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
-- Client opened the payments page: every new request of his counts as
-- seen (finance sees "شافه" with the time). No button press needed.
-- ---------------------------------------------------------------------
create or replace function public.client_payments_mark_seen()
returns int
language sql
security definer
set search_path to ''
as $$
  with upd as (
    update public.client_payments
       set status = 'seen', seen_at = now()
     where client_id = public._my_client_id()
       and status = 'sent'
    returning 1
  )
  select count(*)::int from upd;
$$;
grant execute on function public.client_payments_mark_seen() to authenticated;

-- ---------------------------------------------------------------------
-- Check: expect true, true, true
-- ---------------------------------------------------------------------
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'clients' and column_name = 'show_deposits') as show_deposits,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'clients' and column_name = 'allow_own_payment') as allow_own_payment,
  position('allow_own_payment' in pg_get_functiondef('public.client_home()'::regprocedure)) > 0 as client_home_updated;
