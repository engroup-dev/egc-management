-- =====================================================================
-- "إضافة مهمة" on for admins by default — the same way as reports
-- =====================================================================
-- The app shows the project page's "إضافة مهمة" tile with
-- manage_project_tasks on that project. Admins (and Manager) now hold it
-- on every project through their role, like generate_project_reports
-- (20261118130000). Engineers still get it per project from the
-- desktop's "صلاحيات تطبيق الهاتف" tab, and a per-person switch there
-- can still turn it off for one admin on one project.
--
-- Safe to run more than once. Run on STAGING (EGC Clone) only.
-- =====================================================================

insert into public.role_permission_grants (role_id, permission_id, allowed, scope)
select r.id, p.id, true, 'all_projects'
  from public.roles r
  cross join public.permission_catalog p
 where p.name = 'manage_project_tasks'
   and (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
        or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%مدير عام%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%إدارة%')
   and not exists (select 1 from public.role_permission_grants g
                    where g.role_id = r.id and g.permission_id = p.id);

update public.role_permission_grants g
   set allowed = true, scope = 'all_projects'
  from public.roles r, public.permission_catalog p
 where g.role_id = r.id and g.permission_id = p.id
   and p.name = 'manage_project_tasks'
   and (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
        or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%مدير عام%'
        or coalesce(to_jsonb(r) ->> 'name', '') like '%إدارة%');

-- Check: which roles hold it now
select r.name as role, p.name as permission, g.allowed, g.scope
  from public.role_permission_grants g
  join public.roles r on r.id = g.role_id
  join public.permission_catalog p on p.id = g.permission_id
 where p.name in ('manage_project_tasks', 'generate_project_reports')
 order by p.name, r.name;
