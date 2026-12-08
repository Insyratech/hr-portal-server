-- =============================================================================
-- QMS bootstrap: run THIS ONE script in Supabase SQL Editor (production).
-- Order: Phase A/B foundation (110) → documents (111) → storage (112) → workflow (113).
-- Idempotent — safe if some pieces already exist. Do NOT run 114 separately after this;
-- the corrected submissions constraint is already included in 113 below.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 110 — Phase A: permissions, departments, types, storage identities, grants
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description) values
  ('qms.view', 'View QMS documents in authorised departments'),
  ('qms.submit', 'Submit new documents or revisions (department incharge)'),
  ('qms.review', 'Review QMS submissions (high-authority)'),
  ('qms.publish', 'Publish approved QMS revisions (high-authority)'),
  ('qms.archive', 'Archive or obsolete QMS documents (high-authority)'),
  ('qms.assignments.manage', 'Manage QMS department incharge and high-authority grants'),
  ('qms.audit.view', 'View QMS application audit trail')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.code = 'SUPER_ADMIN'
  and p.code = 'qms.assignments.manage'
on conflict do nothing;

create table if not exists public.qms_departments (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  gcs_folder_prefix text not null,
  storage_sa_email text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_departments_code_unique unique (code),
  constraint qms_departments_prefix_unique unique (gcs_folder_prefix)
);

create index if not exists qms_departments_active_sort_idx
  on public.qms_departments (is_active, sort_order, name);

drop trigger if exists qms_departments_set_updated_at on public.qms_departments;
create trigger qms_departments_set_updated_at
  before update on public.qms_departments
  for each row execute procedure public.set_updated_at();

alter table public.qms_departments enable row level security;
drop policy if exists qms_departments_select on public.qms_departments;
create policy qms_departments_select on public.qms_departments
  for select to authenticated
  using (true);
drop policy if exists qms_departments_write on public.qms_departments;
create policy qms_departments_write on public.qms_departments
  for all to authenticated
  using (public.authorize('qms.assignments.manage'))
  with check (public.authorize('qms.assignments.manage'));

insert into public.qms_departments (code, name, gcs_folder_prefix, storage_sa_email, sort_order)
values
  ('MANAGEMENT', 'Management', 'management', 'qms-management-storage@mg-qms-517007.iam.gserviceaccount.com', 10),
  ('QA', 'Quality Assurance (QA)', 'quality-assurance', 'qms-qa-storage@mg-qms-517007.iam.gserviceaccount.com', 20),
  ('HR', 'Human Resources (HR)', 'human-resources', 'qms-hr-storage@mg-qms-517007.iam.gserviceaccount.com', 30),
  ('FACILITIES', 'Facilities and Laboratory Safety', 'facilities-&-laboratory-safety', 'qms-facilities-storage@mg-qms-517007.iam.gserviceaccount.com', 40),
  ('EQUIPMENT_TECHNICAL', 'Equipment and Technical Documentation', 'equipment-&-technical', 'qms-equipment-technical@mg-qms-517007.iam.gserviceaccount.com', 50),
  ('QC_STORES', 'Reagent and Consumable Management (QC/Stores)', 'reagent-and-consumables-stores', 'qms-qc-stores-storage@mg-qms-517007.iam.gserviceaccount.com', 60),
  ('SAMPLE_MANAGEMENT', 'Sample Management', 'sample-management', 'qms-sample-storage@mg-qms-517007.iam.gserviceaccount.com', 70),
  ('RD', 'R&D and Molecular Diagnostics', 'r&d-molecular-diagnostic', 'qms-rd-storage@mg-qms-517007.iam.gserviceaccount.com', 80),
  ('QC', 'Quality Control (QC)', 'quality-control', 'qms-qc-storage@mg-qms-517007.iam.gserviceaccount.com', 90),
  ('TESTING', 'Testing and Reporting', 'testing-reporting', 'qms-testing-storage@mg-qms-517007.iam.gserviceaccount.com', 100),
  ('IT_LIS', 'IT and Laboratory Information System (IT/LIS)', 'it-lis', 'qms-it-lis-storage@mg-qms-517007.iam.gserviceaccount.com', 110)
on conflict (code) do update set
  name = excluded.name,
  gcs_folder_prefix = excluded.gcs_folder_prefix,
  storage_sa_email = excluded.storage_sa_email,
  sort_order = excluded.sort_order,
  is_active = true,
  updated_at = now();

