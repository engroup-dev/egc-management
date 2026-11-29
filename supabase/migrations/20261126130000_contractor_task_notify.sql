-- =====================================================================
-- The contractor is told when a task is handed to him (2026-11-26)
-- =====================================================================
-- Whoever hands a task (the admin, an engineer for himself or for a
-- colleague) and whenever the contractor is put on it later ("اختار
-- المقاول" on a task that had none): the contractor — when he has the
-- app — gets "عندك شغل جديد: <task> — مشروع <project> · يبدا <day>".
-- The responsible engineer keeps his own "سندولك مهمة" (when it was
-- someone else who handed it, 20261125180000).
--   trigger zz_notify_contractor on tasks.task_site_contractors (insert)
--   event site_task.contractor   (contractor app → "شغلي")
-- Needs 20261125120000_site_tasks.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('site_task.contractor', 'شغل جديد للمقاول', 'tasks', 'alert', 'high', array['contractor'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'عندك شغل جديد: {{payload.title}}',
   '{{payload.text}}', 'task', true, true)
on conflict (key) do update
  set name_ar = excluded.name_ar, category = excluded.category, class = excluded.class,
      priority = excluded.priority, audience = excluded.audience, channels = excluded.channels,
      dedup_window = excluded.dedup_window, group_mode = excluded.group_mode,
      title_template = excluded.title_template, body_template = excluded.body_template,
      entity_type = excluded.entity_type, is_active = true, updated_at = now();

create or replace function tasks.tg_notify_site_contractor()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user  uuid;
  t       tasks.tasks%rowtype;
  v_proj  text;
  v_start date;
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_when  text;
begin
  select c.user_id into v_user from public.contractors c where c.id = new.contractor_id;
  if v_user is null then
    return new; -- no app account: nothing to send
  end if;
  select * into t from tasks.tasks where id = new.task_id;
  select p.name into v_proj from public.projects p where p.id = t.project_id;
  v_start := (t.start_date at time zone 'Africa/Tripoli')::date;
  v_when := case
              when v_start is null then null
              when v_start <= v_today then 'يبدا اليوم'
              when v_start = v_today + 1 then 'يبدا بكرة'
              else 'يبدا ' || to_char(v_start, 'DD/MM')
            end;

  perform notify.emit('site_task.contractor', jsonb_build_object('type', 'user', 'id', v_user),
    jsonb_build_object(
      'actor', coalesce(new.added_by, auth.uid()),
      'entity_type', 'task', 'entity_id', new.task_id, 'project_id', t.project_id,
      'dedup_suffix', new.task_id::text || ':' || new.contractor_id::text,
      'payload', jsonb_build_object(
        'title', t.title,
        'text', concat_ws(' · ', 'مشروع ' || coalesce(v_proj, ''), v_when))));
  return new;
exception when others then
  -- a notification never stops the work from being handed
  return new;
end $$;
revoke all on function tasks.tg_notify_site_contractor() from public, anon, authenticated;

drop trigger if exists zz_notify_contractor on tasks.task_site_contractors;
create trigger zz_notify_contractor
  after insert on tasks.task_site_contractors
  for each row execute function tasks.tg_notify_site_contractor();

notify pgrst, 'reload schema';

commit;
