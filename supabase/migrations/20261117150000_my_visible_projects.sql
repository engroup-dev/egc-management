-- =====================================================================
-- my_visible_projects(): the projects THIS person may open
-- =====================================================================
-- The field app chose between "all projects" and "my team's projects"
-- by role name (useCompanyView: admin/manager/finance → all). Its own
-- comments flag that as temporary, to become the scope on a
-- view_projects grant. This is that: one call, answered by the same
-- resolver every screen uses —
--   can_i('view_projects', project) walks role → department → person
--   (scope all_projects / team_projects_only) → project default →
--   team-member override, explicit deny winning.
-- So a grant changed on the desktop's permission screens changes the
-- list on the next refresh, per person, with no role names involved.
--
-- Company staff only (contractors and vendors have their own lists).
-- Definer so the projects row is readable here; the filter is can_i(),
-- which reads auth.uid() — nobody can ask on someone else's behalf.
-- =====================================================================

begin;

create or replace function public.my_visible_projects()
returns setof public.projects
language sql
stable security definer
set search_path to ''
as $$
  select p.*
    from public.projects p
   where public.sec_is_company()
     and public.can_i('view_projects', p.id)
   order by p.name;
$$;

revoke execute on function public.my_visible_projects() from public, anon;
grant execute on function public.my_visible_projects() to authenticated;

notify pgrst, 'reload schema';

commit;
