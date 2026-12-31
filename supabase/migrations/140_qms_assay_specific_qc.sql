-- Assay Specific QC worksheet for Testing and Reporting, with owner-only drafts
-- and laboratory instruments stored in inventory.
begin;

do $$
begin
  if exists (
    select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'qms_form_file_key'
       and pg_get_functiondef(p.oid) like '%ASSAY_SPECIFIC_QC%'
  ) then
    raise exception 'Migration 140 has already been applied.';
  end if;
end;
$$;

create table if not exists public.inventory_instruments (
  id uuid primary key default gen_random_uuid(),
  description text not null,
  make text not null default '',
  id_no text not null,
  calibration_due date,
  status text not null default 'active' check (status in ('active', 'inactive')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_instruments_id_no_unique unique (id_no)
);

create index if not exists inventory_instruments_status_idx
  on public.inventory_instruments (status, description);

insert into public.inventory_instruments (description, make, id_no)
values
  ('Thermocycler', 'Rocgene', '30MG/PCR/WB5/EQP/13/RGPCR'),
  ('Mini Spin', 'Neuation', '30MG/PCR/WB8/EQP/20/SS'),
  ('Microwave oven', 'Croma', '30MG/GPR/WB16/EQP/72/MW'),
  ('Power supply', 'Enduro Power supplies', '30MG/GER/WB19/EQP/80/VM(L)'),
  ('UV Transilluminator', 'Igene Labserve', '30MG/GER/WB21/EQP/86/UV-T'),
  ('Weighing balance', 'Aczel', '30MG/RR/WB1/EQP2/WB'),
  ('q-PCR', 'QIAGEN', '30MG/qPCR/WB12/EQP/51/qPCR'),
  ('Computer System/ Monitor', 'Acer', '30MG/qPCR/WB12/EQP/52/CS'),
  ('Mini Spin', 'Neuation', '30MG/qPCR/WB14/EQP/59/MS'),
  ('Automated DNA Extractor', 'Himedia', '30MG/ER/WB10/EQP/44/ADNA'),
  ('pH meter', 'Metler Toledo', '30MG/RR/WB2/EQP/4/pHM'),
  ('Vortex', 'BR. Biochem Life Science Pvt Ltd', '30MG/ER/WB11/EQP/47/VTX'),
  ('PCR instrument', '', '30MG/PR/WB9/6/EQP/3696WPCR')
on conflict (id_no) do nothing;

alter table public.inventory_instruments enable row level security;
drop policy if exists inventory_instruments_deny_all on public.inventory_instruments;
create policy inventory_instruments_deny_all on public.inventory_instruments
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update on public.inventory_instruments to hr_app;
alter table public.inventory_instruments owner to hr_app;
grant select on public.inventory_lots to hr_app;
grant select on public.inventory_catalog_items to hr_app;
grant select on public.inventory_categories to hr_app;
grant select on public.inventory_plastic_stock to hr_app;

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
         and file_key = 'NAME:assay specific qc worksheet'
    ) then
      insert into public.qms_files
        (department_id, file_number, file_name, file_type, financial_year, file_key)
      values (
        v_department,
        public.qms_next_file_number(v_department, v_year),
        'Assay Specific QC worksheet',
        'FORM',
        v_year,
        'NAME:assay specific qc worksheet'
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
    when 'HR_MEMORANDUM_30M' then 'NAME:employee memorandum'
    when 'HR_MEMORANDUM_INSYRA' then 'NAME:employee memorandum insyra'
    when 'EMPLOYEE_LEAVE_POLICY' then 'NAME:employee leave policy'
    when 'SALARY_POLICY' then 'NAME:salary policy'
    when 'FINANCE_POLICY' then 'NAME:finance policy'
    when 'PURCHASE_POLICY' then 'NAME:purchase policy'
  end;
$$;

create table if not exists public.qms_assay_qc_records (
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
  completed_phase integer not null default 0 check (completed_phase between 0 and 4),
  phase1 jsonb not null default '{}'::jsonb,
  phase2 jsonb not null default '{}'::jsonb,
  phase3 jsonb not null default '{}'::jsonb,
  form_issue_id uuid unique references public.qms_form_issues (id) on delete restrict,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint qms_assay_qc_records_sequence_unique unique (financial_year, sequence_no),
  constraint qms_assay_qc_records_completion_check check (
    (status = 'draft' and form_issue_id is null and completed_at is null)
    or
    (status = 'completed' and completed_phase = 4 and form_issue_id is not null and completed_at is not null)
  )
);

create index if not exists qms_assay_qc_records_owner_idx
  on public.qms_assay_qc_records (created_by, started_at desc);

create table if not exists public.qms_assay_qc_images (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.qms_assay_qc_records (id) on delete cascade,
  storage_object_id uuid not null unique references public.qms_storage_objects (id) on delete restrict,
  object_key text not null,
  file_name text not null,
  content_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  sort_order integer not null check (sort_order >= 1),
  created_at timestamptz not null default now(),
  constraint qms_assay_qc_images_order_unique unique (record_id, sort_order)
);

create index if not exists qms_assay_qc_images_record_idx
  on public.qms_assay_qc_images (record_id, sort_order);

alter table public.qms_assay_qc_records enable row level security;
drop policy if exists qms_assay_qc_records_deny_all on public.qms_assay_qc_records;
create policy qms_assay_qc_records_deny_all on public.qms_assay_qc_records
  for all to authenticated
  using (false)
  with check (false);

alter table public.qms_assay_qc_images enable row level security;
drop policy if exists qms_assay_qc_images_deny_all on public.qms_assay_qc_images;
create policy qms_assay_qc_images_deny_all on public.qms_assay_qc_images
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on public.qms_assay_qc_records to hr_app;
grant select, insert, update, delete on public.qms_assay_qc_images to hr_app;
alter table public.qms_assay_qc_records owner to hr_app;
alter table public.qms_assay_qc_images owner to hr_app;
alter function public.qms_form_file_key(text) owner to hr_app;

commit;

notify pgrst, 'reload schema';
