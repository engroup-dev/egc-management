-- =====================================================================
-- Site tasks: the engineer hands work to contractors — no money in it
-- (2026-11-25)
-- =====================================================================
-- The new way of working (decided 2026-11-25):
--   * The engineer opens "المهام" (instead of "مهامي") and presses +:
--     project (his), task name, contractor, trade, start day and how
--     many days it takes. No price. The contractor's trade comes with
--     him; one without a trade gets the one picked here, for good. He
--     can add a brand-new contractor on the spot.
--   * The task is a real task of the project (board "مهام الموقع" in
--     the project's task space), the contractor is put on it
--     (tasks.task_site_contractors, the table the workers count already
--     uses), and assigned to him when he has the app.
--   * Both are free to move it: start / finished / back. No approval,
--     no money; the admin watches. Dates are for watching only — no
--     penalty comes from them.
--   * Money is separate: an agreement with the contractor (its own item
--     names) and manual payments. Nothing ties a task to an amount.
--   * The engineer's points come from the tasks he handed out (started
--     on time, finished on time) — no longer from tasks assigned to him.
--   * The admin can switch the automatic delay penalty off (and on).
--
--   create_site_contractor(first, last, phone, speciality)
--   site_contractor_options(search)   + the contractor's trade
--   create_site_task(project, title, contractor, speciality, start, days)
--   my_site_tasks(when)               the engineer's "المهام"
--   site_task_set_status(task, to)    engineer or contractor
--   contracts._contractor_items       + the site tasks (contractor "شغلي")
--   contracts.my_contractor_work      'done' list includes them
--   public.perf_settings / perf_set_auto_delay(on) / perf_settings_get()
--
-- Needs 20261124120000_site_workers.sql … 20261124160000_rules_undo.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. The trade a contractor works in, on the task too
-- ---------------------------------------------------------------------
alter table tasks.task_site_contractors
  add column if not exists speciality_id uuid references public.specialities(id) on delete set null;

