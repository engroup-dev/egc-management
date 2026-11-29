-- =====================================================================
-- Workers on site — how many came today, per task and contractor
-- (2026-11-24)
-- =====================================================================
-- The engineer writes, each day, how many workers each contractor has
-- on each task he follows. The admin and the engineer watch the pace
-- from the desktop.
--
--   Which contractor works a task:
--     * the task is on an agreement → that agreement's contractor, only.
--     * otherwise → the contractor(s) the engineer put on it from the
--       site ("اختار المقاول"), often before any agreement. He can put
--       more than one and change them. When he later makes an agreement
--       for that contractor in that project, the form ticks those tasks.
--
--   tasks.task_site_contractors   task ↔ contractor, from the site
--   tasks.task_daily_workers      one row per task + contractor + day
--
--   my_site_workers()             the engineer's home card: tasks in
--                                 progress or due to start (today or
--                                 earlier), with today's numbers
--   task_site_workers(task)       the task page: contractors, today,
--                                 the last 14 days
--   record_site_workers(...)      save a number (today or yesterday)
--   add/remove_task_site_contractor, site_contractor_options
--   site_contractor_tasks(project, contractor)  for the agreement form
--   site_workers_report(from, to, project)      desktop report
--   notify.send_site_workers_reminder()         11:00, not Fridays: to
--                                 every engineer with a task "قيد التنفيذ"
--                                 not counted (or with no contractor yet).
--   On the phone's home, under "تحتاج موافقتك", a line "سجّل عدد العمال
--   اليوم" stays while a task in progress has no number today; pressed,
--   it opens the list to fill — every day, until the task is finished.
--
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Tables (read and written only through the functions below)
-- ---------------------------------------------------------------------
create table if not exists tasks.task_site_contractors (
  task_id       uuid not null references tasks.tasks(id) on delete cascade,
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  added_by      uuid,
  added_at      timestamptz not null default now(),
  primary key (task_id, contractor_id)
);
create index if not exists task_site_contractors_contractor_idx on tasks.task_site_contractors (contractor_id);

create table if not exists tasks.task_daily_workers (
  id            uuid primary key default gen_random_uuid(),
  task_id       uuid not null references tasks.tasks(id) on delete cascade,
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  day           date not null,
  workers       int  not null check (workers between 0 and 500),
  recorded_by   uuid,
  recorded_at   timestamptz not null default now(),
  unique (task_id, contractor_id, day)
);
create index if not exists task_daily_workers_day_idx on tasks.task_daily_workers (day);

alter table tasks.task_site_contractors enable row level security;
alter table tasks.task_daily_workers enable row level security;
revoke all on tasks.task_site_contractors from public, anon, authenticated;
revoke all on tasks.task_daily_workers from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------
create or replace function tasks._today()
returns date language sql stable set search_path to '' as $$
  select (now() at time zone 'Africa/Tripoli')::date
$$;

-- Who works this task: the agreement's contractor, else the site ones.
create or replace function tasks._task_contractors(p_task uuid)
returns table (contractor_id uuid, contractor_name text, via text)
language sql
stable security definer
set search_path to ''
as $$
  with ag as (
    select a.contractor_id
      from contracts.agreement_items i
      join contracts.agreements a on a.id = i.agreement_id
     where i.task_id = p_task and i.removed_in_version is null
     limit 1
  )
  select c.id, contracts._person_name(c.first_name, c.last_name), 'agreement'
    from ag join public.contractors c on c.id = ag.contractor_id
  union all
  select c.id, contracts._person_name(c.first_name, c.last_name), 'site'
    from tasks.task_site_contractors sc
    join public.contractors c on c.id = sc.contractor_id
   where sc.task_id = p_task
     and not exists (select 1 from ag)
$$;

-- The tasks an engineer follows on site (any status).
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
  select sc.task_id from tasks.task_site_contractors sc where sc.added_by = p_user
$$;

