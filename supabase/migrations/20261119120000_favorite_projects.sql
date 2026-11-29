-- =====================================================================
-- Favorite projects — each person stars the projects they follow
-- =====================================================================
-- A per-person list (stored here, not on the phone, so it follows the
-- person to any device and the desktop can use it later).
--
--   public.user_favorite_projects   (user_id, project_id) — own rows only
--   public.my_favorite_projects()   the starred projects this person may
--                                   still open, with progress and late
--                                   counts, for the home's "مشاريعي المفضلة"
--
-- Needs 20261118150000_home_extras.sql (public._my_open_leaf_tasks).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create table if not exists public.user_favorite_projects (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, project_id)
);

alter table public.user_favorite_projects enable row level security;

drop policy if exists "favorites: own rows" on public.user_favorite_projects;
create policy "favorites: own rows" on public.user_favorite_projects
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on public.user_favorite_projects from public, anon;
grant select, insert, delete on public.user_favorite_projects to authenticated;

create or replace function public.my_favorite_projects()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if auth.uid() is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;

  return coalesce((
    with fav as (
      select p.id, p.name, f.created_at
        from public.user_favorite_projects f
        join public.projects p on p.id = f.project_id
       where f.user_id = auth.uid()
         and public.can_i('view_projects', p.id)
    ),
    w as (select * from public._my_open_leaf_tasks() where project_id in (select id from fav))
    select jsonb_agg(jsonb_build_object(
             'id', fav.id,
             'name', fav.name,
             'late_start', (select count(*) from w where w.project_id = fav.id
                              and w.category = 'not_started' and w.start_day < v_today),
             'overdue', (select count(*) from w where w.project_id = fav.id and w.due_day < v_today),
             'progress', (
               select case when count(*) = 0 then 0
                           else round(100.0 * count(*) filter (where s.category = 'done') / count(*)) end
                 from tasks.tasks k
                 join tasks.statuses s on s.id = k.status_id
                where k.project_id = fav.id
                  and not k.is_archived and not k.is_template
                  and not exists (select 1 from tasks.tasks c where c.parent_task_id = k.id and not c.is_archived)))
           order by fav.created_at)
      from fav), '[]'::jsonb);
end $$;

revoke all on function public.my_favorite_projects() from public, anon;
grant execute on function public.my_favorite_projects() to authenticated;

notify pgrst, 'reload schema';

commit;
