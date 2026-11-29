-- =====================================================================
-- "صباح الخير" every morning for every engineer (2026-11-29)
-- =====================================================================
--   Before: only someone with open work today got it (24 people), so an
--   account with nothing open heard nothing. Agreed with management: it
--   comes every working morning anyway, as a reminder of the work.
--
--   Who gets it now (11:00 Tripoli, not Fridays, unless turned off in his
--   notification settings):
--     * every engineer — always. An engineer = an active company account
--       on a project team whose role is not admin / manager. Admins and
--       managers get nothing, even with work.
--     * a contractor — only when he has open work (unchanged; a contractor
--       with nothing open would get a daily message about nothing)
--   The line: one of the late reminders when something of his is late,
--   otherwise one of the support lines (unchanged).
--   Open work now also counts the site tasks he is the engineer of
--   (tasks.site_task_engineer), not only tasks assigned to him.
-- Needs 20261128140000_work_morning_text.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function notify.send_work_morning()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_lines text[] := array[
    'يوم جديد وفرصة جديدة، ربي يوفقك في شغلك',
    'انطلق على بركة الله، وكمّل شغلك اليوم على أحسن وجه',
    'شغلك يستاهل تعبك، ربي يعطيك الصحة',
    'خطوة بخطوة توصل، بالتوفيق اليوم',
    'اليوم يومك، ورّينا شغلك المميز',
    'الشغل المرتب يبان من أوله، ربي يعينك',
    'بالتوفيق اليوم، ونحنا معاك في كل خطوة'];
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
    -- the engineers: active company accounts on a project team, not an
    -- admin / manager role (same team test as the tasks and workers reminders)
    with company as (
      select x.id as user_id
        from public.users x
        left join public.roles r on r.id = x.role_id
       where x.party_type = 'company'::public.party_type_enum
         and x.status <> 'inactive'::public.user_status_enum
         and exists (select 1 from tasks._count_projects(x.id))
         and not (lower(coalesce(to_jsonb(r) ->> 'code', '')) similar to '%(admin|manager)%'
               or lower(coalesce(to_jsonb(r) ->> 'name', '')) similar to '%(admin|manager)%')
    ), work as (
      -- tasks assigned to him
      select ta.user_id, t.id, t.start_date,
             (t.due_date at time zone 'Africa/Tripoli')::date as end_day, s.category::text as cat
        from tasks.task_assignees ta
        join company co on co.user_id = ta.user_id
        join tasks.tasks t on t.id = ta.task_id
        join tasks.statuses s on s.id = t.status_id
       where s.category in ('not_started', 'active') and public._task_live(t.id)
      union
      -- site tasks he is the engineer of
      select e.engineer_id, t.id, t.start_date,
             (t.due_date at time zone 'Africa/Tripoli')::date, s.category::text
        from tasks.site_task_engineer e
        join company co on co.user_id = e.engineer_id
        join tasks.tasks t on t.id = e.task_id
        join tasks.statuses s on s.id = t.status_id
       where s.category in ('not_started', 'active') and public._task_live(t.id)
      union
      -- a contractor's open agreement items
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
    ), counts as (
      select w.user_id,
             count(*) filter (where w.cat = 'active') as active,
             count(*) filter (where w.cat = 'not_started'
                                and (w.start_date at time zone 'Africa/Tripoli')::date = v_today) as start_today,
             count(*) filter (where w.cat = 'not_started'
                                and (w.start_date at time zone 'Africa/Tripoli')::date < v_today) as late_start,
             count(*) filter (where w.end_day < v_today) as late_end
        from work w
       group by w.user_id
    ), people as (
      select user_id, true as always from company
      union
      select user_id, false from counts
       where user_id not in (select user_id from company)
         and active + start_today + late_start + late_end > 0
    )
    select p.user_id,
           coalesce(k.active, 0) as active, coalesce(k.start_today, 0) as start_today,
           coalesce(k.late_start, 0) as late_start, coalesce(k.late_end, 0) as late_end
      from people p
      left join counts k on k.user_id = p.user_id
     where coalesce((select st.digest_morning from notify.user_settings st where st.user_id = p.user_id), true)
  loop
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

-- To send today's to those who missed it (the ones who already got it are
-- skipped — same day, same dedup):
-- select notify.send_work_morning();
