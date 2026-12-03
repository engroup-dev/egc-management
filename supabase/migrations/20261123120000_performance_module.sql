-- =====================================================================
-- "الأداء والغرامات" — the admin's control over points and penalties
-- (agreed 2026-11-22)
-- =====================================================================
-- Until now every number was fixed in the functions. This moves them to
-- data the admin controls, and adds what he does by hand:
--
--   1. public.perf_rules — every number (penalty rate / cap / Fridays,
--      points for start / finish / a late day / a "كملت" answer / its
--      hours / a postponement, the starting rating, the postponement
--      choices). Each row starts from a month: changing them makes a new
--      row from the current or a later month; past months keep the rules
--      they were counted with ("سيلي فات مات").
--   2. public.perf_task_overrides — one task: its points (instead of the
--      usual start + finish), exempt from points, exempt from the delay
--      penalty, or its own penalty rate. With a reason.
--   3. public.perf_adjustments — the admin's hand on an engineer:
--        points  (+ or −, counted in a month) — changes his rating;
--        money   (a deduction) — points untouched; "مستحق" until finance
--                marks it deducted; the admin can cancel either, with a
--                reason. A money deduction notifies the engineer (its own
--                look, "شفتها"), like a contractor's penalty.
--      Contractors' penalties stay contracts.penalties (per project).
--   4. The calculations read 1–3: contracts._item_delay,
--      public._engineer_points (now with a per-task breakdown),
--      public.request_postpone (its day choices).
--   5. Permissions (company-wide), the admin's role holds them by default;
--      anyone else gets them from the desktop's permissions screen:
--        view_performance_section    open the module, see everything
--        manage_performance          change rules / tasks / points /
--                                    deductions / contractors' penalties
--        manage_employee_deductions  finance: mark a deduction as taken
--
-- Needs 20261122120000 … 20261122160000 first.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Rules, by the month they start from
-- ---------------------------------------------------------------------
create table if not exists public.perf_rules (
  id                uuid primary key default gen_random_uuid(),
  effective_month   date not null unique check (effective_month = date_trunc('month', effective_month)::date),
  pen_rate          numeric not null default 0.005 check (pen_rate >= 0 and pen_rate <= 0.1),
  pen_cap           numeric not null default 0.10  check (pen_cap >= 0 and pen_cap <= 1),
  skip_fridays      boolean not null default true,
  pts_start         int not null default 4  check (pts_start between 0 and 100),
  pts_finish        int not null default 6  check (pts_finish between 0 and 100),
  pts_per_late_day  int not null default 1  check (pts_per_late_day between 0 and 100),
  pts_request       int not null default 2  check (pts_request between 0 and 100),
  request_hours     int not null default 48 check (request_hours between 1 and 720),
  pts_postpone      int not null default 1  check (pts_postpone between 0 and 100),
  rating_default    numeric not null default 4.0 check (rating_default between 0 and 5),
  postpone_days     int[] not null default '{1,3,5,10}',
  note              text,
  created_by        uuid,
  created_at        timestamptz not null default now()
);
alter table public.perf_rules enable row level security;
drop policy if exists perf_rules_read on public.perf_rules;
create policy perf_rules_read on public.perf_rules for select to authenticated using (true);
grant select on public.perf_rules to authenticated;

-- The first rules: what was agreed, from the beginning of time.
insert into public.perf_rules (effective_month, note)
values ('2000-01-01', 'القواعد الأولى (2026-11-22)')
on conflict (effective_month) do nothing;

-- The rules a day is counted with.
create or replace function public.perf_rules_for(p_day date)
returns public.perf_rules
language sql
stable
security definer
set search_path to ''
as $$
  select r.*
    from public.perf_rules r
   where r.effective_month <= date_trunc('month', coalesce(p_day, (now() at time zone 'Africa/Tripoli')::date))::date
   order by r.effective_month desc
   limit 1;
$$;

-- Late days, with or without Fridays.
create or replace function contracts._late_days(p_planned date, p_actual date, p_pauses daterange[], p_skip_fridays boolean)
returns int
language sql
immutable
set search_path to ''
as $$
  select case
           when p_planned is null or p_actual is null or p_actual <= p_planned then 0
           else (select count(*)::int
                   from generate_series((p_planned + 1)::timestamp, p_actual::timestamp, interval '1 day') g(d)
                  where (not coalesce(p_skip_fridays, true) or extract(isodow from g.d) <> 5)
                    and not exists (select 1 from unnest(coalesce(p_pauses, '{}'::daterange[])) r(x)
                                     where g.d::date <@ r.x))
         end;
