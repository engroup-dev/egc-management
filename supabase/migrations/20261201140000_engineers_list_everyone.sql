-- =====================================================================
-- The engineers list shows every engineer again (2026-12-01)
-- =====================================================================
--   engineers_points() (desktop: الأداء ← المهندسين) lists only people
--   with something counted (possible > 0, the admin's points, or money).
--   Since the registering target needs "إضافة مهمة جديدة", an engineer
--   without it and with no task due this month has nothing counted, so
--   he disappeared from the list. Now every active account whose role is
--   an engineer shows, too — with "ما عليهش تقييم" when nothing counts.
--   Patched in its live definition; if the line isn't found, nothing is
--   applied — send its definition.
--   The last statement: each engineer, the add-task switch, his target.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

do $$
declare
  v_def text := pg_get_functiondef('public.engineers_points(date)'::regprocedure);
  v_old constant text := $q$where (x.pts ->> 'possible')::numeric > 0$q$;
begin
  if position('-- every engineer' in v_def) > 0 then
    return; -- already done
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'engineers_points: "%" not found — stopped, nothing applied. Send its definition.', v_old;
  end if;
  execute replace(v_def, v_old, v_old || $r$
        or exists (select 1 from public.users u2 join public.roles r2 on r2.id = u2.role_id  -- every engineer
                    where u2.id = x.id
                      and (lower(r2.code) like '%eng%' or lower(r2.name) like '%engineer%' or r2.name like '%مهندس%'))$r$);
end $$;

notify pgrst, 'reload schema';

commit;

-- each engineer: on a team? add-task anywhere? this month's registering target and possible
select x.first_name || coalesce(' ' || x.last_name, '') as person,
       exists (select 1 from tasks._count_projects(x.id)) as on_team,
       notify._site_recorder_any(x.id) as add_task_somewhere,
       (public._engineer_points(x.id, null, false) ->> 'registered_target') as target,
       (public._engineer_points(x.id, null, false) ->> 'possible') as possible
  from public.users x
  join public.roles r on r.id = x.role_id
 where x.party_type = 'company'::public.party_type_enum
   and x.status <> 'inactive'::public.user_status_enum
   and (lower(r.code) like '%eng%' or lower(r.name) like '%engineer%' or r.name like '%مهندس%')
 order by 3 desc, 1;
