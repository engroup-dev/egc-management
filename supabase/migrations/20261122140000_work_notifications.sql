-- =====================================================================
-- Notifications — step 3 (agreed 2026-11-22)
-- =====================================================================
-- Built on the existing notify system (event types + watch rules +
-- notify.emit); nothing new to deliver them.
--
--   Every morning (07:00 Tripoli, not Fridays) — "شغلك اليوم":
--     each engineer and contractor: in progress · starts today ·
--     should have started · past its end. Replaces the old per-task
--     reminders (due soon / due today / overdue), switched off here so a
--     person gets one message, not five.
--   Penalty on a contractor (manual or delay) — critical, its own look;
--     opens his penalties page where he presses "شفتها".
--   Contractor said "كملت" → the agreement's engineer.
--   Engineer sent it back → the contractor (with the reason).
--   Payment approved / declined → contractor (rules already existed;
--     his link now opens اتفاقياتي).
--   New agreement → the contractor. New task → its assignee (existing).
--   Postponement asked / auto-accepted / decided (sent by the functions
--     in 20261122130000_postponements.sql).
--
-- Links: the company task page moved (/task/<id>); the contractor's task
-- links open شغلي.
--
-- Scheduling (pg_cron) — STAGING had no jobs at all. On production check
-- cron.job first: these names may already exist there under others.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Event types
-- ---------------------------------------------------------------------
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('penalty.created', 'غرامة على المقاول', 'finance', 'alert', 'critical', array['contractor'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'غرامة عليك: {{new.amount | money}} د.ل',
   'مشروع {{project.name}} — {{new.reason}}', 'penalty', true, true),

  ('item.done_requested', 'المقاول قال كملت', 'contracts', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'المقاول قال كملت — شوفها',
   '{{contractor.first_name}} {{contractor.last_name}}: {{task.title}} · {{project.name}}', 'task', true, true),

  ('item.done_rejected', 'المهندس رجّع الشغل', 'contracts', 'alert', 'high', array['contractor'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'المهندس رجّعلك الشغل',
   '{{task.title}} — {{new.reject_reason}}', 'task', true, true),

  ('agreement.created', 'اتفاقية جديدة', 'contracts', 'alert', 'high', array['contractor'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'عندك اتفاقية جديدة',
   '{{new.title}} — مشروع {{project.name}}', 'agreement', true, true),

  ('postpone.requested', 'طلب تأجيل من مقاول', 'tasks', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'طلب تأجيل {{payload.days}} أيام',
   '{{actor.name}}: {{payload.title}} — {{payload.reason}}', 'task', true, true),

  ('postpone.auto', 'تأجيل من مهندس (اتقبل تلقائي)', 'tasks', 'alert', 'normal', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'تأجيل {{payload.days}} أيام — اتقبل تلقائي',
   '{{actor.name}}: {{payload.title}} — {{payload.reason}}', 'task', true, true),

  ('postpone.decided', 'رد على طلب التأجيل', 'tasks', 'alert', 'high', array['company', 'contractor'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'طلب التأجيل {{payload.result}}',
   '{{payload.title}} {{payload.note}}', 'task', true, true),

  ('work.morning', 'شغلك اليوم', 'tasks', 'alert', 'normal', array['company', 'contractor'],
   array['inapp', 'push'], interval '20 hours', 'none',
   'صباح الخير — شغلك اليوم',
   '{{payload.text}}', 'work_digest', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- names for the "كملت" / "رجّعها" messages
delete from notify.enrichments where event_key in ('item.done_requested', 'item.done_rejected');
insert into notify.enrichments (event_key, alias, source_table, key_column, from_path, columns) values
  ('item.done_requested', 'task', 'tasks.tasks', 'id', 'new.task_id', array['title']),
  ('item.done_requested', 'contractor', 'public.contractors', 'id', 'new.contractor_id', array['first_name', 'last_name']),
  ('item.done_rejected', 'task', 'tasks.tasks', 'id', 'new.task_id', array['title']);

-- ---------------------------------------------------------------------
-- 2. Watch the tables that weren't watched
-- ---------------------------------------------------------------------
drop trigger if exists zzz_notify on contracts.item_completion_requests;
create trigger zzz_notify after insert or update or delete on contracts.item_completion_requests
  for each row execute function notify.on_table_change();
drop trigger if exists zzz_notify on contracts.agreements;
create trigger zzz_notify after insert or update or delete on contracts.agreements
  for each row execute function notify.on_table_change();
insert into notify.watched_tables (table_name) values
  ('contracts.item_completion_requests'), ('contracts.agreements')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3. Rules (by name, so running this twice changes nothing)
-- ---------------------------------------------------------------------
delete from notify.watch_rules where is_system and name_ar in
  ('غرامة على المقاول', 'غرامة اعتُمدت', 'المقاول قال كملت', 'المهندس رجّع الشغل', 'اتفاقية جديدة للمقاول');

insert into notify.watch_rules
  (name_ar, source_table, db_event, condition, event_key, recipients, entity_type,
   entity_id_path, project_path, dedup_suffix, mode, is_system)
values
  ('غرامة على المقاول', 'contracts.penalties', 'insert',
   '{"op": "eq", "field": "status", "value": "approved"}', 'penalty.created',
   '{"type": "party", "party_type": "contractor", "path": "new.contractor_id"}',
   'penalty', 'id', 'project_id', '{{new.id}}', 'live', true),

  ('غرامة اعتُمدت', 'contracts.penalties', 'update',
   '{"op": "changed_to", "field": "status", "value": "approved"}', 'penalty.created',
   '{"type": "party", "party_type": "contractor", "path": "new.contractor_id"}',
   'penalty', 'id', 'project_id', '{{new.id}}', 'live', true),

  ('المقاول قال كملت', 'contracts.item_completion_requests', 'insert',
   '{}', 'item.done_requested',
   '{"type": "column", "column": "engineer_id"}',
   'task', 'task_id', 'project_id', '{{new.id}}', 'live', true),

  ('المهندس رجّع الشغل', 'contracts.item_completion_requests', 'update',
   '{"op": "changed_to", "field": "status", "value": "rejected"}', 'item.done_rejected',
   '{"type": "party", "party_type": "contractor", "path": "new.contractor_id"}',
   'task', 'task_id', 'project_id', '{{new.id}}', 'live', true),

  ('اتفاقية جديدة للمقاول', 'contracts.agreements', 'insert',
   '{}', 'agreement.created',
   '{"type": "party", "party_type": "contractor", "path": "new.contractor_id"}',
   'agreement', 'id', 'project_id', '{{new.id}}', 'live', true);

-- ---------------------------------------------------------------------
-- 4. Where each notification opens (company_rn = the phone app)
-- ---------------------------------------------------------------------
delete from notify.deep_links
 where app_id = 'company_rn'
   and (entity_type in ('penalty', 'agreement', 'work_digest')
        or (entity_type = 'task' and party_type in ('company', 'contractor'))
        or (entity_type = 'task_list' and party_type = 'contractor')
        or (entity_type = 'digest' and party_type = 'contractor')
        or (entity_type = 'contractor_payment' and party_type = 'contractor'));

insert into notify.deep_links (entity_type, app_id, party_type, path_template, list_path) values
  ('task',               'company_rn', 'company',    '/task/{{id}}', '/(root)/(company)/(tabs)/tasks'),
  ('task',               'company_rn', 'contractor', null,           '/(root)/(con)/work'),
  ('task_list',          'company_rn', 'contractor', null,           '/(root)/(con)/work'),
  ('digest',             'company_rn', 'contractor', null,           '/(root)/(con)/work'),
  ('work_digest',        'company_rn', 'company',    null,           '/(root)/(company)/(tabs)/my-work'),
  ('work_digest',        'company_rn', 'contractor', null,           '/(root)/(con)/work'),
  ('penalty',            'company_rn', 'contractor', '/(root)/(con)/penalties/{{id}}', '/(root)/(con)/penalties'),
  ('penalty',            'company_rn', 'company',    '/(root)/(company)/(tabs)/projects/{{project_id}}/penalties',
                                                     '/(root)/(company)/(tabs)/projects'),
  ('agreement',          'company_rn', 'contractor', '/(root)/(con)/agreements/{{id}}', '/(root)/(con)/agreements'),
  ('agreement',          'company_rn', 'company',    '/(root)/(company)/(tabs)/projects/{{project_id}}/agreements/{{id}}',
                                                     '/(root)/(company)/(tabs)/projects'),
  ('contractor_payment', 'company_rn', 'contractor', null,           '/(root)/(con)/agreements');

-- ---------------------------------------------------------------------
-- 5. The morning message
-- ---------------------------------------------------------------------
create or replace function notify.send_work_morning()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  u       record;
  v_text  text;
  v_n     int := 0;
begin
  if extract(isodow from v_today) = 5 then
    return 0; -- Friday
  end if;

  for u in
    with work as (
      -- company people: their assigned tasks
      select ta.user_id, t.id, t.start_date, t.due_date, s.category::text as cat
        from tasks.task_assignees ta
        join public.users x on x.id = ta.user_id
                           and x.party_type = 'company'::public.party_type_enum
                           and x.status <> 'inactive'::public.user_status_enum
        join tasks.tasks t on t.id = ta.task_id
        join tasks.statuses s on s.id = t.status_id
       where s.category in ('not_started', 'active') and public._task_live(t.id)
      union
      -- contractors: the work their agreements pay for
      select c.user_id, t.id, t.start_date, t.due_date, s.category::text
        from contracts.agreement_items i
        join contracts.agreements a on a.id = i.agreement_id
        join public.contractors c on c.id = a.contractor_id and c.user_id is not null
        join tasks.tasks t on t.id = i.task_id
        join tasks.statuses s on s.id = t.status_id
       where i.removed_in_version is null
         and s.category in ('not_started', 'active')
         and not contracts._item_is_paid(i.id)
         and not exists (select 1 from contracts.item_completion_requests r
                          where r.agreement_item_id = i.id and r.status = 'pending')
         and public._task_live(t.id)
    )
    select w.user_id,
           count(*) filter (where w.cat = 'active') as active,
           count(*) filter (where w.cat = 'not_started'
                              and (w.start_date at time zone 'Africa/Tripoli')::date = v_today) as start_today,
           count(*) filter (where w.cat = 'not_started'
                              and (w.start_date at time zone 'Africa/Tripoli')::date < v_today) as late_start,
           count(*) filter (where (w.due_date at time zone 'Africa/Tripoli')::date < v_today) as late_end
      from work w
     where coalesce((select st.digest_morning from notify.user_settings st where st.user_id = w.user_id), true)
     group by w.user_id
  loop
    if u.active + u.start_today + u.late_start + u.late_end = 0 then
      continue;
    end if;
    v_text := concat_ws(' · ',
      case when u.active > 0 then 'قيد التنفيذ: ' || u.active end,
      case when u.start_today > 0 then 'تبدا اليوم: ' || u.start_today end,
      case when u.late_start > 0 then 'فات وقت بدايتها: ' || u.late_start end,
      case when u.late_end > 0 then 'فات موعد انتهائها: ' || u.late_end end);
    v_n := v_n + notify.emit('work.morning', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'work_digest', 'include_actor', true,
                         'payload', jsonb_build_object('text', v_text, 'active', u.active,
                                                       'start_today', u.start_today,
                                                       'late_start', u.late_start, 'late_end', u.late_end),
                         'dedup_suffix', v_today::text));
  end loop;
  return v_n;
end $$;

revoke all on function notify.send_work_morning() from public, anon, authenticated;

-- One morning message instead of the per-task reminders.
update notify.reminder_rules set is_active = false, updated_at = now()
 where event_key in ('task.due_soon', 'task.due_today');
update notify.check_rules set is_active = false, updated_at = now()
 where event_key = 'task.overdue';

-- ---------------------------------------------------------------------
-- 6. Schedule
-- ---------------------------------------------------------------------
-- 05:00 UTC = 07:00 Tripoli
select cron.schedule('egc-work-morning', '0 5 * * *', 'select notify.send_work_morning()');
select cron.schedule('egc-notify-scheduled', '5 * * * *', 'select notify.run_scheduled()');
select cron.schedule('egc-notify-push-sweep', '* * * * *', 'select notify.sweep_push()');

commit;