$$;

-- ---------------------------------------------------------------------
-- 2. One task's exceptions
-- ---------------------------------------------------------------------
create table if not exists public.perf_task_overrides (
  task_id         uuid primary key references tasks.tasks(id) on delete cascade,
  points_total    int check (points_total is null or points_total between 0 and 1000),
  exempt_points   boolean not null default false,
  exempt_penalty  boolean not null default false,
  penalty_rate    numeric check (penalty_rate is null or (penalty_rate >= 0 and penalty_rate <= 0.1)),
  reason          text not null check (btrim(reason) <> ''),
  updated_by      uuid,
  updated_at      timestamptz not null default now()
);
alter table public.perf_task_overrides enable row level security;
revoke all on public.perf_task_overrides from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. The admin's hand on an engineer
-- ---------------------------------------------------------------------
create table if not exists public.perf_adjustments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.users(id),
  kind           text not null check (kind in ('points', 'money')),
  -- points: + or −; money: the amount deducted (> 0)
  amount         numeric not null check (amount <> 0),
  month          date not null check (month = date_trunc('month', month)::date),
  task_id        uuid references tasks.tasks(id) on delete set null,
  reason         text not null check (btrim(reason) <> ''),
  -- active = counts (money: "مستحق"); deducted = money taken; cancelled
  status         text not null default 'active' check (status in ('active', 'deducted', 'cancelled')),
  cancel_reason  text,
  cancelled_by   uuid,
  cancelled_at   timestamptz,
  deducted_by    uuid,
  deducted_at    timestamptz,
  seen_at        timestamptz,
  created_by     uuid not null,
  created_at     timestamptz not null default now(),
  check (kind = 'points' or amount > 0),
  check (kind = 'money' or status <> 'deducted')
);
create index if not exists perf_adjustments_user_month_idx on public.perf_adjustments (user_id, month);
create index if not exists perf_adjustments_money_due_idx on public.perf_adjustments (status) where kind = 'money';
alter table public.perf_adjustments enable row level security;
revoke all on public.perf_adjustments from anon, authenticated;

-- ---------------------------------------------------------------------
-- 4a. The delay penalty, from the rules and the task's exceptions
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
  rl         public.perf_rules%rowtype;
  o          public.perf_task_overrides%rowtype;
  v_started  timestamptz;
  v_rate     numeric;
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
  v_exempt   boolean;
begin
  select * into i from contracts.agreement_items where id = p_item_id;
  if not found or i.task_id is null then
    return null;
  end if;
  select * into t from tasks.tasks where id = i.task_id;
  select * into o from public.perf_task_overrides where task_id = i.task_id;

  select p.started_at into v_started from tasks.task_progress_stamps p where p.task_id = i.task_id;
  v_started := coalesce(v_started,
                        (select min(r.requested_at) from contracts.item_completion_requests r
                          where r.agreement_item_id = i.id),
                        p_done_at, now());

  v_sp := contracts._day(t.start_date);
  v_dp := contracts._day(t.due_date);
  v_s  := contracts._day(v_started);
  v_d  := contracts._day(coalesce(p_done_at, now()));
  -- the rules of the day he said "كملت"
  rl := public.perf_rules_for(v_d);
  v_rate := coalesce(o.penalty_rate, rl.pen_rate, 0.005);
  v_exempt := coalesce(o.exempt_penalty, false);

  select array_agg(daterange(contracts._day(p.created_at), contracts._day(coalesce(p.decided_at, now())), '[]'))
    into v_pause_s
    from tasks.postpone_requests p
   where p.task_id = i.task_id and p.party = 'contractor' and p.status in ('pending', 'rejected');
  select array_agg(daterange(contracts._day(r.requested_at),
                             greatest(contracts._day(r.decided_at), coalesce(r.fix_due, contracts._day(r.decided_at))),
                             '[]'))
    into v_pause_f
    from contracts.item_completion_requests r
   where r.agreement_item_id = i.id and r.status = 'rejected' and r.decided_at is not null;
  v_pause_f := coalesce(v_pause_f, '{}') || coalesce(v_pause_s, '{}');

  v_sd  := contracts._late_days(v_sp, v_s, v_pause_s, rl.skip_fridays);
  v_fd  := contracts._late_days(v_dp, v_d, v_pause_f, rl.skip_fridays);
  v_per := round(i.price * v_rate, 2);
  v_raw := v_per * (v_sd + v_fd);
  v_cap := round(i.price * coalesce(rl.pen_cap, 0.10), 2);

  v_already := exists (select 1 from contracts.penalties x
                        where x.agreement_item_id = i.id and x.kind = 'delay' and x.status = 'approved');

  return jsonb_build_object(
    'price', i.price, 'rate', v_rate, 'per_day', v_per,
    'skip_fridays', rl.skip_fridays,
    'start_planned', v_sp, 'started_on', v_s, 'start_days', v_sd,
    'due_planned', v_dp, 'done_on', v_d, 'finish_days', v_fd,
    'raw', v_raw, 'cap', v_cap, 'cap_ratio', rl.pen_cap, 'capped', v_raw > v_cap,
    'already', v_already,
    'exempt', v_exempt,
    'exempt_reason', case when v_exempt then o.reason end,
    'suggested', case when v_already or v_exempt then 0 else least(v_raw, v_cap) end);
