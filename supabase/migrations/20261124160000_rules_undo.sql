-- =====================================================================
-- Undo a rules change — back to the rules before it (2026-11-24)
-- =====================================================================
-- perf_undo_rules(version):
--   * not started yet → it is simply removed.
--   * started today   → removed: today counts with the rules before it.
--   * started earlier → the rules before it come back FROM TODAY (a new
--     version with their numbers); what happened while it was in force
--     keeps it.
-- The very first rules can't be undone.
-- Needs 20261124150000_rules_from_today.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.perf_undo_rules(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  x       public.perf_rules%rowtype;
  prev    public.perf_rules%rowtype;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  select * into x from public.perf_rules where id = p_id;
  if not found then
    raise exception 'النسخة غير موجودة' using errcode = 'P0002';
  end if;
  if x.effective_month = '2000-01-01' then
    raise exception 'هذي القواعد الأولى — ما فيش قبلها' using errcode = '22023';
  end if;

  if x.effective_month >= v_today then
    delete from public.perf_rules where id = p_id;
    return;
  end if;

  -- it already counted for some days: the rules before it come back from today
  select * into prev from public.perf_rules
   where effective_month < x.effective_month
   order by effective_month desc limit 1;

  insert into public.perf_rules as r
    (effective_month, pen_rate, pen_cap, skip_fridays, pts_start, pts_finish, pts_per_late_day,
     pts_request, request_hours, pts_postpone, rating_default, postpone_days,
     lie_rate, lie_min, lie_engineer_points, lie_engineer_money, note, created_by)
  values
    (v_today, prev.pen_rate, prev.pen_cap, prev.skip_fridays, prev.pts_start, prev.pts_finish,
     prev.pts_per_late_day, prev.pts_request, prev.request_hours, prev.pts_postpone,
     prev.rating_default, prev.postpone_days, prev.lie_rate, prev.lie_min,
     prev.lie_engineer_points, prev.lie_engineer_money,
     'رجعت القواعد اللي قبل تغيير ' || to_char(x.effective_month, 'DD/MM/YYYY'), auth.uid())
  on conflict (effective_month) do update
    set pen_rate = excluded.pen_rate, pen_cap = excluded.pen_cap, skip_fridays = excluded.skip_fridays,
        pts_start = excluded.pts_start, pts_finish = excluded.pts_finish,
        pts_per_late_day = excluded.pts_per_late_day, pts_request = excluded.pts_request,
        request_hours = excluded.request_hours, pts_postpone = excluded.pts_postpone,
        rating_default = excluded.rating_default, postpone_days = excluded.postpone_days,
        lie_rate = excluded.lie_rate, lie_min = excluded.lie_min,
        lie_engineer_points = excluded.lie_engineer_points, lie_engineer_money = excluded.lie_engineer_money,
        note = excluded.note, created_by = excluded.created_by, created_at = now();
end $$;

revoke all on function public.perf_undo_rules(uuid) from public, anon;
grant execute on function public.perf_undo_rules(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
