-- QMS Phase 0 / Phase A: departments, document types, storage identities,
-- portal access grants (department incharge + high-authority), permissions.
-- Additive only. Access is assignment-based (not a new managerial hat).

-- ---------------------------------------------------------------------------
-- Permissions (seed all Phase B codes; grant assignments.manage to SUPER_ADMIN)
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

-- ---------------------------------------------------------------------------
-- Departments (GCS managed-folder prefixes match the live bucket)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Document types (from ISO checklist categories)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Storage identities (department SAs + admin + runtime)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Portal access grants (special access — not ERP managerial hats)
-- ---------------------------------------------------------------------------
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

notify pgrst, 'reload schema';