end $$;

revoke all on function contracts._item_delay(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4b. Engineer points, from the rules, exceptions and adjustments
-- ---------------------------------------------------------------------
drop function if exists public.engineers_points(date);
drop function if exists public.my_points(date);
drop function if exists public._engineer_points(uuid, date);

create or replace function public._engineer_points(p_uid uuid, p_month date, p_detail boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_from   date := date_trunc('month', coalesce(p_month, (now() at time zone 'Africa/Tripoli')::date))::date;
  v_to     date := (v_from + interval '1 month')::date - 1;
  v_today  date := contracts._day(now());
  rl       public.perf_rules%rowtype := public.perf_rules_for(v_from);
  r        record;
  v_pause  daterange[];
  v_started date;
  v_done   date;
  v_s      int;
  v_f      int;
  v_smax   int;
  v_fmax   int;
  v_es     numeric;
  v_ef     numeric;
  v_ps     numeric;
  v_pf     numeric;
  v_post   boolean;
  v_earned numeric := 0;
  v_possible numeric := 0;
  v_adj    numeric := 0;
  v_tasks  int := 0;
  v_late_s int := 0;
  v_late_f int := 0;
  v_posts  int := 0;
  v_req    int := 0;
  v_req_ok int := 0;
  v_rows   jsonb := '[]'::jsonb;
  v_total  numeric;
  v_rating numeric;
begin
  for r in
    select t.id, t.title, t.start_date, t.due_date, s.category::text as cat, t.completed_at,
           ps.started_at, ps.done_at, pr.name as project_name,
           o.points_total, coalesce(o.exempt_points, false) as exempt, o.reason as exempt_reason
      from tasks.task_assignees ta
      join tasks.tasks t on t.id = ta.task_id
      join tasks.statuses s on s.id = t.status_id
      left join tasks.task_progress_stamps ps on ps.task_id = t.id
      left join public.projects pr on pr.id = t.project_id
      left join public.perf_task_overrides o on o.task_id = t.id
     where ta.user_id = p_uid
       and not t.is_template
       and public._task_live(t.id)
       and contracts._day(coalesce(t.due_date, t.start_date)) between v_from and v_to
     order by coalesce(t.due_date, t.start_date)
  loop
    select array_agg(daterange(contracts._day(p.created_at), contracts._day(p.decided_at), '[]'))
      into v_pause
      from tasks.postpone_requests p
     where p.task_id = r.id and p.requested_by = p_uid and p.status = 'rejected'
       and p.party = 'engineer' and p.decided_at is not null;
    v_post := exists (select 1 from tasks.postpone_requests p
                       where p.task_id = r.id and p.requested_by = p_uid
                         and p.party = 'engineer' and p.status = 'approved');

    v_done := contracts._day(coalesce(r.done_at, case when r.cat in ('done', 'closed') then r.completed_at end));
    v_started := contracts._day(coalesce(r.started_at, r.done_at,
                                         case when r.cat in ('done', 'closed') then r.completed_at end));

    -- this task's worth: the rules, or the admin's own number split the
    -- same way between start and finish
    if r.points_total is not null and rl.pts_start + rl.pts_finish > 0 then
      v_smax := round(r.points_total::numeric * rl.pts_start / (rl.pts_start + rl.pts_finish));
      v_fmax := r.points_total - v_smax;
    else
      v_smax := rl.pts_start;
      v_fmax := rl.pts_finish;
    end if;

    v_s := null; v_f := null; v_es := null; v_ef := null; v_ps := 0; v_pf := 0;
    if r.start_date is not null
       and (v_started is not null or v_today > contracts._day(r.start_date)) then
      v_s  := contracts._late_days(contracts._day(r.start_date), coalesce(v_started, v_today), v_pause, rl.skip_fridays);
      v_ps := v_smax;
      v_es := greatest(0, v_smax - v_s * rl.pts_per_late_day - case when v_post then rl.pts_postpone else 0 end);
    end if;
    if r.due_date is not null
       and (v_done is not null or v_today > contracts._day(r.due_date)) then
      v_f  := contracts._late_days(contracts._day(r.due_date), coalesce(v_done, v_today), v_pause, rl.skip_fridays);
      v_pf := v_fmax;
      v_ef := greatest(0, v_fmax - v_f * rl.pts_per_late_day);
    end if;

    if not r.exempt then
      v_tasks := v_tasks + 1;
      v_possible := v_possible + v_ps + v_pf;
      v_earned := v_earned + coalesce(v_es, 0) + coalesce(v_ef, 0);
      if coalesce(v_s, 0) > 0 then v_late_s := v_late_s + 1; end if;
      if coalesce(v_f, 0) > 0 then v_late_f := v_late_f + 1; end if;
      if v_post then v_posts := v_posts + 1; end if;
    end if;

    if p_detail then
      v_rows := v_rows || jsonb_build_object(
        'task_id', r.id, 'title', r.title, 'project_name', r.project_name,
        'start_date', contracts._day(r.start_date), 'started_on', v_started, 'start_late', v_s,
        'start_points', v_es, 'start_max', case when v_ps > 0 then v_ps end,
        'due_date', contracts._day(r.due_date), 'done_on', v_done, 'finish_late', v_f,
        'finish_points', v_ef, 'finish_max', case when v_pf > 0 then v_pf end,
        'postponed', v_post, 'custom_total', r.points_total,
        'exempt', r.exempt, 'exempt_reason', case when r.exempt then r.exempt_reason end);
    end if;
  end loop;

  -- contractors' "كملت"
  select count(*) filter (where q.decided_at is not null
                            or q.requested_at < now() - make_interval(hours => rl.request_hours)),
         count(*) filter (where q.decided_at is not null
                            and q.decided_at - q.requested_at <= make_interval(hours => rl.request_hours))
    into v_req, v_req_ok
    from contracts.item_completion_requests q
   where q.engineer_id = p_uid
     and contracts._day(q.requested_at) between v_from and v_to;
  v_possible := v_possible + rl.pts_request * v_req;
  v_earned := v_earned + rl.pts_request * v_req_ok;

  -- the admin's points for this month
  select coalesce(sum(a.amount), 0) into v_adj
    from public.perf_adjustments a
   where a.user_id = p_uid and a.kind = 'points' and a.status = 'active' and a.month = v_from;

  v_total := v_earned + v_adj;
  v_rating := case when v_possible > 0
                   then least(5, greatest(0, round(5 * v_total / v_possible, 1)))
                   else least(5, greatest(0, rl.rating_default + round(5 * v_adj / 100.0, 1)))
              end;

  return jsonb_build_object(
    'month', v_from,
    'earned', v_total,
    'earned_work', v_earned,
    'adjust_points', v_adj,
    'possible', v_possible,
    'percent', case when v_possible > 0 then least(100, greatest(0, round(100 * v_total / v_possible))) end,
    'rating', v_rating,
    'tasks', v_tasks,
    'late_starts', v_late_s,
    'late_finishes', v_late_f,
    'postponements', v_posts,
    'requests', v_req,
    'requests_on_time', v_req_ok,
    'money_due', (select coalesce(sum(a.amount), 0) from public.perf_adjustments a
                   where a.user_id = p_uid and a.kind = 'money' and a.status = 'active'),
    'rows', case when p_detail then v_rows end);
end $$;

revoke all on function public._engineer_points(uuid, date, boolean) from public, anon, authenticated;

create or replace function public.my_points(p_month date default null)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case when auth.uid() is null then null
              else public._engineer_points(auth.uid(), p_month, false) end;
$$;

create or replace function public.engineers_points(p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not (public.sec_is_admin() or public.can_i('view_performance_section', null::uuid)) then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x.pts || jsonb_build_object('user_id', x.id, 'name', x.name)
                     order by (x.pts ->> 'rating')::numeric desc nulls last, x.name)
      from (
        select u.id, btrim(u.first_name || ' ' || coalesce(u.last_name, '')) as name,
               public._engineer_points(u.id, p_month, false) as pts
          from public.users u
         where u.party_type = 'company'::public.party_type_enum
           and u.status <> 'inactive'::public.user_status_enum
      ) x
     where (x.pts ->> 'possible')::numeric > 0
        or (x.pts ->> 'adjust_points')::numeric <> 0
        or (x.pts ->> 'money_due')::numeric > 0), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 4c. Postponement choices from the rules
-- ---------------------------------------------------------------------
alter table tasks.postpone_requests drop constraint if exists postpone_requests_days_check;
alter table tasks.postpone_requests add constraint postpone_requests_days_check check (days between 1 and 60);

do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef('public.request_postpone(uuid, int, text)'::regprocedure) into v_def;
  v_new := replace(v_def,
    'if p_days is null or p_days not in (1, 3, 5, 10) then',
    'if p_days is null or not (p_days = any ((public.perf_rules_for(contracts._day(now()))).postpone_days)) then');
  v_new := replace(v_new, 'اختار 1 أو 3 أو 5 أو 10 أيام', 'اختار عدد أيام من الخيارات');
  if v_new = v_def then
    raise exception 'request_postpone: the days check was not found — nothing changed';
  end if;
  execute v_new;
end $$;

-- What the app needs to know now (the postponement choices).
create or replace function public.perf_rules_now()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select to_jsonb(public.perf_rules_for(null));
$$;

-- ---------------------------------------------------------------------
-- 5. Permissions
-- ---------------------------------------------------------------------
insert into public.permission_catalog (name, area, description, is_project_scoped, is_active)
select v.name, v.area, v.description, false, true
  from (values
    ('view_performance_section', 'HR', 'فتح موديول الأداء والغرامات ومشاهدة النقاط والغرامات'),
    ('manage_performance', 'HR', 'تعديل قواعد النقاط والغرامات، استثناءات المهام، نقاط وخصومات المهندسين وغرامات المقاولين'),
    ('manage_employee_deductions', 'Finance', 'تعليم خصومات المهندسين المستحقة بأنها خُصمت من المرتب')
  ) as v(name, area, description)
 where not exists (select 1 from public.permission_catalog c where c.name = v.name);

update public.permission_catalog
   set is_active = true, is_project_scoped = false
 where name in ('view_performance_section', 'manage_performance', 'manage_employee_deductions');

-- The admin role holds them by default.
insert into public.role_permission_grants (role_id, permission_id, allowed, scope)
select '7c88ba1f-014b-4e6b-aadf-d27d63361827'::uuid, p.id, true, 'all_projects'
  from public.permission_catalog p
 where p.name in ('view_performance_section', 'manage_performance', 'manage_employee_deductions')
   and not exists (select 1 from public.role_permission_grants g
                    where g.role_id = '7c88ba1f-014b-4e6b-aadf-d27d63361827'::uuid and g.permission_id = p.id);

create or replace function public._perf_can(p_permission text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select public.sec_is_admin() or coalesce(public.can_i(p_permission, null::uuid), false);
$$;
revoke all on function public._perf_can(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. The module's functions (desktop)
-- ---------------------------------------------------------------------

-- Rules: every version, newest first.
create or replace function public.perf_rules_list()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('view_performance_section') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('created_by_name', notify.user_name(r.created_by))
                                    order by r.effective_month desc)
                     from public.perf_rules r), '[]'::jsonb);
