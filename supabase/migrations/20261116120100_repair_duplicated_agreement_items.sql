-- =====================================================================
-- Repair: items duplicated by the old edit_agreement
-- =====================================================================
-- The old edit_agreement re-inserted every item on each edit (with
-- added_in_version = the new version) and never set removed_in_version
-- on the rows it replaced. So an agreement edited twice shows each item
-- three times. Each batch it inserted was the complete item list of
-- that version, so a batch is superseded by the next batch: its rows
-- were removed in the version that next batch was added in.
--
-- To preview what this changes, run only the SELECT below (it writes
-- nothing). Run the whole file to apply.
-- =====================================================================

-- Preview:
-- with batches as (
--   select agreement_id, added_in_version as v,
--          lead(added_in_version) over (partition by agreement_id order by added_in_version) as next_v
--     from (select distinct agreement_id, added_in_version
--             from contracts.agreement_items where removed_in_version is null) d
-- )
-- select a.title, i.description, i.price, i.added_in_version, b.next_v as will_be_removed_in
--   from contracts.agreement_items i
--   join batches b on b.agreement_id = i.agreement_id and b.v = i.added_in_version
--   join contracts.agreements a on a.id = i.agreement_id
--  where i.removed_in_version is null and b.next_v is not null
--  order by a.title, i.added_in_version, i.sort_order;

begin;

with batches as (
  select agreement_id, added_in_version as v,
         lead(added_in_version) over (partition by agreement_id order by added_in_version) as next_v
    from (select distinct agreement_id, added_in_version
            from contracts.agreement_items where removed_in_version is null) d
)
update contracts.agreement_items i
   set removed_in_version = b.next_v
  from batches b
 where b.agreement_id = i.agreement_id
   and b.v = i.added_in_version
   and b.next_v is not null
   and i.removed_in_version is null;

-- The stored total must match the live items again.
update contracts.agreements a
   set total = s.total
  from (select agreement_id, sum(price) as total
          from contracts.agreement_items
         where removed_in_version is null
         group by agreement_id) s
 where s.agreement_id = a.id
   and a.total is distinct from s.total;

commit;
