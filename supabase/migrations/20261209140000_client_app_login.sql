-- =====================================================================
-- Client app — giving an existing client a login (desktop, client page)
-- Run after 20261209120000.
-- =====================================================================
-- The desktop creates the auth user through the admin-users Edge Function
-- (kind 'client', email <phone digits>@engroup.ly). handle_new_user() then
-- makes a NEW clients row for that login. For a client who already exists
-- (with projects), that extra row is wrong: this function removes it,
-- puts the login on the existing client and gives it the Client role.
--
-- Only a client login created in the last 15 minutes can be linked, so
-- this cannot attach somebody else's account to a client.
-- =====================================================================

create or replace function public.link_client_login(p_client_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_party   text;
  v_created timestamptz;
  v_email   text;
begin
  if not public.can_i('manage_clients', null) then
    raise exception 'ليست لديك صلاحية إدارة الزبائن';
  end if;

  if not exists (select 1 from public.clients c where c.id = p_client_id) then
    raise exception 'الزبون غير موجود';
  end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.user_id is not null) then
    raise exception 'هذا الزبون لديه حساب مسبقاً';
  end if;

  -- users.party_type is what handle_new_user() decided (from
  -- pending_account_roles, written only by admin-users).
  select pu.party_type::text, u.created_at, u.email
    into v_party, v_created, v_email
    from auth.users u
    left join public.users pu on pu.id = u.id
   where u.id = p_user_id;

  if v_created is null then
    raise exception 'الحساب غير موجود';
  end if;
  if v_party is distinct from 'client' or v_created < now() - interval '15 minutes' then
    raise exception 'لا يمكن ربط هذا الحساب بزبون';
  end if;

  -- The row handle_new_user() made for this login. Brand new, nothing
  -- points at it yet.
  delete from public.clients c
   where c.user_id = p_user_id
     and c.id <> p_client_id
     and not exists (select 1 from public.projects p where p.client_id = c.id);

  if exists (select 1 from public.clients c where c.user_id = p_user_id and c.id <> p_client_id) then
    raise exception 'هذا الحساب مرتبط بزبون آخر';
  end if;

  update public.clients
     set user_id = p_user_id,
         email   = v_email
   where id = p_client_id;

  insert into public.user_roles (user_id, role_id)
  values (p_user_id, '803c44ac-0af1-4586-81a2-67e1bc7eb7ef')
  on conflict do nothing;
end;
$$;
revoke all on function public.link_client_login(uuid, uuid) from public, anon;
grant execute on function public.link_client_login(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Check: expect true
-- ---------------------------------------------------------------------
select to_regprocedure('public.link_client_login(uuid,uuid)') is not null as link_fn;
