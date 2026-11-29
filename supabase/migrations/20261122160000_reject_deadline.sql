-- =====================================================================
-- "رفض" gives the contractor a new deadline to fix it (2026-11-22)
-- =====================================================================
-- When the engineer sends a "كملت" back he says why and — if he wants
-- (optional) — how long the contractor has to fix it: 1 / 3 / 7 / 10 / 14
-- working days, or any number (1–60). Fridays are skipped. Without a
-- deadline it works as before (only the days with the engineer pause).
--
--   * item_completion_requests.fix_days / fix_due — on the refused request.
--   * Delay penalty: from his "كملت" until fix_due nothing counts against
--     him; after fix_due every day counts again. The days he was already
--     late before "كملت" still count.
--   * His work card and the morning message use fix_due as the end while
--     it applies.
--   * The "رجّعلك الشغل" notification says the deadline.
--
--   contracts.reject_item_completion_v2(request, reason, fix_days)
-- Replaces (same shape, one change each): contracts._item_delay,
-- contracts._contractor_items (+ fix_due), contracts.my_contractor_work
-- (+ fix_due, late counted from it), notify.send_work_morning.
-- Needs 20261122120000 … 20261122140000 first.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

alter table contracts.item_completion_requests
  add column if not exists fix_days int,
  add column if not exists fix_due  date;

