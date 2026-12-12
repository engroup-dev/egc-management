-- =====================================================================
-- Client statement PDF (2026-12-10)
-- =====================================================================
-- When finance presses «تحديث البيانات» in «تطبيق الزبائن», the desktop
-- also prints the project's full invoice — the very same PDF as the
-- bookkeeping «طباعة ← كامل» (original version) — and stores it here.
-- The client app shows it on the home page as «كشف الحساب».
--
-- Decided 2026-12-10: the statement goes to every client as is; the
-- per-client expense / deposits settings affect only the numbers shown
-- in the app, not this PDF.
--
--   storage  : private bucket client-statements, <project id>/<time>.pdf
--   snapshot : client_snapshots.statement_path on the published row
--   desktop  : set_client_statement() after upload (returns the
--              previous file so the desktop deletes it — one file kept
--              per project), client_statement_paths() for the 📄 icon
--   app      : client_home() gives statement_path of the latest snapshot
--   publish_client_snapshots() now also returns the published ids.
-- =====================================================================

alter table public.client_snapshots
  add column if not exists statement_path text;

-- ---------------------------------------------------------------------
-- Bucket (private) and who may touch it
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('client-statements', 'client-statements', false, 20 * 1024 * 1024, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Company accounts write and remove (finance publishes).
drop policy if exists client_statements_insert on storage.objects;
create policy client_statements_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'client-statements' and public.sec_is_company());

drop policy if exists client_statements_delete on storage.objects;
create policy client_statements_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'client-statements' and public.sec_is_company());

-- Company accounts read all; a client reads only his own projects' files.
drop policy if exists client_statements_read on storage.objects;
create policy client_statements_read on storage.objects
  for select to authenticated
  using (bucket_id = 'client-statements'
         and (public.sec_is_company()
              or exists (select 1
                           from public.projects p
                           join public.clients c on c.id = p.client_id
                          where p.id::text = (storage.foldername(name))[1]
                            and c.user_id = auth.uid())));

-- ---------------------------------------------------------------------
-- Desktop: attach the uploaded PDF to the project's latest snapshot.
-- Returns the previous statement path (or null) for the desktop to delete.
-- ---------------------------------------------------------------------
create or replace function public.set_client_statement(p_project_id uuid, p_path text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_snap uuid;
  v_old  text;
begin
  if not public.can_i('view_project_finance', p_project_id) then
    raise exception 'ليست لديك صلاحية على مالية هذا المشروع';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> p_project_id::text then
    raise exception 'مسار الملف غير صحيح';
  end if;

  select s.id into v_snap
    from public.client_snapshots s
   where s.project_id = p_project_id
   order by s.published_at desc
   limit 1;
  if v_snap is null then
    raise exception 'لم تُنشر بيانات لهذا المشروع بعد';
  end if;

  select s.statement_path into v_old
    from public.client_snapshots s
   where s.project_id = p_project_id
     and s.statement_path is not null
     and s.statement_path <> p_path
   order by s.published_at desc
   limit 1;

  -- Only one file is kept: older rows forget theirs.
  update public.client_snapshots
     set statement_path = null
   where project_id = p_project_id and statement_path is not null;
  update public.client_snapshots set statement_path = p_path where id = v_snap;

  return v_old;
end;
$$;
grant execute on function public.set_client_statement(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Desktop: current statement file and its date, for the 📄 icon
-- ---------------------------------------------------------------------
create or replace function public.client_statement_paths(p_project_ids uuid[])
returns table (project_id uuid, statement_path text, published_at timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  select distinct on (s.project_id) s.project_id, s.statement_path, s.published_at
    from public.client_snapshots s
   where s.project_id = any(p_project_ids)
     and s.statement_path is not null
     and public.can_i('view_project_finance', s.project_id)
   order by s.project_id, s.published_at desc;
$$;
grant execute on function public.client_statement_paths(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- publish_client_snapshots(): same as 20261209130000 + published ids
-- ---------------------------------------------------------------------
create or replace function public.publish_client_snapshots(p_project_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id      uuid;
  v_done    int := 0;
  v_ids     jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  if p_project_ids is null then
    return jsonb_build_object('published', 0, 'published_ids', v_ids, 'skipped', v_skipped);
  end if;
  foreach v_id in array p_project_ids loop
    begin
      perform public.publish_client_snapshot(v_id);
      v_done := v_done + 1;
      v_ids := v_ids || to_jsonb(v_id);
    exception when others then
      v_skipped := v_skipped || jsonb_build_object(
        'project', (select p.name from public.projects p where p.id = v_id),
        'reason', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('published', v_done, 'published_ids', v_ids, 'skipped', v_skipped);
end;
$$;
grant execute on function public.publish_client_snapshots(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- client_home(): same as 20261209120000 + statement_path
-- ---------------------------------------------------------------------
create or replace function public.client_home()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  with me as (
    select c.id, c.first_name, c.last_name, c.phone_number,
           c.expense_visibility as vis, c.show_deposits as dep, c.allow_own_payment as own
      from public.clients c
     where c.user_id = auth.uid()
     limit 1
  )
  select case when not exists (select 1 from me) then null else
    jsonb_build_object(
      'client', (select jsonb_build_object('first_name', first_name, 'last_name', last_name,
                                           'phone', phone_number, 'expense_visibility', vis,
                                           'show_deposits', dep, 'allow_own_payment', own) from me),
      'projects', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p.id,
                 'name', p.name,
                 'status', p.status::text,
                 'snapshot', (
                   select jsonb_build_object(
                            'published_at', s.published_at,
                            'net', s.net,
                            'deposits', case when me.dep then s.deposits else null end,
                            'expenses', case when me.vis = 'hidden' then null else s.expenses end,
                            'breakdown', case when me.vis = 'breakdown' then s.breakdown else null end,
                            'statement_path', s.statement_path)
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
           where table_schema = 'public' and table_name = 'client_snapshots'
             and column_name = 'statement_path') as statement_column,
  exists (select 1 from storage.buckets where id = 'client-statements' and not public) as private_bucket,
  to_regprocedure('public.set_client_statement(uuid,text)') is not null as set_fn,
  to_regprocedure('public.client_statement_paths(uuid[])') is not null as paths_fn;
