-- QMS Phase C: storage object registry for upload-url → PUT → complete → download-url.
-- Stub driver stores bytes in-process; this table is the durable ERP metadata.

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

notify pgrst, 'reload schema';
