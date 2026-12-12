-- =====================================================================
-- Client app — finance reviews payments (desktop, "تطبيق الزبائن" → الدفعات)
-- Run after 20261209130000. Safe to run again.
-- =====================================================================
-- * List: every request / client payment on projects where the user has
--   view_project_finance, receipts included.
-- * Confirm: finance records the income (project_incomes, the usual
--   desktop path) and the payment is linked to it → 'received'.
--   The client is notified.
-- * Reject a receipt with a reason → 'rejected'. The client is notified
--   and can upload again.
-- * Cancel a request sent by mistake → 'cancelled' (gone from the app).
-- Client-facing texts are in Modern Standard Arabic.
-- =====================================================================

alter table public.client_payments
  add column if not exists income_id uuid,
  add column if not exists handed_by text;   -- cash: who handed the money over

-- ---------------------------------------------------------------------
-- Notifications to the client
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('client.payment_received', 'تم استلام الدفعة', 'client', 'alert', 'normal', array['client'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'تم استلام دفعتك: {{payload.amount | money}} د.ل',
   '{{payload.text}}', 'project', true, true),
  ('client.payment_rejected', 'رفض إيصال الدفع', 'client', 'alert', 'high', array['client'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'لم يتم قبول إيصال الدفع: {{payload.amount | money}} د.ل',
   '{{payload.text}}', 'project', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- ---------------------------------------------------------------------
-- The list for finance
-- ---------------------------------------------------------------------
create or replace function public.client_payments_finance_list()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(x.j order by x.sort_key desc), '[]'::jsonb)
    from (
      select coalesce(cp.submitted_at, cp.created_at) as sort_key,
             jsonb_build_object(
               'id', cp.id,
               'project_id', cp.project_id,
               'project_name', p.name,
               'client_id', cp.client_id,
               'client_name', trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')),
               'kind', cp.kind,
               'amount', cp.amount,
               'currency', cp.currency,
               'method', cp.method,
               'due_date', cp.due_date,
               'message', cp.message,
               'status', cp.status,
               'receipt_paths', coalesce(to_jsonb(cp.receipt_paths), '[]'::jsonb),
               'client_note', cp.client_note,
               'reject_reason', cp.reject_reason,
               'income_id', cp.income_id,
               'handed_by', cp.handed_by,
               'created_at', cp.created_at,
               'seen_at', cp.seen_at,
               'submitted_at', cp.submitted_at,
               'decided_at', cp.decided_at,
               'decided_by_name', (select trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, ''))
                                     from public.users u where u.id = cp.decided_by)
             ) as j
        from public.client_payments cp
        join public.projects p on p.id = cp.project_id
        left join public.clients c on c.id = cp.client_id
       where public.can_i('view_project_finance', cp.project_id)
         and (cp.status not in ('received', 'cancelled')
              or coalesce(cp.decided_at, cp.created_at) > now() - interval '90 days')
    ) x;
$$;
grant execute on function public.client_payments_finance_list() to authenticated;

-- ---------------------------------------------------------------------
-- Confirm: linked to the income finance has just recorded.
-- p_handed_by: for cash, the name of whoever handed the money over.
-- ---------------------------------------------------------------------
drop function if exists public.client_payment_confirm(uuid, uuid);
create or replace function public.client_payment_confirm(p_payment_id uuid, p_income_id uuid, p_handed_by text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me  uuid := auth.uid();
  cp    public.client_payments%rowtype;
  v_inc record;
  v_user uuid;
  v_name text;
begin
  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة';
  end if;
  if v_me is null or not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
  end if;
  if cp.status not in ('sent', 'seen', 'submitted') then
    raise exception 'لا يمكن تأكيد هذه الدفعة (حالتها: %)', cp.status;
  end if;

  select i.id, i.project_id into v_inc from public.project_incomes i where i.id = p_income_id;
  if v_inc.id is null then
    raise exception 'الإيداع غير موجود';
  end if;
  if v_inc.project_id <> cp.project_id then
    raise exception 'الإيداع لا يخص المشروع نفسه';
  end if;
  if exists (select 1 from public.client_payments x where x.income_id = p_income_id and x.id <> cp.id) then
    raise exception 'هذا الإيداع مرتبط بدفعة أخرى';
  end if;

  update public.client_payments
     set status     = 'received',
         income_id  = p_income_id,
         handed_by  = nullif(trim(p_handed_by), ''),
         decided_at = now(),
         decided_by = v_me,
         reject_reason = null
   where id = cp.id;

  select c.user_id into v_user from public.clients c where c.id = cp.client_id;
  select p.name into v_name from public.projects p where p.id = cp.project_id;
  if v_user is not null then
    perform notify.emit('client.payment_received', jsonb_build_object('type', 'user', 'id', v_user),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'project', 'entity_id', cp.project_id, 'project_id', cp.project_id,
        'dedup_suffix', cp.id::text,
        'payload', jsonb_build_object('amount', cp.amount, 'text', coalesce(v_name, ''))));
  end if;
end;
$$;
grant execute on function public.client_payment_confirm(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Reject a receipt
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
  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة';
  end if;
  if v_me is null or not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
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
grant execute on function public.client_payment_reject(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Cancel a request (sent by mistake). Not once received.
-- ---------------------------------------------------------------------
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
  select * into cp from public.client_payments where id = p_payment_id for update;
  if cp.id is null then
    raise exception 'الدفعة غير موجودة';
  end if;
  if v_me is null or not public.can_i('view_project_finance', cp.project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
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
grant execute on function public.client_payment_cancel(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Check: expect true, true, true, true, true
-- ---------------------------------------------------------------------
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'client_payments' and column_name = 'income_id') as income_col,
  (select count(*) = 2 from notify.event_types
    where key in ('client.payment_received', 'client.payment_rejected')) as events,
  to_regprocedure('public.client_payments_finance_list()') is not null as list_fn,
  to_regprocedure('public.client_payment_confirm(uuid,uuid,text)') is not null as confirm_fn,
  to_regprocedure('public.client_payment_reject(uuid,text)') is not null as reject_fn;
