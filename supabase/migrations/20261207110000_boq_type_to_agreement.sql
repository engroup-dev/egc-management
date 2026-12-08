-- =====================================================================
-- حصر الكميات → الاتفاقيات: a whole BOQ type into a contractor's agreement
-- (2026-12-06)
-- =====================================================================
--   Desktop: جداول الكميات, each type card has "إضافة لاتفاقية". The
--   admin picks the contractor; every item of the type (all zones, in the
--   BOQ order) goes into the agreement with its quantity, unit and price.
--     * the contractor has no agreement in this project → a new one,
--       titled as chosen (default: the type's name)
--     * he has one → the items are added to it as a new version
--   A type goes to one agreement only (tasks are not touched).
--   A NEW agreement counts what the contractor was already paid in the
--   project as paid (aa_fill_opening), so — like the phone — its total
--   must be above that money, or it is refused.
--
--   contracts.boq_type_agreements              which type went where
--   contracts.boq_type_preview(type)           counts, total, units, problems
--   contracts.boq_type_links(project)          the cards' "في اتفاقية: …"
--   contracts.add_boq_type_to_agreement(type, contractor, title, unit_map)
--
--   Also: an item's description may now be up to 1000 characters (was
--   120) — BOQ items are long. Patched in the LIVE _insert_item and
--   edit_agreement; if the expected text isn't there nothing is applied.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Longer item descriptions
-- ---------------------------------------------------------------------
do $$
declare
  fn    text;
  v_def text;
begin
  foreach fn in array array[
    'contracts._insert_item(uuid,jsonb,integer,integer,uuid,uuid)',
    'contracts.edit_agreement(uuid,text,text,text,jsonb,text,uuid,text)']
  loop
    v_def := pg_get_functiondef(fn::regprocedure);
    continue when position($q$'وصف البند', 2, 1000)$q$ in v_def) > 0;  -- already done
    if position($q$'وصف البند', 2, 120)$q$ in v_def) = 0 then
      raise exception '%: expected "وصف البند, 2, 120" not found — stopped, nothing applied. Send its definition.', fn;
    end if;
    execute replace(v_def, $q$'وصف البند', 2, 120)$q$, $q$'وصف البند', 2, 1000)$q$);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. The link
-- ---------------------------------------------------------------------
create table if not exists contracts.boq_type_agreements (
  type_id      uuid primary key references boq.types(id) on delete cascade,
  agreement_id uuid not null references contracts.agreements(id) on delete cascade,
  version_no   int  not null,
  items        int  not null,
  total        numeric not null,
  added_by     uuid,
  added_at     timestamptz not null default now()
);
create index if not exists boq_type_agreements_agreement_idx
  on contracts.boq_type_agreements (agreement_id);
alter table contracts.boq_type_agreements enable row level security;
revoke all on contracts.boq_type_agreements from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------
-- "العدد " / "عدد" / "M2" / "م٢" → one spelling, to match lookups.units
create or replace function contracts._norm_unit(p text)
returns text
language sql
immutable
set search_path to ''
as $$
  select nullif(
    regexp_replace(
      translate(lower(btrim(coalesce(p, ''))), 'm٢٣²³', 'م2323'),
      '^ال', ''),
    '');
$$;

-- the type's items in the BOQ order, with the unit matched when possible;
-- section = the work's name ("أعمال سحب الكوابل"), with the zone in front
-- when the type has more than one zone
drop function if exists contracts._boq_type_rows(uuid, jsonb);
create function contracts._boq_type_rows(p_type_id uuid, p_unit_map jsonb default '{}'::jsonb)
returns table (
  item_id uuid, zone_name text, work_name text, name text, unit text,
  unit_id uuid, quantity numeric, unit_price numeric, ord bigint, section text)
language sql
stable security definer
set search_path to ''
as $$
  select i.id, z.name, w.name, btrim(i.name), btrim(i.unit),
         coalesce(
           (select u.id from lookups.units u
             where u.is_active
               and u.id::text = (p_unit_map ->> btrim(i.unit))
             limit 1),
           (select u.id from lookups.units u
             where u.is_active
               and contracts._norm_unit(u.name) = contracts._norm_unit(i.unit)
             order by u.name
             limit 1)),
         i.quantity, i.unit_price,
         row_number() over (order by z.sort_order, z.name, w.sort_order, w.name, i.sort_order, i.created_at),
         case when (select count(distinct w2.zone_id) from boq.works w2 where w2.type_id = p_type_id) > 1
              then coalesce(z.name || ' — ', '') || btrim(w.name)
              else btrim(w.name) end
    from boq.items i
    join boq.works w on w.id = i.work_id
    left join boq.zones z on z.id = w.zone_id
   where w.type_id = p_type_id;
