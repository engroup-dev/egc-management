-- =====================================================================
-- Delay penalties (contractor) — step 1 of the penalties / points /
-- notifications work agreed on 2026-11-22.
-- =====================================================================
-- The rule:
--   * 0.5% of the item's price for every late day — late START (pressed
--     "ابدأ الشغل" after the planned start) and late FINISH (said "كملت"
--     after the planned end).
--   * Fridays never count.
--   * Days a "كملت" request sat with the engineer and was sent back don't
--     count; nor do days a contractor's postponement request waited (or
--     was refused).
--   * Capped at 10% of the item's price.
--   * The engineer sees the suggestion when he pays the item and keeps,
--     changes (with a reason) or cancels it. It is recorded as an ordinary
--     penalty (kind 'delay') and taken out of that same payment.
--
-- Also: every payment for an item now has to say what happens to the
-- contractor's due penalties (deduct / postpone) — the database refuses
-- to pay without that choice (approve_item_completion_v2).
--
-- Pieces:
--   1. tasks.task_progress_stamps — when work really started / finished
--      (kept by a trigger; filled from the task activity log once).
--   2. tasks.postpone_requests — the table only (its functions:
--      20261122130000_postponements.sql). Needed here for the pauses.
--   3. contracts.delay_penalty_settings — rate and cap (one row).
--   4. contracts._item_delay(item, done_at) — the calculation.
--   5. contracts.item_approval_preview(request) — what the engineer sees.
--   6. contracts.approve_item_completion_v2(...) — pays with the choices.
--   7. contracts.my_penalties() / ack_penalty(id) — the contractor's
--      penalties page and its "شفتها".
--
-- Penalties stay per project: only penalties of the item's project are
-- deducted from it.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. When work really started / finished
-- ---------------------------------------------------------------------
create table if not exists tasks.task_progress_stamps (
  task_id    uuid primary key references tasks.tasks(id) on delete cascade,
  started_at timestamptz,
  done_at    timestamptz
);
alter table tasks.task_progress_stamps enable row level security;
revoke all on tasks.task_progress_stamps from anon, authenticated;

create or replace function tasks.tg_progress_stamp()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_cat text;
  v_old text;
begin
  begin
    if tg_op = 'UPDATE' and new.status_id is not distinct from old.status_id then
      return null;
    end if;
    select s.category::text into v_cat from tasks.statuses s where s.id = new.status_id;
    if tg_op = 'UPDATE' then
      select s.category::text into v_old from tasks.statuses s where s.id = old.status_id;
    end if;

    if v_cat = 'active' then
      insert into tasks.task_progress_stamps as p (task_id, started_at) values (new.id, now())
        on conflict (task_id) do update set started_at = coalesce(p.started_at, excluded.started_at);
    elsif v_cat in ('done', 'closed') then
      insert into tasks.task_progress_stamps as p (task_id, done_at) values (new.id, now())
        on conflict (task_id) do update set done_at = coalesce(p.done_at, excluded.done_at);
    elsif v_cat = 'not_started' and v_old = 'active' then
      -- "ابدأ الشغل" undone right away: it never started
      update tasks.task_progress_stamps
         set started_at = null
       where task_id = new.id and started_at > now() - interval '15 minutes';
    end if;
  exception when others then
    null; -- a stamp must never block a task update
  end;
  return null;
end $$;

drop trigger if exists zz_progress_stamp on tasks.tasks;
create trigger zz_progress_stamp
  after insert or update of status_id on tasks.tasks
  for each row execute function tasks.tg_progress_stamp();

-- Once: what the activity log already knows.
insert into tasks.task_progress_stamps (task_id, started_at, done_at)
select x.task_id, x.started_at, x.done_at
  from (
    select t.id as task_id,
           (select min(ta.created_at)
              from tasks.task_activity ta
              join tasks.statuses s on s.id::text = ta.new_values ->> 'status_id'
             where ta.task_id = t.id and s.category = 'active') as started_at,
           coalesce(t.completed_at,
                    (select min(ta.created_at)
                       from tasks.task_activity ta
                       join tasks.statuses s on s.id::text = ta.new_values ->> 'status_id'
                      where ta.task_id = t.id and s.category in ('done', 'closed'))) as done_at
      from tasks.tasks t
     where not t.is_template
  ) x
 where x.started_at is not null or x.done_at is not null
