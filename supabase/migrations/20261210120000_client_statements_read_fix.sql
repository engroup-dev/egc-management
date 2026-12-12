-- =====================================================================
-- Client statements: the client could not open his PDF (2026-12-10)
-- =====================================================================
-- The read policy of 20261210110000 looked the project up in
-- public.projects / public.clients directly. Inside a storage policy
-- those reads run as the client, under the tables' own RLS, so the
-- lookup found nothing and the signed link was refused.
-- A SECURITY DEFINER helper answers "is this project mine?" instead.
-- =====================================================================

create or replace function public._client_owns_project(p_project text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
      from public.projects p
      join public.clients c on c.id = p.client_id
     where p.id::text = p_project
       and c.user_id = auth.uid()
  );
$$;
revoke all on function public._client_owns_project(text) from public, anon;
grant execute on function public._client_owns_project(text) to authenticated;

drop policy if exists client_statements_read on storage.objects;
create policy client_statements_read on storage.objects
  for select to authenticated
  using (bucket_id = 'client-statements'
         and (public.sec_is_company()
              or public._client_owns_project((storage.foldername(name))[1])));

-- Check: expect true, true
select
  to_regprocedure('public._client_owns_project(text)') is not null as helper_fn,
  exists (select 1 from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and policyname = 'client_statements_read') as read_policy;
