-- =====================================================================
-- "التحليلات ومؤشرات الأداء" rebuilt on real numbers (2026-11-29)
-- =====================================================================
--   The old desktop page fetched whole tables into the browser and filled
--   gaps with made-up numbers (progress = planned − 15%, +24% trend,
--   80% devices, 100,000 budgets…). This one function returns the page,
--   computed here, each number the same one the rest of the app shows:
--
--   projects    active / paused projects: progress = leaf tasks done /
--               leaf tasks (as "مشاريعي"), late to start, past due, workers
--               today and the last day workers were written, agreements,
--               paid, penalties approved and not yet deducted.
--   engineers   on a project team, not admin / manager: the month's points
--               (public._engineer_points), and the days the 17:00 check
--               found workers not written (tasks.workers_day_check).
--   contractors with an agreement in an active / paused project: open
--               items, late items, the month's approved penalties.
--   money       agreements, paid (all / this month), remaining, penalties
--               deducted / waiting.
--   field       workers per day for the last 14 days, orders this month /
--               waiting for prices.
--
--   Who: an admin, or view_analytics_section.
--   p_month: any day of the month (null = this month). The month changes
--   the engineers' points, the misses, the penalties and "paid this month";
--   the rest is as of today.
-- Needs 20261128180000_workers_day_check.sql and
--       20261128200000_engineer_points_simple.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.analytics_overview(p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_from  date := date_trunc('month', coalesce(p_month, v_today))::date;
  v_to    date := (date_trunc('month', coalesce(p_month, v_today)) + interval '1 month')::date - 1;
  v_projects    jsonb;
  v_engineers   jsonb;
  v_contractors jsonb;
  v_money       jsonb;
  v_field       jsonb;
begin
  if auth.uid() is null
     or not (public.sec_is_admin() or coalesce(public.can_i('view_analytics_section', null::uuid), false)) then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;

  -- ── projects ──────────────────────────────────────────────────────
  select coalesce(jsonb_agg(x order by (x ->> 'overdue')::int + (x ->> 'late_start')::int desc,
                                       x ->> 'name'), '[]'::jsonb)
    into v_projects
    from (
      select jsonb_build_object(
               'id', p.id, 'name', p.name, 'code', p.code, 'status', p.status::text,
               'due_date', p.estimated_due_date,
               'tasks_total', coalesce(t.total, 0),
               'tasks_done', coalesce(t.done, 0),
               'progress', case when coalesce(t.total, 0) = 0 then 0
                                else round(100.0 * t.done / t.total) end,
               'late_start', coalesce(t.late_start, 0),
               'overdue', coalesce(t.overdue, 0),
               'workers_today', coalesce(w.today, 0),
               'last_workers_day', w.last_day,
               'agreements', coalesce(m.agreements, 0),
               'paid', coalesce(m.paid, 0),
               'penalties_waiting', coalesce(m.pen_waiting, 0)) as x
        from public.projects p
        left join lateral (
          select count(*) as total,
                 count(*) filter (where s.category::text = 'done') as done,
                 count(*) filter (where s.category::text = 'not_started'
                                    and (k.start_date at time zone 'Africa/Tripoli')::date < v_today) as late_start,
                 count(*) filter (where s.category::text in ('not_started', 'active')
                                    and (k.due_date at time zone 'Africa/Tripoli')::date < v_today) as overdue
            from tasks.tasks k
            join tasks.statuses s on s.id = k.status_id
           where k.project_id = p.id
             and public._task_live(k.id)
             and s.category::text <> 'closed'
             and not exists (select 1 from tasks.tasks c
                              where c.parent_task_id = k.id and public._task_live(c.id))
        ) t on true
        left join lateral (
          select sum(dw.workers) filter (where dw.day = v_today) as today,
                 max(dw.day) filter (where dw.workers > 0) as last_day
            from tasks.task_daily_workers dw
            join tasks.tasks k on k.id = dw.task_id
           where k.project_id = p.id
        ) w on true
        left join lateral (
          select (select coalesce(sum(a.total), 0) from contracts.agreements a
                   where a.project_id = p.id and coalesce(to_jsonb(a) ->> 'status', '') <> 'cancelled') as agreements,
                 (select coalesce(sum(a.opening_paid), 0) from contracts.agreements a
                   where a.project_id = p.id and coalesce(to_jsonb(a) ->> 'status', '') <> 'cancelled')
                 + (select coalesce(sum(pay.amount), 0) from contracts.payments pay
                     where pay.project_id = p.id and pay.agreement_id is not null
                       and pay.status::text = 'approved') as paid,
                 (select coalesce(sum(x.amount), 0) from contracts.penalties x
                   where x.project_id = p.id and x.status = 'approved'
                     and x.deducted_in_payment_id is null) as pen_waiting
        ) m on true
       where p.status::text in ('active', 'paused')
    ) q;

  -- ── engineers ─────────────────────────────────────────────────────
  select coalesce(jsonb_agg(x order by (x ->> 'rating')::numeric desc nulls last, x ->> 'name'), '[]'::jsonb)
    into v_engineers
    from (
      select jsonb_build_object(
               'user_id', u.id,
               'name', btrim(u.first_name || ' ' || coalesce(u.last_name, '')),
               'projects', (select count(*) from tasks._count_projects(u.id)),
               'rating', (pts ->> 'rating')::numeric,
               'percent', (pts ->> 'percent')::numeric,
               'registered', coalesce((pts ->> 'registered')::int, 0),
               'registered_target', coalesce((pts ->> 'registered_target')::int, 0),
               'on_time', coalesce((pts ->> 'on_time')::int, 0),
               'late_done', coalesce((pts ->> 'late_done')::int, 0),
               'overdue_open', coalesce((pts ->> 'overdue_open')::int, 0),
               'missed_days', (select count(*) from tasks.workers_day_check d
                                where d.user_id = u.id and d.missing > 0
                                  and d.day between v_from and v_to)) as x
        from public.users u
        left join public.roles r on r.id = u.role_id
        cross join lateral (select public._engineer_points(u.id, v_from, false) as pts) e
       where u.party_type = 'company'::public.party_type_enum
         and u.status <> 'inactive'::public.user_status_enum
         and exists (select 1 from tasks._count_projects(u.id))
         and not (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
               or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%')
    ) q;

  -- ── contractors ───────────────────────────────────────────────────
  select coalesce(jsonb_agg(x order by (x ->> 'late_items')::int desc, (x ->> 'open_items')::int desc, x ->> 'name'),
                  '[]'::jsonb)
    into v_contractors
    from (
      select jsonb_build_object(
               'id', c.id,
               'name', btrim(c.first_name || ' ' || coalesce(c.last_name, '')),
               'trade', tasks._contractor_trade(c.id),
               'projects', count(distinct a.project_id),
               'open_items', coalesce(sum(it.open_n), 0),
               'late_items', coalesce(sum(it.late_n), 0),
               'penalties_month', coalesce((select sum(x.amount) from contracts.penalties x
                                             where x.contractor_id = c.id and x.status = 'approved'
                                               and (x.created_at at time zone 'Africa/Tripoli')::date
                                                   between v_from and v_to), 0)) as x
        from public.contractors c
        join contracts.agreements a on a.contractor_id = c.id and coalesce(to_jsonb(a) ->> 'status', '') <> 'cancelled'
        join public.projects p on p.id = a.project_id and p.status::text in ('active', 'paused')
        left join lateral (
          select count(*) as open_n,
                 count(*) filter (where (t.due_date at time zone 'Africa/Tripoli')::date < v_today) as late_n
            from contracts.agreement_items i
            join tasks.tasks t on t.id = i.task_id
            join tasks.statuses s on s.id = t.status_id
           where i.agreement_id = a.id
             and i.removed_in_version is null
             and s.category::text in ('not_started', 'active')
             and public._task_live(t.id)
             and not contracts._item_is_paid(i.id)
        ) it on true
       group by c.id, c.first_name, c.last_name
    ) q;

  -- ── money ─────────────────────────────────────────────────────────
  select jsonb_build_object(
           'agreements', coalesce((select sum(a.total) from contracts.agreements a
                                    where coalesce(to_jsonb(a) ->> 'status', '') <> 'cancelled'), 0),
           -- paid against agreements: before the agreement (opening) + its payments
           'paid', coalesce((select sum(a.opening_paid) from contracts.agreements a
                              where coalesce(to_jsonb(a) ->> 'status', '') <> 'cancelled'), 0)
                  + coalesce((select sum(pay.amount) from contracts.payments pay
                              where pay.agreement_id is not null and pay.status::text = 'approved'), 0),
           'paid_month', coalesce((select sum(pay.amount) from contracts.payments pay
                                    where pay.status::text = 'approved'
                                      and (coalesce((to_jsonb(pay) ->> 'approved_at')::timestamptz, pay.created_at) at time zone 'Africa/Tripoli')::date
                                          between v_from and v_to), 0),
           'penalties_deducted', coalesce((select sum(x.amount) from contracts.penalties x
                                            where x.status = 'approved' and x.deducted_in_payment_id is not null), 0),
           'penalties_waiting', coalesce((select sum(x.amount) from contracts.penalties x
                                           where x.status = 'approved' and x.deducted_in_payment_id is null), 0),
           'penalties_pending_review', coalesce((select count(*) from contracts.penalties x
                                                  where x.status = 'pending'), 0))
    into v_money;
  v_money := v_money || jsonb_build_object(
    'remaining', greatest((v_money ->> 'agreements')::numeric - (v_money ->> 'paid')::numeric, 0));

  -- ── field ─────────────────────────────────────────────────────────
  select jsonb_build_object(
           'workers_by_day', coalesce((
              select jsonb_agg(jsonb_build_object('day', g.d::date, 'workers', coalesce(w.n, 0)) order by g.d)
                from generate_series(v_today - 13, v_today, interval '1 day') g(d)
                left join (select dw.day, sum(dw.workers) as n
                             from tasks.task_daily_workers dw
                            where dw.day between v_today - 13 and v_today
                            group by dw.day) w on w.day = g.d::date), '[]'::jsonb),
           'orders_month', (select count(*) from public.shop_orders o
                             where o.status::text not in ('cancelled', 'rejected')
                               and (o.created_at at time zone 'Africa/Tripoli')::date between v_from and v_to),
           'orders_waiting', (select count(*) from public.shop_orders o
                               where o.status::text in ('pending', 'quoted', 'pending_finance_review')))
    into v_field;

  return jsonb_build_object(
    'month', v_from,
    'today', v_today,
    'projects', v_projects,
    'engineers', v_engineers,
    'contractors', v_contractors,
    'money', v_money,
    'field', v_field);
end $$;

revoke all on function public.analytics_overview(date) from public, anon;
grant execute on function public.analytics_overview(date) to authenticated;

notify pgrst, 'reload schema';

commit;

-- check (as SQL editor = no auth.uid(), so this raises; check from the page):
-- select public.analytics_overview(null);