-- ---------------------------------------------------------------------
-- 2. A new contractor, from the site (no app account — the office can
--    give him one later)
-- ---------------------------------------------------------------------
create or replace function public.create_site_contractor(
  p_first_name text, p_last_name text, p_phone text, p_speciality_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_first text := nullif(btrim(coalesce(p_first_name, '')), '');
  v_last  text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  v_id    uuid;
begin
  if auth.uid() is null or not public.sec_is_company() then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  if v_first is null or length(v_first) < 2 then
    raise exception 'اكتب اسم المقاول' using errcode = '22023';
  end if;
  if v_phone is null or length(v_phone) < 9 then
    raise exception 'اكتب رقم تليفون المقاول' using errcode = '22023';
  end if;
  select c.id into v_id from public.contractors c where c.phone_number = v_phone limit 1;
  if found then
    raise exception 'فيه مقاول بنفس الرقم — دوّر عليه بالاسم' using errcode = '23505';
  end if;

  insert into public.contractors (first_name, last_name, phone_number, status)
  values (left(v_first, 80), left(coalesce(v_last, ''), 80), v_phone, 'active')
  returning id into v_id;

  if p_speciality_id is not null then
    insert into public.contractor_specialities (contractor_id, speciality_id)
    values (v_id, p_speciality_id);
  end if;
  return v_id;
end $$;

-- The picker: + the contractor's trade
create or replace function public.site_contractor_options(p_search text default null)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'phone', x.phone,
                                        'speciality_id', x.speciality_id, 'speciality', x.speciality)
                     order by x.name)
      from (
        select c.id, contracts._person_name(c.first_name, c.last_name) as name, c.phone_number as phone,
               sp.id as speciality_id, sp.name as speciality
          from public.contractors c
          left join lateral (
            select s.id, s.name
              from public.contractor_specialities cs
              join public.specialities s on s.id = cs.speciality_id
             where cs.contractor_id = c.id
             limit 1
          ) sp on true
         where c.merged_into_id is null
           and (v_q is null
                or contracts._person_name(c.first_name, c.last_name) ilike '%' || v_q || '%'
                or c.phone_number ilike '%' || v_q || '%')
         order by 2
         limit 50
      ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 3. Handing a task to a contractor
-- ---------------------------------------------------------------------
-- The project's "مهام الموقع" board; made on first use.
create or replace function tasks._site_board(p_project_id uuid)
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
   where s.project_id = p_project_id and b.name = 'مهام الموقع' and not b.is_archived
   limit 1;
  if found then
    return v_board;
  end if;
  select s.id into v_space
    from tasks.spaces s
   where s.project_id = p_project_id and not s.is_archived
   limit 1;
  if not found then
    raise exception 'المشروع هذا ما عندهش مساحة مهام — لازم تتعمل من المكتب أول' using errcode = 'P0002';
  end if;
  insert into tasks.boards (space_id, name) values (v_space, 'مهام الموقع') returning id into v_board;
  return v_board;
end $$;
revoke all on function tasks._site_board(uuid) from public, anon, authenticated;

create or replace function public.create_site_task(
  p_project_id    uuid,
  p_title         text,
  p_contractor_id uuid,
  p_speciality_id uuid default null,
  p_start         date default null,
  p_days          int  default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_board uuid;
  v_task  uuid;
  v_user  uuid;
  v_start date := coalesce(p_start, (now() at time zone 'Africa/Tripoli')::date);
begin
  if v_me is null or not public.sec_is_company() then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  if not exists (select 1 from public.projects p where p.id = p_project_id) then
    raise exception 'المشروع مش موجود' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  if p_days is not null and (p_days < 1 or p_days > 365) then
    raise exception 'كم يوم تاخذ؟ من 1 لين 365' using errcode = '22023';
  end if;

  v_board := tasks._site_board(p_project_id);
  -- "لم يبدأ", no dates yet; created_by = the engineer (the tasks trigger)
  v_task := contracts._create_task(p_project_id, v_board, null, p_title);
  update tasks.tasks
     set start_date = (v_start::timestamp at time zone 'Africa/Tripoli'),
         due_date   = case when p_days is not null
                           then ((v_start + p_days - 1)::timestamp at time zone 'Africa/Tripoli') end
   where id = v_task;

  insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
  values (v_task, p_contractor_id, v_me, p_speciality_id);

  -- a contractor with no trade yet keeps the one picked here
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;

  -- on his "شغلي" (when he has the app) and on the desktop as his
  select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
  if v_user is not null then
    insert into tasks.task_assignees (task_id, user_id) values (v_task, v_user);
  end if;
  return v_task;
end $$;

-- ---------------------------------------------------------------------
-- 4. Moving a task: the engineer who handed it (or follows it), the
--    admin, or its contractor. to: not_started / active / done
-- ---------------------------------------------------------------------
create or replace function public.site_task_set_status(p_task_id uuid, p_to text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me     uuid := auth.uid();
  v_set    uuid;
  v_status uuid;
begin
  if v_me is null then
    raise exception 'سجّل الدخول أولاً' using errcode = '42501';
  end if;
  if p_to not in ('not_started', 'active', 'done') then
    raise exception 'حالة غلط' using errcode = '22023';
  end if;
  if not (tasks._site_can(p_task_id, v_me)
          or exists (select 1 from tasks.task_site_contractors sc
                       join public.contractors c on c.id = sc.contractor_id
                      where sc.task_id = p_task_id and c.user_id = v_me)) then
    raise exception 'المهمة هذي مش عندك' using errcode = '42501';
  end if;

  select coalesce(b.status_set_id,
                  (select ss.id from tasks.status_sets ss where ss.is_default order by ss.created_at limit 1))
    into v_set
    from tasks.tasks t join tasks.boards b on b.id = t.board_id
   where t.id = p_task_id;

  select s.id into v_status
    from tasks.statuses s
   where s.status_set_id = v_set and s.category::text = p_to
   order by case when p_to = 'active'
                 then (s.label ilike '%progress%' or coalesce(s.label_ar, '') like '%قيد%') end desc nulls last,
            s.sort_order
   limit 1;
  if v_status is null then
    raise exception 'ما لقيناش الحالة هذي في لوحة المهمة' using errcode = 'P0002';
  end if;
  update tasks.tasks set status_id = v_status where id = p_task_id;
end $$;

-- ---------------------------------------------------------------------
-- 5. The engineer's "المهام": what he handed out
-- ---------------------------------------------------------------------
create or replace function public.my_site_tasks(p_when text default 'now')
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'task_id', x.id, 'title', x.title,
             'project_id', x.project_id, 'project_name', x.project_name,
             'category', x.cat,
             'start_date', x.start_day, 'due_date', x.due_day,
             'contractor_id', x.contractor_id, 'contractor_name', x.contractor_name,
             'speciality', x.speciality,
             'workers_today', x.workers_today,
             'late_days', case
                            when x.cat = 'active' and x.due_day < v_today then v_today - x.due_day
                            when x.cat = 'not_started' and x.start_day < v_today then v_today - x.start_day
                          end,
             'late_kind', case
                            when x.cat = 'active' and x.due_day < v_today then 'finish'
                            when x.cat = 'not_started' and x.start_day < v_today then 'start'
                          end)
           order by x.project_name nulls last,
                    case x.cat when 'active' then 0 when 'not_started' then 1 else 2 end,
                    coalesce(x.due_day, x.start_day) nulls last, x.title)
      from (
        select distinct on (t.id)
               t.id, t.title, t.project_id, p.name as project_name, s.category::text as cat,
               (t.start_date at time zone 'Africa/Tripoli')::date as start_day,
               (t.due_date at time zone 'Africa/Tripoli')::date as due_day,
               sc.contractor_id, contracts._person_name(c.first_name, c.last_name) as contractor_name,
               sp.name as speciality,
               (select sum(w.workers) from tasks.task_daily_workers w
                 where w.task_id = t.id and w.day = v_today) as workers_today,
               t.completed_at
          from tasks.task_site_contractors sc
          join tasks.tasks t on t.id = sc.task_id
          join tasks.statuses s on s.id = t.status_id
          join public.contractors c on c.id = sc.contractor_id
          left join public.projects p on p.id = t.project_id
          left join public.specialities sp on sp.id = sc.speciality_id
         where sc.added_by = v_me
           and public._task_live(t.id)
           and case p_when
                 when 'now' then s.category::text = 'active'
                                 or (s.category::text = 'not_started'
                                     and (t.start_date is null
                                          or (t.start_date at time zone 'Africa/Tripoli')::date <= v_today + 2))
                 when 'upcoming' then s.category::text = 'not_started'
                                      and (t.start_date at time zone 'Africa/Tripoli')::date > v_today + 2
                 when 'done' then s.category::text in ('done', 'closed')
                                  and (t.completed_at is null or t.completed_at > now() - interval '60 days')
                 else false
               end
         order by t.id, sc.added_at
      ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 6. The contractor's "شغلي": + the tasks handed to him (no money)
-- ---------------------------------------------------------------------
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
     and (i.task_id is null or public._task_live(i.task_id))
  union all
  -- handed to him from the site, not paid through an agreement item
  select null, null, null, t.project_id, p.name,
         t.id, t.title, par.title, null,
         case when s.category::text = 'active' then 'active'
              when s.category::text in ('done', 'closed') then 'done'
              else 'not_started' end,
         null, null, null,
         (t.start_date at time zone 'Africa/Tripoli')::date,
         (t.due_date at time zone 'Africa/Tripoli')::date, 0
    from tasks.task_site_contractors sc
    join public.contractors c on c.id = sc.contractor_id
    join tasks.tasks t on t.id = sc.task_id
    join tasks.statuses s on s.id = t.status_id
    left join tasks.tasks par on par.id = t.parent_task_id
    left join public.projects p on p.id = t.project_id
   where c.user_id = p_uid
     and public._task_live(t.id)
     and not exists (select 1 from contracts.agreement_items i
                      where i.task_id = t.id and i.removed_in_version is null);
$$;
revoke all on function contracts._contractor_items(uuid) from public, anon, authenticated;

-- my_contractor_work: as 20261123170000, + 'done' (a site task he or the
-- engineer finished) in the finished list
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
             'late_days', case
                            when w.fix_due is not null and w.step in ('not_started', 'active')
                              then case when w.fix_due < v_today then v_today - w.fix_due end
                            when w.step in ('not_started', 'active') and w.due_day < v_today
                              then v_today - w.due_day
                            when w.step = 'not_started' and w.start_day < v_today
                              then v_today - w.start_day
                          end,
             -- money (none on a site task)
             'lie_due', case when w.item_id is null then 0 else
                          (select coalesce(sum(x.amount), 0) from contracts.penalties x
                            where x.agreement_item_id = w.item_id and x.kind = 'lie'
                              and x.status = 'approved' and x.deducted_in_payment_id is null) end,
             'delay_due', case when w.item_id is not null and w.step <> 'paid' then
                            coalesce((contracts._item_delay(w.item_id,
                                       (select q.requested_at from contracts.item_completion_requests q
                                         where q.agreement_item_id = w.item_id and q.status = 'pending'
                                         limit 1)) ->> 'suggested')::numeric, 0)
                          else 0 end,
             'project_due', case when w.item_id is null then 0 else
                              (select coalesce(sum(x.amount), 0)
                                 from contracts.penalties x
                                 join contracts.agreements ag on ag.id = w.agreement_id
                                where x.project_id = ag.project_id and x.contractor_id = ag.contractor_id
                                  and x.status = 'approved' and x.deducted_in_payment_id is null
                                  and x.agreement_item_id is distinct from w.item_id) end,
             'received', (select pay.grand_total from contracts.payments pay
                           where pay.agreement_item_id = w.item_id and pay.status = 'approved' limit 1),
             'penalty_taken', (select pay.penalty_amount from contracts.payments pay
                                where pay.agreement_item_id = w.item_id and pay.status = 'approved' limit 1))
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
             when 'done' then w.step in ('waiting', 'paid', 'done')
             else false
           end), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 7. Engineer points: the tasks he handed to contractors