on conflict (task_id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Postponement requests (the table; functions in the next migration)
-- ---------------------------------------------------------------------
create table if not exists tasks.postpone_requests (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references tasks.tasks(id) on delete cascade,
  requested_by uuid not null,
  party        text not null check (party in ('engineer', 'contractor')),
  days         int  not null check (days in (1, 3, 5, 10)),
  reason       text not null check (btrim(reason) <> ''),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by   uuid,
  decided_at   timestamptz,
  decide_note  text,
  old_start    timestamptz,
  old_due      timestamptz,
  new_start    timestamptz,
  new_due      timestamptz,
  created_at   timestamptz not null default now()
);
-- one request per task per person
create unique index if not exists postpone_requests_one_uidx
  on tasks.postpone_requests (task_id, requested_by);
create index if not exists postpone_requests_pending_idx
  on tasks.postpone_requests (status) where status = 'pending';
alter table tasks.postpone_requests enable row level security;
revoke all on tasks.postpone_requests from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Rate and cap
-- ---------------------------------------------------------------------
create table if not exists contracts.delay_penalty_settings (
  id           boolean primary key default true check (id),
  rate_per_day numeric not null default 0.005 check (rate_per_day >= 0 and rate_per_day <= 0.1),
  cap_ratio    numeric not null default 0.10  check (cap_ratio >= 0 and cap_ratio <= 1),
  updated_at   timestamptz not null default now()
);
insert into contracts.delay_penalty_settings default values on conflict do nothing;
alter table contracts.delay_penalty_settings enable row level security;
drop policy if exists delay_penalty_settings_read on contracts.delay_penalty_settings;
create policy delay_penalty_settings_read on contracts.delay_penalty_settings
  for select to authenticated using (true);
grant select on contracts.delay_penalty_settings to authenticated;

-- What a penalty is about (older rows: 'manual', no task).
alter table contracts.penalties
  add column if not exists kind text not null default 'manual',
  add column if not exists task_id uuid references tasks.tasks(id) on delete set null,
  add column if not exists agreement_item_id uuid references contracts.agreement_items(id) on delete set null,
  add column if not exists calc jsonb,
  add column if not exists suggested_amount numeric,
  add column if not exists seen_at timestamptz;
alter table contracts.penalties drop constraint if exists penalties_kind_check;
alter table contracts.penalties add constraint penalties_kind_check check (kind in ('manual', 'delay'));

-- ---------------------------------------------------------------------
-- 4. The calculation
-- ---------------------------------------------------------------------
create or replace function contracts._day(p timestamptz)
returns date
language sql
immutable
set search_path to ''
as $$ select (p at time zone 'Africa/Tripoli')::date $$;

-- Late days between the planned day and the real one: Fridays and the
-- paused ranges don't count. Doing it on the planned day itself is on time.
create or replace function contracts._late_days(p_planned date, p_actual date, p_pauses daterange[])
returns int
language sql
immutable
set search_path to ''
as $$
  select case
           when p_planned is null or p_actual is null or p_actual <= p_planned then 0
           else (select count(*)::int
                   from generate_series((p_planned + 1)::timestamp, p_actual::timestamp, interval '1 day') g(d)
                  where extract(isodow from g.d) <> 5
                    and not exists (select 1 from unnest(coalesce(p_pauses, '{}'::daterange[])) r(x)
                                     where g.d::date <@ r.x))
         end;
$$;

-- p_done_at: when he said "كملت" (null: still running — counts to today).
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

  -- He never pressed "ابدأ": his first "كملت" is when he started.
  select p.started_at into v_started from tasks.task_progress_stamps p where p.task_id = i.task_id;
  v_started := coalesce(v_started,
                        (select min(r.requested_at) from contracts.item_completion_requests r
                          where r.agreement_item_id = i.id),
                        p_done_at, now());

  v_sp := contracts._day(t.start_date);
  v_dp := contracts._day(t.due_date);
  v_s  := contracts._day(v_started);
  v_d  := contracts._day(coalesce(p_done_at, now()));

  -- His postponement requests that waited or were refused.
  select array_agg(daterange(contracts._day(p.created_at), contracts._day(coalesce(p.decided_at, now())), '[]'))
    into v_pause_s
    from tasks.postpone_requests p
   where p.task_id = i.task_id and p.party = 'contractor' and p.status in ('pending', 'rejected');
  -- His "كملت" requests the engineer sent back.
  select array_agg(daterange(contracts._day(r.requested_at), contracts._day(r.decided_at), '[]'))
    into v_pause_f
    from contracts.item_completion_requests r
   where r.agreement_item_id = i.id and r.status = 'rejected' and r.decided_at is not null;
  v_pause_f := coalesce(v_pause_f, '{}') || coalesce(v_pause_s, '{}');

  v_sd  := contracts._late_days(v_sp, v_s, v_pause_s);
  v_fd  := contracts._late_days(v_dp, v_d, v_pause_f);
  v_per := round(i.price * v_rate, 2);
  v_raw := v_per * (v_sd + v_fd);
  v_cap := round(i.price * v_capr, 2);

  -- Paid once, then the payment was declined: its delay penalty is still
  -- owed (it shows among the due penalties) — never suggest it twice.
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
-- 5. What the engineer sees before paying
-- ---------------------------------------------------------------------
create or replace function contracts.item_approval_preview(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  r   contracts.item_completion_requests%rowtype;
  a   contracts.agreements%rowtype;
  i   contracts.agreement_items%rowtype;
  v_remaining numeric;
  v_due       jsonb;
  v_due_total numeric;
begin
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = r.agreement_id;
  if not contracts._can_decide(a, contracts._me()) then
    raise exception 'ليس لديك صلاحية على هذا الطلب' using errcode = '42501';
  end if;
  select * into i from contracts.agreement_items where id = r.agreement_item_id;

  select a.total - a.opening_paid
         - coalesce(sum(p.amount) filter (where p.status in ('approved', 'pending')), 0)
    into v_remaining
    from contracts.payments p
   where p.agreement_id = a.id;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'reason', x.reason,
                                               'kind', x.kind, 'created_at', x.created_at)
                            order by x.created_at), '[]'::jsonb),
         coalesce(sum(x.amount), 0)
    into v_due, v_due_total
    from contracts.penalties x
   where x.project_id = a.project_id and x.contractor_id = a.contractor_id
     and x.status = 'approved' and x.deducted_in_payment_id is null;

  return jsonb_build_object(
    'price', i.price,
    'remaining', coalesce(v_remaining, a.total - a.opening_paid),
    'due', v_due,
    'due_total', v_due_total,
    'can_postpone', coalesce(v_remaining, 0) - i.price >= v_due_total,
    'delay', contracts._item_delay(i.id, r.requested_at));