end $$;

-- New rules from a month (this one or later). The same month again
-- replaces that month's row.
create or replace function public.perf_save_rules(p_month date, p_rules jsonb, p_note text default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_now   date := date_trunc('month', (now() at time zone 'Africa/Tripoli')::date)::date;
  b       public.perf_rules%rowtype := public.perf_rules_for(v_month);
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية تعديل القواعد' using errcode = '42501';
  end if;
  if v_month is null or v_month < v_now then
    raise exception 'القواعد الجديدة تبدا من الشهر الحالي ولا بعده — اللي فات ما يتبدلش' using errcode = '22023';
  end if;

  insert into public.perf_rules as r
    (effective_month, pen_rate, pen_cap, skip_fridays, pts_start, pts_finish, pts_per_late_day,
     pts_request, request_hours, pts_postpone, rating_default, postpone_days, note, created_by)
  values
    (v_month,
     coalesce((p_rules ->> 'pen_rate')::numeric, b.pen_rate),
     coalesce((p_rules ->> 'pen_cap')::numeric, b.pen_cap),
     coalesce((p_rules ->> 'skip_fridays')::boolean, b.skip_fridays),
     coalesce((p_rules ->> 'pts_start')::int, b.pts_start),
     coalesce((p_rules ->> 'pts_finish')::int, b.pts_finish),
     coalesce((p_rules ->> 'pts_per_late_day')::int, b.pts_per_late_day),
     coalesce((p_rules ->> 'pts_request')::int, b.pts_request),
     coalesce((p_rules ->> 'request_hours')::int, b.request_hours),
     coalesce((p_rules ->> 'pts_postpone')::int, b.pts_postpone),
     coalesce((p_rules ->> 'rating_default')::numeric, b.rating_default),
     coalesce((select array_agg(x::int order by x::int)
                 from jsonb_array_elements_text(p_rules -> 'postpone_days') x
                where x::int between 1 and 60), b.postpone_days),
     nullif(btrim(coalesce(p_note, '')), ''),
     auth.uid())
  on conflict (effective_month) do update
    set pen_rate = excluded.pen_rate, pen_cap = excluded.pen_cap, skip_fridays = excluded.skip_fridays,
        pts_start = excluded.pts_start, pts_finish = excluded.pts_finish,
        pts_per_late_day = excluded.pts_per_late_day, pts_request = excluded.pts_request,
        request_hours = excluded.request_hours, pts_postpone = excluded.pts_postpone,
        rating_default = excluded.rating_default, postpone_days = excluded.postpone_days,
        note = excluded.note, created_by = excluded.created_by, created_at = now();
end $$;

-- Task exceptions
create or replace function public.perf_task_overrides_list()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('view_performance_section') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(o) || jsonb_build_object(
             'title', t.title, 'project_name', p.name,
             'updated_by_name', notify.user_name(o.updated_by))
           order by o.updated_at desc)
      from public.perf_task_overrides o
      join tasks.tasks t on t.id = o.task_id
      left join public.projects p on p.id = t.project_id), '[]'::jsonb);
