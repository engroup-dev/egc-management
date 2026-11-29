-- =====================================================================
-- The admin's phone: workers per project, one day at a time (2026-11-27)
-- =====================================================================
--   site_workers_day(day)   the day (default today, never the future):
--     total, how many projects counted of how many,
--     missing  — projects with no number that day + their engineers
--     counted  — per project: workers, the last 7 days (for the bars),
--                this week's average vs the one before (the drop),
--                each contractor with trade and number, and who wrote
--                them and when
-- Same scope as admin_site_overview: the admin sees all, anyone else
-- the projects on his team. Read only.
-- Needs 20261126150000_project_workers.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.site_workers_day(p_day date default null)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_admin boolean := public.sec_is_admin();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_day   date := least(coalesce(p_day, v_today), v_today);
  v_out   jsonb;
begin
  if v_me is null or not public.sec_is_company() then
    return null;
  end if;

  with projs as (          -- the projects being worked, plus any counted that day
    select p.id, p.name
      from public.projects p
     where (v_admin or tasks._on_team(p.id, v_me))
       and ((p.status::text in ('active', 'paused')
             and exists (select 1 from public.team_assignments ta where ta.project_id = p.id))
            or exists (select 1 from tasks.project_daily_workers w
                        where w.project_id = p.id and w.day = v_day))
  ),
  daily as (               -- per project per day, the 14 days up to that day
    select w.project_id, w.day, sum(w.workers)::int as n
      from tasks.project_daily_workers w
     where w.day between v_day - 13 and v_day
       and w.project_id in (select id from projs)
     group by w.project_id, w.day
  ),
  counted as (
    select pr.id, pr.name, d.n
      from projs pr
      join daily d on d.project_id = pr.id and d.day = v_day
  )
  select jsonb_build_object(
    'day', v_day,
    'today', v_today,
    'total', coalesce((select sum(n) from counted), 0),
    'projects', (select count(*) from projs),
    'counted_count', (select count(*) from counted),
    'missing', coalesce((
      select jsonb_agg(jsonb_build_object(
               'project_id', pr.id, 'name', pr.name,
               'engineers', (select string_agg(distinct contracts._person_name(u.first_name, u.last_name), '، ')
                               from public.team_assignments ta
                               join public.users u on u.id = ta.person_id
                              where ta.project_id = pr.id
                                and u.party_type = 'company'::public.party_type_enum
                                and u.status <> 'inactive'::public.user_status_enum))
             order by pr.name)
        from projs pr
       where not exists (select 1 from counted c where c.id = pr.id)), '[]'::jsonb),
    'counted', coalesce((
      select jsonb_agg(jsonb_build_object(
               'project_id', c.id, 'name', c.name, 'workers', c.n,
               'trend', (select jsonb_agg((select d.n from daily d
                                            where d.project_id = c.id and d.day = g.g::date)
                                          order by g.g)
                           from generate_series(v_day - 6, v_day, interval '1 day') as g(g)),
               'now_avg', (select round(avg(d.n), 1) from daily d
                            where d.project_id = c.id and d.day > v_day - 7),
               'prev_avg', (select round(avg(d.n), 1) from daily d
                             where d.project_id = c.id and d.day <= v_day - 7),
               'contractors', (select jsonb_agg(jsonb_build_object(
                                        'id', w.contractor_id,
                                        'name', contracts._person_name(k.first_name, k.last_name),
                                        'trade', tasks._contractor_trade(w.contractor_id),
                                        'workers', w.workers)
                                      order by w.workers desc, k.first_name)
                                 from tasks.project_daily_workers w
                                 join public.contractors k on k.id = w.contractor_id
                                where w.project_id = c.id and w.day = v_day),
               'recorders', (select jsonb_agg(jsonb_build_object('name', r.name, 'at', r.at) order by r.at)
                               from (select contracts._person_name(u.first_name, u.last_name) as name,
                                            max(w.recorded_at) as at
                                       from tasks.project_daily_workers w
                                       left join public.users u on u.id = w.recorded_by
                                      where w.project_id = c.id and w.day = v_day
                                      group by 1) r))
             order by c.n desc, c.name)
        from counted c), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;

revoke all on function public.site_workers_day(date) from public, anon;
grant execute on function public.site_workers_day(date) to authenticated;

notify pgrst, 'reload schema';

commit;
