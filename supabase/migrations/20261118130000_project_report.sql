-- =====================================================================
-- Project report — one call returns everything the PDF needs
-- =====================================================================
-- The mobile app's "تقارير المشروع": pick a period (day, week, month,
-- 3/6 months, a year, since the start) and an edition (internal or for
-- the client); the app turns this JSON into a PDF.
--
-- Who: a new project-scoped permission, generate_project_reports. Admins
-- have it by default (role grant, all projects); engineers per project,
-- switched on from the desktop's mobile-permissions tab.
--
-- What each part means:
--   * finance   — deposits (project_incomes) and expenses in the
--                 period, by expense_date / income_date, LYD only. The
--                 company percentage is INSIDE the expense total for
--                 everyone; it is shown as its own figure to admins only.
--                 Needs view_project_finance.
--   * tasks     — leaf tasks (the ones with no live subtasks, the same
--                 set as the project page's progress). "Completed" is
--                 within the period (completed_at); in progress / should
--                 have started / overdue are the state TODAY. Progress
--                 is done ÷ all, as of now.
--   * agreements, contractors, spend ratio — internal edition only, and
--                 only with an agreements permission.
--
-- Live columns checked 2026-11-18 (diagnose_report_schema.sql).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

-- 1. The permission -----------------------------------------------------
insert into public.permission_catalog (name, area, description, is_project_scoped, is_active)
select 'generate_project_reports', 'Project', 'إصدار تقارير المشروع (PDF) من التطبيق', true, true
 where not exists (select 1 from public.permission_catalog where name = 'generate_project_reports');

update public.permission_catalog
   set is_active = true, is_project_scoped = true, area = 'Project'
 where name = 'generate_project_reports';

-- Admins (and the company's managers) have it by default, on every
-- project, through their role. Engineers get it per project from the
-- desktop's "صلاحيات تطبيق الهاتف" tab; a per-person switch there can
-- still turn it off for one admin on one project.
insert into public.role_permission_grants (role_id, permission_id, allowed, scope)
select r.id, p.id, true, 'all_projects'
  from public.roles r
  cross join public.permission_catalog p
 where p.name = 'generate_project_reports'
   and (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
        or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%مدير عام%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%إدارة%')
   and not exists (select 1 from public.role_permission_grants g
                    where g.role_id = r.id and g.permission_id = p.id);

update public.role_permission_grants g
   set allowed = true, scope = 'all_projects'
  from public.roles r, public.permission_catalog p
 where g.role_id = r.id and g.permission_id = p.id
   and p.name = 'generate_project_reports'
   and (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
        or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%مدير عام%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%إدارة%');

-- 2. Is the caller an admin/manager (role name or code)? ----------------
create or replace function public._report_is_admin()
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select exists (
    select 1
      from public.users u
      join public.roles r on r.id = u.role_id
     where u.id = auth.uid()
       and (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
            or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%'));
$$;

-- 3. The report ---------------------------------------------------------
create or replace function public.project_report(
  p_project_id uuid,
  p_from date,
  p_to date,
  p_client boolean default false)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  v_me       uuid := auth.uid();
  v_today    date := (now() at time zone 'Africa/Tripoli')::date;
  v_admin    boolean;
  v_finance  boolean;
  v_deals    boolean;
  v_rate     numeric;
  v_result   jsonb;
begin
  if v_me is null or not public.sec_is_company() then
    raise exception 'هذا الإجراء متاح لموظفي الشركة فقط' using errcode = '42501';
  end if;
  if not public.can_i('generate_project_reports', p_project_id) then
    raise exception 'ليس لديك صلاحية إصدار تقارير هذا المشروع' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'المدة غير صحيحة' using errcode = '22023';
  end if;

  v_admin   := public._report_is_admin();
  v_finance := public.can_i('view_project_finance', p_project_id);
  v_deals   := not coalesce(p_client, false)
               and (public.can_i('view_all_project_agreements', p_project_id)
                    or public.can_i('view_project_agreements', p_project_id));

  -- the project's default percentage rate (LYD)
  select pp.percentage / 100.0 into v_rate
    from public.project_percentage pp
   where pp.project_id = p_project_id and pp.currency::text = 'LYD'
   limit 1;
  v_rate := coalesce(v_rate, 0);

  with
  leaf as (
    select k.id, k.title, k.start_date::date as start_day, k.due_date::date as due_day,
           k.completed_at, s.category::text as category
      from tasks.tasks k
      join tasks.statuses s on s.id = k.status_id
     where k.project_id = p_project_id
       and not k.is_archived
       and not k.is_template
       and not exists (select 1 from tasks.tasks c where c.parent_task_id = k.id and not c.is_archived)
  ),
  exp as (
    select e.id, e.expense_date, e.description, e.expense_type::text as kind, e.phase::text as phase,
           e.total_amount, e.amount_paid,
           -- a changed rate for this one expense wins over the project's
           e.total_amount * coalesce(
             case when e.is_percentage then (
               select (to_jsonb(l) ->> 'percentage')::numeric / 100.0
                 from public.project_percentage_logs l
                where (to_jsonb(l) ->> 'expense_id')::uuid = e.id
                order by to_jsonb(l) ->> 'created_at' desc
                limit 1) end,
             v_rate) as pct
      from public.project_expenses e
     where e.project_id = p_project_id
       and e.deleted_at is null
       and e.currency::text = 'LYD'
       and e.expense_date between p_from and p_to
  ),
  deals as (
    select a.id, a.title, a.contractor_id,
           contracts._person_name(c.first_name, c.last_name) as contractor_name,
           a.total,
           a.opening_paid + coalesce((select sum(p.amount) from contracts.payments p
                                       where p.agreement_id = a.id and p.status = 'approved'), 0) as paid,
           coalesce((select sum(p.amount) from contracts.payments p
                      where p.agreement_id = a.id and p.status = 'approved'
                        and (p.approved_at at time zone 'Africa/Tripoli')::date between p_from and p_to), 0) as paid_in_period
      from contracts.agreements a
      join public.contractors c on c.id = a.contractor_id
     where a.project_id = p_project_id
  )
  select jsonb_build_object(
    'project', (select jsonb_build_object(
                  'name', p.name, 'code', p.code, 'address', p.address,
                  'start_date', p.start_date, 'due_date', p.estimated_due_date)
                  from public.projects p where p.id = p_project_id),
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'today', v_today,
    'generated_at', now(),
    'generated_by', (select nullif(btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '')
                       from public.users u where u.id = v_me),
    'edition', case when coalesce(p_client, false) then 'client' else 'internal' end,
    'show_percentage', v_admin and not coalesce(p_client, false),

    'finance', case when v_finance then jsonb_build_object(
        'income', coalesce((select sum(i.amount) from public.project_incomes i
                             where i.project_id = p_project_id and i.currency::text = 'LYD'
                               and i.income_date between p_from and p_to), 0),
        'refunds', coalesce((select sum(r.amount) from public.project_refund r
                              where r.project_id = p_project_id and r.currency::text = 'LYD'
                                and r.income_date between p_from and p_to), 0),
        'labor',    coalesce((select sum(total_amount) from exp where kind = 'labor'), 0),
        'material', coalesce((select sum(total_amount) from exp where kind = 'material'), 0),
        'maps',     coalesce((select sum(total_amount) from exp where kind = 'maps'), 0),
        -- inside the total for everyone; its own figure for admins only
        'expense_total', coalesce((select sum(total_amount + pct) from exp), 0),
        'percentage', case when v_admin and not coalesce(p_client, false)
                           then coalesce((select round(sum(pct), 2) from exp), 0) end,
        'balance_now', (select b.balance from public.project_balances b
                         where b.project_id = p_project_id and b.currency::text = 'LYD' limit 1),
        'expenses', case when coalesce(p_client, false) then '[]'::jsonb else coalesce((
            select jsonb_agg(jsonb_build_object(
                     'date', x.expense_date, 'description', x.description,
                     'kind', x.kind, 'phase', x.phase,
                     'amount', x.total_amount, 'paid', x.amount_paid)
                   order by x.expense_date, x.id)
              from (select * from exp order by expense_date desc limit 300) x), '[]'::jsonb) end
      ) end,

    'tasks', jsonb_build_object(
        'total',          (select count(*) from leaf where category <> 'closed'),
        'done_total',     (select count(*) from leaf where category = 'done'),
        'progress',       (select case when count(*) filter (where category <> 'closed') = 0 then 0
                                       else round(100.0 * count(*) filter (where category = 'done')
                                                  / count(*) filter (where category <> 'closed')) end
                             from leaf),
        'completed', coalesce((select jsonb_agg(jsonb_build_object(
                                   'title', l.title, 'date', (l.completed_at at time zone 'Africa/Tripoli')::date)
                                 order by l.completed_at)
                                 from leaf l
                                where l.category = 'done' and l.completed_at is not null
                                  and (l.completed_at at time zone 'Africa/Tripoli')::date between p_from and p_to), '[]'::jsonb),
        'in_progress', coalesce((select jsonb_agg(jsonb_build_object(
                                     'title', l.title, 'start', l.start_day, 'due', l.due_day)
                                   order by l.due_day nulls last)
                                   from leaf l where l.category = 'active'), '[]'::jsonb),
        'not_started_late', coalesce((select jsonb_agg(jsonb_build_object(
                                          'title', l.title, 'start', l.start_day, 'days', v_today - l.start_day)
                                        order by l.start_day)
                                        from leaf l
                                       where l.category = 'not_started' and l.start_day < v_today), '[]'::jsonb),
        'overdue', coalesce((select jsonb_agg(jsonb_build_object(
                                 'title', l.title, 'due', l.due_day, 'days', v_today - l.due_day)
                               order by l.due_day)
                               from leaf l
                              where l.category in ('not_started', 'active') and l.due_day < v_today), '[]'::jsonb)
      ),

    'agreements', case when v_deals then coalesce((
        select jsonb_agg(jsonb_build_object(
                 'title', d.title, 'contractor', d.contractor_name,
                 'total', d.total, 'paid', d.paid, 'remaining', d.total - d.paid,
                 'items', coalesce((
                   select jsonb_agg(jsonb_build_object(
                            'description', i.description, 'price', i.price,
                            'state', case when contracts._item_is_paid(i.id) then 'paid'
                                          when exists (select 1 from contracts.item_completion_requests q
                                                        where q.agreement_item_id = i.id and q.status = 'pending')
                                               then 'waiting'
                                          else 'open' end)
                          order by i.sort_order, i.added_in_version)
                     from contracts.agreement_items i
                    where i.agreement_id = d.id and i.removed_in_version is null), '[]'::jsonb))
               order by d.contractor_name)
          from deals d), '[]'::jsonb) end,

    'contractors', case when v_deals then coalesce((
        select jsonb_agg(jsonb_build_object(
                 'name', x.contractor_name, 'total', x.total, 'paid', x.paid,
                 'paid_in_period', x.paid_in_period, 'remaining', x.total - x.paid,
                 'penalties_due', coalesce((select sum(pn.amount) from contracts.penalties pn
                                             where pn.project_id = p_project_id
                                               and pn.contractor_id = x.contractor_id
                                               and pn.status = 'approved'
                                               and pn.deducted_in_payment_id is null), 0))
               order by x.contractor_name)
          from (select contractor_id, contractor_name, sum(total) as total, sum(paid) as paid,
                       sum(paid_in_period) as paid_in_period
                  from deals group by contractor_id, contractor_name) x), '[]'::jsonb) end,

    -- paid ÷ agreed, across every agreement (internal only)
    'spend_ratio', case when v_deals then (
        select case when coalesce(sum(total), 0) = 0 then 0 else round(100.0 * sum(paid) / sum(total)) end
          from deals) end
  ) into v_result;

  return v_result;
end
$function$;

revoke all on function public.project_report(uuid, date, date, boolean) from public, anon;
grant execute on function public.project_report(uuid, date, date, boolean) to authenticated;
revoke all on function public._report_is_admin() from public, anon;
grant execute on function public._report_is_admin() to authenticated;
