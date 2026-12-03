-- =====================================================================
-- Agreements create the tasks they pay for
-- =====================================================================
-- Rule (2026-11-17): every agreement is a main task, every item a
-- (sub)task of the project. When the engineer adds work that isn't in
-- the project's tasks yet, it is CREATED as a real task — so management
-- sees it in the desktop's tasks, it can be reported "done" and paid,
-- and it counts toward the engineer (tasks.created_by is the engineer,
-- stamped by the existing trigger).
--
-- create_agreement / edit_agreement gain:
--   p_main_task_id        — an existing task this agreement covers, or
--   p_new_main_task_title — a new main task to create for it.
-- An item may carry "new_task_title" instead of "task_id": it is created
-- as a subtask of the main task (in the main task's board) and linked.
-- A NEW main task goes on the project's "مهام الاتفاقيات" board (made
-- on first use in the project's first task space) — which also lets the
-- desktop filter "tasks added from the field app" later.
--
-- Every item's task is assigned to the agreement's contractor (when
-- they have an app account), so it appears in their "مهامي" and they
-- can press "كملت" with nobody assigning it by hand. Another contractor
-- on another item of the same main task has their own agreement, so
-- their items are assigned to them.
--
-- New tasks get no dates — planning stays on the desktop.
-- All of it in the same transaction as the agreement: all or nothing.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------

-- The project's "مهام الاتفاقيات" board; created on first use.
create or replace function contracts._agreements_board(p_project_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_board uuid;
  v_space uuid;
begin
  select b.id into v_board
    from tasks.boards b
    join tasks.spaces s on s.id = b.space_id
   where s.project_id = p_project_id
     and b.name = 'مهام الاتفاقيات'
     and not b.is_archived
   limit 1;
  if found then
    return v_board;
  end if;

  select s.id into v_space
    from tasks.spaces s
   where s.project_id = p_project_id and not s.is_archived
   limit 1;
  if not found then
    raise exception 'هذا المشروع ليس له مساحة مهام بعد — أنشئها من تطبيق المكتب أولاً'
      using errcode = 'P0002';
  end if;

  insert into tasks.boards (space_id, name) values (v_space, 'مهام الاتفاقيات')
  returning id into v_board;
  return v_board;
end $$;

-- Creates one task (no dates), "not started", in a board, optionally
-- under a parent. created_by is stamped by the tasks trigger.
create or replace function contracts._create_task(
  p_project_id uuid, p_board_id uuid, p_parent_id uuid, p_title text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_status uuid;
  v_id     uuid;
begin
  select s.id into v_status
    from tasks.boards b
    join tasks.statuses s
      on s.status_set_id = coalesce(
           b.status_set_id,
           (select ss.id from tasks.status_sets ss where ss.is_default order by ss.created_at limit 1))
   where b.id = p_board_id and s.category = 'not_started'
   order by s.sort_order
   limit 1;
  if v_status is null then
    raise exception 'تعذر تحديد حالة "لم يبدأ" لمهام هذا المشروع' using errcode = 'P0002';
  end if;

  insert into tasks.tasks (board_id, parent_task_id, project_id, title, status_id)
  values (p_board_id, p_parent_id, p_project_id,
          contracts._text(p_title, 'اسم المهمة', 2, 200), v_status)
  returning id into v_id;
  return v_id;
end $$;

-- The agreement's main task: the given one (checked), a new one, or none.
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
    return p_main_task_id;
  end if;
  if nullif(btrim(p_new_main_task_title), '') is not null then
    return contracts._create_task(
      p_project_id, contracts._agreements_board(p_project_id), null, p_new_main_task_title);
  end if;
  return null;
end $$;

-- An item whose work is new: create it as a subtask of the main task (in
-- the main task's board) and return the item pointing at it.
create or replace function contracts._resolve_item_task(
  p_item jsonb, p_project_id uuid, p_main_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_board uuid;
  v_task  uuid;
begin
  if nullif(btrim(p_item ->> 'new_task_title'), '') is null then
    return p_item - 'new_task_title';
  end if;
  if p_main_task_id is null then
    raise exception 'اختر المهمة الرئيسية للاتفاقية قبل إضافة بنود جديدة' using errcode = '22023';
  end if;
  select t.board_id into v_board from tasks.tasks t where t.id = p_main_task_id;
  v_task := contracts._create_task(p_project_id, v_board, p_main_task_id, p_item ->> 'new_task_title');
  return (p_item - 'new_task_title') || jsonb_build_object('task_id', v_task);
end $$;

-- Assigns every live item's task to the agreement's contractor's account.
create or replace function contracts._assign_items_to_contractor(p_agreement_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into tasks.task_assignees (task_id, user_id)
  select distinct i.task_id, c.user_id
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
    join public.contractors c on c.id = a.contractor_id
   where i.agreement_id = p_agreement_id
     and i.removed_in_version is null
     and i.task_id is not null
     and c.user_id is not null
     and not exists (select 1 from tasks.task_assignees x
                      where x.task_id = i.task_id and x.user_id = c.user_id);
$$;

-- ---------------------------------------------------------------------
-- create_agreement — same rules as before, plus the main task and new tasks
-- ---------------------------------------------------------------------
drop function if exists contracts.create_agreement(uuid, uuid, text, text, text, jsonb, text);
create function contracts.create_agreement(
  p_project_id uuid, p_contractor_id uuid, p_title text, p_description text,
  p_note text, p_items jsonb, p_contractor_phone text default null,
  p_main_task_id uuid default null, p_new_main_task_title text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := contracts._me();
  v_id    uuid;
  v_main  uuid;
  v_item  jsonb;
  v_sort  int := 0;
  v_total numeric;
  v_title text;
  v_desc  text := nullif(btrim(p_description), '');
  v_note  text := nullif(btrim(p_note), '');
begin
  if not (public.can_i('view_project_agreements', p_project_id)
          or public.can_i('view_all_project_agreements', p_project_id)) then
    raise exception 'ليس لديك صلاحية إنشاء اتفاقية في هذا المشروع' using errcode = '42501';
  end if;
  v_title := contracts._text(p_title, 'عنوان الاتفاقية', 1, 200);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'أضف بنداً واحداً على الأقل' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors where id = p_contractor_id) then
    raise exception 'المقاول غير موجود' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text || p_contractor_id::text, 0));
  if exists (select 1 from contracts.agreements
              where project_id = p_project_id and contractor_id = p_contractor_id) then
    raise exception 'يوجد اتفاقية سابقة بالفعل مع هذا المقاول في هذا المشروع' using errcode = '23505';
  end if;

  v_main := contracts._main_task(p_project_id, p_main_task_id, p_new_main_task_title);

  insert into contracts.agreements (
    project_id, contractor_id, title, description, note, total, current_version, created_by)
  values (p_project_id, p_contractor_id, v_title, v_desc, v_note, 0, 1, v_me)
  returning id into v_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_sort := v_sort + 1;
    perform contracts._insert_item(
      v_id, contracts._resolve_item_task(v_item, p_project_id, v_main), v_sort, 1, null, p_project_id);
  end loop;

  select coalesce(sum(price), 0) into v_total
    from contracts.agreement_items where agreement_id = v_id;
  update contracts.agreements set total = v_total where id = v_id;

  insert into contracts.agreement_versions (
    agreement_id, version_no, title, description, note, total, created_by)
  values (v_id, 1, v_title, v_desc, v_note, v_total, v_me);

  if coalesce(btrim(p_contractor_phone), '') <> '' then
    update public.contractors
       set phone_number = btrim(p_contractor_phone)
     where id = p_contractor_id
       and coalesce(btrim(phone_number), '') = '';
  end if;

  perform contracts._assign_items_to_contractor(v_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- edit_agreement — same versioning rules, plus new tasks for new items
-- ---------------------------------------------------------------------
drop function if exists contracts.edit_agreement(uuid, text, text, text, jsonb, text);
create function contracts.edit_agreement(
  p_agreement_id uuid, p_title text, p_description text, p_note text,
  p_items jsonb, p_change_note text default null,
  p_main_task_id uuid default null, p_new_main_task_title text default null)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me        uuid := contracts._me();
  a           contracts.agreements%rowtype;
  v_main      uuid;
  v_ver       int;
  v_item      jsonb;
  v_old       contracts.agreement_items%rowtype;
  l           record;
  v_sort      int := 0;
  v_title     text;
  v_desc      text := nullif(btrim(p_description), '');
  v_note      text := nullif(btrim(p_note), '');
  v_new_desc  text;
  v_new_note  text;
  v_new_task  uuid;
  v_same_core boolean;
  v_same_all  boolean;
  v_total     numeric;
  v_committed numeric;
begin
  select * into a from contracts.agreements where id = p_agreement_id for update;
  if not found then
    raise exception 'الاتفاقية غير موجودة' using errcode = 'P0002';
  end if;
  if not (public.can_i('edit_project_agreements', a.project_id)
          or (a.created_by = v_me and public.can_i('view_project_agreements', a.project_id))) then
    raise exception 'ليس لديك صلاحية تعديل هذه الاتفاقية' using errcode = '42501';
  end if;
  v_title := contracts._text(p_title, 'عنوان الاتفاقية', 1, 200);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'الاتفاقية لازم يكون فيها بند واحد على الأقل' using errcode = '22023';
  end if;
  v_ver := a.current_version + 1;
  v_main := contracts._main_task(a.project_id, p_main_task_id, p_new_main_task_title);

  if exists (
    select 1 from jsonb_array_elements(p_items) e
     where nullif(e ->> 'id', '') is not null
       and not exists (select 1 from contracts.agreement_items i
                        where i.id = (e ->> 'id')::uuid
                          and i.agreement_id = a.id
                          and i.removed_in_version is null)) then
    raise exception 'أحد البنود تغيّر من شاشة أخرى، حدّث الصفحة وأعد المحاولة' using errcode = '40001';
  end if;

  -- Pass 1: live items the client dropped are removed in this version.
  for v_old in
    select * from contracts.agreement_items i
     where i.agreement_id = a.id and i.removed_in_version is null
       and not exists (select 1 from jsonb_array_elements(p_items) e
                        where nullif(e ->> 'id', '')::uuid = i.id)
  loop
    if contracts._item_is_paid(v_old.id) then
      raise exception 'لا يمكن حذف البند "%" لأنه تم دفعه', v_old.description using errcode = '22023';
    end if;
    if exists (select 1 from contracts.item_completion_requests r
                where r.agreement_item_id = v_old.id and r.status = 'pending') then
      raise exception 'البند "%" عليه طلب اعتماد قيد الانتظار، اعتمده أو ارفضه أولاً', v_old.description
        using errcode = '22023';
    end if;
    update contracts.agreement_items set removed_in_version = v_ver where id = v_old.id;
  end loop;

  -- Pass 2: in the client's order — keep, replace, or add.
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_sort := v_sort + 1;
    v_item := contracts._resolve_item_task(v_item, a.project_id, v_main);

    if nullif(v_item ->> 'id', '') is null then
      perform contracts._insert_item(a.id, v_item, v_sort, v_ver, null, a.project_id);
      continue;
    end if;

    select * into v_old from contracts.agreement_items where id = (v_item ->> 'id')::uuid;
    select * into l from contracts._item_line(v_item);
    v_new_desc := contracts._text(coalesce(v_item ->> 'description', v_item ->> 'custom_title'), 'وصف البند', 2, 120);
    v_new_note := nullif(btrim(v_item ->> 'note'), '');
    v_new_task := case when v_item ? 'task_id'
                       then contracts._item_task(v_item, a.project_id)
                       else v_old.task_id end;

    v_same_core := v_old.description = v_new_desc
               and v_old.quantity = l.o_quantity
               and v_old.price = l.o_price
               and v_old.task_id is not distinct from v_new_task;
    v_same_all := v_same_core
              and v_old.note is not distinct from v_new_note
              and v_old.unit_id is not distinct from l.o_unit_id;

    if v_same_all then
      update contracts.agreement_items set sort_order = v_sort where id = v_old.id;
    elsif contracts._item_is_paid(v_old.id) then
      if not v_same_core then
        raise exception 'لا يمكن تعديل البند "%" لأنه تم دفعه', v_old.description using errcode = '22023';
      end if;
      update contracts.agreement_items set sort_order = v_sort where id = v_old.id;
    else
      if exists (select 1 from contracts.item_completion_requests r
                  where r.agreement_item_id = v_old.id and r.status = 'pending') then
        raise exception 'البند "%" عليه طلب اعتماد قيد الانتظار، اعتمده أو ارفضه أولاً', v_old.description
          using errcode = '22023';
      end if;
      update contracts.agreement_items set removed_in_version = v_ver where id = v_old.id;
      perform contracts._insert_item(
        a.id, v_item || jsonb_build_object('task_id', v_new_task),
        v_sort, v_ver, v_old.id, a.project_id);
    end if;
  end loop;

  select coalesce(sum(price), 0) into v_total
    from contracts.agreement_items
   where agreement_id = a.id and removed_in_version is null;
  select coalesce(sum(amount), 0) into v_committed
    from contracts.payments
   where agreement_id = a.id and status in ('approved', 'pending');
  if v_total < a.opening_paid + v_committed then
    raise exception 'إجمالي الاتفاقية بعد التعديل (%) أقل من المدفوع عليها (%)',
      v_total, a.opening_paid + v_committed
      using errcode = '22023';
  end if;

  update contracts.agreements
     set title = v_title, description = v_desc, note = v_note,
         total = v_total, current_version = v_ver, updated_at = now()
   where id = a.id;

  insert into contracts.agreement_versions (
    agreement_id, version_no, title, description, note, total, change_note, created_by)
  values (a.id, v_ver, v_title, v_desc, v_note, v_total, nullif(btrim(p_change_note), ''), v_me);

  perform contracts._assign_items_to_contractor(a.id);
  return v_ver;
end $$;

-- ---------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------
revoke execute on function contracts._agreements_board(uuid) from public, anon, authenticated;
revoke execute on function contracts._create_task(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function contracts._main_task(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function contracts._resolve_item_task(jsonb, uuid, uuid) from public, anon, authenticated;
revoke execute on function contracts._assign_items_to_contractor(uuid) from public, anon, authenticated;

revoke execute on function contracts.create_agreement(uuid, uuid, text, text, text, jsonb, text, uuid, text) from public, anon;
revoke execute on function contracts.edit_agreement(uuid, text, text, text, jsonb, text, uuid, text) from public, anon;
grant execute on function contracts.create_agreement(uuid, uuid, text, text, text, jsonb, text, uuid, text) to authenticated;
grant execute on function contracts.edit_agreement(uuid, text, text, text, jsonb, text, uuid, text) to authenticated;

notify pgrst, 'reload schema';

commit;
