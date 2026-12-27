-- Issued QMS working forms (IT audit roster and weekly report first).
-- Each download allocates the next Document ID and writes the master-register row.

create table if not exists public.qms_form_counters (
  template_code text not null,
  financial_year text not null,
  next_sequence integer not null check (next_sequence >= 1),
  updated_at timestamptz not null default now(),
  primary key (template_code, financial_year)
);

create table if not exists public.qms_form_issues (
  id uuid primary key default gen_random_uuid(),
  template_code text not null,
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  financial_year text not null,
  sequence_no integer not null check (sequence_no >= 1),
  file_number text not null,
  document_id text not null,
  document_title text not null,
  department_label text not null,
  document_type text not null,
  version text not null,
  control_status text not null default 'Issued'
    check (control_status in ('Issued', 'Under Review', 'Effective', 'Rejected')),
  responsible_employee_id uuid references public.employees (id) on delete set null,
  responsible_name text not null,
  downloaded_by_employee_id uuid references public.employees (id) on delete set null,
  downloaded_by_name text not null,
  downloaded_at timestamptz not null default now(),
  form_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_form_issues_document_id_unique unique (document_id),
  constraint qms_form_issues_sequence_unique unique (template_code, financial_year, sequence_no)
);

create index if not exists qms_form_issues_department_idx
  on public.qms_form_issues (department_id, downloaded_at desc);

create index if not exists qms_form_issues_template_idx
  on public.qms_form_issues (template_code, downloaded_at desc);

drop trigger if exists qms_form_issues_set_updated_at on public.qms_form_issues;
create trigger qms_form_issues_set_updated_at
  before update on public.qms_form_issues
  for each row execute procedure public.set_updated_at();

alter table public.qms_form_counters enable row level security;
alter table public.qms_form_issues enable row level security;

drop policy if exists qms_form_counters_deny_all on public.qms_form_counters;
create policy qms_form_counters_deny_all on public.qms_form_counters
  for all to authenticated
  using (false)
  with check (false);

drop policy if exists qms_form_issues_deny_all on public.qms_form_issues;
create policy qms_form_issues_deny_all on public.qms_form_issues
  for all to authenticated
  using (false)
  with check (false);

-- Screenshots of the manual register already use DAILY/003 and WEEKLY/003.
-- The next issued numbers for FY 26-27 therefore start at 004.
insert into public.qms_form_counters (template_code, financial_year, next_sequence)
values
  ('IT_DAILY_AUDIT_ROSTER', '26-27', 4),
  ('IT_WEEKLY_AUDIT_REPORT', '26-27', 4)
on conflict (template_code, financial_year) do nothing;

grant select, insert, update, delete on public.qms_form_counters to hr_app;
grant select, insert, update, delete on public.qms_form_issues to hr_app;
alter table public.qms_form_counters owner to hr_app;
alter table public.qms_form_issues owner to hr_app;

notify pgrst, 'reload schema';
