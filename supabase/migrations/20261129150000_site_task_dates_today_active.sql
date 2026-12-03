-- =====================================================================
-- A site task that starts today goes "قيد التنفيذ" (2026-11-29)
-- =====================================================================
--   Whenever a site task (one with an engineer in tasks.site_task_engineer)
--   gets a start day that is today (Tripoli) and it has not started yet,
--   it moves to its board's first "in progress" status ("progress" / "قيد"
--   preferred). That covers every way a start is set:
--     * "إنشاء مهمة" — fired when the task's engineer row is added
--       (create_site_task adds it after setting the dates)
--     * "امتى تبدا" / choosing the contractor with a start — fired when
--       the task's start_date changes
--   Done as triggers, not inside create_site_task / set_site_task_dates,
--   because the live definitions differ from the repo's files.
--   A task already in progress, done or closed is not touched; other
--   tasks (not site tasks) are not touched.
--   Run 20261129140000_site_task_dates_utc_day.sql first.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function tasks._site_start_today_active(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  t tasks.tasks%rowtype;
  v_active uuid;
begin
  select * into t from tasks.tasks where id = p_task_id;
  if not found or t.start_date is null
     or (t.start_date at time zone 'Africa/Tripoli')::date <> (now() at time zone 'Africa/Tripoli')::date
     or not exists (select 1 from tasks.statuses s
                     where s.id = t.status_id and s.category::text = 'not_started') then
    return;
  end if;
  select st.id into v_active
    from tasks.statuses st
   where st.status_set_id = tasks.resolve_status_set(t.board_id) and st.category = 'active'
   order by (st.label ilike '%progress%' or coalesce(st.label_ar, '') like '%قيد%') desc, st.sort_order
   limit 1;
  if v_active is not null then
    update tasks.tasks set status_id = v_active where id = p_task_id;
  end if;
end $$;
revoke all on function tasks._site_start_today_active(uuid) from public, anon, authenticated;

-- a new site task: its engineer row is added after its dates
create or replace function tasks.tg_site_engineer_today_active()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform tasks._site_start_today_active(new.task_id);
  return null;
end $$;
revoke all on function tasks.tg_site_engineer_today_active() from public, anon, authenticated;

drop trigger if exists zz_site_today_active on tasks.site_task_engineer;
create trigger zz_site_today_active
  after insert on tasks.site_task_engineer
  for each row execute function tasks.tg_site_engineer_today_active();

-- a site task's start changed
create or replace function tasks.tg_site_start_today_active()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if exists (select 1 from tasks.site_task_engineer e where e.task_id = new.id) then
    perform tasks._site_start_today_active(new.id);
  end if;
  return null;
end $$;
revoke all on function tasks.tg_site_start_today_active() from public, anon, authenticated;

drop trigger if exists zz_site_today_active on tasks.tasks;
create trigger zz_site_today_active
  after update of start_date on tasks.tasks
  for each row
  when (new.start_date is distinct from old.start_date)
  execute function tasks.tg_site_start_today_active();

-- the site tasks already set to start today and still "لم تبدأ"
select tasks._site_start_today_active(e.task_id)
  from tasks.site_task_engineer e
  join tasks.tasks t on t.id = e.task_id
 where (t.start_date at time zone 'Africa/Tripoli')::date = (now() at time zone 'Africa/Tripoli')::date;

notify pgrst, 'reload schema';

commit;
