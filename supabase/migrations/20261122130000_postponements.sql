-- =====================================================================
-- Postponement requests ("طلب تأجيل") — step 2
-- =====================================================================
-- Agreed 2026-11-22:
--   * One request per task per person: 1, 3, 5 or 10 days + a reason.
--     More than that → the admin changes the dates himself.
--   * Allowed while the work hasn't started and its start day hasn't
--     passed (then start and end both move), or while it is in progress
--     and its end day hasn't passed (then the end moves). After that the
--     delay counts.
--   * Days are working days: Fridays are skipped.
--   * Contractor → waits for the engineer whose agreement pays for it.
--     While it waits (and if refused) those days don't count against him.
--   * Engineer → accepted at once; the admin may refuse it later: the
--     dates go back and the days in between don't count against him.
--     Each postponement costs the engineer one point (points migration).
--
--   public.request_postpone(task, days, reason) → {id, status}
--   public.decide_postpone(id, approve, note)
--   public.task_postpones(task)         the task page: requests + what I may do
--   public.my_postpones()               my requests (the contractor's cards)
--   public.postpones_to_decide()        engineer home / admin: waiting on me
--
-- The table is in 20261122120000_delay_penalties.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- n working days after d (Fridays skipped)
create or replace function public._add_work_days(p_day date, p_n int)
returns date
language plpgsql
immutable
set search_path to ''
as $$
declare
  d date := p_day;
  k int := 0;
begin
  while k < coalesce(p_n, 0) loop
    d := d + 1;
    if extract(isodow from d) <> 5 then
      k := k + 1;
    end if;
  end loop;
  return d;
end $$;

-- the same moment, moved by n working days
create or replace function public._shift_work_days(p_at timestamptz, p_n int)
returns timestamptz
language sql
immutable
set search_path to ''
as $$
  select case when p_at is null then null
              else p_at + (public._add_work_days(contracts._day(p_at), p_n) - contracts._day(p_at)) * interval '1 day'
         end;
$$;

-- The engineer who decides a contractor's request: the agreement's.
create or replace function public._postpone_agreement(p_task_id uuid)
returns contracts.agreements
language sql
stable
security definer
set search_path to ''
as $$
  select a.*
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
   where i.task_id = p_task_id and i.removed_in_version is null
   limit 1;
$$;

create or replace function public._admin_ids()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('type', 'user', 'id', ur.user_id)), '[]'::jsonb)
    from public.user_roles ur
    join public.users u on u.id = ur.user_id
   where ur.role_id = '7c88ba1f-014b-4e6b-aadf-d27d63361827'
     and u.status <> 'inactive'::public.user_status_enum;
$$;

revoke all on function public._postpone_agreement(uuid) from public, anon, authenticated;
revoke all on function public._admin_ids() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Ask
-- ---------------------------------------------------------------------
create or replace function public.request_postpone(p_task_id uuid, p_days int, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid    uuid := auth.uid();
  t        tasks.tasks%rowtype;
  a        contracts.agreements%rowtype;
  v_cat    text;
  v_party  text;
  v_today  date := contracts._day(now());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_start  timestamptz;
  v_due    timestamptz;
  v_id     uuid;
  v_status text;
begin
  if v_uid is null then
    raise exception 'سجّل الدخول أولاً' using errcode = '42501';
  end if;
  select * into t from tasks.tasks where id = p_task_id;
  if not found or not public._task_live(p_task_id) then
    raise exception 'المهمة غير متاحة' using errcode = 'P0002';
  end if;
  if p_days is null or p_days not in (1, 3, 5, 10) then
    raise exception 'اختار 1 أو 3 أو 5 أو 10 أيام' using errcode = '22023';
  end if;
  if length(v_reason) < 3 then
    raise exception 'اكتب سبب التأجيل' using errcode = '22023';
  end if;

  if exists (select 1 from contracts._contractor_items(v_uid) w where w.task_id = p_task_id) then
    v_party := 'contractor';
  elsif exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_uid)
        and public.sec_is_company() then
    v_party := 'engineer';
  else
    raise exception 'هذي المهمة مش عليك' using errcode = '42501';
  end if;

  if exists (select 1 from tasks.postpone_requests p where p.task_id = p_task_id and p.requested_by = v_uid) then
    raise exception 'طلبت تأجيل لهذي المهمة قبل — لو تحتاج أكثر كلّم الأدمن' using errcode = '22023';
  end if;

  select s.category::text into v_cat from tasks.statuses s where s.id = t.status_id;
  if v_cat in ('done', 'closed') then
    raise exception 'المهمة خالصة' using errcode = '22023';
  end if;

  if v_cat = 'active' then
    if t.due_date is null then
      raise exception 'المهمة ما عندهاش تاريخ انتهاء' using errcode = '22023';
    end if;
    if v_today > contracts._day(t.due_date) then
      raise exception 'فات موعد انتهاء المهمة — ما تقدرش تطلب تأجيل' using errcode = '22023';
    end if;
    v_start := t.start_date;
    v_due   := public._shift_work_days(t.due_date, p_days);
  else
    if coalesce(t.start_date, t.due_date) is null then
      raise exception 'المهمة ما عندهاش تواريخ' using errcode = '22023';
    end if;
    if v_today > contracts._day(coalesce(t.start_date, t.due_date)) then
      raise exception 'فات وقت بداية المهمة — ما تقدرش تطلب تأجيل' using errcode = '22023';
    end if;
    v_start := public._shift_work_days(t.start_date, p_days);
    v_due   := public._shift_work_days(t.due_date, p_days);
  end if;

  v_status := case when v_party = 'engineer' then 'approved' else 'pending' end;
  insert into tasks.postpone_requests
    (task_id, requested_by, party, days, reason, status, decided_at,
     old_start, old_due, new_start, new_due)
  values
    (p_task_id, v_uid, v_party, p_days, left(v_reason, 300), v_status,
     case when v_status = 'approved' then now() end,
     t.start_date, t.due_date, v_start, v_due)
  returning id into v_id;

  if v_party = 'engineer' then
    update tasks.tasks set start_date = v_start, due_date = v_due where id = p_task_id;
    perform notify.emit('postpone.auto', public._admin_ids(), jsonb_build_object(
      'actor', v_uid, 'entity_type', 'task', 'entity_id', p_task_id, 'project_id', t.project_id,
      'dedup_suffix', v_id::text,
      'payload', jsonb_build_object('title', t.title, 'days', p_days, 'reason', v_reason)));
  else
    a := public._postpone_agreement(p_task_id);
    perform notify.emit('postpone.requested', jsonb_build_object('type', 'user', 'id', a.created_by),
      jsonb_build_object(
        'actor', v_uid, 'entity_type', 'task', 'entity_id', p_task_id, 'project_id', t.project_id,
        'dedup_suffix', v_id::text,
        'payload', jsonb_build_object('title', t.title, 'days', p_days, 'reason', v_reason)));
  end if;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- Decide
