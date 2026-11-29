-- =====================================================================
-- Workers: each engineer counts the workers of HIS tasks only
-- (2026-11-25)
-- =====================================================================
-- The "عمال اليوم" list (home card, 11:00 reminder, desktop "ما تسجلش")
-- took every task the engineer followed — including old desktop tasks
-- merely assigned to him, with no contractor (they showed "اختار
-- المقاول" and kept "باقي 1" after he had counted everything), and the
-- tasks of the whole project team.
-- Now it is only:
--   the tasks he is the responsible engineer of (tasks.site_task_engineer)
--   + the tasks paid through an agreement he made (the older way),
--   that have a contractor, live, no live subtasks, in progress or due
--   to start by that day.
-- Who may WRITE a number doesn't change (the project team still may).
-- Needs 20261125180000_site_task_engineer.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function tasks._site_card_tasks(p_user uuid, p_day date)
returns table (task_id uuid)
language sql
stable security definer
set search_path to ''
as $$
  select t.id
    from (
      select e.task_id from tasks.site_task_engineer e where e.engineer_id = p_user
      union
      select i.task_id
        from contracts.agreement_items i
        join contracts.agreements a on a.id = i.agreement_id
       where i.removed_in_version is null and i.task_id is not null
         and a.created_by = p_user
         and not exists (select 1 from tasks.site_task_engineer e2 where e2.task_id = i.task_id)
    ) f
    join tasks.tasks t on t.id = f.task_id
    join tasks.statuses s on s.id = t.status_id
   where public._task_live(t.id)
     and (s.category::text = 'active'
          or (s.category::text = 'not_started'
              and t.start_date is not null
              and (t.start_date at time zone 'Africa/Tripoli')::date <= p_day))
     and not exists (select 1 from tasks.tasks ch
                      where ch.parent_task_id = t.id and public._task_live(ch.id))
     and exists (select 1 from tasks._task_contractors(t.id))
$$;
revoke all on function tasks._site_card_tasks(uuid, date) from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
