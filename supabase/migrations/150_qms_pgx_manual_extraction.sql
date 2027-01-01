-- PGx Manual Extraction form for Testing and Reporting, with owner-only drafts.
begin;

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'qms_form_file_key'
       and pg_get_functiondef(p.oid) like '%PGX_MANUAL_EXTRACTION%'
  ) then
    raise exception 'Migration 150 has already been applied.';
  end if;
end;
$$;

do $$
declare
  v_department uuid;
  v_year text;
begin
  select id into v_department from public.qms_departments where code = 'TESTING';
  if v_department is null then
    raise exception 'Testing and Reporting department is not configured.';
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
         and file_key = 'NAME:pgx manual extraction'
    ) then
      insert into public.qms_files
        (department_id, file_number, file_name, file_type, financial_year, file_key)
      values (
        v_department,
        public.qms_next_file_number(v_department, v_year),
        'PGx Manual Extraction Form',
        'FORM',
        v_year,
        'NAME:pgx manual extraction'
      );
    end if;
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

create table if not exists public.qms_pgx_manual_extraction_records (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  created_by uuid not null references public.employees (id) on delete restrict,
  created_by_name text not null,
  created_by_designation text not null default '',
  financial_year text not null,
  sequence_no integer not null check (sequence_no >= 1),
  file_number text not null,
  document_id text not null unique,
  version text not null,
  status text not null default 'draft' check (status in ('draft', 'completed')),
  payload jsonb not null default '{}'::jsonb,
  gel_object_id uuid references public.qms_storage_objects (id) on delete restrict,
  gel_object_key text,
  gel_file_name text,
  gel_content_type text,
  gel_storage_sa_email text,
  form_issue_id uuid unique references public.qms_form_issues (id) on delete restrict,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint qms_pgx_manual_extraction_records_sequence_unique unique (financial_year, sequence_no),
  constraint qms_pgx_manual_extraction_records_gel_check check (
    (
      gel_object_id is null
      and gel_object_key is null
      and gel_file_name is null
      and gel_content_type is null
      and gel_storage_sa_email is null
    )
    or
    (
      gel_object_id is not null
      and gel_object_key is not null
      and gel_file_name is not null
      and gel_content_type is not null
      and gel_storage_sa_email is not null
    )
  ),
  constraint qms_pgx_manual_extraction_records_completion_check check (
    (status = 'draft' and form_issue_id is null and completed_at is null)
    or
    (status = 'completed' and form_issue_id is not null and completed_at is not null)
  )
);

create index if not exists qms_pgx_manual_extraction_records_owner_idx
  on public.qms_pgx_manual_extraction_records (created_by, started_at desc);

alter table public.qms_pgx_manual_extraction_records enable row level security;
drop policy if exists qms_pgx_manual_extraction_records_deny_all on public.qms_pgx_manual_extraction_records;
create policy qms_pgx_manual_extraction_records_deny_all on public.qms_pgx_manual_extraction_records
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on public.qms_pgx_manual_extraction_records to hr_app;
alter table public.qms_pgx_manual_extraction_records owner to hr_app;
alter function public.qms_form_file_key(text) owner to hr_app;

commit;

notify pgrst, 'reload schema';