-- ---------------------------------------------------------------------
-- Contractor's (pending): the agreement's engineer approves or refuses.
-- Engineer's (approved at once): the admin may refuse it — dates go back.
create or replace function public.decide_postpone(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid  uuid := auth.uid();
  p      tasks.postpone_requests%rowtype;
  t      tasks.tasks%rowtype;
  a      contracts.agreements%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_start timestamptz;
  v_due   timestamptz;
begin
  select * into p from tasks.postpone_requests where id = p_id for update;
  if not found then
    raise exception 'الطلب غير موجود' using errcode = 'P0002';
  end if;
  select * into t from tasks.tasks where id = p.task_id;

  if p.party = 'contractor' then
    if p.status <> 'pending' then
      raise exception 'هذا الطلب تمت معالجته' using errcode = '22023';
    end if;
    a := public._postpone_agreement(p.task_id);
    if a.id is null or not contracts._can_decide(a, v_uid) then
      raise exception 'ليس لديك صلاحية على هذا الطلب' using errcode = '42501';
    end if;
    if not p_approve and coalesce(length(v_note), 0) < 3 then
      raise exception 'اكتب سبب الرفض' using errcode = '22023';
    end if;

    if p_approve then
      -- from the dates as they are now
      -- asked before starting: start and end move; while working: the end
      if p.new_start is distinct from p.old_start then
        v_start := public._shift_work_days(t.start_date, p.days);
      else
        v_start := t.start_date;
      end if;
      v_due := public._shift_work_days(t.due_date, p.days);
      update tasks.tasks set start_date = v_start, due_date = v_due where id = p.task_id;
      update tasks.postpone_requests
         set status = 'approved', decided_by = v_uid, decided_at = now(), decide_note = v_note,
             new_start = v_start, new_due = v_due
       where id = p.id;
    else
      update tasks.postpone_requests
         set status = 'rejected', decided_by = v_uid, decided_at = now(), decide_note = v_note
       where id = p.id;
    end if;
  else
    -- engineer's: only refusing, only the admin
    if not public.sec_is_admin() then
      raise exception 'رفض تأجيل المهندس للأدمن بس' using errcode = '42501';
    end if;
    if p_approve then
      return; -- already approved
    end if;
    if p.status <> 'approved' then
      raise exception 'هذا الطلب تمت معالجته' using errcode = '22023';
    end if;
    if coalesce(length(v_note), 0) < 3 then
      raise exception 'اكتب سبب الرفض' using errcode = '22023';
    end if;
    update tasks.tasks set start_date = p.old_start, due_date = p.old_due where id = p.task_id;
    update tasks.postpone_requests
       set status = 'rejected', decided_by = v_uid, decided_at = now(), decide_note = v_note
     where id = p.id;
  end if;

  perform notify.emit('postpone.decided', jsonb_build_object('type', 'user', 'id', p.requested_by),
    jsonb_build_object(
      'actor', v_uid, 'entity_type', 'task', 'entity_id', p.task_id, 'project_id', t.project_id,
      'dedup_suffix', p.id::text || ':' || case when p_approve then 'ok' else 'no' end,
      'payload', jsonb_build_object('title', t.title, 'days', p.days,
                                    'result', case when p_approve then 'اتقبل' else 'انرفض' end,
                                    'note', coalesce(v_note, ''))));
end $$;

-- ---------------------------------------------------------------------
-- Read
-- ---------------------------------------------------------------------
create or replace function public._postpone_row(p tasks.postpone_requests)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'id', p.id, 'task_id', p.task_id, 'party', p.party, 'days', p.days, 'reason', p.reason,
    'status', p.status, 'decide_note', p.decide_note, 'created_at', p.created_at,
    'decided_at', p.decided_at, 'requested_by', p.requested_by,
    'requester_name', (select btrim(u.first_name || ' ' || coalesce(u.last_name, ''))
                         from public.users u where u.id = p.requested_by),
    'old_start', p.old_start, 'old_due', p.old_due, 'new_start', p.new_start, 'new_due', p.new_due);
