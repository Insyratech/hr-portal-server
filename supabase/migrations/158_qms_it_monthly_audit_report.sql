-- Add the monthly IT & Automation audit report to the existing IT audit reports file.
-- Daily and weekly reports already use 30M/<year>/M/IT/008.
-- The monthly report uses the same File ID. Document IDs use the MONTHLY segment.
-- Leave this migration unapplied until the File ID mapping is reviewed.

begin;

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'qms_form_file_key'
       and pg_get_functiondef(p.oid) like '%IT_MONTHLY_AUDIT_REPORT%'
  ) then
    raise exception 'Migration 158 has already been applied.';
  end if;
end;
$$;

create or replace function public.qms_form_file_key(p_template_code text)
returns text language sql immutable set search_path = public as $$
  select case p_template_code
    when 'IT_DAILY_AUDIT_ROSTER' then 'TYPE:REPORT'
    when 'IT_WEEKLY_AUDIT_REPORT' then 'TYPE:REPORT'
    when 'IT_MONTHLY_AUDIT_REPORT' then 'TYPE:REPORT'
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
