-- Controlled policy documents for HR and Finance, with stable Document IDs per version.
begin;

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'qms_form_file_key'
       and pg_get_functiondef(p.oid) like '%EMPLOYEE_LEAVE_POLICY%'
  ) then
    raise exception 'Migration 139 has already been applied.';
  end if;
end;
$$;

alter table public.qms_form_issues
  drop constraint if exists qms_form_issues_document_id_unique;

create unique index if not exists qms_form_issues_form_document_id_unique
  on public.qms_form_issues (document_id)
  where document_type <> 'POLICY';

create index if not exists qms_form_issues_policy_document_idx
  on public.qms_form_issues (document_id, downloaded_at desc)
  where document_type = 'POLICY';

insert into public.qms_files
  (department_id, file_number, file_name, file_type, financial_year, file_key, name_aliases)
select d.id,
       '30M/' || y.financial_year || '/M/HR/' || s.series,
       s.file_name,
       'POLICY',
       y.financial_year,
       s.file_key,
       '{}'::text[]
  from public.qms_departments d
  cross join (
    select distinct f.financial_year
      from public.qms_files f
      join public.qms_departments hr on hr.id = f.department_id
     where hr.code = 'HR'
       and f.financial_year is not null
    union
    select public.qms_financial_year(now())
  ) y
  cross join (
    values
      ('013', 'Employee Leave Policy', 'NAME:employee leave policy'),
      ('014', 'Salary Policy', 'NAME:salary policy')
  ) s(series, file_name, file_key)
 where d.code = 'HR'
   and not exists (
     select 1
       from public.qms_files existing
      where existing.department_id = d.id
        and existing.financial_year = y.financial_year
        and existing.file_key = s.file_key
   );

insert into public.qms_files
  (department_id, file_number, file_name, file_type, financial_year, file_key, name_aliases)
select d.id,
       '30M/' || y.financial_year || '/M/FIN/' || s.series,
       s.file_name,
       'POLICY',
       y.financial_year,
       s.file_key,
       '{}'::text[]
  from public.qms_departments d
  cross join (
    select public.qms_financial_year(now()) as financial_year
    union
    select distinct f.financial_year
      from public.qms_files f
      join public.qms_departments fin on fin.id = f.department_id
     where fin.code = 'FINANCE'
       and f.financial_year is not null
  ) y
  cross join (
    values
      ('001', 'Finance Policy', 'NAME:finance policy'),
      ('002', 'Purchase Policy', 'NAME:purchase policy')
  ) s(series, file_name, file_key)
 where d.code = 'FINANCE'
   and not exists (
     select 1
       from public.qms_files existing
      where existing.department_id = d.id
        and existing.financial_year = y.financial_year
        and existing.file_key = s.file_key
   );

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
    when 'EMPLOYEE_LEAVE_POLICY' then 'NAME:employee leave policy'
    when 'SALARY_POLICY' then 'NAME:salary policy'
    when 'FINANCE_POLICY' then 'NAME:finance policy'
    when 'PURCHASE_POLICY' then 'NAME:purchase policy'
  end;
$$;

alter function public.qms_form_file_key(text) owner to hr_app;

commit;

notify pgrst, 'reload schema';