-- May this user write the numbers / contractors of this task?
create or replace function tasks._site_can(p_task uuid, p_user uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select p_user is not null
     and (public.sec_is_admin()
          or exists (select 1 from tasks._site_followed(p_user) f where f.task_id = p_task))
$$;

-- The card's tasks for one engineer on one day: live, no live subtasks
-- (the workers are on the subtasks), in progress or due to start by today.
create or replace function tasks._site_card_tasks(p_user uuid, p_day date)
returns table (task_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  select t.id
    from tasks._site_followed(p_user) f
    join tasks.tasks t on t.id = f.task_id
    join tasks.statuses s on s.id = t.status_id
   where public._task_live(t.id)
     and (s.category::text = 'active'
          or (s.category::text = 'not_started'
              and t.start_date is not null
              and (t.start_date at time zone 'Africa/Tripoli')::date <= p_day))
     and not exists (select 1 from tasks.tasks ch
                      where ch.parent_task_id = t.id and public._task_live(ch.id))
$$;

revoke all on function tasks._today() from public, anon;
revoke all on function tasks._task_contractors(uuid) from public, anon, authenticated;
revoke all on function tasks._site_followed(uuid) from public, anon, authenticated;
revoke all on function tasks._site_can(uuid, uuid) from public, anon, authenticated;
revoke all on function tasks._site_card_tasks(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. The engineer's home card
-- ---------------------------------------------------------------------
create or replace function public.my_site_workers()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me  uuid := auth.uid();
  v_day date := tasks._today();
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', t.id,
             'title', t.title,
             'project_id', t.project_id,
             'project_name', p.name,
             'category', s.category::text,
             'start_date', (t.start_date at time zone 'Africa/Tripoli')::date,
             'contractors', coalesce((
                select jsonb_agg(jsonb_build_object(
                         'contractor_id', tc.contractor_id,
                         'name', tc.contractor_name,
                         'via', tc.via,
                         'workers', w.workers)
                       order by tc.contractor_name)
                  from tasks._task_contractors(t.id) tc
                  left join tasks.task_daily_workers w
                         on w.task_id = t.id and w.contractor_id = tc.contractor_id and w.day = v_day), '[]'::jsonb))
           order by p.name nulls last, t.title)
      from tasks._site_card_tasks(v_me, v_day) ct
      join tasks.tasks t on t.id = ct.task_id
      join tasks.statuses s on s.id = t.status_id
      left join public.projects p on p.id = t.project_id), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 4. The task page
-- ---------------------------------------------------------------------
create or replace function public.task_site_workers(p_task_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me  uuid := auth.uid();
  v_day date := tasks._today();
begin
  if v_me is null or not public.sec_is_company() then
    return null;
  end if;
  return jsonb_build_object(
    'today', v_day,
    'can_edit', tasks._site_can(p_task_id, v_me),
    'contractors', coalesce((
      select jsonb_agg(jsonb_build_object(
               'contractor_id', tc.contractor_id,
               'name', tc.contractor_name,
               'via', tc.via,
               'today', (select w.workers from tasks.task_daily_workers w
                          where w.task_id = p_task_id and w.contractor_id = tc.contractor_id and w.day = v_day),
               'yesterday', (select w.workers from tasks.task_daily_workers w
                              where w.task_id = p_task_id and w.contractor_id = tc.contractor_id and w.day = v_day - 1))
             order by tc.contractor_name)
        from tasks._task_contractors(p_task_id) tc), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', w.day,
               'contractor_id', w.contractor_id,
               'name', contracts._person_name(c.first_name, c.last_name),
               'workers', w.workers)
             order by w.day desc, c.first_name)
        from tasks.task_daily_workers w
        join public.contractors c on c.id = w.contractor_id
       where w.task_id = p_task_id and w.day >= v_day - 13), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 5. Writing
