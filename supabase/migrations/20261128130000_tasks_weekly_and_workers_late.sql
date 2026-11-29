-- =====================================================================
-- Weekly task minimum + a second workers reminder (2026-11-28)
-- =====================================================================
--   1. 11:30 every day (not Friday): each engineer who wrote fewer than
--      6 site tasks this week (Saturday → today) gets
--      "ما تنساش تسجّل مهامك — سجّلت 2 من 6 هالأسبوع".
--      6 or more: nothing. The minimum is notify.config 'weekly_tasks_min'.
--      An engineer = an active company user on the team of an active or
--      paused project (the same people the workers reminder goes to).
--      A task counts = a site task he is the engineer of (site_task_engineer),
--      created this week, not deleted.
--   2. Workers reminder at 12:00 instead of 11:00.
--   3. 15:00: whoever still has projects with no workers written today
--      gets one more: "لسا ما سجّلتش عدد العمال".
-- Needs 20261124120000_site_workers.sql and 20261125180000_site_task_engineer.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- The minimum (the admin can change it from the notifications settings)
-- ---------------------------------------------------------------------
insert into notify.config (key, value, description_ar)
values ('weekly_tasks_min', '6'::jsonb, 'أقل عدد مهام يسجّلها المهندس في الأسبوع (من السبت)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- Event types
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('work.tasks_weekly', 'تذكير تسجيل المهام', 'tasks', 'reminder', 'high', array['company'],
   array['inapp', 'push'], interval '20 hours', 'none',
   'ما تنساش تسجّل مهامك',
   '{{payload.text}}', 'tasks_digest', true, true),
  ('work.workers_late', 'تذكير ثاني لعدد العمال', 'tasks', 'reminder', 'high', array['company'],
   array['inapp', 'push'], interval '20 hours', 'none',
   'لسا ما سجّلتش عدد العمال',
   '{{payload.text}}', 'workers_digest', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, updated_at = now();

-- the tasks reminder opens "شغلي" on the phone
delete from notify.deep_links where app_id = 'company_rn' and entity_type = 'tasks_digest';
insert into notify.deep_links (entity_type, app_id, party_type, path_template, list_path) values
  ('tasks_digest', 'company_rn', 'company', null, '/(root)/(company)/(tabs)/my-work');

-- ---------------------------------------------------------------------
-- 1. 11:30 — fewer than the minimum this week
-- ---------------------------------------------------------------------
create or replace function notify.send_tasks_weekly_reminder()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_day   date := (now() at time zone 'Africa/Tripoli')::date;
  -- Saturday of this week (isodow: Sat 6, Sun 7, Mon 1 … Thu 4)
  v_week  date := v_day - ((extract(isodow from v_day)::int + 1) % 7);
  v_min   int := coalesce((notify.cfg('weekly_tasks_min') #>> '{}')::int, 6);
  u       record;
  v_n     int := 0;
begin
  if extract(isodow from v_day) = 5 or v_min <= 0 then
    return 0; -- Friday, or switched off
  end if;
  for u in
    select x.id as user_id,
           (select count(*) from tasks.site_task_engineer e
              join tasks.tasks t on t.id = e.task_id
             where e.engineer_id = x.id
               and not t.is_archived and not t.is_template
               and (t.created_at at time zone 'Africa/Tripoli')::date between v_week and v_day) as done
      from public.users x
     where x.party_type = 'company'::public.party_type_enum
       and x.status <> 'inactive'::public.user_status_enum
       and exists (select 1 from tasks._count_projects(x.id))
  loop
    continue when u.done >= v_min;
    v_n := v_n + notify.emit('work.tasks_weekly', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'tasks_digest', 'include_actor', true,
                         'payload', jsonb_build_object(
                           'text', case when u.done = 0
                                        then 'ما سجّلت حتى مهمة هالأسبوع — المطلوب ' || v_min
                                        else 'سجّلت ' || u.done || ' من ' || v_min || ' هالأسبوع — زيد مهامك' end,
                           'done', u.done, 'min', v_min),
                         'dedup_suffix', v_day::text));
  end loop;
  return v_n;
end $$;

revoke all on function notify.send_tasks_weekly_reminder() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. 15:00 — still no workers on some of his projects
-- ---------------------------------------------------------------------
create or replace function notify.send_site_workers_late()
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
    v_n := v_n + notify.emit('work.workers_late', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'workers_digest', 'include_actor', true,
                         'payload', jsonb_build_object(
                           'text', case when u.missing = 1 then 'مشروع ' || u.names
                                        else u.missing || ' مشاريع: ' || u.names end,
                           'missing', u.missing),
                         'dedup_suffix', 'late:' || v_day::text));
  end loop;
  return v_n;
end $$;

revoke all on function notify.send_site_workers_late() from public, anon, authenticated;

commit;

-- ---------------------------------------------------------------------
-- Schedule (Tripoli = UTC+2)
-- ---------------------------------------------------------------------
select cron.schedule('egc-tasks-weekly',   '30 9 * * *', 'select notify.send_tasks_weekly_reminder()'); -- 11:30
select cron.schedule('egc-site-workers',   '0 10 * * *', 'select notify.send_site_workers_reminder()'); -- 12:00
select cron.schedule('egc-site-workers-late', '0 13 * * *', 'select notify.send_site_workers_late()'); -- 15:00

-- check
select jobname, schedule, active from cron.job
 where jobname in ('egc-work-morning', 'egc-tasks-weekly', 'egc-site-workers', 'egc-site-workers-late')
 order by schedule;
