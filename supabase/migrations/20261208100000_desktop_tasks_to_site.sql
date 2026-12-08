-- =====================================================================
-- Desktop "إضافة مهمة" → the engineers' phone (2026-12-08)
--
-- A task added from the desktop to a project now shows on the phone the
-- same way a site task ("سند مهمة") does — on home while current, under
-- "الجاية" while it starts later — and its engineers get a notification:
--   * with a responsible (assignee): he sees it as his; the project's
--     team sees it too; the notification goes to him.
--   * with nobody: the project's team sees it; every team member is
--     notified.
-- Only tasks added from now on: by "إضافة مهمة" or by putting a template
-- on a board (the desktop calls publish_desktop_tasks with the new ids).
-- Older tasks are not touched. A template sends one notification per
-- person ("سندولك 12 مهام"), not one per task.
--
--   1. site_task_engineer.engineer_id may be empty, + from_desktop flag
--   2. publish_desktop_tasks(tasks) / publish_desktop_task(task)
--   3. a responsible picked later on such a task → he becomes it + notified
--   4. my_site_tasks: a desktop task follows its dates (now / upcoming)
-- Run on STAGING (EGC Clone) first.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1.
-- ---------------------------------------------------------------------
alter table tasks.site_task_engineer alter column engineer_id drop not null;
alter table tasks.site_task_engineer add column if not exists from_desktop boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. Called by the desktop after it created tasks: one by "إضافة مهمة",
--    or many by a template (apply / push). One notification per person:
--    one task → "سندولك مهمة: <title>", several → "سندولك N مهام".
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('site_tasks.assigned_many', 'سندولك مهام', 'tasks', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'سندولك {{payload.count}} مهام',
   '{{payload.text}}', 'project', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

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
           where ta.task_id = t.id order by ta.user_id limit 1)
    from tasks.tasks t
   where t.id = any (p_task_ids)
     and t.project_id is not null
     and not t.is_template
     and not exists (select 1 from tasks.site_task_engineer e where e.task_id = t.id);

  insert into tasks.site_task_engineer (task_id, engineer_id, from_desktop)
  select task_id, engineer_id, true from pg_temp._published
  on conflict (task_id) do nothing;
  get diagnostics v_count = row_count;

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

-- one task ("إضافة مهمة")
create or replace function public.publish_desktop_task(p_task_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  select public.publish_desktop_tasks(array[p_task_id]);
$$;

revoke all on function public.publish_desktop_task(uuid) from public, anon;
grant execute on function public.publish_desktop_task(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. A desktop task with nobody gets a responsible later
-- ---------------------------------------------------------------------
create or replace function tasks._desktop_task_assigned()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_project uuid;
  v_title   text;
begin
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

drop trigger if exists desktop_task_assigned on tasks.task_assignees;
create trigger desktop_task_assigned
  after insert on tasks.task_assignees
  for each row execute function tasks._desktop_task_assigned();

-- ---------------------------------------------------------------------
-- 4. my_site_tasks: a site task with no contractor is always "now"; a
--    desktop task goes by its start date like one with a contractor.
--    Patched in its LIVE definition; stops if the text is not there.
-- ---------------------------------------------------------------------
do $$
declare
  v_def text;
  v_now_old text := 'sc.contractor_id is null';
  v_up_old  text := 'and sc.contractor_id is not null';
begin
  select pg_get_functiondef('public.my_site_tasks(text)'::regprocedure) into v_def;
  if position('e.from_desktop' in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_now_old, ''))) / length(v_now_old) <> 1
     or (length(v_def) - length(replace(v_def, v_up_old, ''))) / length(v_up_old) <> 1 then
    raise exception 'my_site_tasks: expected text not found once — send the live definition';
  end if;
  v_def := replace(v_def, v_up_old, 'and (sc.contractor_id is not null or e.from_desktop)');
  v_def := replace(v_def, v_now_old, '(sc.contractor_id is null and not e.from_desktop)');
  execute v_def;
end $$;

notify pgrst, 'reload schema';

commit;

-- check: true, true, true
select
  (select is_nullable = 'YES' from information_schema.columns
    where table_schema = 'tasks' and table_name = 'site_task_engineer' and column_name = 'engineer_id') as engineer_optional,
  exists (select 1 from pg_proc where proname = 'publish_desktop_tasks') as publish_fn,
  position('e.from_desktop' in pg_get_functiondef('public.my_site_tasks(text)'::regprocedure)) > 0 as lists_patched;
