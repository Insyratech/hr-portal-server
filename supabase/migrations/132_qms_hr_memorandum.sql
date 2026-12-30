-- HR employee memorandum forms for 30M Genomics and Insyra.
begin;

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'qms_form_file_key'
       and pg_get_functiondef(p.oid) like '%HR_MEMORANDUM_30M%'
  ) then
    raise exception 'Migration 132 has already been applied.';
  end if;
end;
$$;

create or replace function public.qms_form_file_key(p_template_code text)
returns text language sql immutable set search_path = public as $$
  select case p_template_code
    when 'IT_DAILY_AUDIT_ROSTER' then 'TYPE:REPORT'
    when 'IT_WEEKLY_AUDIT_REPORT' then 'TYPE:REPORT'
    when 'FACILITY_DAILY_AUDIT_ROSTER' then 'NAME:lab daily audit roster'
    when 'FACILITY_WEEKLY_AUDIT_ROSTER' then 'NAME:qc weekly audit plan'
    when 'QA_QC_WEEKLY_AUDIT_ROSTER' then 'NAME:qa qc weekly audit roster'
    when 'REAGENT_BMR' then 'NAME:reagent preparation sheet'
    when 'HR_MEMORANDUM_30M' then 'NAME:employee memorandum'
    when 'HR_MEMORANDUM_INSYRA' then 'NAME:employee memorandum insyra'
  end;
$$;

create or replace function public.qms_seed_department_files(p_department_id uuid, p_year text)
returns void language plpgsql set search_path = public as $$
declare
  v_prefix text := public.qms_department_file_prefix(p_department_id);
  v_source text;
begin
  if v_prefix is null or p_year is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('qms_files:' || p_department_id::text, 0));
  if exists (
    select 1 from public.qms_files
     where department_id = p_department_id and financial_year = p_year and file_key is not null
  ) then return; end if;

  v_source := public.qms_file_source_year(p_department_id, p_year);
  if v_source is not null then
    insert into public.qms_files
      (department_id, file_number, file_name, file_type, financial_year, file_key, name_aliases)
    select p_department_id,
           case
             when f.file_number like 'INSYRA/%' then
               'INSYRA/' || p_year || substring(f.file_number from '^INSYRA/[0-9]{2}-[0-9]{2}(/.*)$')
             else
               '30M/' || p_year || '/' || v_prefix || '/' || substring(f.file_number from '/([0-9]+)$')
           end,
           f.file_name, f.file_type, p_year, f.file_key, f.name_aliases
      from public.qms_files f
     where f.department_id = p_department_id
       and f.financial_year = v_source
       and f.file_key is not null
     order by f.file_number;
  end if;
end;
$$;

insert into public.qms_files
  (department_id, file_number, file_name, file_type, financial_year, file_key, name_aliases)
select d.id,
       'INSYRA/' || y.financial_year || '/HR/012',
       'Employee Memorandum – Insyra',
       'DOCUMENT',
       y.financial_year,
       'NAME:employee memorandum insyra',
       array['employee memorandum insyra', 'employee memoranda insyra']::text[]
  from public.qms_departments d
  cross join (
    select distinct f.financial_year
      from public.qms_files f
      join public.qms_departments hr on hr.id = f.department_id
     where hr.code = 'HR'
       and f.financial_year is not null
    union
    select '26-27'
  ) y
 where d.code = 'HR'
   and not exists (
     select 1
       from public.qms_files existing
      where existing.department_id = d.id
        and existing.financial_year = y.financial_year
        and existing.file_key = 'NAME:employee memorandum insyra'
   );

alter function public.qms_form_file_key(text) owner to hr_app;
alter function public.qms_seed_department_files(uuid, text) owner to hr_app;

commit;

notify pgrst, 'reload schema';
