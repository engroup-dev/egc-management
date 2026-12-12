-- =====================================================================
-- Client app — phase 1: the home page numbers, published by finance.
-- =====================================================================
-- The client never reads the live finance tables. Finance presses
-- "تحديث بيانات الزبون" on the desktop, which copies the project's
-- current LYD numbers into client_snapshots; the client app reads only
-- the latest copy, through client_home().
--
--   deposits = project_balances.total_transactions
--   expenses = total_expense + total_percentage   (company share merged in)
--   net      = balance
--   breakdown: share of each expense type in %, from project_expenses
--              (material, labor) and project_maps (maps). Only
--              percentages, so the company share cannot be worked out.
--
-- clients.expense_visibility (per client, all their projects):
--   hidden    → net + deposits only
--   total     → + expenses
--   breakdown → + expenses + breakdown
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The per-client setting
-- ---------------------------------------------------------------------
alter table public.clients
  add column if not exists expense_visibility text not null default 'total';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_expense_visibility_check') then
    alter table public.clients
      add constraint clients_expense_visibility_check
      check (expense_visibility in ('hidden', 'total', 'breakdown'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Published copies. Old ones are kept as history.
--    RLS on with no policy: reachable only through the functions below.
-- ---------------------------------------------------------------------
create table if not exists public.client_snapshots (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  currency      text not null default 'LYD',
  deposits      numeric not null default 0,
  expenses      numeric not null default 0,
  net           numeric not null default 0,
  breakdown     jsonb not null default '[]'::jsonb,
  published_at  timestamptz not null default now(),
  published_by  uuid
);

create index if not exists client_snapshots_project_idx
  on public.client_snapshots (project_id, published_at desc);

alter table public.client_snapshots enable row level security;
revoke all on public.client_snapshots from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Notification to the client
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('client.data_updated', 'تحديث بيانات المشروع', 'client', 'alert', 'normal', array['client'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'تم تحديث بيانات مشروعك',
   '{{payload.text}}', 'project', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- ---------------------------------------------------------------------
-- 4. Finance: publish the current numbers of one project
-- ---------------------------------------------------------------------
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
  if not public.can_i('view_project_finance', p_project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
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

grant execute on function public.publish_client_snapshot(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Desktop: when was this project last published?
-- ---------------------------------------------------------------------
create or replace function public.client_snapshot_last(p_project_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path to ''
as $$
  select max(s.published_at)
    from public.client_snapshots s
   where s.project_id = p_project_id
     and public.can_i('view_project_finance', p_project_id);
$$;

grant execute on function public.client_snapshot_last(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Desktop: the per-client expenses setting
-- ---------------------------------------------------------------------
create or replace function public.set_client_expense_visibility(p_client_id uuid, p_value text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public.can_i('manage_clients', null) then
    raise exception 'ليست لديك صلاحية إدارة الزبائن';
  end if;
  if p_value not in ('hidden', 'total', 'breakdown') then
    raise exception 'قيمة غير صحيحة';
  end if;
  update public.clients set expense_visibility = p_value where id = p_client_id;
end;
$$;

grant execute on function public.set_client_expense_visibility(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Client app: everything the home page needs, for the signed-in client
-- ---------------------------------------------------------------------
create or replace function public.client_home()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with me as (
    select c.id, c.first_name, c.last_name, c.phone_number, c.expense_visibility as vis
      from public.clients c
     where c.user_id = auth.uid()
     limit 1
  )
  select case when not exists (select 1 from me) then null else
    jsonb_build_object(
      'client', (select jsonb_build_object('first_name', first_name, 'last_name', last_name,
                                           'phone', phone_number, 'expense_visibility', vis) from me),
      'projects', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p.id,
                 'name', p.name,
                 'snapshot', (
                   select jsonb_build_object(
                            'published_at', s.published_at,
                            'net', s.net,
                            'deposits', s.deposits,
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
-- Check: expect true, true, true, true
-- ---------------------------------------------------------------------
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'clients' and column_name = 'expense_visibility') as visibility_column,
  to_regclass('public.client_snapshots') is not null as snapshots_table,
  exists (select 1 from notify.event_types where key = 'client.data_updated') as event_type,
  to_regprocedure('public.client_home()') is not null as client_home;