-- ---------------------------------------------------------------------
-- Refuse with a deadline
-- ---------------------------------------------------------------------
create or replace function contracts.reject_item_completion_v2(
  p_request_id uuid, p_reason text, p_fix_days int default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  r contracts.item_completion_requests%rowtype;
begin
  if p_fix_days is not null and (p_fix_days < 1 or p_fix_days > 60) then
    raise exception 'المهلة من 1 لـ 60 يوم' using errcode = '22023';
  end if;
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  if r.status <> 'pending' then
    raise exception 'هذا الطلب تمت معالجته مسبقاً' using errcode = '22023';
  end if;

  -- The deadline first (no status change → no notification yet), then the
  -- refusal itself (checks the engineer's right; its notification reads
  -- the deadline).
  update contracts.item_completion_requests
     set fix_days = p_fix_days,
         fix_due  = case when p_fix_days is not null
                         then public._add_work_days(contracts._day(now()), p_fix_days) end
   where id = p_request_id;

  perform contracts.reject_item_completion(p_request_id, p_reason);
end $$;

revoke all on function contracts.reject_item_completion_v2(uuid, text, int) from public, anon;
grant execute on function contracts.reject_item_completion_v2(uuid, text, int) to authenticated;

update notify.event_types
   set body_template = '{{task.title}} — {{new.reject_reason}}',
       updated_at = now()
 where key = 'item.done_rejected';

-- ---------------------------------------------------------------------
-- The delay penalty: a refused request pauses until its deadline
-- ---------------------------------------------------------------------
create or replace function contracts._item_delay(p_item_id uuid, p_done_at timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  i          contracts.agreement_items%rowtype;
  t          tasks.tasks%rowtype;
  v_started  timestamptz;
  v_rate     numeric := 0.005;
  v_capr     numeric := 0.10;
  v_sp       date;
  v_dp       date;
  v_s        date;
  v_d        date;
  v_pause_s  daterange[];
  v_pause_f  daterange[];
  v_sd       int;
  v_fd       int;
  v_per      numeric;
  v_raw      numeric;
  v_cap      numeric;
  v_already  boolean;
begin
  select * into i from contracts.agreement_items where id = p_item_id;
  if not found or i.task_id is null then
    return null;
  end if;
  select * into t from tasks.tasks where id = i.task_id;
  select s.rate_per_day, s.cap_ratio into v_rate, v_capr from contracts.delay_penalty_settings s limit 1;
  v_rate := coalesce(v_rate, 0.005);
  v_capr := coalesce(v_capr, 0.10);

  select p.started_at into v_started from tasks.task_progress_stamps p where p.task_id = i.task_id;
  v_started := coalesce(v_started,
                        (select min(r.requested_at) from contracts.item_completion_requests r
                          where r.agreement_item_id = i.id),
                        p_done_at, now());

  v_sp := contracts._day(t.start_date);
  v_dp := contracts._day(t.due_date);
  v_s  := contracts._day(v_started);
  v_d  := contracts._day(coalesce(p_done_at, now()));

  select array_agg(daterange(contracts._day(p.created_at), contracts._day(coalesce(p.decided_at, now())), '[]'))
    into v_pause_s
    from tasks.postpone_requests p
   where p.task_id = i.task_id and p.party = 'contractor' and p.status in ('pending', 'rejected');
  -- Sent back: from his "كملت" to the deadline he was given (or the
  -- refusal day, for refusals made before deadlines existed).
  select array_agg(daterange(contracts._day(r.requested_at),
                             greatest(contracts._day(r.decided_at), coalesce(r.fix_due, contracts._day(r.decided_at))),
                             '[]'))
    into v_pause_f
    from contracts.item_completion_requests r
   where r.agreement_item_id = i.id and r.status = 'rejected' and r.decided_at is not null;
  v_pause_f := coalesce(v_pause_f, '{}') || coalesce(v_pause_s, '{}');

  v_sd  := contracts._late_days(v_sp, v_s, v_pause_s);
  v_fd  := contracts._late_days(v_dp, v_d, v_pause_f);
  v_per := round(i.price * v_rate, 2);
  v_raw := v_per * (v_sd + v_fd);
  v_cap := round(i.price * v_capr, 2);

  v_already := exists (select 1 from contracts.penalties x
                        where x.agreement_item_id = i.id and x.kind = 'delay' and x.status = 'approved');

  return jsonb_build_object(
    'price', i.price, 'rate', v_rate, 'per_day', v_per,
    'start_planned', v_sp, 'started_on', v_s, 'start_days', v_sd,
    'due_planned', v_dp, 'done_on', v_d, 'finish_days', v_fd,
    'raw', v_raw, 'cap', v_cap, 'capped', v_raw > v_cap,
    'already', v_already,
    'suggested', case when v_already then 0 else least(v_raw, v_cap) end);
end $$;

revoke all on function contracts._item_delay(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The contractor's items: + the deadline of the refusal he must fix
-- ---------------------------------------------------------------------
drop function if exists contracts._contractor_items(uuid);
create or replace function contracts._contractor_items(p_uid uuid)
returns table (
  item_id uuid, agreement_id uuid, agreement_title text, project_id uuid, project_name text,
  task_id uuid, title text, parent_title text, price numeric,
  step text, reject_reason text, reject_request_id uuid, fix_due date,
  start_day date, due_day date, sort_order int)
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
         case when lr.status = 'rejected' and not contracts._item_is_paid(i.id) then lr.id end,
         case when lr.status = 'rejected' and not contracts._item_is_paid(i.id) then lr.fix_due end,
         t.start_date::date, t.due_date::date, i.sort_order
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
    join public.contractors c on c.id = a.contractor_id
    join public.projects p on p.id = a.project_id
    left join tasks.tasks t on t.id = i.task_id
    left join tasks.tasks par on par.id = t.parent_task_id
    left join tasks.statuses s on s.id = t.status_id
    left join lateral (
      select r.id, r.status, r.reject_reason, r.fix_due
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
             'fix_due', w.fix_due,
             'start_date', w.start_day, 'due_date', w.due_day,
             -- sent back: late only once the deadline he was given passed
             'late_days', case
                            when w.fix_due is not null and w.step in ('not_started', 'active')
                              then case when w.fix_due < v_today then v_today - w.fix_due end
                            when w.step in ('not_started', 'active') and w.due_day < v_today
                              then v_today - w.due_day
                            when w.step = 'not_started' and w.start_day < v_today
                              then v_today - w.start_day
                          end)
           order by case w.step when 'active' then 0 when 'not_started' then 1
                                when 'waiting' then 2 else 3 end,
                    coalesce(w.fix_due, w.due_day, w.start_day) nulls last, w.project_name, w.sort_order)
      from contracts._contractor_items(v_uid) w
     where w.task_id is not null
       and case p_when
             when 'now' then w.step in ('not_started', 'active')
                             and (w.step = 'active'
                                  or w.fix_due is not null
                                  or w.start_day <= v_today + 2
                                  or w.due_day <= v_today
                                  or (w.start_day is null and w.due_day is null))
             when 'upcoming' then w.step = 'not_started'
                                  and w.fix_due is null
                                  and w.start_day >= v_today + 3
                                  and w.start_day <= v_today + 7
             when 'waiting' then w.step = 'waiting'
             when 'done' then w.step in ('waiting', 'paid')
             else false
           end), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- The morning message: a sent-back piece ends on its deadline
-- ---------------------------------------------------------------------
create or replace function notify.send_work_morning()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  u       record;
  v_text  text;
  v_n     int := 0;
begin
  if extract(isodow from v_today) = 5 then
    return 0; -- Friday
  end if;

  for u in
    with work as (
      select ta.user_id, t.id, t.start_date,
             (t.due_date at time zone 'Africa/Tripoli')::date as end_day, s.category::text as cat
        from tasks.task_assignees ta
        join public.users x on x.id = ta.user_id
                           and x.party_type = 'company'::public.party_type_enum
                           and x.status <> 'inactive'::public.user_status_enum
        join tasks.tasks t on t.id = ta.task_id
        join tasks.statuses s on s.id = t.status_id
       where s.category in ('not_started', 'active') and public._task_live(t.id)
      union
      select c.user_id, t.id, t.start_date,
             coalesce((select r.fix_due from contracts.item_completion_requests r
                        where r.agreement_item_id = i.id
                        order by r.requested_at desc limit 1),
                      (t.due_date at time zone 'Africa/Tripoli')::date),
             s.category::text
        from contracts.agreement_items i
        join contracts.agreements a on a.id = i.agreement_id
        join public.contractors c on c.id = a.contractor_id and c.user_id is not null
        join tasks.tasks t on t.id = i.task_id
        join tasks.statuses s on s.id = t.status_id
       where i.removed_in_version is null
         and s.category in ('not_started', 'active')
         and not contracts._item_is_paid(i.id)
         and not exists (select 1 from contracts.item_completion_requests r
                          where r.agreement_item_id = i.id and r.status = 'pending')
         and public._task_live(t.id)
    )
    select w.user_id,
           count(*) filter (where w.cat = 'active') as active,
           count(*) filter (where w.cat = 'not_started'
                              and (w.start_date at time zone 'Africa/Tripoli')::date = v_today) as start_today,
           count(*) filter (where w.cat = 'not_started'
                              and (w.start_date at time zone 'Africa/Tripoli')::date < v_today) as late_start,
           count(*) filter (where w.end_day < v_today) as late_end
      from work w
     where coalesce((select st.digest_morning from notify.user_settings st where st.user_id = w.user_id), true)
     group by w.user_id
  loop
    if u.active + u.start_today + u.late_start + u.late_end = 0 then
      continue;
    end if;
    v_text := concat_ws(' · ',
      case when u.active > 0 then 'قيد التنفيذ: ' || u.active end,
      case when u.start_today > 0 then 'تبدا اليوم: ' || u.start_today end,
      case when u.late_start > 0 then 'فات وقت بدايتها: ' || u.late_start end,
      case when u.late_end > 0 then 'فات موعد انتهائها: ' || u.late_end end);
    v_n := v_n + notify.emit('work.morning', jsonb_build_object('type', 'user', 'id', u.user_id),
      jsonb_build_object('entity_type', 'work_digest', 'include_actor', true,
                         'payload', jsonb_build_object('text', v_text, 'active', u.active,
                                                       'start_today', u.start_today,
                                                       'late_start', u.late_start, 'late_end', u.late_end),
                         'dedup_suffix', v_today::text));
  end loop;
  return v_n;
end $$;

revoke all on function notify.send_work_morning() from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
