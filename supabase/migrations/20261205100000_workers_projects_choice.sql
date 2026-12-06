-- =====================================================================
-- The admin chooses which projects need the daily workers count (2026-12-05)
-- =====================================================================
--   Desktop: الإعدادات ← الصلاحيات ← "مشاريع عدد العمال": every
--   active / paused project with a checkbox. Ticked = the engineers are
--   asked for its workers every day (the default, as today). Unticked =
--   the project drops out of everything about the workers count:
--     * the engineer's home card (my_worker_projects)
--     * the 12:00 and 15:00 reminders, the 17:00 check (its notification,
--       the banner, the misses report and the workers points)
--     * the admin's phone: "عمال المواقع" (site_workers_day) — not shown
--       at all, nor counted in the total; the home numbers and drops
--       (admin_site_overview); "ما تسجلش" (project_workers_missing)
--   Numbers already written stay in the database (desktop report).
--   New projects are ticked by default.
--
--   tasks.workers_projects_off           the unticked projects
--   tasks._counts_workers(project)       ticked?
--   tasks._worker_projects(user)         his projects that are ticked
--   public.workers_projects_list()       desktop list (admin only)
--   public.set_workers_project(project, on)   tick / untick (admin only)
--
--   The functions are patched in their LIVE definitions. If one doesn't
--   have the expected text, nothing is applied (the whole file rolls
--   back) — send its definition.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

create table if not exists tasks.workers_projects_off (
  project_id uuid primary key references public.projects(id) on delete cascade,
  set_by     uuid,
  set_at     timestamptz not null default now()
);
alter table tasks.workers_projects_off enable row level security;
revoke all on tasks.workers_projects_off from public, anon, authenticated;

create or replace function tasks._counts_workers(p_project_id uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select not exists (select 1 from tasks.workers_projects_off o where o.project_id = p_project_id);
$$;
revoke all on function tasks._counts_workers(uuid) from public, anon, authenticated;

-- same as tasks._count_projects, only the ticked projects
create or replace function tasks._worker_projects(p_user uuid)
returns table (project_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  select c.project_id
    from tasks._count_projects(p_user) c
   where tasks._counts_workers(c.project_id);
$$;
revoke all on function tasks._worker_projects(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Desktop
-- ---------------------------------------------------------------------
create or replace function public.workers_projects_list()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception 'هذي الصفحة للمدير بس' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'project_id', p.id,
             'name', p.name,
             'status', p.status::text,
             'on', tasks._counts_workers(p.id),
             'engineers', (select string_agg(distinct contracts._person_name(u.first_name, u.last_name), '، ')
                             from public.team_assignments ta
                             join public.users u on u.id = ta.person_id
                            where ta.project_id = p.id
                              and u.party_type = 'company'::public.party_type_enum
                              and u.status <> 'inactive'::public.user_status_enum),
             'last_day', (select max(w.day) from tasks.project_daily_workers w where w.project_id = p.id))
           order by (p.status::text = 'paused'), p.name)
      from public.projects p
     where p.status::text in ('active', 'paused')), '[]'::jsonb);
end $$;

create or replace function public.set_workers_project(p_project_id uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if auth.uid() is null or not public.sec_is_admin() then
    raise exception 'هذي الصفحة للمدير بس' using errcode = '42501';
  end if;
  if p_on then
    delete from tasks.workers_projects_off where project_id = p_project_id;
  else
    insert into tasks.workers_projects_off (project_id, set_by)
    values (p_project_id, auth.uid())
    on conflict (project_id) do update set set_by = excluded.set_by, set_at = now();
  end if;
end $$;

revoke all on function public.workers_projects_list() from public, anon;
revoke all on function public.set_workers_project(uuid, boolean) from public, anon;
grant execute on function public.workers_projects_list() to authenticated;
grant execute on function public.set_workers_project(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Patch the live functions
-- ---------------------------------------------------------------------
do $$
declare
  fn    text;
  v_def text;
  v_new text;
begin
  -- 1. per engineer: his projects → his ticked projects
  foreach fn in array array[
    'public.my_worker_projects()',
    'notify.send_site_workers_reminder()',
    'notify.send_site_workers_late()',
    'notify.check_workers_day()',
    'public.admin_site_overview()']
  loop
    v_def := pg_get_functiondef(fn::regprocedure);
    continue when position('tasks._worker_projects(' in v_def) > 0;  -- already done
    if position('tasks._count_projects(' in v_def) = 0 then
      raise exception '%: no "tasks._count_projects(" — stopped, nothing applied. Send its definition.', fn;
    end if;
    execute replace(v_def, 'tasks._count_projects(', 'tasks._worker_projects(');
  end loop;

  -- 2. desktop / admin "not counted today" list
  v_def := pg_get_functiondef('public.project_workers_missing()'::regprocedure);
  if position('tasks._counts_workers(' in v_def) = 0 then
    if position('(v_admin or tasks._on_team(p.id, v_me))' in v_def) = 0 then
      raise exception 'project_workers_missing: expected line not found — stopped, nothing applied. Send its definition.';
    end if;
    execute replace(v_def, '(v_admin or tasks._on_team(p.id, v_me))',
                    '(v_admin or tasks._on_team(p.id, v_me)) and tasks._counts_workers(p.id)');
  end if;

  -- 3. the admin's phone "عمال المواقع": an unticked project is not there at all
  v_def := pg_get_functiondef('public.site_workers_day(date)'::regprocedure);
  if position('tasks._counts_workers(' in v_def) = 0 then
    if position('where (v_admin or tasks._on_team(p.id, v_me))' in v_def) = 0 then
      raise exception 'site_workers_day: expected line not found — stopped, nothing applied. Send its definition.';
    end if;
    execute replace(v_def, 'where (v_admin or tasks._on_team(p.id, v_me))',
                    'where tasks._counts_workers(p.id) and (v_admin or tasks._on_team(p.id, v_me))');
  end if;

  -- 4. the admin's home: workers today / week average / drops only from ticked projects
  v_def := pg_get_functiondef('public.admin_site_overview()'::regprocedure);
  if position('tasks._counts_workers(' in v_def) = 0 then
    if position('w.project_id in (select id from projs)' in v_def) = 0 then
      raise exception 'admin_site_overview: expected line not found — stopped, nothing applied. Send its definition.';
    end if;
    execute replace(v_def, 'w.project_id in (select id from projs)',
                    'w.project_id in (select id from projs where tasks._counts_workers(id))');
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

-- check: every patched function now uses the choice (all should be true)
select fn,
       position('tasks._worker_projects(' in pg_get_functiondef(fn::regprocedure)) > 0
       or position('tasks._counts_workers(' in pg_get_functiondef(fn::regprocedure)) > 0 as uses_choice
  from unnest(array[
    'public.my_worker_projects()',
    'notify.send_site_workers_reminder()',
    'notify.send_site_workers_late()',
    'notify.check_workers_day()',
    'public.admin_site_overview()',
    'public.project_workers_missing()',
    'public.site_workers_day(date)']) fn;
