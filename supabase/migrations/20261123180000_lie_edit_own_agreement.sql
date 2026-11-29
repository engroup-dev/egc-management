-- =====================================================================
-- An engineer changes only the lie penalties of HIS agreement (2026-11-23)
-- =====================================================================
-- Found in the money review: at "موافق — صرف" the engineer could change
-- or cancel ANY lie penalty due on the project — including one on another
-- engineer's agreement. Now:
--   * item_approval_preview marks each due penalty "own" (on an item of
--     this agreement) — the app shows "تعديل" only on those;
--   * approve_item_completion_v3 refuses to change any other.
-- Penalties of other agreements are still taken or postponed with the
-- rest (they are the contractor's debt on this project).
-- Needs 20261123170000_payment_penalty_choices.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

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

  select coalesce(jsonb_agg(jsonb_build_object(
                    'id', x.id, 'amount', x.amount, 'reason', x.reason,
                    'kind', x.kind, 'created_at', x.created_at,
                    'own', exists (select 1 from contracts.agreement_items ii
                                    where ii.id = x.agreement_item_id and ii.agreement_id = a.id))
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

-- v3: a lie penalty on another agreement can't be changed here.
do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef(
           'contracts.approve_item_completion_v3(uuid, numeric, text, jsonb, text, public.payment_method)'::regprocedure)
    into v_def;
  if position('another agreement' in v_def) > 0 then
    return; -- already patched
  end if;
  v_new := replace(v_def,
    '    v_amt  := round(coalesce((e ->> ''amount'')::numeric, x.amount), 2);',
    '    -- another agreement''s lie penalty: not this engineer''s to change
    if not exists (select 1 from contracts.agreement_items ii
                    where ii.id = x.agreement_item_id and ii.agreement_id = a.id) then
      raise exception ''غرامة الكذب هذي على اتفاقية ثانية — يعدّلها صاحبها ولا الأدمن'' using errcode = ''42501'';
    end if;
    v_amt  := round(coalesce((e ->> ''amount'')::numeric, x.amount), 2);');
  if v_new = v_def then
    raise exception 'approve_item_completion_v3: the expected text was not found — nothing changed';
  end if;
  execute v_new;
end $$;

notify pgrst, 'reload schema';

commit;
