-- =====================================================================
-- "قال بدا والشغل ما بداش" — once per task (2026-11-23)
-- =====================================================================
-- After the engineer reports a false start, the task page shows that he
-- already reported it (date + amount) instead of the report link again —
-- even when the contractor starts the task again later.
--   contracts.task_false_start(task) — the report on this task, if any
--   report_false_start refuses a second report on the same task
--   (a cancelled one doesn't count).
-- Needs 20261123150000_lie_penalties.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function contracts.task_false_start(p_task_id uuid)
returns table (id uuid, amount numeric, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_me uuid := contracts._me();
  i    contracts.agreement_items%rowtype;
  a    contracts.agreements%rowtype;
begin
  select * into i from contracts.agreement_items where task_id = p_task_id and removed_in_version is null;
  if not found then
    return;
  end if;
  select * into a from contracts.agreements where agreements.id = i.agreement_id;
  if not contracts._can_decide(a, v_me) then
    return;
  end if;
  return query
    select p.id, p.amount, p.status::text, p.created_at
      from contracts.penalties p
     where p.task_id = p_task_id
       and p.kind = 'lie'
       and p.reason like 'قال بدا الشغل وهو ما بداش%'
       and p.status::text <> 'cancelled'
     order by p.created_at desc
     limit 1;
end $$;

revoke all on function contracts.task_false_start(uuid) from public, anon;
grant execute on function contracts.task_false_start(uuid) to authenticated;

-- report_false_start: no second report on the same task
do $$
declare
  v_def text;
  v_old text := 'if length(btrim(coalesce(p_note, ''''))) < 3 then';
  v_new text := 'if exists (select 1 from contracts.penalties p
               where p.task_id = p_task_id and p.kind = ''lie''
                 and p.reason like ''قال بدا الشغل وهو ما بداش%''
                 and p.status::text <> ''cancelled'') then
    raise exception ''بلّغت على المهمة هذي من قبل'' using errcode = ''22023'';
  end if;
  if length(btrim(coalesce(p_note, ''''))) < 3 then';
begin
  select pg_get_functiondef('contracts.report_false_start(uuid, text)'::regprocedure) into v_def;
  if position('بلّغت على المهمة هذي من قبل' in v_def) > 0 then
    return; -- already patched
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'report_false_start: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

notify pgrst, 'reload schema';

commit;