$$;

revoke all on function contracts._norm_unit(text) from public, anon, authenticated;
revoke all on function contracts._boq_type_rows(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Preview: what will go, and what stops it
-- ---------------------------------------------------------------------
create or replace function contracts.boq_type_preview(p_type_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  t boq.types%rowtype;
begin
  select * into t from boq.types where id = p_type_id;
  if not found then
    raise exception 'النوع غير موجود' using errcode = 'P0002';
  end if;
  if not (public.can_i('view_project_agreements', t.project_id)
          or public.can_i('view_all_project_agreements', t.project_id)) then
    raise exception 'ليس لديك صلاحية على اتفاقيات هذا المشروع' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'type_id', t.id,
    'name', t.name,
    'project_id', t.project_id,
    'items', (select count(*) from contracts._boq_type_rows(t.id)),
    'total', (select coalesce(sum(r.quantity * r.unit_price), 0)
                from contracts._boq_type_rows(t.id) r
               where r.quantity > 0 and r.unit_price > 0),
    -- items that can't go: no price / no quantity
    'bad', coalesce((
      select jsonb_agg(jsonb_build_object(
               'work', r.work_name, 'name', left(r.name, 120),
               'problem', case when coalesce(r.unit_price, 0) <= 0 then 'بدون سعر' else 'بدون كمية' end)
             order by r.ord)
        from contracts._boq_type_rows(t.id) r
       where coalesce(r.unit_price, 0) <= 0 or coalesce(r.quantity, 0) <= 0), '[]'::jsonb),
    -- every unit written in the BOQ, and the system unit it matched (or null)
    'units', coalesce((
      select jsonb_agg(jsonb_build_object('unit', x.unit, 'count', x.n, 'unit_id', x.unit_id) order by x.unit)
        from (select r.unit, count(*) as n, (array_agg(r.unit_id))[1] as unit_id
                from contracts._boq_type_rows(t.id) r
               group by r.unit) x), '[]'::jsonb),
    'linked', (select jsonb_build_object(
                        'agreement_id', l.agreement_id, 'title', a.title,
                        'contractor', contracts._person_name(c.first_name, c.last_name))
                 from contracts.boq_type_agreements l
                 join contracts.agreements a on a.id = l.agreement_id
                 left join public.contractors c on c.id = a.contractor_id
                where l.type_id = t.id));
end $$;

-- ---------------------------------------------------------------------
-- 5. The cards: which types are already in an agreement
-- ---------------------------------------------------------------------
create or replace function contracts.boq_type_links(p_project_id uuid)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'type_id', l.type_id, 'agreement_id', l.agreement_id, 'title', a.title,
           'contractor', contracts._person_name(c.first_name, c.last_name),
           'items', l.items, 'total', l.total, 'added_at', l.added_at)), '[]'::jsonb)
    from contracts.boq_type_agreements l
    join boq.types t on t.id = l.type_id
    join contracts.agreements a on a.id = l.agreement_id
    left join public.contractors c on c.id = a.contractor_id
   where t.project_id = p_project_id
     and (public.can_i('view_project_agreements', p_project_id)
          or public.can_i('view_all_project_agreements', p_project_id));
$$;

