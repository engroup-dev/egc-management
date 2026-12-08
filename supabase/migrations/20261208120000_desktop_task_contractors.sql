-- =====================================================================
-- Desktop tasks on the phone (2026-12-08), after 20261208110000:
-- a contractor put on a task on the desktop is his app account among the
-- task's assignees; the phone reads a site task's contractor from
-- tasks.task_site_contractors. So:
--   1. publish_desktop_tasks: the responsible engineer is a company
--      assignee (never a contractor's account), and contractor assignees
--      become the task's site contractor.
--   2. A contractor assigned later on the desktop: the same.
--   3. The desktop tasks published so far are corrected.
-- Run on STAGING (EGC Clone) first.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1.
-- ---------------------------------------------------------------------
create or replace function public.publish_desktop_tasks(p_task_ids uuid[])
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_count int;
  r       record;
begin
  if v_me is null or not public.sec_is_company() then
    raise exception 'غير مسموح';
  end if;
  if p_task_ids is null or cardinality(p_task_ids) = 0 then
    return 0;
  end if;

  -- project tasks not on the phone yet; the responsible = an assignee
  create temp table if not exists _published (task_id uuid, project_id uuid, title text, engineer_id uuid)
    on commit drop;
  truncate pg_temp._published;

  insert into pg_temp._published (task_id, project_id, title, engineer_id)
  select t.id, t.project_id, t.title,
         (select ta.user_id from tasks.task_assignees ta
           where ta.task_id = t.id
             and not exists (select 1 from public.contractors c where c.user_id = ta.user_id)
           order by ta.user_id limit 1)
    from tasks.tasks t
   where t.id = any (p_task_ids)
     and t.project_id is not null
     and not t.is_template
     and not exists (select 1 from tasks.site_task_engineer e where e.task_id = t.id);

  insert into tasks.site_task_engineer (task_id, engineer_id, from_desktop)
  select task_id, engineer_id, true from pg_temp._published
  on conflict (task_id) do nothing;
  get diagnostics v_count = row_count;

  -- a contractor put on the task on the desktop (his account among the
  -- assignees) is the task's contractor on the phone too
  insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
  select pb.task_id, c.id, v_me,
         (select cs.speciality_id from public.contractor_specialities cs
           where cs.contractor_id = c.id limit 1)
    from pg_temp._published pb
    join tasks.task_assignees ta on ta.task_id = pb.task_id
    join public.contractors c on c.user_id = ta.user_id
  on conflict (task_id, contractor_id) do nothing;

  -- who hears: the responsible of each task; for a task with nobody, the
  -- project's team. Grouped per person and project → one notification.
  for r in
    select x.uid, x.project_id, count(*) as n, min(x.title) as title, min(x.task_id::text)::uuid as task_id,
           bool_or(x.engineer_id is null) as some_open
      from (
        select pb.engineer_id as uid, pb.project_id, pb.title, pb.task_id, pb.engineer_id
          from pg_temp._published pb
         where pb.engineer_id is not null
        union
        select tm.person_id, pb.project_id, pb.title, pb.task_id, pb.engineer_id
          from pg_temp._published pb
          join public.team_assignments tm on tm.project_id = pb.project_id
         where pb.engineer_id is null and tm.person_id is not null
      ) x
     where x.uid <> v_me
     group by x.uid, x.project_id
  loop
    if r.n = 1 then
      perform notify.emit('site_task.assigned', jsonb_build_object('type', 'user', 'id', r.uid),
        jsonb_build_object(
          'actor', v_me, 'entity_type', 'task', 'entity_id', r.task_id, 'project_id', r.project_id,
          'dedup_suffix', r.task_id::text,
          'payload', jsonb_build_object(
            'title', r.title,
            'text', coalesce((select p.name from public.projects p where p.id = r.project_id), '')
                    || case when r.some_open then ' — بدون مسؤول' else '' end)));
    else
      perform notify.emit('site_tasks.assigned_many', jsonb_build_object('type', 'user', 'id', r.uid),
        jsonb_build_object(
          'actor', v_me, 'entity_type', 'project', 'entity_id', r.project_id, 'project_id', r.project_id,
          'dedup_suffix', r.project_id::text || ':' || now()::text,
          'payload', jsonb_build_object(
            'count', r.n,
            'text', coalesce((select p.name from public.projects p where p.id = r.project_id), ''))));
    end if;
  end loop;

  return v_count;
end $$;

revoke all on function public.publish_desktop_tasks(uuid[]) from public, anon;
grant execute on function public.publish_desktop_tasks(uuid[]) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Someone assigned on a desktop task after it was published
-- ---------------------------------------------------------------------
create or replace function tasks._desktop_task_assigned()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_project    uuid;
  v_title      text;
  v_contractor uuid;
begin
  if not exists (select 1 from tasks.site_task_engineer e
                  where e.task_id = new.task_id and e.from_desktop) then
    return new;
  end if;

  -- a contractor's account: he is the task's contractor, not its engineer
  select c.id into v_contractor from public.contractors c where c.user_id = new.user_id limit 1;
  if v_contractor is not null then
    insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
    values (new.task_id, v_contractor, auth.uid(),
            (select cs.speciality_id from public.contractor_specialities cs
              where cs.contractor_id = v_contractor limit 1))
    on conflict (task_id, contractor_id) do nothing;
    return new;
  end if;

  update tasks.site_task_engineer e
     set engineer_id = new.user_id, set_at = now()
   where e.task_id = new.task_id and e.from_desktop and e.engineer_id is null;
  if not found then
    return new;
  end if;

  select t.project_id, t.title into v_project, v_title from tasks.tasks t where t.id = new.task_id;
  if new.user_id is distinct from auth.uid() then
    perform notify.emit('site_task.assigned', jsonb_build_object('type', 'user', 'id', new.user_id),
      jsonb_build_object(
        'actor', auth.uid(), 'entity_type', 'task', 'entity_id', new.task_id, 'project_id', v_project,
        'dedup_suffix', new.task_id::text || ':' || new.user_id::text,
        'payload', jsonb_build_object(
          'title', v_title,
          'text', (select p.name from public.projects p where p.id = v_project))));
  end if;
  return new;
end $$;

revoke all on function tasks._desktop_task_assigned() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Already published
-- ---------------------------------------------------------------------
-- a contractor's account taken as the engineer → a company assignee, or nobody
update tasks.site_task_engineer e
   set engineer_id = (select ta.user_id from tasks.task_assignees ta
                       where ta.task_id = e.task_id
                         and not exists (select 1 from public.contractors c where c.user_id = ta.user_id)
                       order by ta.user_id limit 1)
 where e.from_desktop
   and exists (select 1 from public.contractors c where c.user_id = e.engineer_id);

-- contractor assignees → the task's site contractor
insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
select e.task_id, c.id, null,
       (select cs.speciality_id from public.contractor_specialities cs
         where cs.contractor_id = c.id limit 1)
  from tasks.site_task_engineer e
  join tasks.task_assignees ta on ta.task_id = e.task_id
  join public.contractors c on c.user_id = ta.user_id
 where e.from_desktop
on conflict (task_id, contractor_id) do nothing;

notify pgrst, 'reload schema';

commit;

-- check: desktop tasks with a contractor assignee but no site contractor → 0
select count(*) as still_missing
  from tasks.site_task_engineer e
  join tasks.task_assignees ta on ta.task_id = e.task_id
  join public.contractors c on c.user_id = ta.user_id
 where e.from_desktop
   and not exists (select 1 from tasks.task_site_contractors sc where sc.task_id = e.task_id);
