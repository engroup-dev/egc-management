-- =====================================================================
-- Lying is a serious offence (2026-11-23)
-- =====================================================================
-- The system can't see a lie; a person on site reports it, with a photo.
--
-- Contractor
--   * Pressed "ابدأ الشغل" but the work hasn't started — the engineer
--     reports it (contracts.report_false_start): the task goes back to
--     "لم تبدأ", its real start is wiped (late start counts from the
--     planned day again), and a lie penalty is put on him.
--   * Said "كملت" but the work is far from done — the engineer sends it
--     back marked as a lie (reject_item_completion_v2(..., p_lie => true))
--     and the same lie penalty is put on him.
--   * The lie penalty: lie_rate of the item's price (10% to start),
--     at least lie_min; on top of any delay penalty, outside its cap;
--     no counting of repeats (agreed). Only the admin can cancel it
--     (the module's contractor page). Kind 'lie'; its photos are
--     attachments of the penalty (entity "contractor_penalty"), which the
--     contractor reads through contracts.my_penalty_photos.
-- Engineer
--   * The admin reports a lie on one of his tasks
--     (public.perf_report_engineer_lie): that task gives him 0 points, he
--     loses lie_engineer_points (20) this month, and — if the admin
--     wants — a money deduction. He is notified (critical).
-- All three numbers live in the rules (الأداء والغرامات → القواعد).
--
-- Needs 20261123120000 … 20261123140000 first.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. The numbers, in the rules
-- ---------------------------------------------------------------------
alter table public.perf_rules
  add column if not exists lie_rate numeric not null default 0.10 check (lie_rate >= 0 and lie_rate <= 1),
  add column if not exists lie_min numeric not null default 0 check (lie_min >= 0),
  add column if not exists lie_engineer_points int not null default 20 check (lie_engineer_points between 0 and 1000);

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
     pts_request, request_hours, pts_postpone, rating_default, postpone_days,
     lie_rate, lie_min, lie_engineer_points, note, created_by)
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
     coalesce((p_rules ->> 'lie_rate')::numeric, b.lie_rate),
     coalesce((p_rules ->> 'lie_min')::numeric, b.lie_min),
     coalesce((p_rules ->> 'lie_engineer_points')::int, b.lie_engineer_points),
     nullif(btrim(coalesce(p_note, '')), ''),
     auth.uid())
  on conflict (effective_month) do update
    set pen_rate = excluded.pen_rate, pen_cap = excluded.pen_cap, skip_fridays = excluded.skip_fridays,
        pts_start = excluded.pts_start, pts_finish = excluded.pts_finish,
        pts_per_late_day = excluded.pts_per_late_day, pts_request = excluded.pts_request,
        request_hours = excluded.request_hours, pts_postpone = excluded.pts_postpone,
        rating_default = excluded.rating_default, postpone_days = excluded.postpone_days,
        lie_rate = excluded.lie_rate, lie_min = excluded.lie_min,
        lie_engineer_points = excluded.lie_engineer_points,
        note = excluded.note, created_by = excluded.created_by, created_at = now();
end $$;

-- ---------------------------------------------------------------------
-- 2. Contractor: the lie penalty
-- ---------------------------------------------------------------------
alter table contracts.penalties drop constraint if exists penalties_kind_check;
alter table contracts.penalties add constraint penalties_kind_check check (kind in ('manual', 'delay', 'lie'));

