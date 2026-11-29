-- =====================================================================
-- Site tasks: the engineer sets or changes the dates himself
-- (2026-11-25)
-- =====================================================================
-- A task handed with no dates (or with the wrong ones) can get them
-- from "المهام": when the contractor is picked, and any time after from
-- the task's row.
--   set_site_task_dates(task, start, days)
--     start: the first day; days: how many days it takes (null = no end).
--     Who: whoever may follow the task (its engineer, the project team,
--     the admin) — tasks._site_can.
--     A task the board schedules by its number of days (duration_days)
--     keeps being scheduled that way: start + days; the scheduler moves
--     what is linked after it.
--   set_site_task_contractor(…, p_start, p_days): the same in one go.
-- Needs 20261125180000_site_task_engineer.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.set_site_task_dates(p_task_id uuid, p_start date, p_days int default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  t tasks.tasks%rowtype;
begin
  if not tasks._site_can(p_task_id, auth.uid()) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  if p_start is null then
    raise exception 'اختار امتى تبدا' using errcode = '22023';
  end if;
  if p_days is not null and (p_days < 1 or p_days > 365) then
    raise exception 'كم يوم تاخذ؟ من 1 لين 365' using errcode = '22023';
  end if;
  select * into t from tasks.tasks where id = p_task_id for update;
  if t.duration_days is not null and p_days is not null then
    update tasks.tasks
       set start_date = (p_start::timestamp at time zone 'Africa/Tripoli'),
           duration_days = p_days
     where id = p_task_id;
  else
    update tasks.tasks
       set start_date = (p_start::timestamp at time zone 'Africa/Tripoli'),
           due_date   = case when p_days is not null
                             then ((p_start + p_days - 1)::timestamp at time zone 'Africa/Tripoli') end
     where id = p_task_id;
  end if;
end $$;

drop function if exists public.set_site_task_contractor(uuid, uuid, uuid);

create or replace function public.set_site_task_contractor(
  p_task_id uuid, p_contractor_id uuid, p_speciality_id uuid default null,
  p_start date default null, p_days int default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me   uuid := auth.uid();
  v_user uuid;
begin
  if not tasks._site_can(p_task_id, v_me) then
    raise exception 'المهمة هذي مش متبعها انت' using errcode = '42501';
  end if;
  if exists (select 1 from tasks.task_site_contractors sc where sc.task_id = p_task_id) then
    raise exception 'المهمة هذي عليها مقاول' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
  values (p_task_id, p_contractor_id, v_me, p_speciality_id);
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;

  if p_start is not null then
    perform public.set_site_task_dates(p_task_id, p_start, p_days);
  else
    -- no start yet: from today
    update tasks.tasks
       set start_date = coalesce(start_date, ((now() at time zone 'Africa/Tripoli')::date::timestamp at time zone 'Africa/Tripoli'))
     where id = p_task_id;
  end if;

  select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
  if v_user is not null
     and not exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_user) then
    insert into tasks.task_assignees (task_id, user_id) values (p_task_id, v_user);
  end if;
end $$;

revoke all on function public.set_site_task_dates(uuid, date, int) from public, anon;
grant execute on function public.set_site_task_dates(uuid, date, int) to authenticated;
revoke all on function public.set_site_task_contractor(uuid, uuid, uuid, date, int) from public, anon;
grant execute on function public.set_site_task_contractor(uuid, uuid, uuid, date, int) to authenticated;

notify pgrst, 'reload schema';

commit;
