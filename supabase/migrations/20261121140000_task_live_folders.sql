-- =====================================================================
-- Dead tasks, part 2: a board inside an archived folder is dead too
-- =====================================================================
-- public._task_live (20261121120000_live_tasks_only.sql) looked at the
-- task, its board, its space and every task above it — not the board's
-- FOLDER. The desktop archives folders too (space settings → أرشفة
-- مجلد) and hides their boards, so their tasks must be dead here as well.
-- Every list, number, report and the agreement guard use this one
-- function, so they all follow.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public._task_live(p_task uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  with recursive up as (
    select t.id, t.parent_task_id, t.board_id, t.is_archived, t.is_template, 0 as depth
      from tasks.tasks t
     where t.id = p_task
    union all
    select p.id, p.parent_task_id, p.board_id, p.is_archived, p.is_template, up.depth + 1
      from up
      join tasks.tasks p on p.id = up.parent_task_id
     where up.depth < 20
  )
  select count(*) > 0
         and coalesce(bool_and(not up.is_archived
                               and not up.is_template
                               and coalesce(not b.is_archived, false)
                               and coalesce(not f.is_archived, true)   -- no folder is fine
                               and coalesce(not s.is_archived, false)), false)
    from up
    left join tasks.boards b  on b.id = up.board_id
    left join tasks.folders f on f.id = b.folder_id
    left join tasks.spaces s  on s.id = b.space_id;
$$;

revoke all on function public._task_live(uuid) from public, anon, authenticated;

commit;
