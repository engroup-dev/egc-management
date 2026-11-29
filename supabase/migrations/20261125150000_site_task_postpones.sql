-- =====================================================================
-- A contractor's postponement on a task handed from "المهام" reaches the
-- engineer who handed it (2026-11-25)
-- =====================================================================
-- Postponements were built on agreements: the request was sent to — and
-- decided by — the engineer who made the task's agreement. A task handed
-- from "المهام" has no agreement, so the request was saved but reached
-- nobody: no notification, not in "تحتاج موافقتك", and nobody could
-- decide it.
-- Now whoever decides a contractor's request is:
--   the agreement's engineer (as before), else
--   the engineer who handed the task to the contractor
--   (tasks.task_site_contractors.added_by), and the admin.
--   public._postpone_decider(task)      that engineer
--   request_postpone                    notifies him
--   postpones_to_decide                 lists it for him
--   decide_postpone                     lets him (or the admin) decide
-- A request already waiting shows up for him as soon as this runs.
-- Needs 20261122130000_postponements.sql and 20261125120000_site_tasks.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public._postpone_decider(p_task_id uuid)
returns uuid
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(
    (select a.created_by
       from contracts.agreement_items i
       join contracts.agreements a on a.id = i.agreement_id
      where i.task_id = p_task_id and i.removed_in_version is null
      limit 1),
    (select sc.added_by
       from tasks.task_site_contractors sc
      where sc.task_id = p_task_id and sc.added_by is not null
      order by sc.added_at desc
      limit 1));
$$;
revoke all on function public._postpone_decider(uuid) from public, anon, authenticated;

-- request_postpone: the notification goes to the decider
do $$
declare
  v_def text;
  v_old text := 'jsonb_build_object(''type'', ''user'', ''id'', a.created_by)';
begin
  select pg_get_functiondef('public.request_postpone(uuid, int, text)'::regprocedure) into v_def;
  if position('_postpone_decider' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'request_postpone: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old,
    'jsonb_build_object(''type'', ''user'', ''id'', public._postpone_decider(p_task_id))');
end $$;

-- decide_postpone: the decider (or the admin) may decide
do $$
declare
  v_def text;
  v_old text := 'if a.id is null or not contracts._can_decide(a, v_uid) then';
begin
  select pg_get_functiondef('public.decide_postpone(uuid, boolean, text)'::regprocedure) into v_def;
  if position('_postpone_decider' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'decide_postpone: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old,
    'if not ((a.id is not null and contracts._can_decide(a, v_uid))
            or (a.id is null and public._postpone_decider(p.task_id) = v_uid)
            or public.sec_is_admin()) then');
end $$;

-- task_postpones (the task page): his "وافق / ارفض" buttons
do $$
declare
  v_def text;
  v_old text := 'v_engineer := a.id is not null and contracts._can_decide(a, v_uid);';
begin
  select pg_get_functiondef('public.task_postpones(uuid)'::regprocedure) into v_def;
  if position('_postpone_decider' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'task_postpones: expected text not found — not patched';
  end if;
  execute replace(v_def, v_old,
    'v_engineer := (a.id is not null and contracts._can_decide(a, v_uid))
                or (a.id is null and public._postpone_decider(p_task_id) = v_uid);');
end $$;

-- postpones_to_decide: + the tasks he handed
create or replace function public.postpones_to_decide()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(public._postpone_row(p) || jsonb_build_object(
           'task_title', t.title, 'project_name', pr.name)
         order by p.created_at desc), '[]'::jsonb)
    from tasks.postpone_requests p
    join tasks.tasks t on t.id = p.task_id
    left join public.projects pr on pr.id = t.project_id
   where public._task_live(p.task_id)
     and ((p.party = 'contractor' and p.status = 'pending'
           and (exists (select 1 from contracts.agreement_items i
                          join contracts.agreements a on a.id = i.agreement_id
                         where i.task_id = p.task_id and i.removed_in_version is null
                           and contracts._can_decide(a, auth.uid()))
                or (not exists (select 1 from contracts.agreement_items i
                                 where i.task_id = p.task_id and i.removed_in_version is null)
                    and public._postpone_decider(p.task_id) = auth.uid())))
       or (p.party = 'engineer' and p.status = 'approved' and public.sec_is_admin()
           and p.created_at > now() - interval '7 days'));
$$;

notify pgrst, 'reload schema';

commit;