end $$;

-- Find a task to put an exception on (title search).
create or replace function public.perf_find_tasks(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'project_name', x.project_name,
                                        'assignees', x.assignees))
      from (
        select t.id, t.title, p.name as project_name,
               (select string_agg(notify.user_name(a.user_id), '، ')
                  from tasks.task_assignees a where a.task_id = t.id) as assignees
          from tasks.tasks t
          left join public.projects p on p.id = t.project_id
         where length(btrim(coalesce(p_query, ''))) >= 2
           and (t.title ilike '%' || btrim(p_query) || '%' or p.name ilike '%' || btrim(p_query) || '%')
           and not t.is_template
           and public._task_live(t.id)
         order by t.updated_at desc
         limit 30
      ) x), '[]'::jsonb);
end $$;

create or replace function public.perf_set_task_override(
  p_task_id uuid, p_points_total int, p_exempt_points boolean, p_exempt_penalty boolean,
  p_penalty_rate numeric, p_reason text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'اكتب السبب' using errcode = '22023';
  end if;
  insert into public.perf_task_overrides as o
    (task_id, points_total, exempt_points, exempt_penalty, penalty_rate, reason, updated_by, updated_at)
  values (p_task_id, p_points_total, coalesce(p_exempt_points, false), coalesce(p_exempt_penalty, false),
          p_penalty_rate, btrim(p_reason), auth.uid(), now())
  on conflict (task_id) do update
    set points_total = excluded.points_total, exempt_points = excluded.exempt_points,
        exempt_penalty = excluded.exempt_penalty, penalty_rate = excluded.penalty_rate,
        reason = excluded.reason, updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.perf_clear_task_override(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  delete from public.perf_task_overrides where task_id = p_task_id;
end $$;

-- One engineer: the month in detail + the admin's points and deductions.
create or replace function public.perf_engineer_detail(p_user_id uuid, p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('view_performance_section') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return public._engineer_points(p_user_id, p_month, true) || jsonb_build_object(
    'user_id', p_user_id,
    'name', notify.user_name(p_user_id),
    'adjustments', coalesce((
      select jsonb_agg(to_jsonb(a) || jsonb_build_object(
               'task_title', t.title,
               'created_by_name', notify.user_name(a.created_by),
               'cancelled_by_name', notify.user_name(a.cancelled_by),
               'deducted_by_name', notify.user_name(a.deducted_by))
             order by a.created_at desc)
        from public.perf_adjustments a
        left join tasks.tasks t on t.id = a.task_id
       where a.user_id = p_user_id
         and (a.kind = 'money' or a.month = date_trunc('month', coalesce(p_month, (now() at time zone 'Africa/Tripoli')::date))::date)),
      '[]'::jsonb));
end $$;

-- The admin's hand: points (+/−) or a money deduction.
create or replace function public.perf_add_adjustment(
  p_user_id uuid, p_kind text, p_amount numeric, p_reason text,
  p_month date default null, p_task_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id    uuid;
  v_month date := date_trunc('month', coalesce(p_month, (now() at time zone 'Africa/Tripoli')::date))::date;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  if p_kind not in ('points', 'money') then
    raise exception 'نوع التعديل غير معروف' using errcode = '22023';
  end if;
  if p_amount is null or p_amount = 0 or (p_kind = 'money' and p_amount < 0) then
    raise exception 'اكتب المبلغ' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'اكتب السبب' using errcode = '22023';
  end if;
  if p_kind = 'points' and v_month < date_trunc('month', (now() at time zone 'Africa/Tripoli')::date)::date then
    raise exception 'نقاط الشهور اللي فاتت ما تتبدلش' using errcode = '22023';
  end if;

  insert into public.perf_adjustments (user_id, kind, amount, month, task_id, reason, created_by)
  values (p_user_id, p_kind, round(p_amount, 2), v_month, p_task_id, btrim(p_reason), auth.uid())
  returning id into v_id;

  if p_kind = 'money' then
    perform notify.emit('engineer.deduction', jsonb_build_object('type', 'user', 'id', p_user_id),
      jsonb_build_object('actor', auth.uid(), 'entity_type', 'deduction', 'entity_id', v_id,
                         'include_actor', true, 'dedup_suffix', v_id::text,
                         'payload', jsonb_build_object('amount', round(p_amount, 2), 'reason', btrim(p_reason))));
  end if;
  return v_id;
end $$;

create or replace function public.perf_cancel_adjustment(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'اكتب سبب الإلغاء' using errcode = '22023';
  end if;
  update public.perf_adjustments
     set status = 'cancelled', cancel_reason = btrim(p_reason), cancelled_by = auth.uid(), cancelled_at = now()
   where id = p_id and status = 'active';
  if not found then
    raise exception 'هذا التعديل ملغي ولا انخصم من قبل' using errcode = '22023';
  end if;
end $$;

-- Finance: the deductions waiting, and "انخصم".
create or replace function public.perf_money_due()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not (public._perf_can('manage_employee_deductions') or public._perf_can('view_performance_section')) then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(a) || jsonb_build_object(
             'name', notify.user_name(a.user_id),
             'task_title', t.title,
             'created_by_name', notify.user_name(a.created_by),
             'deducted_by_name', notify.user_name(a.deducted_by))
           order by a.status, a.created_at desc)
      from public.perf_adjustments a
      left join tasks.tasks t on t.id = a.task_id
     where a.kind = 'money' and a.status in ('active', 'deducted')), '[]'::jsonb);
end $$;

create or replace function public.perf_mark_deducted(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_employee_deductions') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  update public.perf_adjustments
     set status = 'deducted', deducted_by = auth.uid(), deducted_at = now()
   where id = p_id and kind = 'money' and status = 'active';
  if not found then
    raise exception 'هذا الخصم ملغي ولا انخصم من قبل' using errcode = '22023';
  end if;
end $$;

-- Contractors: their penalties across projects.
create or replace function public.perf_contractors()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('view_performance_section') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x order by (x ->> 'due')::numeric desc, x ->> 'name')
      from (
        select jsonb_build_object(
                 'id', c.id,
                 'name', btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')),
                 'due', coalesce(sum(p.amount) filter (where p.status = 'approved' and p.deducted_in_payment_id is null), 0),
                 'deducted', coalesce(sum(p.amount) filter (where p.status = 'approved' and p.deducted_in_payment_id is not null), 0),
                 'count', count(p.id) filter (where p.status = 'approved'),
                 'cancelled', count(p.id) filter (where p.status = 'cancelled'),
                 'agreements', (select count(*) from contracts.agreements a where a.contractor_id = c.id),
                 'last_at', max(p.created_at)) as x
          from public.contractors c
          left join contracts.penalties p on p.contractor_id = c.id
         where exists (select 1 from contracts.agreements a where a.contractor_id = c.id)
            or exists (select 1 from contracts.penalties q where q.contractor_id = c.id)
         group by c.id
      ) s), '[]'::jsonb);
