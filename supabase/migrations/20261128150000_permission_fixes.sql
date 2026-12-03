-- =====================================================================
-- Permission fixes found by check_permissions.sql (2026-11-28)
-- =====================================================================
--   1. my_home_extras: the "orders to decide" count asked approve_order,
--      which is not in permission_catalog, so it was always 0. It now
--      asks review_shop_order_prices (the one the desktop grants and the
--      phone already checks) and counts orders waiting for a price
--      decision: status quoted or pending_finance_review.
--   2. Two permissions for features that no longer exist (contractor
--      bids, old contracts) are switched off, so they stop showing as
--      toggles that do nothing. is_active = false, not deleted.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.my_home_extras() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if auth.uid() is null or not public.sec_is_company() then
    return null;
  end if;

  return (
    with w as (select * from public._my_open_leaf_tasks()),
    per_project as (
      select w.project_id, w.project_name,
             count(*) filter (where w.category = 'not_started' and w.start_day < v_today) as late_start,
             count(*) filter (where w.due_day < v_today) as overdue
        from w group by w.project_id, w.project_name
    ),
    ranked as (
      select pp.*, pp.late_start + pp.overdue as score
        from per_project pp
       where pp.late_start + pp.overdue > 0
       order by pp.late_start + pp.overdue desc, pp.project_name
       limit 3
    )
    select jsonb_build_object(
      'overdue',  (select count(*) from w where due_day < v_today),
      'due_week', (select count(*) from w where due_day between v_today and v_today + 6),
      'attention', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', r.project_id, 'name', r.project_name,
                 'late_start', r.late_start, 'overdue', r.overdue,
                 'progress', (
                   select case when count(*) = 0 then 0
                               else round(100.0 * count(*) filter (where s.category = 'done') / count(*)) end
                     from tasks.tasks k
                     join tasks.statuses s on s.id = k.status_id
                    where k.project_id = r.project_id
                      and public._task_live(k.id)
                      and s.category <> 'closed'
                      and not exists (select 1 from tasks.tasks c where c.parent_task_id = k.id and not c.is_archived)))
               order by r.score desc, r.project_name)
          from ranked r), '[]'::jsonb),
      'decisions', jsonb_build_object(
        'approvals', jsonb_array_length(coalesce(contracts.my_pending_approvals(), '[]'::jsonb)),
        'orders', (select count(*) from public.shop_orders o
                    where o.status in ('quoted', 'pending_finance_review')
                      and public.can_i('review_shop_order_prices', o.project_id)))
    )
  );
end $$;

update public.permission_catalog
   set is_active = false
 where name in ('view_contractor_bids', 'view_operations_contracts');

notify pgrst, 'reload schema';

commit;
