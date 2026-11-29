-- =====================================================================
-- The contractor's app: my work, its three steps, my agreements
-- =====================================================================
-- Agreed 2026-11-21 — as simple as possible (most contractors are not
-- used to apps). Each piece of work is one agreement item = one subtask:
--
--   لم تبدأ ──[ابدأ الشغل]──▶ قيد التنفيذ ──[كملت]──▶ بانتظار المهندس ──▶ اتدفعت
--
--   contracts.my_contractor_work(p_when)
--     'now'       not started / in progress, and in progress, late, or
--                 starting by the day after tomorrow (or with no dates)
--     'upcoming'  not started, starting in 3 to 7 days
--     'waiting'   said "كملت", the engineer has not decided yet
--     'done'      waiting + paid (history)
--     Each row: the subtask, its project and main task, its value in
--     dinars, its step, and — when the engineer sent it back — why, and
--     the request whose photos (attachments entity "completion_request")
--     he sent with it.
--
--   contracts.contractor_start_task(p_task_id, p_undo)
--     "ابدأ الشغل": not started → in progress (p_undo: back again).
--     Only for the contractor whose live agreement item pays for it.
--     ("كملت" stays contracts.request_item_completion.)
--
--   contracts.my_contractor_agreements()
--     Each agreement: total, subtasks done / left, received / left, its
--     items (same rows as above) and the payments received.
--
-- Dead tasks (archived task / board / space / parent) never show —
-- public._task_live, migration 20261121120000_live_tasks_only.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- One row per live item of the caller's agreements (internal)
-- ---------------------------------------------------------------------
-- (its columns changed: dropped first — nothing stores it)
drop function if exists contracts._contractor_items(uuid);
create or replace function contracts._contractor_items(p_uid uuid)
returns table (
  item_id uuid, agreement_id uuid, agreement_title text, project_id uuid, project_name text,
  task_id uuid, title text, parent_title text, price numeric,
  step text, reject_reason text, reject_request_id uuid, start_day date, due_day date, sort_order int)
language sql
stable security definer
set search_path to ''
as $$
  select i.id, a.id, a.title, a.project_id, p.name,
         i.task_id, coalesce(t.title, i.description), par.title, i.price,
         case
           when contracts._item_is_paid(i.id) then 'paid'
           when lr.status = 'pending' then 'waiting'
           when s.category = 'active' then 'active'
           when s.category in ('done', 'closed') then 'waiting'
           else 'not_started'
         end,
         case when lr.status = 'rejected' and not contracts._item_is_paid(i.id)
              then coalesce(nullif(btrim(lr.reject_reason), ''), 'رجّعها المهندس') end,
         -- the photos the engineer sent with that "رفض" hang on this request
         case when lr.status = 'rejected' and not contracts._item_is_paid(i.id) then lr.id end,
         t.start_date::date, t.due_date::date, i.sort_order
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
    join public.contractors c on c.id = a.contractor_id
    join public.projects p on p.id = a.project_id
    left join tasks.tasks t on t.id = i.task_id
    left join tasks.tasks par on par.id = t.parent_task_id
    left join tasks.statuses s on s.id = t.status_id
    left join lateral (
      select r.id, r.status, r.reject_reason
        from contracts.item_completion_requests r
       where r.agreement_item_id = i.id
       order by r.requested_at desc
       limit 1
    ) lr on true
   where c.user_id = p_uid
     and i.removed_in_version is null
     and (i.task_id is null or public._task_live(i.task_id));
$$;

revoke all on function contracts._contractor_items(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- My work
-- ---------------------------------------------------------------------
create or replace function contracts.my_contractor_work(p_when text default 'now')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'item_id', w.item_id, 'task_id', w.task_id,
             'title', w.title, 'parent_title', w.parent_title,
             'project_name', w.project_name,
             'agreement_id', w.agreement_id, 'agreement_title', w.agreement_title,
             'price', w.price, 'step', w.step, 'reject_reason', w.reject_reason,
             'reject_request_id', w.reject_request_id,
             'start_date', w.start_day, 'due_date', w.due_day,
             'late_days', case
                            when w.step in ('not_started', 'active') and w.due_day < v_today
                              then v_today - w.due_day
                            when w.step = 'not_started' and w.start_day < v_today
                              then v_today - w.start_day
                          end)
           order by case w.step when 'active' then 0 when 'not_started' then 1
                                when 'waiting' then 2 else 3 end,
                    coalesce(w.due_day, w.start_day) nulls last, w.project_name, w.sort_order)
      from contracts._contractor_items(v_uid) w
     where w.task_id is not null
       and case p_when
             when 'now' then w.step in ('not_started', 'active')
                             and (w.step = 'active'
                                  or w.start_day <= v_today + 2
                                  or w.due_day <= v_today
                                  or (w.start_day is null and w.due_day is null))
             when 'upcoming' then w.step = 'not_started'
                                  and w.start_day >= v_today + 3
                                  and w.start_day <= v_today + 7
             when 'waiting' then w.step = 'waiting'
             when 'done' then w.step in ('waiting', 'paid')
             else false
           end), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- "ابدأ الشغل" (and its undo)