create table if not exists public.qms_document_types (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_document_types_code_unique unique (code)
);

create index if not exists qms_document_types_active_sort_idx
  on public.qms_document_types (is_active, sort_order, name);

drop trigger if exists qms_document_types_set_updated_at on public.qms_document_types;
create trigger qms_document_types_set_updated_at
  before update on public.qms_document_types
  for each row execute procedure public.set_updated_at();

alter table public.qms_document_types enable row level security;
drop policy if exists qms_document_types_select on public.qms_document_types;
create policy qms_document_types_select on public.qms_document_types
  for select to authenticated
  using (true);
drop policy if exists qms_document_types_write on public.qms_document_types;
create policy qms_document_types_write on public.qms_document_types
  for all to authenticated
  using (public.authorize('qms.assignments.manage'))
  with check (public.authorize('qms.assignments.manage'));

insert into public.qms_document_types (code, name, sort_order)
values
  ('SOP', 'SOP', 10),
  ('POLICY', 'Policy', 20),
  ('MANUAL', 'Manual', 30),
  ('REGISTER', 'Register', 40),
  ('FORM', 'Form', 50),
  ('PLAN', 'Plan', 60),
  ('RECORDS', 'Records', 70),
  ('REPORT', 'Report', 80),
  ('TEMPLATE', 'Template', 90),
  ('DOCUMENT', 'Document', 100)
on conflict (code) do update set
  name = excluded.name,
  sort_order = excluded.sort_order,
  is_active = true,
  updated_at = now();

create table if not exists public.qms_storage_identities (
  id uuid primary key default gen_random_uuid(),
  identity_kind text not null
    check (identity_kind in ('department', 'admin', 'runtime')),
  department_id uuid references public.qms_departments (id) on delete cascade,
  service_account_email text not null,
  display_name text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_storage_identities_email_unique unique (service_account_email),
  constraint qms_storage_identities_kind_shape check (
    (identity_kind = 'department' and department_id is not null)
    or (identity_kind in ('admin', 'runtime') and department_id is null)
  )
);

create unique index if not exists qms_storage_identities_department_uidx
  on public.qms_storage_identities (department_id)
  where identity_kind = 'department' and department_id is not null;

create unique index if not exists qms_storage_identities_kind_singleton_uidx
  on public.qms_storage_identities (identity_kind)
  where identity_kind in ('admin', 'runtime');

drop trigger if exists qms_storage_identities_set_updated_at on public.qms_storage_identities;
create trigger qms_storage_identities_set_updated_at
  before update on public.qms_storage_identities
  for each row execute procedure public.set_updated_at();

alter table public.qms_storage_identities enable row level security;
drop policy if exists qms_storage_identities_select on public.qms_storage_identities;
create policy qms_storage_identities_select on public.qms_storage_identities
  for select to authenticated
  using (public.authorize('qms.assignments.manage'));
drop policy if exists qms_storage_identities_write on public.qms_storage_identities;
create policy qms_storage_identities_write on public.qms_storage_identities
  for all to authenticated
  using (public.authorize('qms.assignments.manage'))
  with check (public.authorize('qms.assignments.manage'));

insert into public.qms_storage_identities (
  identity_kind, department_id, service_account_email, display_name
)
select
  'department',
  d.id,
  d.storage_sa_email,
  d.name || ' storage'
from public.qms_departments d
on conflict (service_account_email) do update set
  identity_kind = excluded.identity_kind,
  department_id = excluded.department_id,
  display_name = excluded.display_name,
  is_active = true,
  updated_at = now();

insert into public.qms_storage_identities (
  identity_kind, department_id, service_account_email, display_name
)
values
  (
    'admin',
    null,
    'qms-admin-storage@mg-qms-517007.iam.gserviceaccount.com',
    'QMS admin storage'
  ),
  (
    'runtime',
    null,
    'qms-backend-runtime@mg-qms-517007.iam.gserviceaccount.com',
    'QMS backend runtime'
  )
on conflict (service_account_email) do update set
  identity_kind = excluded.identity_kind,
  department_id = excluded.department_id,
  display_name = excluded.display_name,
  is_active = true,
  updated_at = now();

