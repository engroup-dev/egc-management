-- =====================================================================
-- Agreement items in sections — "أعمال سحب الكوابل" and its items under
-- it (2026-12-06)
-- =====================================================================
--   contracts.agreement_items.section   the heading the item sits under
--     (null = no heading, as every item written by hand today)
--   Filled by add_boq_type_to_agreement (the BOQ work's name). An edited
--   item keeps its section (_insert_item takes it from the item it
--   replaces). Items brought from the BOQ before this file get theirs now.
--   contracts.agreement_item_sections(agreement)  {item_id: section} for
--     the screens, so agreement_detail is not touched.
-- Needs 20261206100000_boq_type_to_agreement.sql (run it again first if
-- it was run before 2026-12-06 evening: it now sends the section).
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

alter table contracts.agreement_items add column if not exists section text;

-- same as the live one (2026-12-06) + the section + descriptions up to 1000
create or replace function contracts._insert_item(
  p_agreement_id uuid, p_item jsonb, p_sort integer, p_version integer,
  p_replaces uuid, p_project_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  l    record;
  v_id uuid;
begin
  select * into l from contracts._item_line(p_item);
  insert into contracts.agreement_items (
    agreement_id, description, note, quantity, unit_id, unit_price, price,
    sort_order, added_in_version, replaces_item_id, task_id, section)
  values (
    p_agreement_id,
    contracts._text(coalesce(p_item ->> 'description', p_item ->> 'custom_title'), 'وصف البند', 2, 1000),
    nullif(btrim(p_item ->> 'note'), ''),
    l.o_quantity, l.o_unit_id, l.o_unit_price, l.o_price,
    p_sort, p_version, p_replaces,
    contracts._item_task(p_item, p_project_id),
    coalesce(nullif(btrim(p_item ->> 'section'), ''),
             (select r.section from contracts.agreement_items r where r.id = p_replaces)))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'المهمة مربوطة مسبقاً ببند آخر في اتفاقية أخرى' using errcode = '23505';
end $$;

-- items brought from the BOQ before the section existed: match them, in
-- order, to the type's items of the version they came in
with src as (
  select l.agreement_id, l.version_no, r.name, r.section,
         row_number() over (partition by l.type_id order by r.ord) as n
    from contracts.boq_type_agreements l
    cross join lateral contracts._boq_type_rows(l.type_id) r
), dst as (
  select i.id, i.agreement_id, i.added_in_version, i.description,
         row_number() over (partition by i.agreement_id, i.added_in_version order by i.sort_order) as n
    from contracts.agreement_items i
   where i.section is null
     and exists (select 1 from contracts.boq_type_agreements l
                  where l.agreement_id = i.agreement_id and l.version_no = i.added_in_version)
)
update contracts.agreement_items i
   set section = s.section
  from dst d
  join src s on s.agreement_id = d.agreement_id and s.version_no = d.added_in_version
            and s.n = d.n and s.name = d.description
 where i.id = d.id;

-- the sections of an agreement's items, for the screens
create or replace function contracts.agreement_item_sections(p_agreement_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_object_agg(i.id, i.section) filter (where i.section is not null), '{}'::jsonb)
    from contracts.agreement_items i
    join contracts.agreements a on a.id = i.agreement_id
   where i.agreement_id = p_agreement_id
     and (public.can_i('view_project_agreements', a.project_id)
          or public.can_i('view_all_project_agreements', a.project_id)
          or exists (select 1 from public.contractors c
                      where c.id = a.contractor_id and c.user_id = auth.uid()));
$$;

revoke all on function contracts.agreement_item_sections(uuid) from public, anon;
grant execute on function contracts.agreement_item_sections(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;

-- check: items per section in agreements that came from the BOQ
select a.title, coalesce(i.section, '(بدون قسم)') as section, count(*) as items
  from contracts.agreement_items i
  join contracts.agreements a on a.id = i.agreement_id
 where i.removed_in_version is null
   and exists (select 1 from contracts.boq_type_agreements l where l.agreement_id = a.id)
 group by a.title, i.section
 order by a.title, min(i.sort_order);
