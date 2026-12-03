-- =====================================================================
-- The engineer responsible for a site task — and handing tasks to other
-- engineers (2026-11-25)
-- =====================================================================
-- Every site task now has ONE responsible engineer
-- (tasks.site_task_engineer). Who created it doesn't matter; what counts
-- is who is responsible: his "المهام", his points, the contractor's
-- postponements go to him, the workers count is his.
--
-- Anyone in the company can create a task for another engineer — open,
-- no permission (decided 2026-11-25) — with or without a contractor,
-- trade and dates. The engineer is notified; a task with no contractor
-- waits in his "المهام" under "تحتاج مقاول" until he picks one.
--
--   tasks.site_task_engineer(task, engineer)   + backfill (who handed it)
--   tasks._site_engineer(task)
--   create_site_task(… , p_engineer_id)        contractor optional for another engineer
--   set_site_task_contractor(task, contractor, trade)
--   site_task_engineers(project)               the project's engineers
--   my_site_tasks                              by responsible engineer
--   _site_followed / _postpone_decider / my_work_tasks / points: by him
--   event site_task.assigned
-- Needs 20261125120000 … 20261125170000.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 2. The responsible engineer
-- ---------------------------------------------------------------------
create table if not exists tasks.site_task_engineer (
  task_id     uuid primary key references tasks.tasks(id) on delete cascade,
  engineer_id uuid not null,
  set_at      timestamptz not null default now()
);
create index if not exists site_task_engineer_engineer_idx on tasks.site_task_engineer (engineer_id);
alter table tasks.site_task_engineer enable row level security;
revoke all on tasks.site_task_engineer from public, anon, authenticated;

-- the tasks handed so far: whoever handed them
insert into tasks.site_task_engineer (task_id, engineer_id, set_at)
select distinct on (sc.task_id) sc.task_id, sc.added_by, sc.added_at
  from tasks.task_site_contractors sc
 where sc.added_by is not null
 order by sc.task_id, sc.added_at
on conflict (task_id) do nothing;

create or replace function tasks._site_engineer(p_task_id uuid)
returns uuid
language sql
stable security definer
set search_path to ''
as $$
  select e.engineer_id from tasks.site_task_engineer e where e.task_id = p_task_id;
