-- =====================================================================
-- Engineer points — step 4 (agreed 2026-11-22)
-- =====================================================================
-- Per month, "X من Y", and a rating out of 5 from it (5 × X / Y, one
-- decimal; 4.0 while nothing counts yet). The home shows the rating, the
-- profile shows the points.
--   * Each of his tasks (assigned to him, ending — or starting, when it
--     has no end — in that month) is worth up to 10:
--       4 for starting on time  (−1 per late day, not below 0)
--       6 for finishing on time (−1 per late day, not below 0)
--     A part counts once it is decided: done, or its day has passed.
--     A postponement he asked for costs 1 of the 4.
--   * Each contractor "كملت" on his agreements is worth 2: answered within
--     48 hours → 2, later (or still waiting after 48 hours) → 0.
--   * Fridays aren't late days; days an admin-refused postponement was
--     in force don't count either.
-- He sees only his own (my_points); the admin sees everyone
-- (engineers_points).
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public._engineer_points(p_uid uuid, p_month date)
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
  r        record;
  v_pause  daterange[];
  v_started date;
  v_done   date;
  v_s      int;
  v_f      int;
  v_earned numeric := 0;
  v_possible numeric := 0;
  v_tasks  int := 0;
  v_late_s int := 0;
  v_late_f int := 0;
  v_post   int := 0;
  v_req    int := 0;
  v_req_ok int := 0;
begin
  for r in
    select t.id, t.start_date, t.due_date, s.category::text as cat, t.completed_at,
           ps.started_at, ps.done_at
      from tasks.task_assignees ta
      join tasks.tasks t on t.id = ta.task_id
      join tasks.statuses s on s.id = t.status_id
      left join tasks.task_progress_stamps ps on ps.task_id = t.id
     where ta.user_id = p_uid
       and not t.is_template
       and public._task_live(t.id)
       and contracts._day(coalesce(t.due_date, t.start_date)) between v_from and v_to
  loop
    select array_agg(daterange(contracts._day(p.created_at), contracts._day(p.decided_at), '[]'))
      into v_pause
      from tasks.postpone_requests p
     where p.task_id = r.id and p.requested_by = p_uid and p.status = 'rejected'
       and p.party = 'engineer' and p.decided_at is not null;

    v_done := contracts._day(coalesce(r.done_at, case when r.cat in ('done', 'closed') then r.completed_at end));
    v_started := contracts._day(coalesce(r.started_at, r.done_at,
                                         case when r.cat in ('done', 'closed') then r.completed_at end));
    v_tasks := v_tasks + 1;

    -- start: 4
    if r.start_date is not null
       and (v_started is not null or v_today > contracts._day(r.start_date)) then
      v_s := contracts._late_days(contracts._day(r.start_date), coalesce(v_started, v_today), v_pause);
      v_possible := v_possible + 4;
      v_earned := v_earned + greatest(0, 4 - v_s
                    - case when exists (select 1 from tasks.postpone_requests p
                                         where p.task_id = r.id and p.requested_by = p_uid
                                           and p.party = 'engineer' and p.status = 'approved')
                           then 1 else 0 end);
      if v_s > 0 then v_late_s := v_late_s + 1; end if;
    end if;

    -- finish: 6
    if r.due_date is not null
       and (v_done is not null or v_today > contracts._day(r.due_date)) then
      v_f := contracts._late_days(contracts._day(r.due_date), coalesce(v_done, v_today), v_pause);
      v_possible := v_possible + 6;
      v_earned := v_earned + greatest(0, 6 - v_f);
      if v_f > 0 then v_late_f := v_late_f + 1; end if;
    end if;
  end loop;

  select count(*) into v_post
    from tasks.postpone_requests p
   where p.requested_by = p_uid and p.party = 'engineer' and p.status = 'approved'
     and contracts._day(p.created_at) between v_from and v_to;

  -- contractors' "كملت": 2 each
  select count(*) filter (where q.decided_at is not null or q.requested_at < now() - interval '48 hours'),
         count(*) filter (where q.decided_at is not null and q.decided_at - q.requested_at <= interval '48 hours')
    into v_req, v_req_ok
    from contracts.item_completion_requests q
   where q.engineer_id = p_uid
     and contracts._day(q.requested_at) between v_from and v_to;
  v_possible := v_possible + 2 * v_req;
  v_earned := v_earned + 2 * v_req_ok;

  return jsonb_build_object(
    'month', v_from,
    'earned', v_earned,
    'possible', v_possible,
    'percent', case when v_possible > 0 then round(100 * v_earned / v_possible) end,
    -- out of 5; 4.0 until something counts
    'rating', case when v_possible > 0 then round(5 * v_earned / v_possible, 1) else 4.0 end,
    'tasks', v_tasks,
    'late_starts', v_late_s,
    'late_finishes', v_late_f,
    'postponements', v_post,
    'requests', v_req,
    'requests_on_time', v_req_ok);
end $$;

revoke all on function public._engineer_points(uuid, date) from public, anon, authenticated;

-- Mine (this month by default).
create or replace function public.my_points(p_month date default null)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case when auth.uid() is null then null
              else public._engineer_points(auth.uid(), p_month) end;
$$;

-- The admin: every engineer with tasks or requests that month, best first.
create or replace function public.engineers_points(p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public.sec_is_admin() then
    raise exception 'للأدمن بس' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x.pts || jsonb_build_object('user_id', x.id, 'name', x.name)
                     order by (x.pts ->> 'percent')::numeric desc nulls last, x.name)
      from (
        select u.id, btrim(u.first_name || ' ' || coalesce(u.last_name, '')) as name,
               public._engineer_points(u.id, p_month) as pts
          from public.users u
         where u.party_type = 'company'::public.party_type_enum
           and u.status <> 'inactive'::public.user_status_enum
      ) x
     where (x.pts ->> 'possible')::numeric > 0), '[]'::jsonb);
end $$;

revoke all on function public.my_points(date) from public, anon;
revoke all on function public.engineers_points(date) from public, anon;
grant execute on function public.my_points(date) to authenticated;
grant execute on function public.engineers_points(date) to authenticated;

notify pgrst, 'reload schema';

commit;
