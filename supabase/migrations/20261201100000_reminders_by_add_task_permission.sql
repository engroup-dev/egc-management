-- =====================================================================
-- Tasks / workers reminders — by the "إضافة مهمة جديدة" permission (2026-12-01)
-- =====================================================================
--   20261130100000 sent them to every account whose role is Engineer. But
--   some engineers (quantity surveyors, architects, …) are on project
--   teams without being the site engineer. Now the rule is the project
--   permission the admin already switches per person and per project:
--   "إضافة مهمة جديدة" (manage_project_tasks, older name manage_tasks).
--     * 11:30 ما تنساش تسجّل مهامك — whoever has it on at least one of
--       his projects.
--     * 12:00 / 15:00 workers reminders and the 17:00 check (its banner,
--       the misses report and the workers points) — per project: only the
--       projects where he has it.
--   Admin roles never get them. "صباح الخير" is not touched (everyone).
--   Patched in the live definitions; works whether 20261130100000 was run
--   or not. If a function doesn't have the expected line, nothing is
--   applied (the whole file rolls back) — send its definition.
--   The last statement lists who gets them now — check it.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

-- he can add tasks on this project (and is not an admin)
create or replace function notify._site_recorder(p_uid uuid, p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select not exists (select 1
                       from public.users u
                       join public.roles r on r.id = u.role_id
                      where u.id = p_uid
                        and (lower(r.code) in ('adm', 'admin') or lower(r.name) like '%admin%'))
     and (public.can_do(p_uid, 'manage_project_tasks', p_project_id)
          or public.can_do(p_uid, 'manage_tasks', p_project_id));
$$;
revoke all on function notify._site_recorder(uuid, uuid) from public, anon, authenticated;

do $$
declare
  fn     text;
  v_def  text;
  v_new  text;
  v_orig constant text := $q$where x.party_type = 'company'::public.party_type_enum$q$;
  v_eng  constant text := $q$where notify._is_engineer(x.id) and x.party_type = 'company'::public.party_type_enum$q$;
  v_rec  constant text := $q$where notify._site_recorder(x.id, c.project_id) and x.party_type = 'company'::public.party_type_enum$q$;
begin
  if not exists (select 1 from public.permission_catalog
                  where name in ('manage_project_tasks', 'manage_tasks') and is_active) then
    raise exception 'no active manage_project_tasks / manage_tasks permission — stopped, nothing applied';
  end if;

  -- 11:30 tasks reminder: he can add tasks on at least one of his projects
  v_def := pg_get_functiondef('notify.send_tasks_weekly_reminder()'::regprocedure);
  if position('notify._site_recorder' in v_def) = 0 then
    if position('and notify._is_engineer(x.id)' in v_def) > 0 then
      v_new := replace(v_def, 'and notify._is_engineer(x.id)',
        'and exists (select 1 from tasks._count_projects(x.id) cp where notify._site_recorder(x.id, cp.project_id))');
    elsif position(v_orig in v_def) > 0 then
      v_new := replace(v_def, v_orig,
        v_orig || ' and exists (select 1 from tasks._count_projects(x.id) cp where notify._site_recorder(x.id, cp.project_id))');
    else
      raise exception 'send_tasks_weekly_reminder: expected line not found — stopped, nothing applied. Send its definition.';
    end if;
    execute v_new;
  end if;

  -- workers reminders and the 17:00 check: per project (c = his project)
  foreach fn in array array[
    'notify.send_site_workers_reminder()',
    'notify.send_site_workers_late()',
    'notify.check_workers_day()']
  loop
    v_def := pg_get_functiondef(fn::regprocedure);
    continue when position('notify._site_recorder' in v_def) > 0;  -- already done
    if position('tasks._count_projects(x.id) c' in v_def) = 0 then
      raise exception '%: no "tasks._count_projects(x.id) c" — stopped, nothing applied. Send its definition.', fn;
    end if;
    if position(v_eng in v_def) > 0 then
      v_new := replace(v_def, v_eng, v_rec);
    elsif position(v_orig in v_def) > 0 then
      v_new := replace(v_def, v_orig, v_rec);
    else
      raise exception '%: expected line not found — stopped, nothing applied. Send its definition.', fn;
    end if;
    execute v_new;
  end loop;
end $$;

commit;

-- who gets the tasks / workers reminders now, and on how many projects
select x.first_name || coalesce(' ' || x.last_name, '') as person,
       coalesce(r.name, '(no role)') as role,
       count(*) filter (where notify._site_recorder(x.id, c.project_id)) as projects_with_add_task,
       count(*) as projects_on_team
  from public.users x
  cross join lateral tasks._count_projects(x.id) c
  left join public.roles r on r.id = x.role_id
 where x.party_type = 'company'::public.party_type_enum
   and x.status <> 'inactive'::public.user_status_enum
 group by x.id, 1, 2
 order by (count(*) filter (where notify._site_recorder(x.id, c.project_id)) > 0) desc, 2, 1;
