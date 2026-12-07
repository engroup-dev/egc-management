-- BOQ → agreement units:
--   1. "م" in the BOQ means متر, so it matches متر without asking.
--   2. A new unit "خط" in lookups.units.

create or replace function contracts._norm_unit(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case when x = 'م' then 'متر' else x end
    from (select nullif(
            regexp_replace(
              translate(lower(btrim(coalesce(p, ''))), 'm٢٣²³', 'م2323'),
              '^ال', ''),
            '') as x) s;
$$;

revoke all on function contracts._norm_unit(text) from public, anon, authenticated;

insert into lookups.units (name, sort_order)
select 'خط', coalesce((select max(sort_order) from lookups.units), 0) + 1
 where not exists (select 1 from lookups.units where btrim(name) = 'خط');

-- check: خط = true, م → متر
select exists (select 1 from lookups.units where btrim(name) = 'خط' and is_active) as line_unit,
       contracts._norm_unit('م') as m_is;
