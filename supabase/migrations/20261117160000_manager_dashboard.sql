-- =====================================================================
-- Field app redesign — the manager's dashboard, read-only
-- =====================================================================
-- Three functions behind the redesigned home / projects / approvals
-- screens. All read-only, all scoped to what the CALLER may see:
--
--   * a project counts only when can_i('view_projects', project) — the
--     same per-person rule as my_visible_projects() (all five permission
--     layers, scope included);
--   * an approval is listed only when the caller could actually decide
--     it — contracts._can_decide(), the very check
--     approve_item_completion() / reject_item_completion() run.
--
-- Nothing is decided here: approving and rejecting still go through
-- those functions, which re-check everything.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Projects with their progress (share of leaf tasks done)
-- ---------------------------------------------------------------------
create or replace function public.my_projects_overview()
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id',          p.id,
           'name',        p.name,
           'code',        p.code,
           'address',     p.address,
           'status',      p.status,
           'due_date',    p.estimated_due_date,
           'tasks_total', coalesce(t.total, 0),
           'tasks_done',  coalesce(t.done, 0),
           'progress',    case when coalesce(t.total, 0) = 0 then 0
                               else round(100.0 * t.done / t.total) end)
         order by p.name), '[]'::jsonb)
    from public.projects p
    left join lateral (
      select count(*) as total,
             count(*) filter (where s.category = 'done') as done
        from tasks.tasks k
        join tasks.statuses s on s.id = k.status_id
       where k.project_id = p.id
         and not k.is_archived
         and not k.is_template
         and not exists (select 1 from tasks.tasks c
                          where c.parent_task_id = k.id and not c.is_archived)
    ) t on true
   where public.sec_is_company()
     and public.can_i('view_projects', p.id);
$$;

-- ---------------------------------------------------------------------
-- Completion requests the caller can approve or reject right now
-- ---------------------------------------------------------------------
create or replace function contracts.my_pending_approvals()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null or not public.sec_is_company() then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'request_id',      r.id,
             'requested_at',    r.requested_at,
             'note',            r.note,
             'task_id',         r.task_id,
             'task_title',      t.title,
             'item_id',         i.id,
             'description',     i.description,
             'price',           i.price,
             'agreement_id',    a.id,
             'agreement_title', a.title,
             'contractor_name', contracts._person_name(c.first_name, c.last_name),
             'project_id',      a.project_id,
             'project_name',    pr.name)
           order by r.requested_at)
      from contracts.item_completion_requests r
      join contracts.agreements a       on a.id = r.agreement_id
      join contracts.agreement_items i  on i.id = r.agreement_item_id
      join public.contractors c         on c.id = a.contractor_id
      join public.projects pr           on pr.id = a.project_id
      left join tasks.tasks t           on t.id = r.task_id
     where r.status = 'pending'
       and contracts._can_decide(a, v_me)), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- The home screen in one call: counters + latest activity
-- ---------------------------------------------------------------------
create or replace function contracts.my_dashboard()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me       uuid := auth.uid();
  v_projects uuid[];
  v_pending  jsonb;
begin
  if v_me is null or not public.sec_is_company() then
    return null;
  end if;

  select coalesce(array_agg(p.id), '{}') into v_projects
    from public.projects p
   where public.can_i('view_projects', p.id);

  v_pending := contracts.my_pending_approvals();

  return jsonb_build_object(
    'active_projects', (select count(*) from public.projects p
                         where p.id = any (v_projects) and p.status = 'active'),
    'all_projects',    coalesce(array_length(v_projects, 1), 0),
    'pending_count',   jsonb_array_length(v_pending),
    'pending_amount',  (select coalesce(sum((x ->> 'price')::numeric), 0)
                          from jsonb_array_elements(v_pending) x),
    'penalties_count', (select count(*) from contracts.penalties n
                         where n.project_id = any (v_projects)
                           and n.status = 'approved' and n.deducted_in_payment_id is null),
    'penalties_amount', (select coalesce(sum(n.amount), 0) from contracts.penalties n
                          where n.project_id = any (v_projects)
                            and n.status = 'approved' and n.deducted_in_payment_id is null),
    -- Latest 20 things that happened: payments and completion requests.
    'activity', coalesce((
      select jsonb_agg(x.e order by x.at desc)
        from (
          select u.e, u.at
            from (
              select jsonb_build_object(
                       'kind',       'payment',
                       'at',         p.created_at,
                       'status',     p.status,
                       'amount',     p.amount,
                       'title',      coalesce(p.payments_reason, 'دفعة'),
                       'contractor', contracts._person_name(c.first_name, c.last_name),
                       'project',    pr.name) as e,
                     p.created_at as at
                from contracts.payments p
                join public.projects pr on pr.id = p.project_id
                left join public.contractors c on c.id = p.contractor_id
               where p.project_id = any (v_projects)
              union all
              select jsonb_build_object(
                       'kind',       'request',
                       'at',         coalesce(r.decided_at, r.requested_at),
                       'status',     r.status,
                       'amount',     i.price,
                       'title',      i.description,
                       'contractor', contracts._person_name(c.first_name, c.last_name),
                       'project',    pr.name),
                     coalesce(r.decided_at, r.requested_at)
                from contracts.item_completion_requests r
                join contracts.agreement_items i on i.id = r.agreement_item_id
                join public.projects pr on pr.id = r.project_id
                join public.contractors c on c.id = r.contractor_id
               where r.project_id = any (v_projects)
            ) u
           order by u.at desc
           limit 20
        ) x), '[]'::jsonb));
end $$;

revoke execute on function public.my_projects_overview() from public, anon;
revoke execute on function contracts.my_pending_approvals() from public, anon;
revoke execute on function contracts.my_dashboard() from public, anon;
grant execute on function public.my_projects_overview() to authenticated;
grant execute on function contracts.my_pending_approvals() to authenticated;
grant execute on function contracts.my_dashboard() to authenticated;

notify pgrst, 'reload schema';

commit;
