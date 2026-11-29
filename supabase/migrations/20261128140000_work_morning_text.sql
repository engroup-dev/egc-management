-- =====================================================================
-- "شغلك اليوم": a word of support instead of numbers (2026-11-28)
-- =====================================================================
--   Title: صباح الخير
--   Body:  one line that changes every day (by day of year):
--          7 lines of support, or — when something is late — one of
--          4 kind reminders instead (never two sentences glued).
--   Who gets it does not change: anyone with open work, not Fridays.
-- Needs 20261122140000_work_notifications.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

update notify.event_types
   set title_template = 'صباح الخير',
       updated_at = now()
 where key = 'work.morning';

create or replace function notify.send_work_morning()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  -- nothing late
  v_lines text[] := array[
    'يوم جديد وفرصة جديدة، ربي يوفقك في شغلك',
    'انطلق على بركة الله، وكمّل شغلك اليوم على أحسن وجه',
    'شغلك يستاهل تعبك، ربي يعطيك الصحة',
    'خطوة بخطوة توصل، بالتوفيق اليوم',
    'اليوم يومك، ورّينا شغلك المميز',
    'الشغل المرتب يبان من أوله، ربي يعينك',
    'بالتوفيق اليوم، ونحنا معاك في كل خطوة'];
  -- something is late: one kind reminder, not two sentences glued
  v_late  text[] := array[
    'عندك شغل تأخر شوية، ركّز عليه اليوم وربي يعينك',
    'فيه مهام فات وقتها، خلّيها أول حاجة اليوم',
    'شوية شغل تأخر عليك، اليوم فرصة تلحقه، بالتوفيق',
    'خلّص المتأخر أول والباقي يجي وراه، ربي يوفقك'];
  v_line  text;
  v_lline text;
  u       record;
  v_n     int := 0;
begin
  if extract(isodow from v_today) = 5 then
    return 0; -- Friday
  end if;
  v_line  := v_lines[(extract(doy from v_today)::int % array_length(v_lines, 1)) + 1];
  v_lline := v_late[(extract(doy from v_today)::int % array_length(v_late, 1)) + 1];

  for u in
    with work as (
      select ta.user_id, t.id, t.start_date,
             (t.due_date at time zone 'Africa/Tripoli')::date as end_day, s.category::text as cat
        from tasks.task_assignees ta
        join public.users x on x.id = ta.user_id
                           and x.party_type = 'company'::public.party_type_enum
                           and x.status <> 'inactive'::public.user_status_enum
        join tasks.tasks t on t.id = ta.task_id
        join tasks.statuses s on s.id = t.status_id
       where s.category in ('not_started', 'active') and public._task_live(t.id)
      union
      select c.user_id, t.id, t.start_date,
             coalesce((select r.fix_due from contracts.item_completion_requests r
                        where r.agreement_item_id = i.id
                        order by r.requested_at desc limit 1),
                      (t.due_date at time zone 'Africa/Tripoli')::date),
             s.category::text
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
           count(*) filter (where w.end_day < v_today) as late_end
      from work w
     where coalesce((select st.digest_morning from notify.user_settings st where st.user_id = w.user_id), true)
     group by w.user_id
  loop
    if u.active + u.start_today + u.late_start + u.late_end = 0 then
      continue;
    end if;
    v_n := v_n + notify.emit('work.morning', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'work_digest', 'include_actor', true,
                         'payload', jsonb_build_object(
                           'text', case when u.late_start + u.late_end > 0 then v_lline else v_line end,
                           'active', u.active, 'start_today', u.start_today,
                           'late_start', u.late_start, 'late_end', u.late_end),
                         'dedup_suffix', v_today::text));
  end loop;
  return v_n;
end $$;

revoke all on function notify.send_work_morning() from public, anon, authenticated;

commit;
