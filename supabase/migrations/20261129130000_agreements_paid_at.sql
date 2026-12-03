-- =====================================================================
-- When each agreement was paid in full — for the "كملت" tab (2026-11-29)
-- =====================================================================
--   The phone's agreements list gets a third tab, "كملت": an agreement
--   paid in full (nothing remaining, nothing pending) sits there for a
--   week after its last payment, then leaves the lists, so they don't
--   pile up. project_agreements is left as it is; this new function gives
--   the date the phone needs:
--     paid_at = the last approved payment (approved_at, else created_at);
--               none (paid only before the agreement) → the agreement's
--               created_at.
--   Company accounts only (as the agreements list itself).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function contracts.project_agreements_paid_at(p_project_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_object_agg(a.id, coalesce(
           (select max(coalesce((to_jsonb(pay) ->> 'approved_at')::timestamptz, pay.created_at))
              from contracts.payments pay
             where pay.agreement_id = a.id and pay.status::text = 'approved'),
           a.created_at)), '{}'::jsonb)
    from contracts.agreements a
   where a.project_id = p_project_id
     and public.sec_is_company();
$$;

revoke all on function contracts.project_agreements_paid_at(uuid) from public, anon;
grant execute on function contracts.project_agreements_paid_at(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
