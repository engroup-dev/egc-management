-- =====================================================================
-- The photos the engineer sends with "رفض" — readable by that contractor
-- =====================================================================
-- The engineer's photos are saved on the rejected request
-- (public.attachments, entity_type 'completion_request'). The table's
-- row rules let a contractor read TASK attachments only, so his card got
-- an empty list. Rather than opening the table to contractors, one
-- function hands him the photos of a request on HIS agreement — nothing
-- else.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function contracts.my_reject_photos(p_request_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_path', x.file_path)
                            order by x.created_at), '[]'::jsonb)
    from public.attachments x
   where x.entity_type = 'completion_request'
     and x.entity_id = p_request_id
     and exists (select 1
                   from contracts.item_completion_requests r
                   join contracts.agreements a on a.id = r.agreement_id
                   join public.contractors c on c.id = a.contractor_id
                  where r.id = p_request_id
                    and (c.user_id = auth.uid() or public.sec_is_company()));
$$;

revoke all on function contracts.my_reject_photos(uuid) from public, anon;
grant execute on function contracts.my_reject_photos(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
