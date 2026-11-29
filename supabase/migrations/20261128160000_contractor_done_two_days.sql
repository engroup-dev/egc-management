-- =====================================================================
-- Contractor "خلصته": finished work disappears after 2 days (2026-11-28)
-- =====================================================================
--   contracts.my_contractor_work('done') now returns:
--     * work waiting for the engineer (كملت, not decided yet) — always;
--     * paid / done work — only for 2 days after it was finished
--       (paid: when the payment was approved; done: when the task closed).
--   Nothing is deleted: it only leaves this list. Agreements still show it.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function contracts.my_contractor_work(p_when text DEFAULT 'now'::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
             -- 2026-11-28: finished work leaves the list 2 days after it was
             -- finished (paid: the payment; done: the task), so it does not
             -- pile up. Still waiting for the engineer: stays until decided.
             when 'done' then w.step = 'waiting'
                              or (w.step in ('paid', 'done')
                                  and coalesce(
                                        (select max(coalesce(pay.approved_at, pay.created_at))
                                           from contracts.payments pay
                                          where w.item_id is not null
                                            and pay.agreement_item_id = w.item_id
                                            and pay.status = 'approved'),
                                        (select coalesce(t.completed_at, t.updated_at)
                                           from tasks.tasks t where t.id = w.task_id),
                                        now()) > now() - interval '2 days')
             else false
           end), '[]'::jsonb);
end $$;

notify pgrst, 'reload schema';

commit;