-- ---------------------------------------------------------------------
do $$
declare
  v_def text;
  v_a   text := 'from tasks.task_assignees ta
      join tasks.tasks t on t.id = ta.task_id';
  v_b   text := 'where ta.user_id = p_uid';
begin
  select pg_get_functiondef('public._engineer_points(uuid, date, boolean)'::regprocedure) into v_def;
  if position('task_site_contractors' in v_def) > 0 then
    return; -- already patched
  end if;
  if position(v_a in v_def) = 0 or position(v_b in v_def) = 0 then
    raise exception '_engineer_points: expected text not found — not patched';
  end if;
  v_def := replace(v_def, v_a,
    'from (select distinct sc.task_id from tasks.task_site_contractors sc
             where sc.added_by = p_uid) ta  -- the tasks he handed to contractors
      join tasks.tasks t on t.id = ta.task_id');
  v_def := replace(v_def, v_b, 'where true');
  execute v_def;
end $$;

-- ---------------------------------------------------------------------
-- 8. The automatic delay penalty: on / off (the admin)
-- ---------------------------------------------------------------------
create table if not exists public.perf_settings (
  id                 boolean primary key default true check (id),
  auto_delay_penalty boolean not null default true,
  changed_by         uuid,
  changed_at         timestamptz not null default now()
);
insert into public.perf_settings (id) values (true) on conflict do nothing;
alter table public.perf_settings enable row level security;
revoke all on public.perf_settings from public, anon, authenticated;

