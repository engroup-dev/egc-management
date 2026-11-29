-- =====================================================================
-- Workers per PROJECT and contractor — not per task (2026-11-26)
-- =====================================================================
-- Decided: each day, in each project, how many workers each contractor
-- had on site. One number per project + contractor + day, shared by the
-- project's team (whoever writes it; anyone of them may correct it).
-- The contractor is any contractor (a general search, or a new one) —
-- not only those with tasks or an agreement there. Starts fresh: the
-- numbers written per task stay where they are, unused.
--
--   tasks.project_daily_workers            the numbers
--   my_worker_projects()                   his projects, today's status
--   project_workers_day(project)           today's rows + the recent ones
--   record_project_workers(project, contractor, workers, day, trade)
--   remove_project_workers(project, contractor, day)
--   project_workers_report(from, to, project)   desktop
--   project_workers_missing()                   desktop: not counted today
--   notify.send_site_workers_reminder()   11:00: every project on his team
--                                         with nothing written today
--   admin_site_overview()                 the admin's home, from these
-- Needs 20261124120000 … 20261126140000.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create table if not exists tasks.project_daily_workers (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  day           date not null,
  workers       int  not null check (workers between 0 and 500),
  recorded_by   uuid,
  recorded_at   timestamptz not null default now(),
  unique (project_id, contractor_id, day)
);
create index if not exists project_daily_workers_day_idx on tasks.project_daily_workers (day);
alter table tasks.project_daily_workers enable row level security;
revoke all on tasks.project_daily_workers from public, anon, authenticated;

-- may this user write the numbers of this project?
create or replace function tasks._can_count(p_project_id uuid, p_user uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select p_user is not null and (public.sec_is_admin() or tasks._on_team(p_project_id, p_user));
$$;
revoke all on function tasks._can_count(uuid, uuid) from public, anon, authenticated;

-- the projects he counts: on his team, not cancelled / long finished
create or replace function tasks._count_projects(p_user uuid)
returns table (project_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  select p.id
    from public.projects p
   where exists (select 1 from public.team_assignments ta
                  where ta.project_id = p.id and ta.person_id = p_user)
     and p.status::text in ('active', 'paused');
$$;
revoke all on function tasks._count_projects(uuid) from public, anon, authenticated;

-- a contractor's trade (the first one)
create or replace function tasks._contractor_trade(p_contractor_id uuid)
returns text
language sql
stable security definer
set search_path to ''
as $$
  select s.name
    from public.contractor_specialities cs
    join public.specialities s on s.id = cs.speciality_id
   where cs.contractor_id = p_contractor_id
   limit 1;
$$;
revoke all on function tasks._contractor_trade(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The engineer's screens
-- ---------------------------------------------------------------------
create or replace function public.my_worker_projects()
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
             'project_id', p.id, 'name', p.name,
             'contractors', (select count(*) from tasks.project_daily_workers w
                              where w.project_id = p.id and w.day = v_today),
             'workers', (select sum(w.workers) from tasks.project_daily_workers w
                          where w.project_id = p.id and w.day = v_today))
           order by p.name)
      from tasks._count_projects(v_me) c
      join public.projects p on p.id = c.project_id), '[]'::jsonb);
end $$;

-- today's rows, then the contractors written in this project in the last
-- 14 days (so tomorrow he finds them ready), each with the trade
create or replace function public.project_workers_day(p_project_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if not tasks._can_count(p_project_id, v_me) then
    raise exception 'المشروع هذا مش في فريقك' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'project', (select jsonb_build_object('id', p.id, 'name', p.name) from public.projects p where p.id = p_project_id),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'contractor_id', x.contractor_id,
               'name', contracts._person_name(c.first_name, c.last_name),
               'trade', tasks._contractor_trade(x.contractor_id),
               'today', x.today,
               'last', x.last_n,
               'last_day', x.last_day)
             order by (x.today is null), c.first_name, c.last_name)
        from (
          select w.contractor_id,
                 max(w.workers) filter (where w.day = v_today) as today,
                 (array_agg(w.workers order by w.day desc) filter (where w.day < v_today))[1] as last_n,
                 max(w.day) filter (where w.day < v_today) as last_day
            from tasks.project_daily_workers w
           where w.project_id = p_project_id
             and w.day >= v_today - 14
           group by w.contractor_id
        ) x
        join public.contractors c on c.id = x.contractor_id), '[]'::jsonb));