end $$;

create or replace function public.perf_contractor_detail(p_contractor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('view_performance_section') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'id', p_contractor_id,
    'name', (select btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, ''))
               from public.contractors c where c.id = p_contractor_id),
    'penalties', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'amount', p.amount, 'reason', p.reason, 'kind', p.kind, 'status', p.status,
               'project_id', p.project_id, 'project_name', pr.name, 'task_title', t.title,
               'calc', p.calc, 'suggested_amount', p.suggested_amount,
               'created_at', p.created_at, 'created_by_name', notify.user_name(p.created_by),
               'seen_at', p.seen_at, 'payment_number', pay.payments_number,
               'cancel_reason', p.cancel_reason, 'cancelled_at', p.cancelled_at,
               'cancelled_by_name', notify.user_name(p.cancelled_by))
             order by p.created_at desc)
        from contracts.penalties p
        join public.projects pr on pr.id = p.project_id
        left join tasks.tasks t on t.id = p.task_id
        left join contracts.payments pay on pay.id = p.deducted_in_payment_id
       where p.contractor_id = p_contractor_id and p.status in ('approved', 'cancelled')), '[]'::jsonb),
    -- where a new penalty can go: the projects he has agreements in
    'projects', coalesce((
      select jsonb_agg(distinct jsonb_build_object('id', pr.id, 'name', pr.name))
        from contracts.agreements a
        join public.projects pr on pr.id = a.project_id
       where a.contractor_id = p_contractor_id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 7. The engineer's side (phone): his deductions and "شفتها"
-- ---------------------------------------------------------------------
create or replace function public.my_adjustments(p_month date default null)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'kind', a.kind, 'amount', a.amount, 'reason', a.reason, 'status', a.status,
           'month', a.month, 'task_title', t.title, 'created_at', a.created_at,
           'seen_at', a.seen_at, 'deducted_at', a.deducted_at, 'cancel_reason', a.cancel_reason)
         order by a.created_at desc), '[]'::jsonb)
    from public.perf_adjustments a
    left join tasks.tasks t on t.id = a.task_id
   where a.user_id = auth.uid()
     and a.status <> 'cancelled'
     and (a.kind = 'money'
          or a.month = date_trunc('month', coalesce(p_month, (now() at time zone 'Africa/Tripoli')::date))::date);