-- ---------------------------------------------------------------------
create or replace function public.record_site_workers(
  p_task_id uuid, p_contractor_id uuid, p_workers int, p_day date default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me  uuid := auth.uid();
  v_day date := coalesce(p_day, tasks._today());
begin
  if not tasks._site_can(p_task_id, v_me) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  if v_day not in (tasks._today(), tasks._today() - 1) then
    raise exception 'تقدر تسجل اليوم ولا أمس بس' using errcode = '22023';
  end if;
  if p_workers is null or p_workers < 0 or p_workers > 500 then
    raise exception 'عدد العمال غلط' using errcode = '22023';
  end if;
  if not exists (select 1 from tasks._task_contractors(p_task_id) tc where tc.contractor_id = p_contractor_id) then
    raise exception 'المقاول هذا مش مربوط بالمهمة' using errcode = '22023';
  end if;
  insert into tasks.task_daily_workers (task_id, contractor_id, day, workers, recorded_by, recorded_at)
  values (p_task_id, p_contractor_id, v_day, p_workers, v_me, now())
  on conflict (task_id, contractor_id, day)
  do update set workers = excluded.workers, recorded_by = excluded.recorded_by, recorded_at = now();
end $$;

create or replace function public.add_task_site_contractor(p_task_id uuid, p_contractor_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if not public.sec_is_company() or v_me is null then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  -- an engineer may put a contractor on a task he is on; the admin anywhere
  if not (public.sec_is_admin()
          or exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_me)
          or tasks._site_can(p_task_id, v_me)) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  if exists (select 1 from contracts.agreement_items i
              where i.task_id = p_task_id and i.removed_in_version is null) then
    raise exception 'المهمة هذي عليها اتفاقية — مقاولها هو مقاول الاتفاقية' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'المقاول مش موجود' using errcode = 'P0002';
  end if;
  insert into tasks.task_site_contractors (task_id, contractor_id, added_by)
  values (p_task_id, p_contractor_id, v_me)
  on conflict do nothing;
end $$;

-- Taking a contractor off keeps the days already counted for him.
create or replace function public.remove_task_site_contractor(p_task_id uuid, p_contractor_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not tasks._site_can(p_task_id, auth.uid()) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  delete from tasks.task_site_contractors
   where task_id = p_task_id and contractor_id = p_contractor_id;
end $$;

-- The picker: contractors by name / phone
create or replace function public.site_contractor_options(p_search text default null)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name)
      from (
        select c.id, contracts._person_name(c.first_name, c.last_name) as name
          from public.contractors c
         where v_q is null
            or contracts._person_name(c.first_name, c.last_name) ilike '%' || v_q || '%'
         order by 2
         limit 50
      ) x), '[]'::jsonb);
end $$;

-- The agreement form: the tasks this contractor already works on site
create or replace function public.site_contractor_tasks(p_project_id uuid, p_contractor_id uuid)
returns uuid[]
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(array_agg(sc.task_id), '{}')
    from tasks.task_site_contractors sc
    join tasks.tasks t on t.id = sc.task_id
   where sc.contractor_id = p_contractor_id
     and t.project_id = p_project_id
     and public.sec_is_company()
$$;

-- ---------------------------------------------------------------------
-- 6. Desktop report: the admin sees all, an engineer his own tasks
-- ---------------------------------------------------------------------
create or replace function public.site_workers_report(
  p_from date, p_to date, p_project_id uuid default null)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_admin boolean := public.sec_is_admin();
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  if p_to < p_from or p_to - p_from > 92 then
    raise exception 'اختار مدة لين 3 شهور' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'day', w.day,
             'task_id', w.task_id,
             'task_title', t.title,
             'project_id', t.project_id,
             'project_name', p.name,
             'contractor_id', w.contractor_id,
             'contractor_name', contracts._person_name(c.first_name, c.last_name),
             'workers', w.workers,
             'recorded_by', contracts._person_name(u.first_name, u.last_name))
           order by w.day, p.name, t.title)
      from tasks.task_daily_workers w
      join tasks.tasks t on t.id = w.task_id
      join public.contractors c on c.id = w.contractor_id
      left join public.projects p on p.id = t.project_id
      left join public.users u on u.id = w.recorded_by
     where w.day between p_from and p_to
       and (p_project_id is null or t.project_id = p_project_id)
       and (v_admin or exists (select 1 from tasks._site_followed(v_me) f where f.task_id = w.task_id))), '[]'::jsonb);
end $$;

