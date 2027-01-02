-- Add the same Batch Manufacturing Record to Testing and Reporting and to Production.
-- Each unit keeps its own File ID and Document ID. The existing QC/Stores BMR stays on
-- 30M/<year>/QAQC/REA/003.
-- Testing uses the next Testing and Reporting file number.
-- Production has no files yet, so its BMR is 30M/<year>/PROD/001.
-- Leave this migration unapplied until the File IDs are reviewed.

begin;

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'qms_form_file_key'
       and pg_get_functiondef(p.oid) like '%TESTING_BMR%'
  ) then
    raise exception 'Migration 155 has already been applied.';
  end if;
end;
$$;

alter table public.qms_bmr_records
  add column if not exists template_code text not null default 'REAGENT_BMR';

alter table public.qms_bmr_records
  alter column template_code drop default;

alter table public.qms_bmr_records
  drop constraint if exists qms_bmr_records_template_code_check;

alter table public.qms_bmr_records
  add constraint qms_bmr_records_template_code_check
  check (template_code in ('REAGENT_BMR', 'TESTING_BMR', 'PRODUCTION_BMR'));

alter table public.qms_bmr_records
  drop constraint if exists qms_bmr_records_sequence_unique;

alter table public.qms_bmr_records
  add constraint qms_bmr_records_sequence_unique
  unique (template_code, financial_year, sequence_no);

do $$
declare
  v_department uuid;
  v_year text;
  v_code text;
  v_file_key text;
  v_file_name text;
begin
  for v_code, v_file_key, v_file_name in
    select *
      from (values
        ('TESTING', 'NAME:testing batch manufacturing record', 'Batch Manufacturing Record (BMR) for Testing'),
        ('PRODUCTION', 'NAME:production batch manufacturing record', 'Batch Manufacturing Record (BMR) for Production')
      ) as targets(code, file_key, file_name)
  loop
    select id into v_department from public.qms_departments where code = v_code;
    if v_department is null then
      raise exception '% department is not configured.', v_code;
    end if;

    perform pg_advisory_xact_lock(hashtextextended('qms_files:' || v_department::text, 0));

    for v_year in
      select distinct financial_year
        from public.qms_files
       where department_id = v_department and financial_year is not null
      union
      select public.qms_financial_year(now())
      order by 1
    loop
      perform public.qms_seed_department_files(v_department, v_year);

      if not exists (
        select 1 from public.qms_files
         where department_id = v_department
           and financial_year = v_year
           and file_key = v_file_key
      ) then
        insert into public.qms_files
          (department_id, file_number, file_name, file_type, financial_year, file_key)
        values (
          v_department,
          public.qms_next_file_number(v_department, v_year),
          v_file_name,
          'FORM',
          v_year,
          v_file_key
        );
      end if;
    end loop;
  end loop;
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
    when 'TESTING_BMR' then 'NAME:testing batch manufacturing record'
    when 'PRODUCTION_BMR' then 'NAME:production batch manufacturing record'
    when 'ASSAY_SPECIFIC_QC' then 'NAME:assay specific qc worksheet'
    when 'EXPERIMENT_PLANNING_SHEET' then 'NAME:experiment planning sheet'
    when 'BATCH_COVER_LETTER' then 'NAME:cover letter for batch processed'
    when 'BATCH_ID_GENERATION' then 'NAME:batch id generation'
    when 'FILE_CLOSURE_CERTIFICATE' then 'NAME:file closure certificate'
    when 'TESTING_CONSUMABLES' then 'NAME:testing consumables'
    when 'PGX_AUTOMATED_EXTRACTION' then 'NAME:pgx automated extraction'
    when 'PGX_MANUAL_EXTRACTION' then 'NAME:pgx manual extraction'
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