$$;

create or replace function public.ack_adjustment(p_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.perf_adjustments set seen_at = now()
   where id = p_id and user_id = auth.uid() and seen_at is null;
$$;

-- The engineer's deduction notification (critical, its own look).
insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('engineer.deduction', 'خصم على المهندس', 'finance', 'alert', 'critical', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'خصم عليك: {{payload.amount | money}} د.ل', '{{payload.reason}}', 'deduction', true, true)
on conflict (key) do update
  set title_template = excluded.title_template, body_template = excluded.body_template,
      priority = excluded.priority, entity_type = excluded.entity_type, is_active = true, updated_at = now();

delete from notify.deep_links where entity_type = 'deduction';
insert into notify.deep_links (entity_type, app_id, party_type, path_template, list_path) values
  ('deduction', 'company_rn', 'company', null, '/(root)/(company)/(tabs)/profile'),
  ('deduction', 'electron', '*', null, '/profile');

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.perf_rules_for(date)', 'public.perf_rules_now()', 'public.my_points(date)',
    'public.engineers_points(date)', 'public.perf_rules_list()', 'public.perf_save_rules(date, jsonb, text)',
    'public.perf_task_overrides_list()', 'public.perf_find_tasks(text)',
    'public.perf_set_task_override(uuid, int, boolean, boolean, numeric, text)',
    'public.perf_clear_task_override(uuid)', 'public.perf_engineer_detail(uuid, date)',
    'public.perf_add_adjustment(uuid, text, numeric, text, date, uuid)',
    'public.perf_cancel_adjustment(uuid, text)', 'public.perf_money_due()', 'public.perf_mark_deducted(uuid)',
    'public.perf_contractors()', 'public.perf_contractor_detail(uuid)',
    'public.my_adjustments(date)', 'public.ack_adjustment(uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
