-- =====================================================================
-- "إضافة مهمة جديدة" — read exactly as the desktop switch shows it (2026-12-01)
-- =====================================================================
--   notify._site_recorder used can_do(), which also counts the project
--   role's defaults (Site Engineer …), so an engineer whose switch is OFF
--   on a project still counted there (Engineer 011: 3 of 3 instead of 2).
--   Now the same rule as the switch in "صلاحيات تطبيق الهاتف":
--     his own grant on that project for manage_project_tasks; if none,
--     for manage_tasks; if none → off. Admin roles never.
--   Everything built on it follows at once: the reminders, the 17:00
--   workers check and its points, the registering target, the phone's
--   "إنشاء مهمة" / workers card, create_site_task.
--   The last statement: each person, how many of his projects are on.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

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
     and coalesce(
           (select g.allowed
              from public.team_member_permission_grants g
              join public.permission_catalog pc on pc.id = g.permission_id
             where g.user_id = p_uid and g.project_id = p_project_id
               and pc.name = 'manage_project_tasks'
             limit 1),
           (select g.allowed
              from public.team_member_permission_grants g
              join public.permission_catalog pc on pc.id = g.permission_id
             where g.user_id = p_uid and g.project_id = p_project_id
               and pc.name = 'manage_tasks'
             limit 1),
           false);
$$;
revoke all on function notify._site_recorder(uuid, uuid) from public, anon, authenticated;

commit;

-- each person: on how many of his projects "إضافة مهمة" is on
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
