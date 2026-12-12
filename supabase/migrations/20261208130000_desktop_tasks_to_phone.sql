-- =====================================================================
-- Desktop tasks on the engineers' phones (2026-12-08)
-- =====================================================================
--   One migration in place of 20261208100000 / 110000 / 120000 (ad1a346):
--   the same feature, only the final versions, with these changes.
--
--   What it does
--     * A task added to a project on the desktop ("إضافة مهمة", or a
--       template put on a board) becomes a site task: the phone shows it on
--       home while current, under "الجاية" while it starts later. The
--       desktop calls publish_desktop_tasks(ids) after creating them.
--     * Its responsible engineer = the first assignee who has
--       "إضافة مهمة جديدة" on that project. Nobody like that → no
--       responsible; one assigned later becomes it (and is notified).
--     * Notified: the responsible; for a task with nobody, the project's
--       people who have "إضافة مهمة جديدة". One notification per person
--       ("سندولك 12 مهام" for a template), never to the one who added it.
--     * A contractor assigned on the desktop is the task's contractor on
--       the phone too.
--     * "تعديل المقاول" (change_site_task_contractor): the engineer swaps a
--       wrong contractor; not when the task is in an agreement.
--
--   Changed from ad1a346
--     * A desktop task never counts as REGISTERED by its engineer (points,
--       the engineer page, the 11:30 reminder). FINISHING it counts, like
--       any site task he's responsible for.
--     * The responsible is never an admin, someone without the switch, or
--       a contractor's account (was: the assignee with the lowest id).
--     * A task with nobody notifies only the people with the switch on
--       that project (was: the whole team, admins and suppliers included).
--     * The team's extra right to act (_site_can) is only for desktop tasks
--       with nobody responsible, and only for those people (was: every
--       site task, every team member).
--     * publish_desktop_tasks publishes only what the caller may: admin,
--       created by him, or on the project's team (was: any task id).
--     * No temp table; no backfill (nothing was published before this).
--
--   Older tasks are not touched. If a patched function doesn't have the
--   expected text, nothing is applied.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. A site task's engineer may be empty; desktop tasks are flagged
-- ---------------------------------------------------------------------
alter table tasks.site_task_engineer alter column engineer_id drop not null;
alter table tasks.site_task_engineer add column if not exists from_desktop boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. One notification for several tasks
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

