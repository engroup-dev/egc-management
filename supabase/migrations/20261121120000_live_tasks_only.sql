-- =====================================================================
-- Dead tasks: seen by nobody, linkable to no agreement, counted nowhere
-- =====================================================================
-- Found 2026-11-21: Project Q729QZ has four task spaces with the same
-- name; three are archived old copies whose boards and tasks are NOT
-- archived themselves. The phone's agreement form offered their tasks,
-- an agreement got linked to them, and nobody could see those tasks (the
-- desktop hides archived spaces; the phone said "غير متاحة"). The home
-- numbers, lists and reports counted them too.
--
-- One rule, in one place — public._task_live(task):
--   a task is LIVE when it, its board, its board's space and every task
--   above it are not archived, and none of them is a template.
--
--   1. contracts._item_task / contracts._main_task refuse a dead task
--      with a clear message (create_agreement and edit_agreement go
--      through them), so the database itself stops it from any app.
--   2. Every read we built for the phone (home, lists, my work, projects,
--      favorites, report) counts live tasks only. Their LIVE definitions
--      are taken from the database and only the filter
--      "not k.is_archived and not k.is_template" is swapped for
--      public._task_live(k.id) — nothing else in them changes. Each swap
--      is checked; if one function no longer has that filter the whole
--      migration stops instead of half-applying.
--
-- No data is changed. Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------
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
                               and coalesce(not s.is_archived, false)), false)
    from up
    left join tasks.boards b on b.id = up.board_id
    left join tasks.spaces s on s.id = b.space_id;
$$;

revoke all on function public._task_live(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Agreements refuse dead tasks
-- ---------------------------------------------------------------------
create or replace function contracts._item_task(p_item jsonb, p_project_id uuid)
returns uuid
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v uuid;
begin
  begin
    v := nullif(p_item ->> 'task_id', '')::uuid;
  exception when others then
    raise exception 'رقم المهمة غير صالح' using errcode = '22023';
  end;
  if v is null then
    return null;
  end if;
  if not exists (select 1 from tasks.tasks t
                  where t.id = v and t.project_id = p_project_id
                    and not t.is_archived and not t.is_template) then
    raise exception 'المهمة المختارة غير موجودة في هذا المشروع' using errcode = '22023';
  end if;
  if not public._task_live(v) then
    raise exception 'المهمة "%" مؤرشفة (هي أو لوحتها أو مساحتها) — اختر مهمة من مهام المشروع الحالية',
      (select t.title from tasks.tasks t where t.id = v)
      using errcode = '22023';
  end if;
  if exists (select 1 from tasks.tasks c where c.parent_task_id = v and not c.is_archived) then
    raise exception 'المهمة المختارة فيها مهام فرعية — اربط البند بالمهمة الفرعية نفسها'
      using errcode = '22023';
  end if;
  return v;
end $$;

create or replace function contracts._main_task(
  p_project_id uuid, p_main_task_id uuid, p_new_main_task_title text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
begin
  if p_main_task_id is not null then
    if not exists (select 1 from tasks.tasks t
                    where t.id = p_main_task_id and t.project_id = p_project_id
                      and not t.is_archived and not t.is_template) then
      raise exception 'المهمة الرئيسية غير موجودة في هذا المشروع' using errcode = '22023';
    end if;
    if not public._task_live(p_main_task_id) then
      raise exception 'المهمة الرئيسية مؤرشفة (هي أو لوحتها أو مساحتها) — اختر مهمة من مهام المشروع الحالية'
        using errcode = '22023';
    end if;
    return p_main_task_id;
  end if;
  if nullif(btrim(p_new_main_task_title), '') is not null then
    return contracts._create_task(
      p_project_id, contracts._agreements_board(p_project_id), null, p_new_main_task_title);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- 2. Every phone read counts live tasks only
-- ---------------------------------------------------------------------
do $$
declare
  fn      text;
  v_def   text;
  v_new   text;
  v_count int;
begin
  foreach fn in array array[
    'public._my_open_leaf_tasks()',
    'public.my_home_extras()',
    'public.my_favorite_projects()',
    'public.my_projects_overview()',
    'public.my_team_projects_overview()',
    'public.my_tasks_overview(integer)',
    'public.my_work_tasks(text, text)',
    'public.project_report(uuid, date, date, boolean)'
  ] loop
    v_def := pg_get_functiondef(fn::regprocedure);
    -- every "not k.is_archived [and] not k.is_template", whatever the spacing
    v_new := regexp_replace(v_def,
               'not\s+k\.is_archived\s+and\s+not\s+k\.is_template',
               'public._task_live(k.id)', 'g');
    select count(*) into v_count
      from regexp_matches(v_def, 'not\s+k\.is_archived\s+and\s+not\s+k\.is_template', 'g');
    if v_count = 0 then
      raise exception 'live-tasks migration: % has no archived/template filter to replace — stopped, nothing applied', fn;
    end if;
    execute v_new;
    raise notice 'live-tasks: % — % filter(s) replaced', fn, v_count;
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
