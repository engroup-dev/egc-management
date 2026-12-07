-- =====================================================================
-- BOQ → agreement units (2026-12-07)
-- =====================================================================
--   1. "م" and "متر" in the BOQ mean the meter the system already has as
--      "م.ط", so they match it without asking (production has no "متر").
--   2. New units "عدد" (counted items — "العدد" matches it too) and "خط".
--   Anything else still unmatched is asked in the "إضافة لاتفاقية" dialog.
-- Needs 20261207110000_boq_type_to_agreement.sql.
-- =====================================================================

create or replace function contracts._norm_unit(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case when x in ('م', 'متر') then 'م.ط' else x end
    from (select nullif(
            regexp_replace(
              translate(lower(btrim(coalesce(p, ''))), 'm٢٣²³', 'م2323'),
              '^ال', ''),
            '') as x) s;
$$;

revoke all on function contracts._norm_unit(text) from public, anon, authenticated;

insert into lookups.units (name, sort_order)
select v.name, coalesce((select max(sort_order) from lookups.units), 0) + v.n
  from (values ('عدد', 1), ('خط', 2)) v(name, n)
 where not exists (select 1 from lookups.units u where btrim(u.name) = v.name);

-- check: how each unit written in the BOQ matches now (null = the dialog asks)
select x.unit as boq_unit, x.n as items,
       (select u.name from lookups.units u
         where u.is_active and contracts._norm_unit(u.name) = contracts._norm_unit(x.unit)
         order by u.name limit 1) as matches
  from (select btrim(unit) as unit, count(*) as n from boq.items group by btrim(unit)) x
 order by x.n desc;
