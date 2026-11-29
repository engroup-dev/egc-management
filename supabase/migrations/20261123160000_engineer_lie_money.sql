-- =====================================================================
-- An engineer's lie can cost money too, by default (2026-11-23)
-- =====================================================================
-- The rules get lie_engineer_money: a fixed amount (د.ل) taken from an
-- engineer when the admin reports a lie, on top of the task's 0 points
-- and the rule's points. The admin sees it filled in when he reports and
-- can change it (or clear it) for that case. 0 = no money by default.
-- Needs 20261123150000_lie_penalties.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

alter table public.perf_rules
  add column if not exists lie_engineer_money numeric not null default 0 check (lie_engineer_money >= 0);

-- Saving the rules: + lie_engineer_money.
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
     lie_rate, lie_min, lie_engineer_points, lie_engineer_money, note, created_by)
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
     coalesce((p_rules ->> 'lie_engineer_money')::numeric, b.lie_engineer_money),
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
        lie_engineer_money = excluded.lie_engineer_money,
        note = excluded.note, created_by = excluded.created_by, created_at = now();
end $$;

-- Reporting: no amount given → the rule's amount; 0 → no money.
do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef('public.perf_report_engineer_lie(uuid, uuid, text, numeric)'::regprocedure) into v_def;
  if position('lie_engineer_money' in v_def) > 0 then
    return; -- already patched
  end if;
  v_new := replace(v_def,
    '  select t.title into v_title from tasks.tasks t where t.id = p_task_id;',
    '  select t.title into v_title from tasks.tasks t where t.id = p_task_id;
  p_money := coalesce(p_money, rl.lie_engineer_money);');
  if v_new = v_def then
    raise exception 'perf_report_engineer_lie: the expected text was not found — nothing changed';
  end if;
  execute v_new;
end $$;

notify pgrst, 'reload schema';

commit;
