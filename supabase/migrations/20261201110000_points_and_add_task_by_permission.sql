-- =====================================================================
-- Adding site tasks and its points — by "إضافة مهمة جديدة" (2026-12-01)
-- =====================================================================
--   Same rule as the reminders (20261201100000): the permission
--   manage_project_tasks (older name manage_tasks), per project.
--     * public.my_add_task_projects()  the phone asks which projects I
--       may add tasks on: {"all": true} for an admin, else {"all": false,
--       "ids": [...]}. None → no "إنشاء مهمة" and no workers card.
--     * Points: only the TASK-REGISTERING part needs the permission —
--       someone without it anywhere has no weekly target (it doesn't
--       count against him). The workers part already follows it (the
--       17:00 check counts only the projects where he has it). Everything
--       else in the points (finishing tasks, the admin's points) is
--       unchanged, for everyone.
--     * create_site_task() refuses a project where he doesn't have it
--       (admins always may).
--   Patched in the live definitions; if a line isn't found, nothing is
--   applied — send its definition.
--   Needs 20261130110000_points_control_panel.sql and
--   20261201100000_reminders_by_add_task_permission.sql.
--   The last statement: who has a registering target now.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

-- he may add tasks on at least one of his projects
create or replace function notify._site_recorder_any(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (select 1 from tasks._count_projects(p_uid) c
                  where notify._site_recorder(p_uid, c.project_id));
$$;
revoke all on function notify._site_recorder_any(uuid) from public, anon, authenticated;

create or replace function public.my_add_task_projects()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when auth.uid() is null then null
    when public.sec_is_admin() then jsonb_build_object('all', true, 'ids', '[]'::jsonb)
    else jsonb_build_object('all', false, 'ids', coalesce(
           (select jsonb_agg(distinct c.project_id)
              from tasks._count_projects(auth.uid()) c
             where notify._site_recorder(auth.uid(), c.project_id)), '[]'::jsonb))
  end;
$$;
revoke all on function public.my_add_task_projects() from public, anon;
grant execute on function public.my_add_task_projects() to authenticated;

do $$
declare
  v_def text;
  v_old constant text := 'if v_team and v_end >= v_from then';
begin
  if to_regprocedure('notify._site_recorder(uuid,uuid)') is null then
    raise exception 'run 20261201100000_reminders_by_add_task_permission.sql first';
  end if;

  -- points: the weekly registering target only with the permission
  v_def := pg_get_functiondef('public._engineer_points(uuid,date,boolean)'::regprocedure);
  if position('_site_recorder_any' in v_def) = 0 then
    if position(v_old in v_def) = 0 then
      raise exception '_engineer_points: "%" not found — run 20261130110000_points_control_panel.sql first, or send its definition', v_old;
    end if;
    execute replace(v_def, v_old,
      'if v_team and notify._site_recorder_any(p_uid) and v_end >= v_from then');
  end if;

  -- adding a site task: only on a project where he has it (admins always)
  v_def := pg_get_functiondef('public.create_site_task(uuid,text,uuid,uuid,date,integer,uuid)'::regprocedure);
  if position('_site_recorder' in v_def) = 0 then
    if v_def !~ '\mbegin\M' then
      raise exception 'create_site_task: no begin — stopped. Send its definition.';
    end if;
    execute regexp_replace(v_def, '\mbegin\M',
      $r$begin
  if auth.uid() is not null and not public.sec_is_admin()
     and not notify._site_recorder(auth.uid(), p_project_id) then
    raise exception 'ما عندكش صلاحية إضافة مهمة في المشروع هذا' using errcode = '42501';
  end if;$r$);
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

-- who has the weekly registering target now (has "إضافة مهمة" somewhere)
select coalesce(r.name, '(no role)') as role,
       notify._site_recorder_any(x.id) as registering_target,
       count(*) as people
  from public.users x
  left join public.roles r on r.id = x.role_id
 where x.party_type = 'company'::public.party_type_enum
   and x.status <> 'inactive'::public.user_status_enum
   and exists (select 1 from tasks._count_projects(x.id))
 group by 1, 2
 order by 2 desc, 1;