end $$;

create or replace function public.record_project_workers(
  p_project_id uuid, p_contractor_id uuid, p_workers int,
  p_day date default null, p_speciality_id uuid default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_day   date := coalesce(p_day, v_today);
begin
  if not tasks._can_count(p_project_id, v_me) then
    raise exception 'المشروع هذا مش في فريقك' using errcode = '42501';
  end if;
  if v_day not in (v_today, v_today - 1) then
    raise exception 'تقدر تسجل اليوم ولا أمس بس' using errcode = '22023';
  end if;
  if p_workers is null or p_workers < 0 or p_workers > 500 then
    raise exception 'عدد العمال غلط' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  -- a contractor with no trade keeps the one picked here
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;
  insert into tasks.project_daily_workers (project_id, contractor_id, day, workers, recorded_by, recorded_at)
  values (p_project_id, p_contractor_id, v_day, p_workers, v_me, now())
  on conflict (project_id, contractor_id, day)
  do update set workers = excluded.workers, recorded_by = excluded.recorded_by, recorded_at = now();
end $$;

create or replace function public.remove_project_workers(p_project_id uuid, p_contractor_id uuid, p_day date default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_day   date := coalesce(p_day, v_today);
begin
  if not tasks._can_count(p_project_id, v_me) then
    raise exception 'المشروع هذا مش في فريقك' using errcode = '42501';
  end if;
  if v_day not in (v_today, v_today - 1) then
    raise exception 'تقدر تبدّل اليوم ولا أمس بس' using errcode = '22023';
  end if;
  delete from tasks.project_daily_workers
   where project_id = p_project_id and contractor_id = p_contractor_id and day = v_day;
end $$;

-- ---------------------------------------------------------------------
-- The desktop
-- ---------------------------------------------------------------------
create or replace function public.project_workers_report(p_from date, p_to date, p_project_id uuid default null)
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
             'project_id', w.project_id, 'project_name', p.name,
             'contractor_id', w.contractor_id,
             'contractor_name', contracts._person_name(c.first_name, c.last_name),
             'trade', tasks._contractor_trade(w.contractor_id),
             'workers', w.workers,
             'recorded_by', contracts._person_name(u.first_name, u.last_name))
           order by w.day, p.name, c.first_name)
      from tasks.project_daily_workers w
      join public.projects p on p.id = w.project_id
      join public.contractors c on c.id = w.contractor_id
      left join public.users u on u.id = w.recorded_by
     where w.day between p_from and p_to
       and (p_project_id is null or w.project_id = p_project_id)
       and (v_admin or tasks._on_team(w.project_id, v_me))), '[]'::jsonb);
end $$;

-- projects nobody counted today, with the engineers who should
create or replace function public.project_workers_missing()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_admin boolean := public.sec_is_admin();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'project_id', p.id, 'project_name', p.name,
             'engineers', (select string_agg(distinct contracts._person_name(u.first_name, u.last_name), '، ')
                             from public.team_assignments ta
                             join public.users u on u.id = ta.person_id
                            where ta.project_id = p.id
                              and u.party_type = 'company'::public.party_type_enum
                              and u.status <> 'inactive'::public.user_status_enum))
           order by p.name)
      from public.projects p
     where p.status::text in ('active', 'paused')
       and exists (select 1 from public.team_assignments ta where ta.project_id = p.id)
       and (v_admin or tasks._on_team(p.id, v_me))
       and not exists (select 1 from tasks.project_daily_workers w
                        where w.project_id = p.id and w.day = v_today)), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.my_worker_projects()',
    'public.project_workers_day(uuid)',
    'public.record_project_workers(uuid, uuid, int, date, uuid)',
    'public.remove_project_workers(uuid, uuid, date)',
    'public.project_workers_report(date, date, uuid)',
    'public.project_workers_missing()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 11:00: every project on his team with nothing written today