$$;
revoke all on function public._postpone_row(tasks.postpone_requests) from public, anon, authenticated;

-- The task page: its requests, and what I may do with them.
create or replace function public.task_postpones(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_uid   uuid := auth.uid();
  t       tasks.tasks%rowtype;
  a       contracts.agreements%rowtype;
  v_cat   text;
  v_today date := contracts._day(now());
  v_mine  boolean;
  v_can_ask boolean;
  v_engineer boolean;
  v_admin boolean := public.sec_is_admin();
begin
  select * into t from tasks.tasks where id = p_task_id;
  if not found then
    return null;
  end if;
  select s.category::text into v_cat from tasks.statuses s where s.id = t.status_id;
  a := public._postpone_agreement(p_task_id);
  v_engineer := a.id is not null and contracts._can_decide(a, v_uid);

  v_mine := exists (select 1 from contracts._contractor_items(v_uid) w where w.task_id = p_task_id)
         or (public.sec_is_company()
             and exists (select 1 from tasks.task_assignees ta where ta.task_id = p_task_id and ta.user_id = v_uid));
  v_can_ask := v_mine
    and v_cat not in ('done', 'closed')
    and not exists (select 1 from tasks.postpone_requests p where p.task_id = p_task_id and p.requested_by = v_uid)
    and case when v_cat = 'active' then t.due_date is not null and v_today <= contracts._day(t.due_date)
             else coalesce(t.start_date, t.due_date) is not null
                  and v_today <= contracts._day(coalesce(t.start_date, t.due_date)) end;

  return jsonb_build_object(
    'can_ask', v_can_ask,
    'requests', coalesce((
      select jsonb_agg(public._postpone_row(p) || jsonb_build_object(
               'mine', p.requested_by = v_uid,
               'can_decide', (p.party = 'contractor' and p.status = 'pending' and v_engineer),
               'can_refuse', (p.party = 'engineer' and p.status = 'approved' and v_admin))
             order by p.created_at desc)
        from tasks.postpone_requests p
       where p.task_id = p_task_id
         and (p.requested_by = v_uid or v_engineer or v_admin)), '[]'::jsonb));
end $$;

-- My own requests (the contractor's work cards).
create or replace function public.my_postpones()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(public._postpone_row(p) order by p.created_at desc), '[]'::jsonb)
    from tasks.postpone_requests p
   where p.requested_by = auth.uid();
$$;

-- Waiting on me: contractors' requests on my agreements (pending), and —
-- for the admin — engineers' postponements of the last 7 days he may refuse.
create or replace function public.postpones_to_decide()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(public._postpone_row(p) || jsonb_build_object(
           'task_title', t.title, 'project_name', pr.name)
         order by p.created_at desc), '[]'::jsonb)
    from tasks.postpone_requests p
    join tasks.tasks t on t.id = p.task_id
    left join public.projects pr on pr.id = t.project_id
   where public._task_live(p.task_id)
     and ((p.party = 'contractor' and p.status = 'pending'
           and exists (select 1 from contracts.agreement_items i
                         join contracts.agreements a on a.id = i.agreement_id
                        where i.task_id = p.task_id and i.removed_in_version is null
                          and contracts._can_decide(a, auth.uid())))
       or (p.party = 'engineer' and p.status = 'approved' and public.sec_is_admin()
           and p.created_at > now() - interval '7 days'));
$$;

revoke all on function public.request_postpone(uuid, int, text) from public, anon;
revoke all on function public.decide_postpone(uuid, boolean, text) from public, anon;
revoke all on function public.task_postpones(uuid) from public, anon;
revoke all on function public.my_postpones() from public, anon;
revoke all on function public.postpones_to_decide() from public, anon;
grant execute on function public.request_postpone(uuid, int, text) to authenticated;
grant execute on function public.decide_postpone(uuid, boolean, text) to authenticated;
grant execute on function public.task_postpones(uuid) to authenticated;
grant execute on function public.my_postpones() to authenticated;
grant execute on function public.postpones_to_decide() to authenticated;

notify pgrst, 'reload schema';

commit;
