-- =====================================================================
-- A project with no task space gets one on its first task (2026-12-01)
-- =====================================================================
--   Adding a site task (or an agreement's tasks) on a project that never
--   had its tasks space made in the desktop's المهام stopped with
--   "المشروع هذا ما عندهش مساحة مهام — لازم تتعمل من المكتب أول".
--   Now the space is made right there — the same as the desktop makes it:
--   a project space named after the project, public, the default status
--   set — and the task goes in.
--     tasks._ensure_project_space(project)  find it, or make it
--   tasks._site_board and contracts._agreements_board are patched in
--   their live definitions: their "raise" becomes this call. If one
--   doesn't have the line, it's left as it is (said in the notice).
--   The last statement: active projects still with no space (they get
--   one on their first task).
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

create or replace function tasks._ensure_project_space(p_project_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_space uuid;
begin
  select s.id into v_space
    from tasks.spaces s
   where s.project_id = p_project_id and not s.is_archived
   order by s.created_at
   limit 1;
  if found then
    return v_space;
  end if;
  insert into tasks.spaces (name, space_type, visibility, project_id, created_by, manager_user_id)
  select coalesce(nullif(btrim(p.name), ''), 'مشروع'), 'project'::tasks.space_type, 'public'::tasks.visibility,
         p.id, auth.uid(), auth.uid()
    from public.projects p
   where p.id = p_project_id
  returning id into v_space;
  if v_space is null then
    raise exception 'المشروع مش موجود' using errcode = 'P0002';
  end if;
  return v_space;
end $$;
revoke all on function tasks._ensure_project_space(uuid) from public, anon, authenticated;

do $$
declare
  fn    text;
  v_def text;
  v_new text;
begin
  foreach fn in array array['tasks._site_board(uuid)', 'contracts._agreements_board(uuid)'] loop
    if to_regprocedure(fn) is null then
      raise notice '% not found — skipped', fn;
      continue;
    end if;
    v_def := pg_get_functiondef(fn::regprocedure);
    continue when position('_ensure_project_space' in v_def) > 0;  -- already done
    v_new := regexp_replace(v_def,
      'raise exception ''[^'']*مساحة مهام[^'']*''\s*using errcode = ''P0002'';',
      'v_space := tasks._ensure_project_space(p_project_id);');
    if v_new = v_def then
      raise notice '%: the "مساحة مهام" line not found — left as it is', fn;
      continue;
    end if;
    execute v_new;
    raise notice '%: patched', fn;
  end loop;
end $$;

commit;

-- active projects with no task space yet (each gets one on its first task)
select p.name, p.status
  from public.projects p
 where p.status::text in ('active', 'paused')
   and not exists (select 1 from tasks.spaces s where s.project_id = p.id and not s.is_archived)
 order by p.name;