-- ---------------------------------------------------------------------
update notify.event_types
   set title_template = 'ما تنساش تسجّل عدد العمال اليوم', updated_at = now()
 where key = 'work.workers_reminder';

create or replace function notify.send_site_workers_reminder()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_day date := (now() at time zone 'Africa/Tripoli')::date;
  u     record;
  v_n   int := 0;
begin
  if extract(isodow from v_day) = 5 then
    return 0; -- Friday
  end if;
  for u in
    select x.id as user_id,
           count(*) as missing,
           string_agg(p.name, '، ' order by p.name) as names
      from public.users x
      cross join lateral tasks._count_projects(x.id) c
      join public.projects p on p.id = c.project_id
     where x.party_type = 'company'::public.party_type_enum
       and x.status <> 'inactive'::public.user_status_enum
       and not exists (select 1 from tasks.project_daily_workers w
                        where w.project_id = c.project_id and w.day = v_day)
     group by x.id
  loop
    v_n := v_n + notify.emit('work.workers_reminder', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'workers_digest', 'include_actor', true,
                         'payload', jsonb_build_object(
                           'text', case when u.missing = 1 then 'مشروع ' || u.names
                                        else u.missing || ' مشاريع: ' || u.names end,
                           'missing', u.missing),
                         'dedup_suffix', v_day::text));
  end loop;
  return v_n;
end $$;
revoke all on function notify.send_site_workers_reminder() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The admin's home, from the project numbers (same shape as before)
-- ---------------------------------------------------------------------
create or replace function public.admin_site_overview()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_admin boolean := public.sec_is_admin();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_after boolean := (now() at time zone 'Africa/Tripoli')::time >= time '11:00'
                     and extract(isodow from (now() at time zone 'Africa/Tripoli')::date) <> 5;
  v_out   jsonb;
