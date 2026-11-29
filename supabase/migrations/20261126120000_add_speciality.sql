-- =====================================================================
-- A new trade from the app (2026-11-26)
-- =====================================================================
-- When handing a task (or adding a contractor), the engineer can type a
-- trade that isn't in the list and add it.
--   public.add_speciality(name) → the trade's id
--     the same name already there (letters/spaces aside) → that one,
--     no duplicate; a new one is active at once.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

begin;

create or replace function public.add_speciality(p_name text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_id   uuid;
begin
  if auth.uid() is null or not public.sec_is_company() then
    raise exception 'ما عندكش صلاحية' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 60 then
    raise exception 'اكتب اسم المهنة' using errcode = '22023';
  end if;
  select s.id into v_id
    from public.specialities s
   where lower(regexp_replace(btrim(s.name), '\s+', ' ', 'g')) = lower(v_name)
   limit 1;
  if found then
    update public.specialities set is_active = true where id = v_id and not is_active;
    return v_id;
  end if;
  insert into public.specialities (name, is_active) values (v_name, true) returning id into v_id;
  return v_id;
end $$;

revoke all on function public.add_speciality(text) from public, anon;
grant execute on function public.add_speciality(text) to authenticated;

notify pgrst, 'reload schema';

commit;
