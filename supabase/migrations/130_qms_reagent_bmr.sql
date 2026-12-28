-- Two-phase Batch Manufacturing Record for Reagent and Consumable Management.
begin;

do $$
declare
  v_department uuid;
  v_year text;
begin
  select id into v_department from public.qms_departments where code = 'QC_STORES';
  if v_department is null then
    raise exception 'Reagent and Consumable Management (QC/Stores) department is not configured.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('qms_files:' || v_department::text, 0));
  v_year := public.qms_financial_year(now());
  perform public.qms_seed_department_files(v_department, v_year);

  if not exists (
    select 1 from public.qms_files
     where department_id = v_department
       and financial_year = v_year
       and file_key = 'NAME:reagent preparation sheet'
  ) then
    raise exception 'Reagent Preparation Sheet file is not configured for financial year %.', v_year;
  end if;

  update public.qms_files
     set name_aliases = array_append(coalesce(name_aliases, array[]::text[]),
                                     public.qms_normalize_file_name('Batch Manufacturing Record (BMR) for Reagents'))
   where department_id = v_department
     and file_key = 'NAME:reagent preparation sheet'
     and not (public.qms_normalize_file_name('Batch Manufacturing Record (BMR) for Reagents')
              = any(coalesce(name_aliases, array[]::text[])));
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
  end;
$$;

create table if not exists public.qms_bmr_records (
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
  status text not null default 'processing' check (status in ('processing', 'completed')),
  initial_data jsonb not null,
  qc_data jsonb,
  form_issue_id uuid unique references public.qms_form_issues (id) on delete restrict,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint qms_bmr_records_sequence_unique unique (financial_year, sequence_no),
  constraint qms_bmr_records_completion_check check (
    (status = 'processing' and qc_data is null and form_issue_id is null and completed_at is null)
    or
    (status = 'completed' and qc_data is not null and form_issue_id is not null and completed_at is not null)
  )
);

create index if not exists qms_bmr_records_owner_idx
  on public.qms_bmr_records (created_by, started_at desc);

alter table public.qms_bmr_records enable row level security;
drop policy if exists qms_bmr_records_deny_all on public.qms_bmr_records;
create policy qms_bmr_records_deny_all on public.qms_bmr_records
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update on public.qms_bmr_records to hr_app;
alter table public.qms_bmr_records owner to hr_app;
alter function public.qms_form_file_key(text) owner to hr_app;

commit;

notify pgrst, 'reload schema';
