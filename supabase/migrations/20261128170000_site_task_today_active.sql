-- =====================================================================
-- A site task that starts today is created "قيد التنفيذ" (2026-11-28)
-- =====================================================================
--   public.create_site_task: when the start date is today (Tripoli), the
--   new task goes straight to the board's "in progress" status instead of
--   "لم تبدأ" — for an engineer or a contractor alike. Any other start
--   date (or none) is unchanged.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.create_site_task(p_project_id uuid, p_title text, p_contractor_id uuid DEFAULT NULL::uuid, p_speciality_id uuid DEFAULT NULL::uuid, p_start date DEFAULT NULL::date, p_days integer DEFAULT NULL::integer, p_engineer_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_me    uuid := auth.uid();
  v_eng   uuid := coalesce(p_engineer_id, auth.uid());
  v_board uuid;
  v_task  uuid;
  v_user  uuid;
  v_title text;
  v_start date := coalesce(p_start, (now() at time zone 'Africa/Tripoli')::date);
begin
  if v_me is null or not public.sec_is_company() then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  if not exists (select 1 from public.projects p where p.id = p_project_id) then
    raise exception 'المشروع مش موجود' using errcode = 'P0002';
  end if;
  if v_eng <> v_me then
    -- open to anyone (no permission)
    if not exists (select 1 from public.users u
                    where u.id = v_eng and u.party_type = 'company'::public.party_type_enum
                      and u.status <> 'inactive'::public.user_status_enum) then
      raise exception 'المهندس مش موجود' using errcode = 'P0002';
    end if;
  elsif p_contractor_id is null then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  if p_contractor_id is not null
     and not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'المقاول مش موجود' using errcode = 'P0002';
  end if;
  if p_days is not null and (p_days < 1 or p_days > 365) then
    raise exception 'كم يوم تاخذ؟ من 1 لين 365' using errcode = '22023';
  end if;

  v_board := tasks._site_board(p_project_id);
  v_task := contracts._create_task(p_project_id, v_board, null, p_title);
  update tasks.tasks
     set start_date = case when p_start is not null or p_contractor_id is not null or v_eng = v_me
                           then (v_start::timestamp at time zone 'Africa/Tripoli') end,
         due_date   = case when p_days is not null
                           then ((v_start + p_days - 1)::timestamp at time zone 'Africa/Tripoli') end
   where id = v_task
  returning title into v_title;

  -- 2026-11-28: starts today -> straight to "قيد التنفيذ" (the first
  -- active status of the board, "in progress" preferred), not "لم تبدأ".
  if (select (t.start_date at time zone 'Africa/Tripoli')::date from tasks.tasks t where t.id = v_task)
     = (now() at time zone 'Africa/Tripoli')::date then
    update tasks.tasks t
       set status_id = s.id
      from (select st.id from tasks.statuses st
             where st.status_set_id = tasks.resolve_status_set(v_board) and st.category = 'active'
             order by (st.label ilike '%progress%' or coalesce(st.label_ar, '') like '%قيد%') desc, st.sort_order
             limit 1) s
     where t.id = v_task;
  end if;

  insert into tasks.site_task_engineer (task_id, engineer_id) values (v_task, v_eng);

  if p_contractor_id is not null then
    insert into tasks.task_site_contractors (task_id, contractor_id, added_by, speciality_id)
    values (v_task, p_contractor_id, v_me, p_speciality_id);
    if p_speciality_id is not null
       and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
      insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
    end if;
    select c.user_id into v_user from public.contractors c where c.id = p_contractor_id;
    if v_user is not null then
      insert into tasks.task_assignees (task_id, user_id) values (v_task, v_user);
    end if;
  end if;

  if v_eng <> v_me then
    perform notify.emit('site_task.assigned', jsonb_build_object('type', 'user', 'id', v_eng),
      jsonb_build_object(
        'actor', v_me, 'entity_type', 'task', 'entity_id', v_task, 'project_id', p_project_id,
        'dedup_suffix', v_task::text,
        'payload', jsonb_build_object(
          'title', v_title,
          'text', (select p.name from public.projects p where p.id = p_project_id)
                  || case when p_contractor_id is null then ' — ناقصة مقاول، اختاره' else '' end)));
  end if;
  return v_task;
end $$;

notify pgrst, 'reload schema';

commit;