create or replace function public.perf_settings_get()
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select jsonb_build_object('auto_delay_penalty', s.auto_delay_penalty,
                            'changed_at', s.changed_at,
                            'changed_by_name', notify.user_name(s.changed_by))
    from public.perf_settings s limit 1;
$$;

create or replace function public.perf_set_auto_delay(p_on boolean)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  update public.perf_settings
     set auto_delay_penalty = coalesce(p_on, true), changed_by = auth.uid(), changed_at = now()
   where id = true;  -- PostgREST refuses an UPDATE without WHERE
end $$;

-- _item_delay: when it is off, nothing is suggested (the engineer can
-- still write a penalty by hand)
do $$
declare
  v_def text;
  v_a   text := '  v_exempt   boolean;';
  v_b   text := '''suggested'', case when v_already or v_exempt then 0 else least(v_raw, v_cap) end);';
begin
  select pg_get_functiondef('contracts._item_delay(uuid, timestamptz)'::regprocedure) into v_def;
  if position('v_auto' in v_def) > 0 then
    return;
  end if;
  if position(v_a in v_def) = 0 or position(v_b in v_def) = 0 then
    raise exception '_item_delay: expected text not found — not patched';
  end if;
  v_def := replace(v_def, v_a, v_a || chr(10) ||
    '  v_auto     boolean := coalesce((select st.auto_delay_penalty from public.perf_settings st limit 1), true);');
  v_def := replace(v_def, v_b,
    '''auto_off'', not v_auto,' || chr(10) ||
    '    ''suggested'', case when v_already or v_exempt or not v_auto then 0 else least(v_raw, v_cap) end);');
  execute v_def;
end $$;

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.create_site_contractor(text, text, text, uuid)',
    'public.site_contractor_options(text)',
    'public.create_site_task(uuid, text, uuid, uuid, date, int)',
    'public.site_task_set_status(uuid, text)',
    'public.my_site_tasks(text)',
    'public.perf_settings_get()',
    'public.perf_set_auto_delay(boolean)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
grant execute on function contracts.my_contractor_work(text) to authenticated;

notify pgrst, 'reload schema';

commit;
