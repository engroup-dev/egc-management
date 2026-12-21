-- =====================================================================
-- «مشتريات» — المحل لازم يكون عنده رقم حساب قبل ما يتبعث طلب الشراء
-- (المالية تدفع للمحل بالتحويل).
--
--   purchase_set_vendor_bank(المحل، المصرف، رقم الحساب، صاحب الحساب)
--       يكمّل حساب محل ما عندهش حساب (يتسجل غير معتمد، والمالية تراجعه).
--       لو رقم الحساب مسجّل لمحل ثاني، يرجع ذاك المحل ('existing': true)
--       وما يتغير شي.
--   purchase_submit  صار يرفض أي محل ما عندهش رقم حساب.
--   purchase_add_bank(اسم المصرف)
--       مصرف مش موجود في القائمة، يتضاف ديما لـ lookups.banks (نفس القائمة
--       اللي تستعملها المالية). لو الاسم موجود يرجع الموجود من غير نسخة ثانية.
--
-- يحتاج 20261213100000_project_purchases.sql قبله. نفّذه على التجريبية أول.
-- تقدر تعاوده أكثر من مرة بدون مشاكل.
-- =====================================================================

begin;

create or replace function public.purchase_set_vendor_bank(
  p_vendor_id uuid, p_bank_id uuid, p_bank_number text, p_bank_holder text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_existing jsonb;
  v_bank_name text;
  v_row public.vendors;
begin
  if auth.uid() is null or not public.sec_is_company() then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  if public._norm_bank(p_bank_number) is null then
    raise exception 'اكتب رقم حساب المحل' using errcode = '22023';
  end if;
  if p_bank_id is null then
    raise exception 'اختار المصرف' using errcode = '22023';
  end if;

  select * into v_row from public.vendors v
   where v.id = p_vendor_id and v.merged_into_id is null
   for update;
  if not found then
    raise exception 'المحل غير موجود' using errcode = 'P0002';
  end if;
  -- لو المحل عنده حساب، تغييره من شغل المالية مش المهندس
  if public._norm_bank(v_row.bank_number) is not null then
    return public._purchase_vendor_json(v_row) || jsonb_build_object('existing', false);
  end if;

  v_existing := public.purchase_vendor_by_bank(p_bank_number);
  if v_existing is not null then
    return v_existing || jsonb_build_object('existing', true);
  end if;

  select b.name into v_bank_name from lookups.banks b where b.id = p_bank_id;

  update public.vendors
     set bank_id = p_bank_id,
         bank_name = v_bank_name,
         bank_number = btrim(p_bank_number),
         bank_holder_name = nullif(btrim(p_bank_holder), ''),
         bank_account_approved = false
   where id = p_vendor_id
  returning * into v_row;

  return public._purchase_vendor_json(v_row) || jsonb_build_object('existing', false);
end;
$$;

revoke all on function public.purchase_set_vendor_bank(uuid, uuid, text, text) from public, anon;
grant execute on function public.purchase_set_vendor_bank(uuid, uuid, text, text) to authenticated;

create or replace function public.purchase_submit(
  p_project_id uuid, p_vendor_id uuid, p_total numeric, p_phase text,
  p_note text, p_files text[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.can_i('create_project_purchases', p_project_id) then
    raise exception 'ليس لديك صلاحية المشتريات في هذا المشروع' using errcode = '42501';
  end if;
  if coalesce(p_total, 0) <= 0 then
    raise exception 'اكتب إجمالي الفاتورة' using errcode = '22023';
  end if;
  if coalesce(array_length(p_files, 1), 0) = 0 then
    raise exception 'صوّر الفاتورة أولاً' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_files) f
              where split_part(f, '/', 1) <> p_project_id::text
                 or split_part(f, '/', 2) <> auth.uid()::text) then
    raise exception 'ملف غير صالح' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vendors v where v.id = p_vendor_id and v.merged_into_id is null) then
    raise exception 'المحل غير موجود' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.vendors v
                  where v.id = p_vendor_id and public._norm_bank(v.bank_number) is not null) then
    raise exception 'المحل ما عندهش رقم حساب — ضيف رقم حسابه والمصرف' using errcode = '22023';
  end if;

  insert into public.purchase_requests (project_id, vendor_id, total, phase, note, files, created_by)
  values (p_project_id, p_vendor_id, round(p_total, 3), p_phase::public.phase_type,
          nullif(btrim(p_note), ''), p_files, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.purchase_add_bank(p_name text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_id uuid;
begin
  if auth.uid() is null or not public.sec_is_company() then
    raise exception 'غير مسموح' using errcode = '42501';
  end if;
  if length(v_name) < 2 then
    raise exception 'اكتب اسم المصرف' using errcode = '22023';
  end if;

  select b.id into v_id from lookups.banks b
   where lower(regexp_replace(btrim(b.name), '\s+', ' ', 'g')) = lower(v_name)
   limit 1;
  if v_id is null then
    begin
      insert into lookups.banks (name) values (v_name) returning id into v_id;
    exception when unique_violation then
      select b.id into v_id from lookups.banks b where b.name = v_name limit 1;
    end;
  end if;

  return (select jsonb_build_object('id', b.id, 'name', b.name)
            from lookups.banks b where b.id = v_id);
end;
$$;

revoke all on function public.purchase_add_bank(text) from public, anon;
grant execute on function public.purchase_add_bank(text) to authenticated;

commit;

-- الفحص: لازم يطلعوا الاثنين true
select exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'purchase_set_vendor_bank') as set_vendor_bank,
       exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'purchase_add_bank') as add_bank;
