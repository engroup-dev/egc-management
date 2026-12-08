-- =====================================================================
-- Site tasks on the phone (2026-12-08), after 20261208100000:
--   1. Fix: picking a contractor puts his app account on the task's
--      assignees; that must not make him the task's responsible engineer
--      (trigger desktop_task_assigned) — company people only.
--   2. "تعديل المقاول": the engineer swaps a wrong contractor.
--      Not when the task is in an agreement (the agreement says who).
--   3. Who may act on a site task (_site_can): + the project's team, the
--      same people who see it in "المهام" — a desktop task with nobody
--      responsible gets its contractor from any of them.
-- Run on STAGING (EGC Clone) first.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1.
-- ---------------------------------------------------------------------
create or replace function tasks._desktop_task_assigned()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_project uuid;
  v_title   text;
begin
  -- a contractor's account is not an engineer
  if exists (select 1 from public.contractors c where c.user_id = new.user_id) then
    return new;
  end if;

  update tasks.site_task_engineer e
     set engineer_id = new.user_id, set_at = now()
   where e.task_id = new.task_id and e.from_desktop and e.engineer_id is null;
  if not found then
    return new;
  end if;

  select t.project_id, t.title into v_project, v_title from tasks.tasks t where t.id = new.task_id;
  if new.user_id is distinct from auth.uid() then
    perform notify.emit('site_task.assigned', jsonb_build_object('type', 'user', 'id', new.user_id),
      jsonb_build_object(
        'actor', auth.uid(), 'entity_type', 'task', 'entity_id', new.task_id, 'project_id', v_project,
        'dedup_suffix', new.task_id::text || ':' || new.user_id::text,
        'payload', jsonb_build_object(
          'title', v_title,
          'text', (select p.name from public.projects p where p.id = v_project))));
  end if;
  return new;
end $$;

revoke all on function tasks._desktop_task_assigned() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2.
-- ---------------------------------------------------------------------
create or replace function public.change_site_task_contractor(
  p_task_id uuid, p_contractor_id uuid, p_speciality_id uuid default null)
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
  if exists (select 1 from contracts.agreement_items i
              where i.task_id = p_task_id and i.removed_in_version is null) then
    raise exception 'المهمة هذي في اتفاقية، المقاول متاعها من الاتفاقية' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;

  -- the old contractor(s) off the task, with their app accounts
  delete from tasks.task_assignees ta
   using tasks.task_site_contractors sc, public.contractors c
   where sc.task_id = p_task_id and c.id = sc.contractor_id
     and c.user_id is not null and ta.task_id = p_task_id and ta.user_id = c.user_id
     and sc.contractor_id <> p_contractor_id;
  delete from tasks.task_site_contractors sc
   where sc.task_id = p_task_id and sc.contractor_id <> p_contractor_id;

  if not exists (select 1 from tasks.task_site_contractors sc where sc.task_id = p_task_id) then
    insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
    values (p_task_id, p_contractor_id, v_me, p_speciality_id);
  end if;
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;

  select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
  if v_user is not null
     and not exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_user) then
    insert into tasks.task_assignees (task_id, user_id) values (p_task_id, v_user);
  end if;
end $$;

revoke all on function public.change_site_task_contractor(uuid, uuid, uuid) from public, anon;
grant execute on function public.change_site_task_contractor(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3.
-- ---------------------------------------------------------------------
create or replace function tasks._site_can(p_task uuid, p_user uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select p_user is not null
     and (public.sec_is_admin()
          or exists (select 1 from tasks._site_followed(p_user) f where f.task_id = p_task)
          or exists (select 1 from tasks.site_task_engineer e
                       join tasks.tasks t on t.id = e.task_id
                      where e.task_id = p_task and tasks._on_team(t.project_id, p_user)))
$$;
revoke all on function tasks._site_can(uuid, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;

-- check: true, true, true
select exists (select 1 from pg_proc where proname = 'change_site_task_contractor') as change_fn,
       position('public.contractors c where c.user_id = new.user_id'
                in pg_get_functiondef('tasks._desktop_task_assigned()'::regprocedure)) > 0 as trigger_fixed,
       position('site_task_engineer' in pg_get_functiondef('tasks._site_can(uuid, uuid)'::regprocedure)) > 0 as team_can;