-- Puts the lie penalty on the item's contractor; returns its id.
create or replace function contracts._lie_penalty(p_item_id uuid, p_what text, p_note text, p_me uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  i      contracts.agreement_items%rowtype;
  a      contracts.agreements%rowtype;
  rl     public.perf_rules%rowtype := public.perf_rules_for(null);
  v_title text;
  v_amt  numeric;
  v_id   uuid;
begin
  select * into i from contracts.agreement_items where id = p_item_id;
  select * into a from contracts.agreements where id = i.agreement_id;
  select t.title into v_title from tasks.tasks t where t.id = i.task_id;
  v_amt := greatest(round(i.price * rl.lie_rate, 2), rl.lie_min);
  if v_amt <= 0 then
    return null;
  end if;
  insert into contracts.penalties
    (project_id, contractor_id, amount, reason, status, approved_by, approved_at, created_by,
     kind, task_id, agreement_item_id, calc)
  values
    (a.project_id, a.contractor_id, v_amt,
     left(format('بلاغ كاذب في «%s»: %s', coalesce(v_title, i.description), p_what)
          || case when nullif(btrim(coalesce(p_note, '')), '') is not null then ' — ' || btrim(p_note) else '' end, 300),
     'approved', p_me, now(), p_me,
     'lie', i.task_id, i.id,
     jsonb_build_object('lie', p_what, 'rate', rl.lie_rate, 'min', rl.lie_min, 'price', i.price,
                        'note', nullif(btrim(coalesce(p_note, '')), '')))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function contracts._lie_penalty(uuid, text, text, uuid) from public, anon, authenticated;

-- "الشغل ما بداش": back to not started + the lie penalty.
create or replace function contracts.report_false_start(p_task_id uuid, p_note text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := contracts._me();
  i        contracts.agreement_items%rowtype;
  a        contracts.agreements%rowtype;
  v_set    uuid;
  v_cat    text;
  v_status uuid;
begin
  select * into i from contracts.agreement_items where task_id = p_task_id and removed_in_version is null;
  if not found then
    raise exception 'هذي المهمة مش مربوطة ببند مقاول' using errcode = 'P0002';
  end if;
  select * into a from contracts.agreements where id = i.agreement_id;
  if not contracts._can_decide(a, v_me) then
    raise exception 'ليس لديك صلاحية على هذا البند' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'اكتب شن شفت في الموقع' using errcode = '22023';
  end if;

  select coalesce(b.status_set_id,
                  (select ss.id from tasks.status_sets ss where ss.is_default order by ss.created_at limit 1)),
         s.category::text
    into v_set, v_cat
    from tasks.tasks t
    join tasks.boards b on b.id = t.board_id
    join tasks.statuses s on s.id = t.status_id
   where t.id = p_task_id;
  if v_cat <> 'active' then
    raise exception 'المهمة مش "قيد التنفيذ"' using errcode = '22023';
  end if;

  select s.id into v_status
    from tasks.statuses s
   where s.status_set_id = v_set and s.category = 'not_started'
   order by s.sort_order
   limit 1;
  update tasks.tasks set status_id = v_status where id = p_task_id;
  -- he never really started: late start counts from the planned day
  update tasks.task_progress_stamps set started_at = null where task_id = p_task_id;

  return contracts._lie_penalty(i.id, 'قال بدا الشغل وهو ما بداش', p_note, v_me);
end $$;

-- Sending a "كملت" back — optionally as a lie.
drop function if exists contracts.reject_item_completion_v2(uuid, text, int);
create or replace function contracts.reject_item_completion_v2(
  p_request_id uuid, p_reason text, p_fix_days int default null, p_lie boolean default false)
returns uuid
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

  update contracts.item_completion_requests
     set fix_days = p_fix_days,
         fix_due  = case when p_fix_days is not null
                         then public._add_work_days(contracts._day(now()), p_fix_days) end
   where id = p_request_id;

  perform contracts.reject_item_completion(p_request_id, p_reason);

  if coalesce(p_lie, false) then
    return contracts._lie_penalty(r.agreement_item_id, 'قال كملت والشغل مش كامل', p_reason, contracts._me());
  end if;
  return null;
end $$;

-- The photos with a penalty (the contractor reads only his own).
create or replace function contracts.my_penalty_photos(p_penalty_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_path', x.file_path)
                            order by x.created_at), '[]'::jsonb)
    from public.attachments x
   where x.entity_type = 'contractor_penalty'
     and x.entity_id = p_penalty_id
     and exists (select 1 from contracts.penalties p
                   join public.contractors c on c.id = p.contractor_id
                  where p.id = p_penalty_id
                    and (c.user_id = auth.uid() or public.sec_is_company()));
$$;

-- ---------------------------------------------------------------------
-- 3. Engineer: the admin reports a lie
-- ---------------------------------------------------------------------
alter table public.perf_adjustments add column if not exists is_lie boolean not null default false;

create or replace function public.perf_report_engineer_lie(
  p_user_id uuid, p_task_id uuid, p_reason text, p_money numeric default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  rl      public.perf_rules%rowtype := public.perf_rules_for(null);
  v_month date := date_trunc('month', (now() at time zone 'Africa/Tripoli')::date)::date;
  v_title text;
  v_id    uuid;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  if p_task_id is null then
    raise exception 'اختار المهمة' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'اكتب شن صار' using errcode = '22023';
  end if;
  select t.title into v_title from tasks.tasks t where t.id = p_task_id;

  -- the task gives 0 points (see _engineer_points) and he loses the rule's points
  insert into public.perf_adjustments (user_id, kind, amount, month, task_id, reason, created_by, is_lie)
  values (p_user_id, 'points', -greatest(rl.lie_engineer_points, 1), v_month, p_task_id,
          'مخالفة كذب: ' || btrim(p_reason), auth.uid(), true)
  returning id into v_id;

  if coalesce(p_money, 0) > 0 then
    insert into public.perf_adjustments (user_id, kind, amount, month, task_id, reason, created_by, is_lie)
    values (p_user_id, 'money', round(p_money, 2), v_month, p_task_id,
            'مخالفة كذب: ' || btrim(p_reason), auth.uid(), true);
  end if;

  perform notify.emit('engineer.lie', jsonb_build_object('type', 'user', 'id', p_user_id),
    jsonb_build_object('actor', auth.uid(), 'entity_type', 'points', 'entity_id', v_id,
                       'include_actor', true, 'dedup_suffix', v_id::text,
                       'payload', jsonb_build_object('title', coalesce(v_title, ''), 'reason', btrim(p_reason),
                                                     'points', greatest(rl.lie_engineer_points, 1),
                                                     'money', coalesce(round(p_money, 2), 0))));
end $$;

insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('engineer.lie', 'مخالفة كذب على المهندس', 'tasks', 'alert', 'critical', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   '⚠️ مخالفة كذب — نقص {{payload.points}} نقطة', '«{{payload.title}}»: {{payload.reason}}', 'points', true, true)
on conflict (key) do update
  set title_template = excluded.title_template, body_template = excluded.body_template,
      priority = excluded.priority, entity_type = excluded.entity_type, is_active = true, updated_at = now();

-- The lied-about task gives him 0 points (a patch on _engineer_points).
do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef('public._engineer_points(uuid, date, boolean)'::regprocedure) into v_def;
  if position('as lie' in v_def) > 0 then
    return; -- already patched
  end if;
  v_new := replace(v_def,
    'o.reason as exempt_reason',
    'o.reason as exempt_reason,
           exists (select 1 from public.perf_adjustments la
                    where la.user_id = p_uid and la.task_id = t.id and la.is_lie
                      and la.status = ''active'') as lie');
  v_new := replace(v_new,
    '    if not r.exempt then',
    '    if r.lie then
      v_es := case when v_ps > 0 then 0 end;
      v_ef := case when v_pf > 0 then 0 end;
    end if;

    if not r.exempt then');
  v_new := replace(v_new,
    '''exempt'', r.exempt,',
    '''exempt'', r.exempt, ''lie'', r.lie,');
  if v_new = v_def or position('as lie' in v_new) = 0 or position('if r.lie then' in v_new) = 0 then
    raise exception '_engineer_points: the expected text was not found — nothing changed';
  end if;
  execute v_new;
end $$;

-- my_adjustments: + is_lie
create or replace function public.my_adjustments(p_month date default null)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'kind', a.kind, 'amount', a.amount, 'reason', a.reason, 'status', a.status,
           'month', a.month, 'task_title', t.title, 'created_at', a.created_at, 'is_lie', a.is_lie,
           'seen_at', a.seen_at, 'deducted_at', a.deducted_at, 'cancel_reason', a.cancel_reason)
         order by a.created_at desc), '[]'::jsonb)
    from public.perf_adjustments a
    left join tasks.tasks t on t.id = a.task_id
   where a.user_id = auth.uid()
     and a.status <> 'cancelled'
     and (a.kind = 'money'
          or a.month = date_trunc('month', coalesce(p_month, (now() at time zone 'Africa/Tripoli')::date))::date);
$$;

revoke all on function contracts.report_false_start(uuid, text) from public, anon;
revoke all on function contracts.reject_item_completion_v2(uuid, text, int, boolean) from public, anon;
revoke all on function contracts.my_penalty_photos(uuid) from public, anon;
revoke all on function public.perf_report_engineer_lie(uuid, uuid, text, numeric) from public, anon;
grant execute on function contracts.report_false_start(uuid, text) to authenticated;
grant execute on function contracts.reject_item_completion_v2(uuid, text, int, boolean) to authenticated;
grant execute on function contracts.my_penalty_photos(uuid) to authenticated;
grant execute on function public.perf_report_engineer_lie(uuid, uuid, text, numeric) to authenticated;

notify pgrst, 'reload schema';

commit;