-- ---------------------------------------------------------------------
-- 6. Do it
-- ---------------------------------------------------------------------
--   p_unit_map: {"<unit as written in the BOQ>": "<lookups.units id>"} for
--   the units the preview couldn't match.
create or replace function contracts.add_boq_type_to_agreement(
  p_type_id uuid, p_contractor_id uuid, p_title text default null,
  p_unit_map jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me    uuid := contracts._me();
  t       boq.types%rowtype;
  a       contracts.agreements%rowtype;
  v_items jsonb;
  v_n     int;
  v_bad   text;
  v_id    uuid;
  v_ver   int;
  v_sort  int;
  v_item  jsonb;
  v_total numeric;
  v_added numeric;
  v_new   boolean;
  v_old   numeric;
begin
  select * into t from boq.types where id = p_type_id for update;
  if not found then
    raise exception 'النوع غير موجود' using errcode = 'P0002';
  end if;
  if exists (select 1 from contracts.boq_type_agreements where type_id = t.id) then
    raise exception 'النوع "%" مضاف لاتفاقية من قبل', t.name using errcode = '23505';
  end if;

  -- the items, checked
  select string_agg(left(r.name, 60) || ' (' ||
                    case when coalesce(r.unit_price, 0) <= 0 then 'بدون سعر'
                         when coalesce(r.quantity, 0) <= 0 then 'بدون كمية'
                         else 'الوحدة "' || coalesce(r.unit, '') || '" مش معروفة' end || ')',
                    '، ' order by r.ord)
    into v_bad
    from contracts._boq_type_rows(t.id, coalesce(p_unit_map, '{}'::jsonb)) r
   where coalesce(r.unit_price, 0) <= 0 or coalesce(r.quantity, 0) <= 0 or r.unit_id is null;
  if v_bad is not null then
    raise exception 'بنود ما تنفعش: %', left(v_bad, 600) using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object(
           'description', r.name, 'quantity', r.quantity,
           'unit_price', r.unit_price, 'unit_id', r.unit_id, 'section', r.section) order by r.ord),
         count(*), sum(r.quantity * r.unit_price)
    into v_items, v_n, v_added
    from contracts._boq_type_rows(t.id, coalesce(p_unit_map, '{}'::jsonb)) r;
  if coalesce(v_n, 0) = 0 then
    raise exception 'النوع "%" ما فيه حتى بند', t.name using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(t.project_id::text || p_contractor_id::text, 0));
  select * into a from contracts.agreements
   where project_id = t.project_id and contractor_id = p_contractor_id
   for update;
  v_new := not found;

  if v_new then
    -- his money here before this agreement becomes its opening paid
    -- (aa_fill_opening); like the phone, the total must be above it
    select coalesce(sum(e.amount_paid), 0) into v_old
      from public.project_expenses e
     where e.project_id = t.project_id and e.contractor_id = p_contractor_id
       and e.deleted_at is null;
    if v_old > 0 and v_added <= v_old then
      raise exception 'إجمالي بنود "%" (%) لازم يكون أكبر من اللي استلمه المقاول قبل في هذا المشروع (%)',
        t.name, v_added, v_old using errcode = '22023';
    end if;

    -- create_agreement checks the permission, the contractor, the title
    v_id := contracts.create_agreement(
      p_project_id    => t.project_id,
      p_contractor_id => p_contractor_id,
      p_title         => coalesce(nullif(btrim(p_title), ''), t.name),
      p_description   => null,
      p_note          => null,
      p_items         => v_items);
    v_ver := 1;
  else
    if not (public.can_i('edit_project_agreements', a.project_id)
            or (a.created_by = v_me and public.can_i('view_project_agreements', a.project_id))) then
      raise exception 'ليس لديك صلاحية تعديل اتفاقية هذا المقاول' using errcode = '42501';
    end if;
    v_id := a.id;
    v_ver := a.current_version + 1;
    select coalesce(max(sort_order), 0) into v_sort
      from contracts.agreement_items where agreement_id = a.id and removed_in_version is null;

    for v_item in select value from jsonb_array_elements(v_items) loop
      v_sort := v_sort + 1;
      perform contracts._insert_item(a.id, v_item, v_sort, v_ver, null, a.project_id);
    end loop;

    select coalesce(sum(price), 0) into v_total
      from contracts.agreement_items
     where agreement_id = a.id and removed_in_version is null;

    update contracts.agreements
       set total = v_total, current_version = v_ver, updated_at = now()
     where id = a.id;

    insert into contracts.agreement_versions (
      agreement_id, version_no, title, description, note, total, change_note, created_by)
    values (a.id, v_ver, a.title, a.description, a.note, v_total,
            'إضافة ' || v_n || ' بند من حصر الكميات: ' || t.name, v_me);
  end if;

  insert into contracts.boq_type_agreements (type_id, agreement_id, version_no, items, total, added_by)
  values (t.id, v_id, v_ver, v_n, v_added, v_me);

  return jsonb_build_object('agreement_id', v_id, 'created', v_new, 'version', v_ver,
                            'items', v_n, 'total', v_added);
end $$;

revoke all on function contracts.boq_type_preview(uuid) from public, anon;
revoke all on function contracts.boq_type_links(uuid) from public, anon;
revoke all on function contracts.add_boq_type_to_agreement(uuid, uuid, text, jsonb) from public, anon;
grant execute on function contracts.boq_type_preview(uuid) to authenticated;
grant execute on function contracts.boq_type_links(uuid) to authenticated;
grant execute on function contracts.add_boq_type_to_agreement(uuid, uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;

-- check: the system units, and how each BOQ unit matches (null = the
-- dialog will ask which unit it is)
select x.unit as boq_unit, x.n as items,
       (select u.name from lookups.units u
         where u.is_active and contracts._norm_unit(u.name) = contracts._norm_unit(x.unit)
         order by u.name limit 1) as matches
  from (select btrim(unit) as unit, count(*) as n from boq.items group by btrim(unit)) x
 order by x.n desc;
