-- =====================================================================
-- 17:00 workers check: who recorded, who didn't, and how often (2026-11-28)
-- =====================================================================
--   tasks.workers_day_check — one row per engineer per working day:
--     projects (on his team), missing (no number written), the names,
--     acked_at (he pressed "تم" on the home banner).
--   notify.check_workers_day() — 17:00 Tripoli, not Friday. Writes the
--     day's row for everyone; whoever still has projects with no workers
--     gets "ما تسجلش عدد العمال اليوم" + "هذي المرة الثانية هالشهر".
--   public.my_workers_miss() — the engineer's latest miss he hasn't
--     acknowledged (last 7 days), for the banner on his home.
--   public.ack_workers_miss(day) — "تم": hides it (and older ones).
--   public.workers_misses_report(month) — admin: each engineer, how many
--     days checked / missed this month, the last miss, the days.
--   "Engineer" = an active company user on the team of an active/paused
--   project (tasks._count_projects), same as the 12:00 / 15:00 reminders.
--   The count starts from the first 17:00 run; no history is guessed.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- The record
-- ---------------------------------------------------------------------
create table if not exists tasks.workers_day_check (
  day           date not null,
  user_id       uuid not null references public.users(id) on delete cascade,
  projects      int  not null,
  missing       int  not null,
  missing_names text,
  checked_at    timestamptz not null default now(),
  acked_at      timestamptz,
  primary key (day, user_id)
);
create index if not exists workers_day_check_user_idx
  on tasks.workers_day_check (user_id, day desc);

-- read only through the functions below
alter table tasks.workers_day_check enable row level security;
revoke all on tasks.workers_day_check from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The notification
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('work.workers_missed', 'ما تسجلش عدد العمال اليوم', 'tasks', 'reminder', 'high', array['company'],
   array['inapp', 'push'], interval '20 hours', 'none',
   'اليوم ما تسجلش عدد العمال',
   '{{payload.text}}', 'workers_digest', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, updated_at = now();

-- "الأولى، الثانية …" for "هذي المرة …"
create or replace function tasks._nth_ar(p_n int)
returns text
language sql
immutable
set search_path to ''
as $$
  select case when p_n between 1 and 10
              then (array['الأولى','الثانية','الثالثة','الرابعة','الخامسة',
                          'السادسة','السابعة','الثامنة','التاسعة','العاشرة'])[p_n]
              else 'رقم ' || p_n end
$$;

-- ---------------------------------------------------------------------
-- 17:00 — the check
-- ---------------------------------------------------------------------
create or replace function notify.check_workers_day()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_day   date := (now() at time zone 'Africa/Tripoli')::date;
  v_month date := date_trunc('month', (now() at time zone 'Africa/Tripoli')::date)::date;
  u       record;
  v_nth   int;
  v_n     int := 0;
begin
  if extract(isodow from v_day) = 5 then
    return 0; -- Friday
  end if;

  for u in
    select x.id as user_id,
           count(*) as projects,
           count(*) filter (where not exists (
             select 1 from tasks.project_daily_workers w
              where w.project_id = c.project_id and w.day = v_day)) as missing,
           string_agg(p.name, '، ' order by p.name) filter (where not exists (
             select 1 from tasks.project_daily_workers w
              where w.project_id = c.project_id and w.day = v_day)) as names
      from public.users x
      cross join lateral tasks._count_projects(x.id) c
      join public.projects p on p.id = c.project_id
     where x.party_type = 'company'::public.party_type_enum
       and x.status <> 'inactive'::public.user_status_enum
     group by x.id
  loop
    insert into tasks.workers_day_check (day, user_id, projects, missing, missing_names)
    values (v_day, u.user_id, u.projects, u.missing, u.names)
    on conflict (day, user_id) do update
       set projects = excluded.projects, missing = excluded.missing,
           missing_names = excluded.missing_names, checked_at = now();

    continue when u.missing = 0;

    select count(*) into v_nth
      from tasks.workers_day_check k
     where k.user_id = u.user_id and k.missing > 0 and k.day between v_month and v_day;

    v_n := v_n + notify.emit('work.workers_missed', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'workers_digest', 'include_actor', true,
                         'payload', jsonb_build_object(
                           'text', case when u.missing = 1 then 'مشروع ' || u.names
                                        else u.missing || ' مشاريع: ' || u.names end
                                   || ' — هذي المرة ' || tasks._nth_ar(v_nth) || ' هالشهر',
                           'missing', u.missing, 'nth', v_nth),
                         'dedup_suffix', 'missed:' || v_day::text));
  end loop;
  return v_n;
end $$;

revoke all on function notify.check_workers_day() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The banner on his home
-- ---------------------------------------------------------------------
create or replace function public.my_workers_miss()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
           'day', k.day, 'missing', k.missing, 'names', k.missing_names,
           'nth', (select count(*) from tasks.workers_day_check k2
                    where k2.user_id = k.user_id and k2.missing > 0
                      and k2.day between date_trunc('month', k.day)::date and k.day))
    from tasks.workers_day_check k
   where k.user_id = auth.uid() and k.missing > 0 and k.acked_at is null
     and k.day >= (now() at time zone 'Africa/Tripoli')::date - 7
   order by k.day desc
   limit 1
$$;

create or replace function public.ack_workers_miss(p_day date)
returns void
language sql
security definer
set search_path to ''
as $$
  update tasks.workers_day_check
     set acked_at = now()
   where user_id = auth.uid() and day <= p_day and missing > 0 and acked_at is null
$$;

revoke all on function public.my_workers_miss() from public, anon;
revoke all on function public.ack_workers_miss(date) from public, anon;
grant execute on function public.my_workers_miss() to authenticated;
grant execute on function public.ack_workers_miss(date) to authenticated;

-- ---------------------------------------------------------------------
-- The admin: each engineer, this month
-- ---------------------------------------------------------------------
create or replace function public.workers_misses_report(p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_from date := date_trunc('month', coalesce(p_month, (now() at time zone 'Africa/Tripoli')::date))::date;
  v_to   date := (v_from + interval '1 month')::date - 1;
begin
  if auth.uid() is null or not public.sec_is_company()
     or not (public.sec_is_admin() or public.can_i('view_all_project_teams')) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', r.user_id, 'name', contracts._person_name(u.first_name, u.last_name),
             'checked', r.checked, 'missed', r.missed, 'last_missed', r.last_missed,
             'days', r.days)
           order by r.missed desc, u.first_name)
      from (select k.user_id,
                   count(*) as checked,
                   count(*) filter (where k.missing > 0) as missed,
                   max(k.day) filter (where k.missing > 0) as last_missed,
                   coalesce(jsonb_agg(k.day order by k.day desc) filter (where k.missing > 0), '[]'::jsonb) as days
              from tasks.workers_day_check k
             where k.day between v_from and v_to
             group by k.user_id) r
      join public.users u on u.id = r.user_id), '[]'::jsonb);
end $$;

revoke all on function public.workers_misses_report(date) from public, anon;
grant execute on function public.workers_misses_report(date) to authenticated;

notify pgrst, 'reload schema';

commit;

-- 17:00 Tripoli = 15:00 UTC
select cron.schedule('egc-workers-check', '0 15 * * *', 'select notify.check_workers_day()');

select jobname, schedule, active from cron.job where jobname = 'egc-workers-check';
