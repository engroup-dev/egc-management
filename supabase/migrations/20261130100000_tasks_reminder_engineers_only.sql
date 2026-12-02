-- =====================================================================
-- Tasks and workers reminders — engineers only (2026-11-30)
-- =====================================================================
--   These went to every active company account on a project team
--   (accountants, managers, admins too). Now only to an ENGINEER: an
--   active company account on a project team whose role's name or code
--   says engineer ("Site Engineer", "مهندس موقع", …) — notify._is_engineer.
--     11:30  ما تنساش تسجّل مهامك      notify.send_tasks_weekly_reminder
--     12:00  سجّل عدد العمال            notify.send_site_workers_reminder
--     15:00  لسا ما سجّلتش عدد العمال   notify.send_site_workers_late
--     17:00  the workers check, its red banner and the admin's misses
--            report                       notify.check_workers_day
--   Nothing else changes (times, texts, Fridays off, 6 tasks a week).
--   The three workers ones are patched in their live definitions: their
--   "where x.party_type = company" gets "notify._is_engineer(x.id) and"
--   in front; if one doesn't have that line, nothing is applied.
--   The last statement lists who gets it now, by role — check it.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

create or replace function notify._is_engineer(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
      from public.users u
      join public.roles r on r.id = u.role_id
     where u.id = p_uid
       and (lower(coalesce(to_jsonb(r) ->> 'code', '')) like '%engineer%'
            or lower(coalesce(to_jsonb(r) ->> 'name', '')) like '%engineer%'
            or coalesce(to_jsonb(r) ->> 'name', '') like '%مهندس%'
            or coalesce(to_jsonb(r) ->> 'name_ar', '') like '%مهندس%'));
$$;
revoke all on function notify._is_engineer(uuid) from public, anon, authenticated;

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
       and notify._is_engineer(x.id)          -- 2026-11-30: engineers only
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

-- the workers reminders and the 17:00 check: the same rule
do $$
declare
  fn    text;
  v_def text;
  v_old constant text := $q$where x.party_type = 'company'::public.party_type_enum$q$;
begin
  foreach fn in array array[
    'notify.send_site_workers_reminder()',
    'notify.send_site_workers_late()',
    'notify.check_workers_day()']
  loop
    v_def := pg_get_functiondef(fn::regprocedure);
    if position('notify._is_engineer(x.id)' in v_def) > 0 then
      continue;  -- already done
    end if;
    if position(v_old in v_def) = 0 then
      raise exception 'engineers-only: % has no "%" line — stopped, nothing applied. Send its definition.', fn, v_old;
    end if;
    execute replace(v_def, v_old, 'where notify._is_engineer(x.id) and x.party_type = ''company''::public.party_type_enum');
  end loop;
end $$;

commit;

-- who is on a project team, by role, and whether the reminders reach them now
select coalesce(to_jsonb(r) ->> 'name', to_jsonb(r) ->> 'code', '(no role)') as role,
       notify._is_engineer(x.id) as gets_reminder,
       count(*) as people
  from public.users x
  left join public.roles r on r.id = x.role_id
 where x.party_type = 'company'::public.party_type_enum
   and x.status <> 'inactive'::public.user_status_enum
   and exists (select 1 from tasks._count_projects(x.id))
 group by 1, 2
 order by 2 desc, 1;
