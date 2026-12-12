-- =====================================================================
-- Workers count: «مسح» really takes a contractor off the list (2026-12-12)
-- =====================================================================
-- project_workers_day lists every contractor counted on the project in
-- the last 14 days. «مسح» only deleted TODAY's number, so a contractor
-- with no number today (finished his work) could never leave the list.
--
-- Now «مسح» also hides him from the project's list, for every engineer
-- of the project. Counting him again (adding him back from «إضافة مقاول»
-- and saving a number) brings him back. Past days stay as they are.
--
--   1. tasks.project_workers_hidden (project, contractor)
--   2. remove_project_workers: deletes today's number + hides him
--   3. record_project_workers: a saved number un-hides him
--   4. project_workers_day: hidden contractors are left out
-- 2–4 are 20261126150000 as is, plus the lines marked «hidden».
-- Run on STAGING (EGC Clone) first.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1.
-- ---------------------------------------------------------------------
create table if not exists tasks.project_workers_hidden (
  project_id    uuid not null references public.projects(id) on delete cascade,
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  hidden_at     timestamptz not null default now(),
  hidden_by     uuid,
  primary key (project_id, contractor_id)
);
alter table tasks.project_workers_hidden enable row level security;
revoke all on tasks.project_workers_hidden from anon, authenticated;

-- ---------------------------------------------------------------------
-- 2.
-- ---------------------------------------------------------------------
create or replace function public.remove_project_workers(p_project_id uuid, p_contractor_id uuid, p_day date default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_day   date := coalesce(p_day, v_today);
begin
  if not tasks._can_count(p_project_id, v_me) then
    raise exception 'المشروع هذا مش في فريقك' using errcode = '42501';
  end if;
  if v_day not in (v_today, v_today - 1) then
    raise exception 'تقدر تبدّل اليوم ولا أمس بس' using errcode = '22023';
  end if;
  delete from tasks.project_daily_workers
   where project_id = p_project_id and contractor_id = p_contractor_id and day = v_day;

  -- hidden: off the project's list until he is counted again
  insert into tasks.project_workers_hidden (project_id, contractor_id, hidden_at, hidden_by)
  values (p_project_id, p_contractor_id, now(), v_me)
  on conflict (project_id, contractor_id)
  do update set hidden_at = now(), hidden_by = excluded.hidden_by;
end $$;

-- ---------------------------------------------------------------------
-- 3.
-- ---------------------------------------------------------------------
create or replace function public.record_project_workers(
  p_project_id uuid, p_contractor_id uuid, p_workers int,
  p_day date default null, p_speciality_id uuid default null)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
  v_day   date := coalesce(p_day, v_today);
begin
  if not tasks._can_count(p_project_id, v_me) then
    raise exception 'المشروع هذا مش في فريقك' using errcode = '42501';
  end if;
  if v_day not in (v_today, v_today - 1) then
    raise exception 'تقدر تسجل اليوم ولا أمس بس' using errcode = '22023';
  end if;
  if p_workers is null or p_workers < 0 or p_workers > 500 then
    raise exception 'عدد العمال غلط' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contractors c where c.id = p_contractor_id) then
    raise exception 'اختار المقاول' using errcode = '22023';
  end if;
  -- a contractor with no trade keeps the one picked here
  if p_speciality_id is not null
     and not exists (select 1 from public.contractor_specialities cs where cs.contractor_id = p_contractor_id) then
    insert into public.contractor_specialities (contractor_id, speciality_id) values (p_contractor_id, p_speciality_id);
  end if;
  insert into tasks.project_daily_workers (project_id, contractor_id, day, workers, recorded_by, recorded_at)
  values (p_project_id, p_contractor_id, v_day, p_workers, v_me, now())
  on conflict (project_id, contractor_id, day)
  do update set workers = excluded.workers, recorded_by = excluded.recorded_by, recorded_at = now();

  -- hidden: counted again → back on the list
  delete from tasks.project_workers_hidden
   where project_id = p_project_id and contractor_id = p_contractor_id;
end $$;

-- ---------------------------------------------------------------------
-- 4.
-- ---------------------------------------------------------------------
create or replace function public.project_workers_day(p_project_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_me    uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Tripoli')::date;
begin
  if not tasks._can_count(p_project_id, v_me) then
    raise exception 'المشروع هذا مش في فريقك' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'project', (select jsonb_build_object('id', p.id, 'name', p.name) from public.projects p where p.id = p_project_id),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'contractor_id', x.contractor_id,
               'name', contracts._person_name(c.first_name, c.last_name),
               'trade', tasks._contractor_trade(x.contractor_id),
               'today', x.today,
               'last', x.last_n,
               'last_day', x.last_day)
             order by (x.today is null), c.first_name, c.last_name)
        from (
          select w.contractor_id,
                 max(w.workers) filter (where w.day = v_today) as today,
                 (array_agg(w.workers order by w.day desc) filter (where w.day < v_today))[1] as last_n,
                 max(w.day) filter (where w.day < v_today) as last_day
            from tasks.project_daily_workers w
           where w.project_id = p_project_id
             and w.day >= v_today - 14
           group by w.contractor_id
        ) x
        join public.contractors c on c.id = x.contractor_id
       -- hidden: taken off the list with «مسح»
       where not exists (select 1 from tasks.project_workers_hidden h
                          where h.project_id = p_project_id and h.contractor_id = x.contractor_id)
      ), '[]'::jsonb));
end $$;

notify pgrst, 'reload schema';

commit;

-- check: true, true
select to_regclass('tasks.project_workers_hidden') is not null as hidden_table,
       position('project_workers_hidden' in pg_get_functiondef('public.project_workers_day(uuid)'::regprocedure)) > 0 as list_hides;