end $$;

-- ---------------------------------------------------------------------
-- 6. Pay the item with the engineer's choices
-- ---------------------------------------------------------------------
-- p_penalty_choice: 'deduct' / 'postpone' — required when penalties are due.
-- p_delay_amount:   the delay penalty he settled on (required when one is
--                   suggested; 0 cancels it). Different from the
--                   suggestion → p_delay_note (the reason) is required.
create or replace function contracts.approve_item_completion_v2(
  p_request_id       uuid,
  p_penalty_choice   text default null,
  p_delay_amount     numeric default null,
  p_delay_note       text default null,
  p_method           public.payment_method default 'cash',
  p_bank_name        text default null,
  p_bank_number      text default null,
  p_bank_holder_name text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := contracts._me();
  r        contracts.item_completion_requests%rowtype;
  a        contracts.agreements%rowtype;
  i        contracts.agreement_items%rowtype;
  v_title  text;
  v_due    numeric;
  v_deduct boolean;
  v_delay  jsonb;
  v_sugg   numeric;
  v_amt    numeric;
  v_note   text;
  v_reason text;
  v_pen    uuid;
  v_pay    uuid;
begin
  select * into r from contracts.item_completion_requests where id = p_request_id;
  if not found then
    raise exception 'طلب الاعتماد غير موجود' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = r.agreement_id for update;
  if r.status <> 'pending' then
    raise exception 'هذا الطلب تمت معالجته مسبقاً' using errcode = '22023';
  end if;
  if not contracts._can_decide(a, v_me) then
    raise exception 'ليس لديك صلاحية اعتماد هذا البند' using errcode = '42501';
  end if;
  select * into i from contracts.agreement_items where id = r.agreement_item_id;
  select t.title into v_title from tasks.tasks t where t.id = r.task_id;

  -- the contractor's due penalties on this project
  select coalesce(sum(x.amount), 0) into v_due
    from contracts.penalties x
   where x.project_id = a.project_id and x.contractor_id = a.contractor_id
     and x.status = 'approved' and x.deducted_in_payment_id is null;
  if v_due > 0 and coalesce(p_penalty_choice, '') not in ('deduct', 'postpone') then
    raise exception 'على المقاول غرامات مستحقة (%) — اختر تخصمها من هذه الدفعة أو تأجلها', v_due
      using errcode = '22023';
  end if;
  v_deduct := coalesce(p_penalty_choice, 'deduct') = 'deduct';

  -- the delay penalty
  v_delay := contracts._item_delay(i.id, r.requested_at);
  v_sugg  := coalesce((v_delay ->> 'suggested')::numeric, 0);
  if v_sugg > 0 and p_delay_amount is null then
    raise exception 'حدد غرامة التأخير (المقترحة %)', v_sugg using errcode = '22023';
  end if;
  v_amt  := round(coalesce(p_delay_amount, v_sugg), 2);
  v_note := nullif(btrim(coalesce(p_delay_note, '')), '');
  if v_amt < 0 then
    raise exception 'غرامة التأخير لا تكون بالسالب' using errcode = '22023';
  end if;
  if v_amt > i.price then
    raise exception 'غرامة التأخير (%) أكبر من قيمة البند (%)', v_amt, i.price using errcode = '22023';
  end if;
  if v_amt <> v_sugg and coalesce(length(v_note), 0) < 3 then
    raise exception 'اكتب سبب تعديل غرامة التأخير' using errcode = '22023';
  end if;
  if (case when v_deduct then v_due else 0 end) + v_amt > i.price then
    raise exception 'مجموع الغرامات (%) أكبر من قيمة الدفعة (%)',
      (case when v_deduct then v_due else 0 end) + v_amt, i.price using errcode = '22023';
  end if;

  if v_amt > 0 then
    v_reason := left(format('تأخير في «%s»: بداية متأخرة %s يوم، انتهاء متأخر %s يوم',
                            coalesce(v_title, i.description),
                            coalesce(v_delay ->> 'start_days', '0'),
                            coalesce(v_delay ->> 'finish_days', '0'))
                     || case when v_note is not null then ' — ' || v_note else '' end, 300);
    -- Deducting: approved now, so the payment takes it with the others.
    -- Postponing the others: kept aside, then put on this payment alone.
    insert into contracts.penalties
      (project_id, contractor_id, amount, reason, status, approved_by, approved_at, created_by,
       kind, task_id, agreement_item_id, calc, suggested_amount)
    values
      (a.project_id, a.contractor_id, v_amt, v_reason,
       case when v_deduct then 'approved' else 'pending' end,
       case when v_deduct then v_me end, case when v_deduct then now() end, v_me,
       'delay', r.task_id, i.id, v_delay || jsonb_build_object('note', v_note), v_sugg)
    returning id into v_pen;
  end if;

  v_pay := contracts.approve_item_completion(
    p_request_id, v_deduct, p_method, p_bank_name, p_bank_number, p_bank_holder_name);

  if v_pen is not null and not v_deduct then
    update contracts.penalties
       set status = 'approved', approved_by = v_me, approved_at = now(),
           deducted_in_payment_id = v_pay, updated_at = now()
     where id = v_pen;
    update contracts.payments
       set penalty_amount = penalty_amount + v_amt,
           penalty_reason = left(concat_ws(' • ', nullif(penalty_reason, ''), v_reason), 1000),
           updated_at = now()
     where id = v_pay;
  end if;

  return v_pay;
end $$;

-- ---------------------------------------------------------------------
-- 7. The contractor's penalties page and its "شفتها"
-- ---------------------------------------------------------------------
create or replace function contracts.my_penalties()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'amount', x.amount, 'reason', x.reason, 'kind', x.kind,
           'status', x.status, 'calc', x.calc,
           'project_name', p.name, 'task_title', t.title,
           'created_at', x.created_at, 'seen_at', x.seen_at,
           'cancel_reason', x.cancel_reason,
           'payment_number', pay.payments_number)
         order by x.created_at desc), '[]'::jsonb)
    from contracts.penalties x
    join public.contractors c on c.id = x.contractor_id
    join public.projects p on p.id = x.project_id
    left join tasks.tasks t on t.id = x.task_id
    left join contracts.payments pay on pay.id = x.deducted_in_payment_id
   where c.user_id = auth.uid()
     and x.status in ('approved', 'cancelled');
$$;

create or replace function contracts.ack_penalty(p_penalty_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  update contracts.penalties x
     set seen_at = now()
    from public.contractors c
   where x.id = p_penalty_id
     and c.id = x.contractor_id
     and c.user_id = auth.uid()
     and x.seen_at is null;
$$;

revoke all on function contracts.item_approval_preview(uuid) from public, anon;
revoke all on function contracts.approve_item_completion_v2(uuid, text, numeric, text, public.payment_method, text, text, text) from public, anon;
revoke all on function contracts.my_penalties() from public, anon;
revoke all on function contracts.ack_penalty(uuid) from public, anon;
grant execute on function contracts.item_approval_preview(uuid) to authenticated;
grant execute on function contracts.approve_item_completion_v2(uuid, text, numeric, text, public.payment_method, text, text, text) to authenticated;
grant execute on function contracts.my_penalties() to authenticated;
grant execute on function contracts.ack_penalty(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