-- ---------------------------------------------------------------------
create or replace function contracts.contractor_start_task(p_task_id uuid, p_undo boolean default false)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_set    uuid;
  v_cat    text;
  v_status uuid;
begin
  if v_uid is null then
    raise exception 'سجّل الدخول أولاً' using errcode = '42501';
  end if;
  if not exists (select 1 from contracts._contractor_items(v_uid) w where w.task_id = p_task_id) then
    raise exception 'هذا الشغل مش مسجّل عليك' using errcode = '42501';
  end if;

  select coalesce(b.status_set_id,
                  (select ss.id from tasks.status_sets ss where ss.is_default order by ss.created_at limit 1)),
         s.category::text
    into v_set, v_cat
    from tasks.tasks t
    join tasks.boards b on b.id = t.board_id
    join tasks.statuses s on s.id = t.status_id
   where t.id = p_task_id;

  if not p_undo then
    if v_cat = 'active' then
      return; -- already started
    end if;
    if v_cat <> 'not_started' then
      raise exception 'هذا الشغل مش في حالة "لم تبدأ"' using errcode = '22023';
    end if;
    -- "in progress" over "on hold": a label that says so, else the first active
    select s.id into v_status
      from tasks.statuses s
     where s.status_set_id = v_set and s.category = 'active'
     order by (s.label ilike '%progress%' or coalesce(s.label_ar, '') like '%قيد%') desc, s.sort_order
     limit 1;
  else
    if v_cat <> 'active' then
      return;
    end if;
    select s.id into v_status
      from tasks.statuses s
     where s.status_set_id = v_set and s.category = 'not_started'
     order by s.sort_order
     limit 1;
  end if;

  if v_status is null then
    raise exception 'تعذر تحديد الحالة الجديدة لهذا الشغل' using errcode = 'P0002';
  end if;
  update tasks.tasks set status_id = v_status where id = p_task_id;
end $$;

-- ---------------------------------------------------------------------
-- My agreements
-- ---------------------------------------------------------------------
create or replace function contracts.my_contractor_agreements()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'title', a.title, 'project_name', p.name,
             'total', a.total,
             'received', a.opening_paid + coalesce(m.approved, 0),
             'left', a.total - a.opening_paid - coalesce(m.approved, 0),
             'items_total', (select count(*) from contracts._contractor_items(v_uid) w
                              where w.agreement_id = a.id),
             'items_done',  (select count(*) from contracts._contractor_items(v_uid) w
                              where w.agreement_id = a.id and w.step = 'paid'),
             'items', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'item_id', w.item_id, 'task_id', w.task_id,
                        'title', w.title, 'parent_title', w.parent_title,
                        'price', w.price, 'step', w.step, 'reject_reason', w.reject_reason)
                      order by w.sort_order)
                 from contracts._contractor_items(v_uid) w
                where w.agreement_id = a.id), '[]'::jsonb),
             'payments', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', pay.id, 'number', pay.payments_number,
                        -- what reached his hand; the agreement counts the full amount
                        'amount', pay.grand_total,
                        'penalty', pay.penalty_amount,
                        'date', (coalesce(pay.approved_at, pay.created_at) at time zone 'Africa/Tripoli')::date)
                      order by coalesce(pay.approved_at, pay.created_at) desc)
                 from contracts.payments pay
                where pay.agreement_id = a.id and pay.status = 'approved'), '[]'::jsonb))
           order by a.created_at desc)
      from contracts.agreements a
      join public.contractors c on c.id = a.contractor_id
      join public.projects p on p.id = a.project_id
      left join lateral (
        select sum(pay.amount) filter (where pay.status = 'approved') as approved
          from contracts.payments pay
         where pay.agreement_id = a.id
      ) m on true
     where c.user_id = v_uid), '[]'::jsonb);
end $$;

revoke all on function contracts.my_contractor_work(text) from public, anon;
revoke all on function contracts.contractor_start_task(uuid, boolean) from public, anon;
revoke all on function contracts.my_contractor_agreements() from public, anon;
grant execute on function contracts.my_contractor_work(text) to authenticated;
grant execute on function contracts.contractor_start_task(uuid, boolean) to authenticated;
grant execute on function contracts.my_contractor_agreements() to authenticated;

notify pgrst, 'reload schema';

commit;
