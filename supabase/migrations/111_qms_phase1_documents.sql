-- QMS Phase B: document register (metadata only — no files/versions yet).
-- Portal list/search + cross-department denial. Workflow tables arrive in Phase D.

create table if not exists public.qms_documents (
  id uuid primary key default gen_random_uuid(),
  document_code text not null,
  document_name text not null,
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  document_type_id uuid not null references public.qms_document_types (id) on delete restrict,
  owner_employee_id uuid references public.employees (id) on delete set null,
  lifecycle_status text not null default 'REGISTERED'
    check (lifecycle_status in ('REGISTERED', 'EFFECTIVE', 'OBSOLETE', 'ARCHIVED')),
  confidentiality_level text not null default 'INTERNAL'
    check (confidentiality_level in ('PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_documents_code_unique unique (document_code)
);

create index if not exists qms_documents_department_idx
  on public.qms_documents (department_id, document_name);

create index if not exists qms_documents_type_idx
  on public.qms_documents (document_type_id, document_name);

create index if not exists qms_documents_status_idx
  on public.qms_documents (lifecycle_status, document_code);

create index if not exists qms_documents_search_idx
  on public.qms_documents (lower(document_code), lower(document_name));

drop trigger if exists qms_documents_set_updated_at on public.qms_documents;
create trigger qms_documents_set_updated_at
  before update on public.qms_documents
  for each row execute procedure public.set_updated_at();

alter table public.qms_documents enable row level security;

-- Authenticated clients do not talk to this table directly; the API uses the
-- service role and enforces assignment-based department scope in application code.
drop policy if exists qms_documents_deny_all on public.qms_documents;
create policy qms_documents_deny_all on public.qms_documents
  for all to authenticated
  using (false)
  with check (false);

notify pgrst, 'reload schema';