begin
  if v_me is null or not public.sec_is_company() then
    return null;
  end if;

  with st as (            -- the site tasks he sees
    select e.task_id, e.engineer_id, e.set_at, t.title, t.project_id, p.name as project_name,
           s.category::text as cat,
           (t.start_date at time zone 'Africa/Tripoli')::date as start_day,
           (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
           exists (select 1 from tasks.task_site_contractors sc where sc.task_id = e.task_id) as has_contractor
      from tasks.site_task_engineer e
      join tasks.tasks t on t.id = e.task_id
      join tasks.statuses s on s.id = t.status_id
      left join public.projects p on p.id = t.project_id
     where public._task_live(t.id)
       and (v_admin or tasks._on_team(t.project_id, v_me))
  ),
  open_t as (
    select st.*,
           ((st.cat = 'active' and st.due_day < v_today)
            or (st.cat = 'not_started' and st.start_day < v_today)) as late
      from st
     where st.cat in ('not_started', 'active')
  ),
  projs as (              -- the projects he sees, being worked
    select p.id, p.name
      from public.projects p
     where p.status::text in ('active', 'paused')
       and exists (select 1 from public.team_assignments ta where ta.project_id = p.id)
       and (v_admin or tasks._on_team(p.id, v_me))
  ),
  daily as (              -- workers per day, all his projects, 14 days
    select w.day, sum(w.workers) as n
      from tasks.project_daily_workers w
     where w.day >= v_today - 13 and w.project_id in (select id from projs)
     group by w.day
  ),
  per_proj as (           -- the drop, per project: this week vs the one before
    select d.project_id,
           avg(d.n) filter (where d.day >= v_today - 6) as now_avg,
           avg(d.n) filter (where d.day <  v_today - 6) as prev_avg,
           count(*) filter (where d.day >= v_today - 6 and d.n = 0) as zeros
      from (select w.project_id, w.day, sum(w.workers) as n
              from tasks.project_daily_workers w
             where w.day >= v_today - 13 and w.project_id in (select id from projs)
             group by w.project_id, w.day) d
     group by d.project_id
  ),
  engs as (               -- the engineers on those projects
    select distinct ta.person_id as engineer_id
      from public.team_assignments ta
      join public.users u on u.id = ta.person_id
     where ta.project_id in (select id from projs)
       and u.party_type = 'company'::public.party_type_enum
       and u.status <> 'inactive'::public.user_status_enum
       and (exists (select 1 from tasks.site_task_engineer e where e.engineer_id = ta.person_id)
            or exists (select 1 from tasks.project_daily_workers w where w.recorded_by = ta.person_id))
  ),
  eng as (
    select g.engineer_id,
           (select count(*) from open_t o where o.engineer_id = g.engineer_id) as tasks,
           (select count(*) from open_t o where o.engineer_id = g.engineer_id and o.late) as late,
           (select count(*) from tasks._count_projects(g.engineer_id) c
             where c.project_id in (select id from projs)
               and not exists (select 1 from tasks.project_daily_workers w
                                where w.project_id = c.project_id and w.day = v_today)) as missing
      from engs g
  )
  select jsonb_build_object(
    'today', v_today,
    'today_workers', (select n from daily where day = v_today),
    'week_avg', (select round(avg(n), 1) from daily where day >= v_today - 6),
    'prev_week_avg', (select round(avg(n), 1) from daily where day < v_today - 6),
    'tasks_active', (select count(*) from open_t where cat = 'active'),
    'tasks_late', (select count(*) from open_t where late),
    'tasks_no_contractor', (select count(*) from open_t where not has_contractor),
    'engineers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.engineer_id,
               'name', contracts._person_name(u.first_name, u.last_name),
               'tasks', g.tasks, 'late', g.late, 'missing', g.missing)
             order by g.missing desc, g.late desc, u.first_name)
        from eng g left join public.users u on u.id = g.engineer_id), '[]'::jsonb),
    'attention', coalesce((
      select jsonb_agg(a.x order by a.ord)
        from (
          select 1 as ord, jsonb_build_object(
                   'kind', 'missing', 'engineer', contracts._person_name(u.first_name, u.last_name),
                   'count', g.missing) as x
            from eng g left join public.users u on u.id = g.engineer_id
           where g.missing > 0 and v_after
          union all
          select 2, jsonb_build_object(
                   'kind', 'drop', 'title', pr.name, 'project', pr.name,
                   'prev', round(pp.prev_avg, 1), 'now', round(pp.now_avg, 1),
                   'pct', round(100 * (pp.now_avg - pp.prev_avg) / pp.prev_avg))
            from per_proj pp join projs pr on pr.id = pp.project_id
           where pp.prev_avg > 0 and pp.now_avg is not null and pp.now_avg <= pp.prev_avg * 0.7
          union all
          select 3, jsonb_build_object('kind', 'zero', 'title', pr.name, 'project', pr.name, 'days', pp.zeros)
            from per_proj pp join projs pr on pr.id = pp.project_id
           where pp.zeros > 0
          union all
          select 4, jsonb_build_object(
                   'kind', 'no_contractor', 'task_id', o.task_id, 'title', o.title, 'project', o.project_name,
                   'engineer', contracts._person_name(u.first_name, u.last_name),
                   'days', (v_today - (o.set_at at time zone 'Africa/Tripoli')::date))
            from open_t o left join public.users u on u.id = o.engineer_id
           where not o.has_contractor and o.set_at < now() - interval '2 days'
        ) a), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;

notify pgrst, 'reload schema';

commit;
