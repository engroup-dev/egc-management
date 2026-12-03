-- =====================================================================
-- The admin's points reach the engineer as a notification (2026-11-23)
-- =====================================================================
-- Money deductions (engineer) and penalties (contractor) already notify.
-- Now adding or taking points does too: "زادتلك الإدارة 5 نقاط" /
-- "نقصتلك الإدارة 3 نقاط" with the reason; it opens his profile, where
-- "من الإدارة" lists every adjustment with its reason.
-- (Lost points from late work still send nothing — agreed 2026-11-22.)
-- Needs 20261123120000_performance_module.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

insert into notify.event_types
  (key, name_ar, category, class, priority, audience, channels, dedup_window, group_mode,
   title_template, body_template, entity_type, is_active, is_system)
values
  ('engineer.points_added', 'نقاط من الإدارة', 'tasks', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'زادتلك الإدارة {{payload.points}} نقاط ⭐', '{{payload.reason}}', 'points', true, true),
  ('engineer.points_removed', 'نقص نقاط من الإدارة', 'tasks', 'alert', 'high', array['company'],
   array['inapp', 'push'], interval '1 minute', 'none',
   'نقصتلك الإدارة {{payload.points}} نقاط', '{{payload.reason}}', 'points', true, true)
on conflict (key) do update
  set title_template = excluded.title_template, body_template = excluded.body_template,
      priority = excluded.priority, entity_type = excluded.entity_type, is_active = true, updated_at = now();

delete from notify.deep_links where entity_type = 'points';
insert into notify.deep_links (entity_type, app_id, party_type, path_template, list_path) values
  ('points', 'company_rn', 'company', null, '/(root)/(company)/(tabs)/profile'),
  ('points', 'electron', '*', null, '/profile');

-- perf_add_adjustment: same as before, plus the points notification.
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
  else
    perform notify.emit(case when p_amount > 0 then 'engineer.points_added' else 'engineer.points_removed' end,
      jsonb_build_object('type', 'user', 'id', p_user_id),
      jsonb_build_object('actor', auth.uid(), 'entity_type', 'points', 'entity_id', v_id,
                         'include_actor', true, 'dedup_suffix', v_id::text,
                         'payload', jsonb_build_object('points', abs(round(p_amount, 2)), 'reason', btrim(p_reason))));
  end if;
  return v_id;
end $$;

revoke all on function public.perf_add_adjustment(uuid, text, numeric, text, date, uuid) from public, anon;
grant execute on function public.perf_add_adjustment(uuid, text, numeric, text, date, uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
