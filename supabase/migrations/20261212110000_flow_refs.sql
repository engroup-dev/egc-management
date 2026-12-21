-- =====================================================================
-- مخطط الروابط: tasks of other zones of the same site (2026-12-12)
-- =====================================================================
-- A zone's link diagram can show a task of another zone of the same space
-- (right-click → «نسخ كمرجع» / «لصق», or «إضافة مهمة من منطقة أخرى»), in
-- that zone's colour, so a task on one floor can be linked to a task on
-- another. The link itself is an ordinary tasks.task_dependencies row (the
-- zones of a space are already scheduled together); this table only keeps
-- which other-zone tasks someone put on a board's diagram, and where.
--
-- tasks.save_flow_positions() accepts only the board's own tasks, so the
-- places of these boxes live here. Same rights as moving boxes:
-- tasks_private.can_space(space, 'edit', gl).
--
--   tasks.flow_refs_list(board)           the boxes put on this board
--   tasks.flow_refs_save(board, refs)    put / move them  [{task_id,x,y}]
--   tasks.flow_refs_remove(board, ids)   take them off the diagram
--
-- Run on STAGING (EGC Clone) first. Safe to run again.
-- =====================================================================

begin;

create table if not exists tasks.flow_refs (
  board_id   uuid not null references tasks.boards (id) on delete cascade,
  task_id    uuid not null references tasks.tasks (id) on delete cascade,
  x          integer not null,
  y          integer not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (board_id, task_id)
);
create index if not exists flow_refs_task_idx on tasks.flow_refs (task_id);

-- read and written only through the functions below
alter table tasks.flow_refs enable row level security;
revoke all on tasks.flow_refs from anon, authenticated;

-- ---------------------------------------------------------------------
create or replace function tasks.flow_refs_list(p_board_id uuid)
returns table (task_id uuid, x integer, y integer)
language sql
stable security definer
set search_path to ''
as $$
  select r.task_id, r.x, r.y
    from tasks.flow_refs r
    join tasks.tasks t on t.id = r.task_id
   where r.board_id = p_board_id
     and (select auth.uid()) is not null
     and not t.is_archived;
$$;

-- ---------------------------------------------------------------------
create or replace function tasks.flow_refs_save(p_board_id uuid, p_refs jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_space uuid;
  v_count integer;
begin
  select b.space_id into v_space from tasks.boards b where b.id = p_board_id;
  if not found then
    raise exception 'اللوحة غير موجودة' using errcode = 'P0002';
  end if;
  if not tasks_private.can_space(v_space, 'edit', tasks_private.gl()) then
    raise exception 'ليس لديك صلاحية تعديل مخطط هذه اللوحة' using errcode = '42501';
  end if;

  -- only tasks of another board of the same space
  insert into tasks.flow_refs as r (board_id, task_id, x, y, updated_by)
  select p_board_id, t.id, round((e ->> 'x')::numeric)::integer,
         round((e ->> 'y')::numeric)::integer, (select auth.uid())
    from jsonb_array_elements(coalesce(p_refs, '[]'::jsonb)) e
    join tasks.tasks t on t.id = (e ->> 'task_id')::uuid
    join tasks.boards b on b.id = t.board_id
   where b.space_id = v_space
     and t.board_id <> p_board_id
  on conflict (board_id, task_id) do update set
    x = excluded.x, y = excluded.y, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
create or replace function tasks.flow_refs_remove(p_board_id uuid, p_task_ids uuid[])
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_space uuid;
  v_count integer;
begin
  select b.space_id into v_space from tasks.boards b where b.id = p_board_id;
  if not found then
    raise exception 'اللوحة غير موجودة' using errcode = 'P0002';
  end if;
  if not tasks_private.can_space(v_space, 'edit', tasks_private.gl()) then
    raise exception 'ليس لديك صلاحية تعديل مخطط هذه اللوحة' using errcode = '42501';
  end if;

  delete from tasks.flow_refs r
   where r.board_id = p_board_id
     and r.task_id = any (coalesce(p_task_ids, '{}'));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function tasks.flow_refs_list(uuid) from public, anon;
revoke all on function tasks.flow_refs_save(uuid, jsonb) from public, anon;
revoke all on function tasks.flow_refs_remove(uuid, uuid[]) from public, anon;
grant execute on function tasks.flow_refs_list(uuid) to authenticated;
grant execute on function tasks.flow_refs_save(uuid, jsonb) to authenticated;
grant execute on function tasks.flow_refs_remove(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';

commit;

-- Check: all three must be true.
select to_regclass('tasks.flow_refs') is not null                              as refs_table,
       to_regprocedure('tasks.flow_refs_save(uuid, jsonb)') is not null        as save_fn,
       to_regprocedure('tasks.flow_refs_remove(uuid, uuid[])') is not null     as remove_fn;
