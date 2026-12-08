-- QMS Phase D: controlled workflow — submissions, versions, approvals.
-- Extends qms_documents; reuses audit_logs. Storage remains Phase C objects.

-- ---------------------------------------------------------------------------
-- Document register: pointer to current effective version
-- ---------------------------------------------------------------------------
alter table public.qms_documents
  add column if not exists current_version_id uuid;

-- ---------------------------------------------------------------------------
-- Submissions (new document or revision proposal)
-- ---------------------------------------------------------------------------
create table if not exists public.qms_submissions (
  id uuid primary key default gen_random_uuid(),
  submission_kind text not null
    check (submission_kind in ('NEW_DOCUMENT', 'REVISION')),
  status text not null default 'DRAFT'
    check (status in (
      'DRAFT',
      'SUBMITTED',
      'UNDER_REVIEW',
      'CHANGES_REQUESTED',
      'REJECTED',
      'APPROVED',
      'WITHDRAWN'
    )),
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  document_id uuid references public.qms_documents (id) on delete restrict,
  document_type_id uuid references public.qms_document_types (id) on delete restrict,
  proposed_document_code text,
  proposed_document_name text,
  change_reason text not null default '',
  storage_object_id uuid references public.qms_storage_objects (id) on delete set null,
  submitted_by uuid not null references public.employees (id) on delete restrict,
  submitted_at timestamptz,
  resulting_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- NEW_DOCUMENT may gain document_id on approve; REVISION always has document_id.
  constraint qms_submissions_kind_shape check (
    (
      submission_kind = 'NEW_DOCUMENT'
      and document_type_id is not null
      and proposed_document_code is not null
      and proposed_document_name is not null
    )
    or (
      submission_kind = 'REVISION'
      and document_id is not null
      and length(trim(change_reason)) > 0
    )
  )
);

create index if not exists qms_submissions_department_status_idx
  on public.qms_submissions (department_id, status, created_at desc);

create index if not exists qms_submissions_document_idx
  on public.qms_submissions (document_id, created_at desc)
  where document_id is not null;

create index if not exists qms_submissions_submitter_idx
  on public.qms_submissions (submitted_by, created_at desc);

-- At most one open workflow per existing document.
create unique index if not exists qms_submissions_open_revision_uidx
  on public.qms_submissions (document_id)
  where document_id is not null
    and status in ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED');

drop trigger if exists qms_submissions_set_updated_at on public.qms_submissions;
create trigger qms_submissions_set_updated_at
  before update on public.qms_submissions
  for each row execute procedure public.set_updated_at();

alter table public.qms_submissions enable row level security;
drop policy if exists qms_submissions_deny_all on public.qms_submissions;
create policy qms_submissions_deny_all on public.qms_submissions
  for all to authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------
-- Official immutable revisions
-- ---------------------------------------------------------------------------
create table if not exists public.qms_document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.qms_documents (id) on delete restrict,
  revision_number integer not null check (revision_number >= 0),
  version_status text not null
    check (version_status in ('APPROVED', 'EFFECTIVE', 'SUPERSEDED', 'OBSOLETE', 'ARCHIVED')),
  storage_object_id uuid not null references public.qms_storage_objects (id) on delete restrict,
  object_key text not null,
  generation text,
  sha256 text,
  original_file_name text not null default '',
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  change_reason text not null default '',
  supersedes_version_id uuid references public.qms_document_versions (id) on delete set null,
  source_submission_id uuid references public.qms_submissions (id) on delete set null,
  approved_by uuid not null references public.employees (id) on delete restrict,
  approved_at timestamptz not null default now(),
  effective_at timestamptz,
  created_at timestamptz not null default now(),
  constraint qms_document_versions_doc_rev_unique unique (document_id, revision_number),
  constraint qms_document_versions_object_key_unique unique (object_key)
);

create index if not exists qms_document_versions_document_idx
  on public.qms_document_versions (document_id, revision_number desc);

create index if not exists qms_document_versions_status_idx
  on public.qms_document_versions (document_id, version_status);

-- One effective revision per document.
create unique index if not exists qms_document_versions_one_effective_uidx
  on public.qms_document_versions (document_id)
  where version_status = 'EFFECTIVE';

alter table public.qms_document_versions enable row level security;
drop policy if exists qms_document_versions_deny_all on public.qms_document_versions;
create policy qms_document_versions_deny_all on public.qms_document_versions
  for all to authenticated
  using (false)
  with check (false);

-- Deferred FKs now that versions exist.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'qms_documents_current_version_fkey'
  ) then
    alter table public.qms_documents
      add constraint qms_documents_current_version_fkey
      foreign key (current_version_id) references public.qms_document_versions (id)
      on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'qms_submissions_resulting_version_fkey'
  ) then
    alter table public.qms_submissions
      add constraint qms_submissions_resulting_version_fkey
      foreign key (resulting_version_id) references public.qms_document_versions (id)
      on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Approval / review decisions (append-only)
-- ---------------------------------------------------------------------------
create table if not exists public.qms_approvals (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.qms_submissions (id) on delete cascade,
  decision text not null
    check (decision in ('REQUEST_CHANGES', 'REJECT', 'APPROVE', 'PUBLISH')),
  comment text not null default '',
  actor_employee_id uuid not null references public.employees (id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists qms_approvals_submission_idx
  on public.qms_approvals (submission_id, created_at desc);

alter table public.qms_approvals enable row level security;
drop policy if exists qms_approvals_deny_all on public.qms_approvals;
create policy qms_approvals_deny_all on public.qms_approvals
  for all to authenticated
  using (false)
  with check (false);

notify pgrst, 'reload schema';