-- ---------------------------------------------------------------------
-- 3. Who is responsible for a desktop task: the first assignee with
--    "إضافة مهمة جديدة" on its project (_site_recorder: never an admin)
-- ---------------------------------------------------------------------
create or replace function tasks._desktop_responsible(p_task_id uuid, p_project_id uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $$
  select ta.user_id
    from tasks.task_assignees ta
   where ta.task_id = p_task_id
     and not exists (select 1 from public.contractors c where c.user_id = ta.user_id)
     and notify._site_recorder(ta.user_id, p_project_id)
   order by ta.assigned_at, ta.user_id
   limit 1;
$$;
revoke all on function tasks._desktop_responsible(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Publish: called by the desktop after it created project tasks
-- ---------------------------------------------------------------------
create or replace function public.publish_desktop_tasks(p_task_ids uuid[])
returns int
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me  uuid := auth.uid();
  v_ids uuid[];
  r     record;
begin
  if v_me is null or not public.sec_is_company() then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  if p_task_ids is null or cardinality(p_task_ids) = 0 then
    return 0;
  end if;

  -- project tasks not on the phone yet, that he may publish
  with ins as (
    insert into tasks.site_task_engineer (task_id, engineer_id, from_desktop)
    select t.id, tasks._desktop_responsible(t.id, t.project_id), true
      from tasks.tasks t
     where t.id = any (p_task_ids)
       and t.project_id is not null
       and not t.is_template
       and (public.sec_is_admin() or t.created_by = v_me or tasks._on_team(t.project_id, v_me))
    on conflict (task_id) do nothing
    returning task_id
  )
  select coalesce(array_agg(task_id), '{}') into v_ids from ins;

  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  -- a contractor put on the task on the desktop is its contractor on the phone
  insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
  select ta.task_id, c.id, v_me,
         (select cs.speciality_id from public.contractor_specialities cs
           where cs.contractor_id = c.id limit 1)
    from tasks.task_assignees ta
    join public.contractors c on c.user_id = ta.user_id
   where ta.task_id = any (v_ids)
  on conflict (task_id, contractor_id) do nothing;

  -- who hears: each task's responsible; for a task with nobody, the
  -- project's people with "إضافة مهمة جديدة". One per person and project.
  for r in
    select x.uid, x.project_id, count(*) as n,
           (array_agg(x.title order by x.title))[1] as title,
           (array_agg(x.task_id order by x.title))[1] as task_id,
           bool_or(x.open) as some_open
      from (
        select e.engineer_id as uid, t.project_id, t.title, t.id as task_id, false as open
          from tasks.site_task_engineer e
          join tasks.tasks t on t.id = e.task_id
         where e.task_id = any (v_ids) and e.engineer_id is not null
        union
        select tm.person_id, t.project_id, t.title, t.id, true
          from tasks.site_task_engineer e
          join tasks.tasks t on t.id = e.task_id
          join public.team_assignments tm on tm.project_id = t.project_id
          join public.users u on u.id = tm.person_id
         where e.task_id = any (v_ids) and e.engineer_id is null
           and u.status <> 'inactive'::public.user_status_enum
           and notify._site_recorder(tm.person_id, t.project_id)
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

  return cardinality(v_ids);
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
-- 5. Someone assigned on a desktop task after it was published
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

  -- only someone with "إضافة مهمة جديدة" there becomes the responsible
  select t.project_id, t.title into v_project, v_title from tasks.tasks t where t.id = new.task_id;
  if not notify._site_recorder(new.user_id, v_project) then
    return new;
  end if;

  update tasks.site_task_engineer e
     set engineer_id = new.user_id, set_at = now()
   where e.task_id = new.task_id and e.from_desktop and e.engineer_id is null;
  if not found then
    return new;
  end if;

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
-- 6. "تعديل المقاول": swap a wrong contractor (not in an agreement)
-- ---------------------------------------------------------------------
create or replace function public.change_site_task_contractor(
  p_task_id uuid, p_contractor_id uuid, p_speciality_id uuid default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me   uuid := auth.uid();
  v_user uuid;
begin
  if not tasks._site_can(p_task_id, v_me) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  if exists (select 1 from contracts.agreement_items i
              where i.task_id = p_task_id and i.removed_in_version is null) then
    raise exception 'المهمة هذي في اتفاقية، المقاول متاعها من الاتفاقية' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;

  -- the old contractor(s) off the task, with their app accounts
  delete from tasks.task_assignees ta
   using tasks.task_site_contractors sc, public.contractors c
   where sc.task_id = p_task_id and c.id = sc.contractor_id
     and c.user_id is not null and ta.task_id = p_task_id and ta.user_id = c.user_id
     and sc.contractor_id <> p_contractor_id;
  delete from tasks.task_site_contractors sc
   where sc.task_id = p_task_id and sc.contractor_id <> p_contractor_id;

  if not exists (select 1 from tasks.task_site_contractors sc where sc.task_id = p_task_id) then
    insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
    values (p_task_id, p_contractor_id, v_me, p_speciality_id);
  end if;
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;

  select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
  if v_user is not null
     and not exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_user) then
    insert into tasks.task_assignees (task_id, user_id) values (p_task_id, v_user);
  end if;
end $$;

revoke all on function public.change_site_task_contractor(uuid, uuid, uuid) from public, anon;
grant execute on function public.change_site_task_contractor(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Who may act on a site task: + a desktop task with nobody responsible,
--    for the project's people with "إضافة مهمة جديدة"
-- ---------------------------------------------------------------------
create or replace function tasks._site_can(p_task uuid, p_user uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select p_user is not null
     and (public.sec_is_admin()
          or exists (select 1 from tasks._site_followed(p_user) f where f.task_id = p_task)
          or exists (select 1 from tasks.site_task_engineer e
                       join tasks.tasks t on t.id = e.task_id
                      where e.task_id = p_task and e.from_desktop and e.engineer_id is null
                        and notify._site_recorder(p_user, t.project_id)))
$$;
revoke all on function tasks._site_can(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Patches in LIVE definitions
-- ---------------------------------------------------------------------
do $$
declare
  v_def  text;
  v_head text;
  v_cut  int;
  v_now_old constant text := 'sc.contractor_id is null';
  v_up_old  constant text := 'and sc.contractor_id is not null';
begin
  -- my_site_tasks: a desktop task follows its start date (now / upcoming)
  -- like a task with a contractor, not "always now"
  v_def := pg_get_functiondef('public.my_site_tasks(text)'::regprocedure);
  if position('e.from_desktop' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_now_old, ''))) / length(v_now_old) <> 1
       or (length(v_def) - length(replace(v_def, v_up_old, ''))) / length(v_up_old) <> 1 then
      raise exception 'my_site_tasks: expected text not found once — nothing applied';
    end if;
    v_def := replace(v_def, v_up_old, 'and (sc.contractor_id is not null or e.from_desktop)');
    v_def := replace(v_def, v_now_old, '(sc.contractor_id is null and not e.from_desktop)');
    execute v_def;
  end if;

  -- points: a desktop task is not one he REGISTERED (part 1 only;
  -- part 2, finishing, counts it)
  v_def := pg_get_functiondef('public._engineer_points(uuid,date,boolean)'::regprocedure);
  if position('from_desktop' in v_def) = 0 then
    v_cut := strpos(v_def, '-- 2.');
    if v_cut = 0 then
      raise exception '_engineer_points: "-- 2." not found — nothing applied';
    end if;
    v_head := left(v_def, v_cut - 1);
    if (length(v_head) - length(replace(v_head, 'where e.engineer_id = p_uid', ''))) / length('where e.engineer_id = p_uid') <> 1 then
      raise exception '_engineer_points: registering line not found once — nothing applied';
    end if;
    execute replace(v_head, 'where e.engineer_id = p_uid', 'where e.engineer_id = p_uid and not e.from_desktop')
            || substr(v_def, v_cut);
  end if;

  -- the engineer page's week-by-week registering
  v_def := pg_get_functiondef('public.perf_engineer_detail(uuid,date)'::regprocedure);
  if position('from_desktop' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, 'where e.engineer_id = p_user_id', ''))) / length('where e.engineer_id = p_user_id') <> 1 then
      raise exception 'perf_engineer_detail: registering line not found once — nothing applied';
    end if;
    execute replace(v_def, 'where e.engineer_id = p_user_id', 'where e.engineer_id = p_user_id and not e.from_desktop');
  end if;

  -- the 11:30 "سجّل مهامك": counts only what he registered himself
  v_def := pg_get_functiondef('notify.send_tasks_weekly_reminder()'::regprocedure);
  if position('from_desktop' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, 'where e.engineer_id = x.id', ''))) / length('where e.engineer_id = x.id') <> 1 then
      raise exception 'send_tasks_weekly_reminder: count line not found once — nothing applied';
    end if;
    execute replace(v_def, 'where e.engineer_id = x.id', 'where e.engineer_id = x.id and not e.from_desktop');
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

-- check: every line true
select
  (select is_nullable = 'YES' from information_schema.columns
    where table_schema = 'tasks' and table_name = 'site_task_engineer' and column_name = 'engineer_id') as engineer_optional,
  to_regprocedure('public.publish_desktop_tasks(uuid[])') is not null as publish_fn,
  to_regprocedure('public.change_site_task_contractor(uuid,uuid,uuid)') is not null as change_fn,
  position('e.from_desktop' in pg_get_functiondef('public.my_site_tasks(text)'::regprocedure)) > 0 as lists_patched,
  position('from_desktop' in pg_get_functiondef('public._engineer_points(uuid,date,boolean)'::regprocedure)) > 0 as points_patched,
  position('from_desktop' in pg_get_functiondef('public.perf_engineer_detail(uuid,date)'::regprocedure)) > 0 as page_patched,
  position('from_desktop' in pg_get_functiondef('notify.send_tasks_weekly_reminder()'::regprocedure)) > 0 as reminder_patched;