create table if not exists public.qms_user_department_roles (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  access_level text not null
    check (access_level in ('DEPARTMENT_INCHARGE', 'HIGH_AUTHORITY')),
  department_id uuid references public.qms_departments (id) on delete cascade,
  is_active boolean not null default true,
  notes text not null default '',
  assigned_by uuid references public.employees (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_udr_access_level_shape check (
    (access_level = 'HIGH_AUTHORITY' and department_id is null)
    or (access_level = 'DEPARTMENT_INCHARGE' and department_id is not null)
  )
);

create unique index if not exists qms_udr_high_authority_uidx
  on public.qms_user_department_roles (employee_id)
  where access_level = 'HIGH_AUTHORITY';

create unique index if not exists qms_udr_incharge_uidx
  on public.qms_user_department_roles (employee_id, department_id)
  where access_level = 'DEPARTMENT_INCHARGE' and department_id is not null;

create index if not exists qms_udr_employee_active_idx
  on public.qms_user_department_roles (employee_id, is_active);

create index if not exists qms_udr_department_active_idx
  on public.qms_user_department_roles (department_id, is_active)
  where department_id is not null;

drop trigger if exists qms_udr_set_updated_at on public.qms_user_department_roles;
create trigger qms_udr_set_updated_at
  before update on public.qms_user_department_roles
  for each row execute procedure public.set_updated_at();

alter table public.qms_user_department_roles enable row level security;
drop policy if exists qms_udr_manage on public.qms_user_department_roles;
create policy qms_udr_manage on public.qms_user_department_roles
  for all to authenticated
  using (public.authorize('qms.assignments.manage'))
  with check (public.authorize('qms.assignments.manage'));
drop policy if exists qms_udr_self_select on public.qms_user_department_roles;
create policy qms_udr_self_select on public.qms_user_department_roles
  for select to authenticated
  using (
    employee_id = (
      select e.id
      from public.employees e
      where e.user_id = auth.uid()
      limit 1
    )
  );

-- ---------------------------------------------------------------------------
-- 111 — Phase B: document register
-- ---------------------------------------------------------------------------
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
drop policy if exists qms_documents_deny_all on public.qms_documents;
create policy qms_documents_deny_all on public.qms_documents
  for all to authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------
-- 112 — Phase C: storage objects
-- ---------------------------------------------------------------------------
create table if not exists public.qms_storage_objects (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  object_key text not null,
  original_file_name text not null default '',
  content_type text not null,
  expected_size_bytes bigint not null
    check (expected_size_bytes > 0),
  size_bytes bigint,
  sha256 text,
  generation text,
  status text not null default 'PENDING_UPLOAD'
    check (status in ('PENDING_UPLOAD', 'UPLOADED', 'FAILED')),
  storage_sa_email text not null,
  uploaded_by uuid not null references public.employees (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  uploaded_at timestamptz,
  constraint qms_storage_objects_key_unique unique (object_key)
);

create index if not exists qms_storage_objects_department_idx
  on public.qms_storage_objects (department_id, status, created_at desc);

create index if not exists qms_storage_objects_uploader_idx
  on public.qms_storage_objects (uploaded_by, created_at desc);

drop trigger if exists qms_storage_objects_set_updated_at on public.qms_storage_objects;
create trigger qms_storage_objects_set_updated_at
  before update on public.qms_storage_objects
  for each row execute procedure public.set_updated_at();

alter table public.qms_storage_objects enable row level security;
drop policy if exists qms_storage_objects_deny_all on public.qms_storage_objects;
create policy qms_storage_objects_deny_all on public.qms_storage_objects
  for all to authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------
-- 113 — Phase D: submissions, versions, approvals
-- ---------------------------------------------------------------------------
alter table public.qms_documents
  add column if not exists current_version_id uuid;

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

create unique index if not exists qms_document_versions_one_effective_uidx
  on public.qms_document_versions (document_id)
  where version_status = 'EFFECTIVE';

alter table public.qms_document_versions enable row level security;
drop policy if exists qms_document_versions_deny_all on public.qms_document_versions;
create policy qms_document_versions_deny_all on public.qms_document_versions
  for all to authenticated
  using (false)
  with check (false);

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

-- Ensure constraint shape is correct even if an older 113 partial-create somehow existed.
alter table public.qms_submissions
  drop constraint if exists qms_submissions_kind_shape;

alter table public.qms_submissions
  add constraint qms_submissions_kind_shape check (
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
  );

notify pgrst, 'reload schema';
