-- =====================================================================
-- One switch for every penalty (2026-11-28)
-- =====================================================================
--   public.perf_settings.auto_delay_penalty ("وقّفها" on the rules page)
--   used to stop only the delay penalty. Off now also stops:
--     * contracts._lie_penalty — the contractor's lie fine (قال بدا /
--       قال كملت وهو مش كامل): no penalty row is written;
--     * public.perf_report_engineer_lie — the engineer's lie (points and
--       money): refused with "الغرامات موقّفة"  .
--   The delay penalty already reads it (contracts._item_delay).
--   Penalties written before stay as they are.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function contracts._lie_penalty(p_item_id uuid, p_what text, p_note text, p_me uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  i      contracts.agreement_items%rowtype;
  a      contracts.agreements%rowtype;
  rl     public.perf_rules%rowtype := public.perf_rules_for(null);
  v_title text;
  v_amt  numeric;
  v_id   uuid;
begin
  -- 2026-11-28: the "غرامات تلقائية" switch stops this too
  if not coalesce((select st.auto_delay_penalty from public.perf_settings st limit 1), true) then
    return null;
  end if;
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

create or replace function public.perf_report_engineer_lie(p_user_id uuid, p_task_id uuid, p_reason text, p_money numeric DEFAULT NULL::numeric) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  rl      public.perf_rules%rowtype := public.perf_rules_for(null);
  v_month date := date_trunc('month', (now() at time zone 'Africa/Tripoli')::date)::date;
  v_title text;
  v_id    uuid;
begin
  if not public._perf_can('manage_performance') then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  -- 2026-11-28: the "غرامات تلقائية" switch stops this too (points and money)
  if not coalesce((select st.auto_delay_penalty from public.perf_settings st limit 1), true) then
    raise exception 'الغرامات موقّفة — شغّلها من صفحة القواعد أولاً' using errcode = '22023';
  end if;
  if p_task_id is null then
    raise exception 'اختار المهمة' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'اكتب شن صار' using errcode = '22023';
  end if;
  select t.title into v_title from tasks.tasks t where t.id = p_task_id;
  p_money := coalesce(p_money, rl.lie_engineer_money);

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

notify pgrst, 'reload schema';

commit;