-- The tasks behind the report that were NOT counted on a day (the gaps)
create or replace function public.site_workers_missing(p_day date default null)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_day   date := coalesce(p_day, tasks._today());
  v_admin boolean := public.sec_is_admin();
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(distinct jsonb_build_object(
             'task_id', t.id, 'task_title', t.title, 'project_name', p.name,
             'engineer', contracts._person_name(u.first_name, u.last_name)))
      from public.users u
      cross join lateral tasks._site_card_tasks(u.id, v_day) ct
      join tasks.tasks t on t.id = ct.task_id
      left join public.projects p on p.id = t.project_id
      join tasks.statuses s on s.id = t.status_id
     where u.party_type = 'company'::public.party_type_enum
       and u.status <> 'inactive'::public.user_status_enum
       and (v_admin or u.id = v_me)
       and s.category::text = 'active'
       and (not exists (select 1 from tasks._task_contractors(t.id))
            or exists (select 1 from tasks._task_contractors(t.id) tc
                        where not exists (select 1 from tasks.task_daily_workers w
                                           where w.task_id = t.id and w.contractor_id = tc.contractor_id
                                             and w.day = v_day)))), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.my_site_workers()',
    'public.task_site_workers(uuid)',
    'public.record_site_workers(uuid, uuid, int, date)',
    'public.add_task_site_contractor(uuid, uuid)',
    'public.remove_task_site_contractor(uuid, uuid)',
    'public.site_contractor_options(text)',
    'public.site_contractor_tasks(uuid, uuid)',
    'public.site_workers_report(date, date, uuid)',
    'public.site_workers_missing(date)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 7. The 11:00 reminder — every working day, can't be turned off
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('work.workers_reminder', 'تذكير عدد العمال', 'tasks', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '20 hours', 'none',
   'ما تنساش تسجّل عدد عمالك اليوم',
   '{{payload.text}}', 'workers_digest', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

delete from notify.deep_links where app_id = 'company_rn' and entity_type = 'workers_digest';
insert into notify.deep_links (entity_type, app_id, party_type, path_template, list_path) values
  ('workers_digest', 'company_rn', 'company', null, '/(root)/(company)/(tabs)/home');

create or replace function notify.send_site_workers_reminder()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_day date := tasks._today();
  u     record;
  v_n   int := 0;
begin
  if extract(isodow from v_day) = 5 then
    return 0; -- Friday
  end if;
  for u in
    -- every task "قيد التنفيذ" he follows, until it is finished: a
    -- contractor with no number today, or no contractor picked yet
    select x.id as user_id, count(distinct t.task_id) as missing
      from public.users x
      cross join lateral tasks._site_card_tasks(x.id, v_day) t
      join tasks.tasks k on k.id = t.task_id
      join tasks.statuses s on s.id = k.status_id
     where x.party_type = 'company'::public.party_type_enum
       and x.status <> 'inactive'::public.user_status_enum
       and s.category::text = 'active'
       and (not exists (select 1 from tasks._task_contractors(t.task_id))
            or exists (select 1 from tasks._task_contractors(t.task_id) tc
                        where not exists (select 1 from tasks.task_daily_workers w
                                           where w.task_id = t.task_id and w.contractor_id = tc.contractor_id
                                             and w.day = v_day)))
     group by x.id
  loop
    v_n := v_n + notify.emit('work.workers_reminder', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'workers_digest', 'include_actor', true,
                         'payload', jsonb_build_object(
                           'text', case when u.missing = 1 then 'باقي مهمة وحدة ما سجّلتش فيها العمال'
                                        else 'باقي ' || u.missing || ' مهام ما سجّلتش فيها العمال' end,
                           'missing', u.missing),
                         'dedup_suffix', v_day::text));
  end loop;
  return v_n;
end $$;
revoke all on function notify.send_site_workers_reminder() from public, anon, authenticated;

-- 09:00 UTC = 11:00 Tripoli
select cron.unschedule('egc-site-workers') where exists (select 1 from cron.job where jobname = 'egc-site-workers');
select cron.schedule('egc-site-workers', '0 9 * * *', 'select notify.send_site_workers_reminder()');

notify pgrst, 'reload schema';

commit;