$$;
revoke all on function tasks._site_engineer(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Following, points, postponements: by the responsible engineer
-- ---------------------------------------------------------------------
create or replace function tasks._site_followed(p_user uuid)
returns table (task_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  select ta.task_id from tasks.task_assignees ta where ta.user_id = p_user
  union
  select i.task_id
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
   where i.removed_in_version is null and a.created_by = p_user and i.task_id is not null
  union
  select e.task_id from tasks.site_task_engineer e where e.engineer_id = p_user
  union
  select sc.task_id from tasks.task_site_contractors sc where sc.added_by = p_user
  union
  select sc.task_id
    from tasks.task_site_contractors sc
    join tasks.tasks t on t.id = sc.task_id
    join public.team_assignments tm on tm.project_id = t.project_id and tm.person_id = p_user
$$;

create or replace function public._postpone_decider(p_task_id uuid)
returns uuid
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(
    (select a.created_by
       from contracts.agreement_items i
       join contracts.agreements a on a.id = i.agreement_id
      where i.task_id = p_task_id and i.removed_in_version is null
      limit 1),
    tasks._site_engineer(p_task_id),
    (select sc.added_by
       from tasks.task_site_contractors sc
      where sc.task_id = p_task_id and sc.added_by is not null
      order by sc.added_at desc
      limit 1));
$$;

-- points: the tasks he is responsible for
do $$
declare
  v_def text;
  v_old text := 'from (select distinct sc.task_id from tasks.task_site_contractors sc
             where sc.added_by = p_uid) ta';
begin
  select pg_get_functiondef('public._engineer_points(uuid, date, boolean)'::regprocedure) into v_def;
  if position('site_task_engineer' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception '_engineer_points: expected text not found — run 20261125120000 first';
  end if;
  execute replace(v_def, v_old,
    'from (select e.task_id from tasks.site_task_engineer e
             where e.engineer_id = p_uid) ta');
end $$;

-- the "المقاولين" tab: + the tasks he is responsible for
do $$
declare
  v_def text;
  v_old text := 'and (sc.added_by = v_me or tasks._on_team(k.project_id, v_me))';
begin
  select pg_get_functiondef('public.my_work_tasks(text, text)'::regprocedure) into v_def;
  if position('tasks._site_engineer' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'my_work_tasks: expected text not found — run 20261125170000 first';
  end if;
  execute replace(v_def, v_old,
    'and (sc.added_by = v_me or tasks._site_engineer(k.id) = v_me or tasks._on_team(k.project_id, v_me))');
end $$;

-- ---------------------------------------------------------------------
-- 4. Creating: for me, or for another engineer of the project;
--    the contractor is optional then
-- ---------------------------------------------------------------------
drop function if exists public.create_site_task(uuid, text, uuid, uuid, date, int);

create or replace function public.create_site_task(
  p_project_id    uuid,
  p_title         text,
  p_contractor_id uuid default null,
  p_speciality_id uuid default null,
  p_start         date default null,
  p_days          int  default null,
  p_engineer_id   uuid default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_eng   uuid := coalesce(p_engineer_id, auth.uid());
  v_board uuid;
  v_task  uuid;
  v_user  uuid;
  v_title text;
  v_start date := coalesce(p_start, (now() at time zone 'Africa/Tripoli')::date);
begin
  if v_me is null or not public.sec_is_company() then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  if not exists (select 1 from public.projects p where p.id = p_project_id) then
    raise exception 'المشروع مش موجود' using errcode = 'P0002';
  end if;
  if v_eng <> v_me then
    -- open to anyone (no permission)
    if not exists (select 1 from public.users u
                    where u.id = v_eng and u.party_type = 'company'::public.party_type_enum
                      and u.status <> 'inactive'::public.user_status_enum) then
      raise exception 'المهندس مش موجود' using errcode = 'P0002';
    end if;
  elsif p_contractor_id is null then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  if p_contractor_id is not null
     and not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'المقاول مش موجود' using errcode = 'P0002';
  end if;
  if p_days is not null and (p_days < 1 or p_days > 365) then
    raise exception 'كم يوم تاخذ؟ من 1 لين 365' using errcode = '22023';
  end if;

  v_board := tasks._site_board(p_project_id);
  v_task := contracts._create_task(p_project_id, v_board, null, p_title);
  update tasks.tasks
     set start_date = case when p_start is not null or p_contractor_id is not null or v_eng = v_me
                           then (v_start::timestamp at time zone 'Africa/Tripoli') end,
         due_date   = case when p_days is not null
                           then ((v_start + p_days - 1)::timestamp at time zone 'Africa/Tripoli') end
   where id = v_task
  returning title into v_title;

  insert into tasks.site_task_engineer (task_id, engineer_id) values (v_task, v_eng);

  if p_contractor_id is not null then
    insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
    values (v_task, p_contractor_id, v_me, p_speciality_id);
    if p_speciality_id is not null
       and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
      insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
    end if;
    select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
    if v_user is not null then
      insert into tasks.task_assignees (task_id, user_id) values (v_task, v_user);
    end if;
  end if;

  if v_eng <> v_me then
    perform notify.emit('site_task.assigned', jsonb_build_object('type', 'user', 'id', v_eng),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'task', 'entity_id', v_task, 'project_id', p_project_id,
        'dedup_suffix', v_task::text,
        'payload', jsonb_build_object(
          'title', v_title,
          'text', (select p.name from public.projects p where p.id = p_project_id)
                  || case when p_contractor_id is null then ' — ناقصة مقاول، اختاره' else '' end)));
  end if;
  return v_task;
end $$;

-- A task with no contractor yet: its engineer (or the project's team, or
-- the admin) picks one
create or replace function public.set_site_task_contractor(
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
  if exists (select 1 from tasks.task_site_contractors sc where sc.task_id = p_task_id) then
    raise exception 'المهمة هذي عليها مقاول' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
  values (p_task_id, p_contractor_id, v_me, p_speciality_id);
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;
  -- no start yet: from today
  update tasks.tasks
     set start_date = coalesce(start_date, ((now() at time zone 'Africa/Tripoli')::date::timestamp at time zone 'Africa/Tripoli'))
   where id = p_task_id;
  select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
  if v_user is not null
     and not exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_user) then
    insert into tasks.task_assignees (task_id, user_id) values (p_task_id, v_user);
  end if;
end $$;

-- The engineers of a project (for "المهندس المسؤول")
create or replace function public.site_task_engineers(p_project_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'name', contracts._person_name(u.first_name, u.last_name))
         order by u.first_name, u.last_name), '[]'::jsonb)
    from public.users u
   where public.sec_is_company()
     and u.party_type = 'company'::public.party_type_enum
     and u.status <> 'inactive'::public.user_status_enum
     and exists (select 1 from public.team_assignments ta
                  where ta.project_id = p_project_id and ta.person_id = u.id);
$$;

-- ---------------------------------------------------------------------
-- 5. "المهام": by the responsible engineer; the contractor may be missing
-- ---------------------------------------------------------------------
create or replace function public.my_site_tasks(p_when text default 'now')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', x.id, 'title', x.title,
             'project_id', x.project_id, 'project_name', x.project_name,
             'category', x.cat,
             'start_date', x.start_day, 'due_date', x.due_day,
             'contractor_id', x.contractor_id, 'contractor_name', x.contractor_name,
             'speciality', x.speciality, 'speciality_id', x.speciality_id,
             'mine', x.engineer_id = v_me,
             'engineer_name', contracts._person_name(en.first_name, en.last_name),
             'workers_today', x.workers_today,
             'late_days', case
                            when x.cat = 'active' and x.due_day < v_today then v_today - x.due_day
                            when x.cat = 'not_started' and x.start_day < v_today then v_today - x.start_day
                          end,
             'late_kind', case
                            when x.cat = 'active' and x.due_day < v_today then 'finish'
                            when x.cat = 'not_started' and x.start_day < v_today then 'start'
                          end)
           order by x.project_name nulls last,
                    case x.cat when 'active' then 0 when 'not_started' then 1 else 2 end,
                    coalesce(x.due_day, x.start_day) nulls last, x.title)
      from (
        select t.id, t.title, t.project_id, p.name as project_name, s.category::text as cat,
               (t.start_date at time zone 'Africa/Tripoli')::date as start_day,
               (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
               sc.contractor_id, contracts._person_name(c.first_name, c.last_name) as contractor_name,
               sp.name as speciality, sc.speciality_id, e.engineer_id,
               (select sum(w.workers) from tasks.task_daily_workers w
                 where w.task_id = t.id and w.day = v_today) as workers_today
          from tasks.site_task_engineer e
          join tasks.tasks t on t.id = e.task_id
          join tasks.statuses s on s.id = t.status_id
          left join lateral (
            select x.contractor_id, x.speciality_id
              from tasks.task_site_contractors x
             where x.task_id = t.id
             order by x.added_at
             limit 1
          ) sc on true
          left join public.contractors c on c.id = sc.contractor_id
          left join public.projects p on p.id = t.project_id
          left join public.specialities sp on sp.id = sc.speciality_id
         -- his, and everything in the projects he is on the team of
         where (e.engineer_id = v_me or tasks._on_team(t.project_id, v_me))
           and public._task_live(t.id)
           and case p_when
                 when 'now' then s.category::text = 'active'
                                 or (s.category::text = 'not_started'
                                     and (sc.contractor_id is null
                                          or t.start_date is null
                                          or (t.start_date at time zone 'Africa/Tripoli')::date <= v_today + 2))
                 when 'upcoming' then s.category::text = 'not_started'
                                      and sc.contractor_id is not null
                                      and (t.start_date at time zone 'Africa/Tripoli')::date > v_today + 2
                 when 'done' then s.category::text in ('done', 'closed')
                                  and (t.completed_at is null or t.completed_at > now() - interval '60 days')
                 else false
               end
      ) x
      left join public.users en on en.id = x.engineer_id), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 6. The notification
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('site_task.assigned', 'سندولك مهمة', 'tasks', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'سندولك مهمة: {{payload.title}}',
   '{{payload.text}}', 'task', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.create_site_task(uuid, text, uuid, uuid, date, int, uuid)',
    'public.set_site_task_contractor(uuid, uuid, uuid)',
    'public.site_task_engineers(uuid)',
    'public.my_site_tasks(text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
