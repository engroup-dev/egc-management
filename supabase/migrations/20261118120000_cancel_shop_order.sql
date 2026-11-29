-- =====================================================================
-- Cancel a shop order — by the person who placed it, before approval
-- =====================================================================
-- The mobile app's order screen gets a "إلغاء الطلب" button, shown only
-- to the order's creator. This is the one way to do it: the function
-- checks the caller is the creator and that the order hasn't been
-- approved yet (once approved the vendor is delivering; after that it's
-- arrived, or already closed), then stamps cancelled_at / cancelled_by.
--
-- Cancellable statuses: pending, pending_senior_review,
-- pending_vendor_quote, quoted, pending_finance_review.
-- Not cancellable: approved (on its way), arrived, cancelled, rejected.
--
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

create or replace function public.cancel_shop_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_me    uuid := auth.uid();
  v_order public.shop_orders%rowtype;
begin
  if v_me is null then
    raise exception 'يجب تسجيل الدخول' using errcode = '42501';
  end if;

  select * into v_order from public.shop_orders where id = p_order_id for update;
  if not found then
    raise exception 'الطلب غير موجود' using errcode = 'P0002';
  end if;

  if v_order.created_by is distinct from v_me then
    raise exception 'يمكن إلغاء الطلب من قبل من أنشأه فقط' using errcode = '42501';
  end if;

  if v_order.status not in ('pending', 'pending_senior_review', 'pending_vendor_quote', 'quoted', 'pending_finance_review') then
    raise exception 'لا يمكن إلغاء الطلب في حالته الحالية' using errcode = '22023';
  end if;

  update public.shop_orders
     set status       = 'cancelled',
         cancelled_at = now(),
         cancelled_by = v_me
   where id = p_order_id;
end
$function$;

revoke all on function public.cancel_shop_order(uuid) from public, anon;
grant execute on function public.cancel_shop_order(uuid) to authenticated;
