-- One register of uploaded documents, separated by department.
begin;

lock table public.qms_storage_objects, public.qms_submissions, public.qms_document_versions,
           public.qms_completed_audits, public.qms_documents, public.qms_form_issues,
           public.qms_files in share row exclusive mode;

create table if not exists public.qms_uploaded_documents (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  storage_object_id uuid not null unique references public.qms_storage_objects (id) on delete cascade,
  submission_id uuid references public.qms_submissions (id) on delete set null,
  registered_document_id uuid references public.qms_documents (id) on delete set null,
  qms_file_id uuid references public.qms_files (id) on delete set null,
  document_name text not null,
  document_code text,
  file_number text,
  document_type text,
  version text,
  status text not null,
  original_file_name text not null,
  content_type text not null,
  size_bytes bigint not null,
  uploaded_by uuid references public.employees (id) on delete set null,
  uploaded_by_name text not null,
  uploaded_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists qms_uploaded_documents_department_idx
  on public.qms_uploaded_documents (department_id, uploaded_at desc, id desc);

create or replace function public.qms_sync_uploaded_document(p_object_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  o public.qms_storage_objects%rowtype;
  s public.qms_submissions%rowtype;
  v public.qms_document_versions%rowtype;
  a public.qms_completed_audits%rowtype;
  d public.qms_documents%rowtype;
  i public.qms_form_issues%rowtype;
  u public.qms_uploaded_documents%rowtype;
  v_name text;
  v_code text;
  v_type text;
  v_version text;
  v_status text;
  v_file uuid;
  v_file_number text;
  v_uploader text;
  v_date timestamp;
  v_start integer;
  v_year text;
begin
  if p_object_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('qms_uploaded_documents:' || p_object_id::text, 0));

  select * into o from public.qms_storage_objects where id = p_object_id;
  if not found then return; end if;
  if o.status <> 'UPLOADED' then
    delete from public.qms_uploaded_documents where storage_object_id = o.id;
    return;
  end if;

  select * into u from public.qms_uploaded_documents where storage_object_id = o.id;
  select * into v from public.qms_document_versions
   where storage_object_id = o.id order by created_at desc, id desc limit 1;
  select * into s from public.qms_submissions
   where storage_object_id = o.id and department_id = o.department_id
   order by updated_at desc, id desc limit 1;
  if s.id is null and v.source_submission_id is not null then
    select * into s from public.qms_submissions
     where id = v.source_submission_id and department_id = o.department_id;
  end if;
  select * into a from public.qms_completed_audits
   where storage_object_id = o.id and department_id = o.department_id limit 1;

  -- Preserve metadata when a previously uploaded file is detached or replaced.
  if s.id is null and v.id is null and a.id is null and u.id is not null then
    return;
  end if;

  select * into d from public.qms_documents
   where id = coalesce(v.document_id, s.document_id) and department_id = o.department_id;
  v_code := coalesce(d.document_code, s.proposed_document_code, a.document_code);
  if d.id is null and v_code is not null then
    select * into d from public.qms_documents
     where department_id = o.department_id and upper(document_code) = upper(v_code)
     limit 1;
  end if;

  select * into i from public.qms_form_issues
   where department_id = o.department_id
     and (id = a.form_issue_id or upper(document_id) = upper(v_code))
   order by (id = a.form_issue_id) desc nulls last, downloaded_at desc
   limit 1;

  v_code := coalesce(d.document_code, v_code, i.document_id);
  v_name := coalesce(
    nullif(btrim(d.document_name), ''),
    nullif(btrim(s.proposed_document_name), ''),
    nullif(btrim(a.title), ''),
    nullif(btrim(i.document_title), ''),
    nullif(btrim(o.original_file_name), ''),
    'Uploaded document'
  );

  select upper(t.code) into v_type from public.qms_document_types t
   where t.id = coalesce(d.document_type_id, s.document_type_id);
  v_type := coalesce(
    v_type,
    upper(i.document_type),
    case when a.id is not null then 'REPORT' end
  );

  v_version := case
    when v.id is not null then
      'REV-' || lpad(v.revision_number::text, greatest(2, length(v.revision_number::text)), '0')
    else i.version
  end;

  v_status := case
    when v.id is not null then
      case v.version_status
        when 'EFFECTIVE' then 'Effective'
        when 'APPROVED' then 'Approved'
        when 'SUPERSEDED' then 'Superseded'
        when 'OBSOLETE' then 'Obsolete'
        when 'ARCHIVED' then 'Archived'
        else v.version_status
      end
    when s.id is not null then
      case s.status
        when 'APPROVED' then 'Approved'
        when 'REJECTED' then 'Rejected'
        when 'UNDER_REVIEW' then 'Under Review'
        when 'SUBMITTED' then 'Under Review'
        else 'Uploaded'
      end
    else 'Uploaded'
  end;

  v_file := coalesce(d.qms_file_id, i.qms_file_id);
  if v_file is null then
    select f.id into v_file from public.qms_files f
     where f.department_id = o.department_id
       and upper(f.file_number) in (
         upper(a.file_number),
         upper(v_code),
         substring(upper(v_code) from '^(30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]+)(?:/|$)')
       )
     order by (upper(f.file_number) = upper(a.file_number)) desc nulls last,
              (upper(f.file_number) = upper(v_code)) desc nulls last
     limit 1;
  end if;

  if v_file is null and v_type is not null then
    v_file := u.qms_file_id;
  end if;
  if v_file is null and v_type is not null then
    v_date := coalesce(o.uploaded_at, o.created_at) at time zone 'Asia/Kolkata';
    v_start := extract(year from v_date)::integer;
    if extract(month from v_date) < 4 then v_start := v_start - 1; end if;
    v_year := lpad((v_start % 100)::text, 2, '0') || '-' || lpad(((v_start + 1) % 100)::text, 2, '0');
    select f.id into v_file from public.qms_files f
     where f.department_id = o.department_id
       and f.financial_year = v_year
       and upper(f.file_type) = v_type
       and f.file_number ~ '^30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]{3}$'
     order by f.file_number
     limit 1;
  end if;

  select f.file_number into v_file_number from public.qms_files f
   where f.id = v_file and f.department_id = o.department_id;
  if v_file_number is null then v_file := null; end if;

  select nullif(btrim(e.full_name), '') into v_uploader
    from public.employees e where e.id = o.uploaded_by;
  v_uploader := coalesce(nullif(btrim(a.uploaded_by_name), ''), v_uploader, 'Unknown');

  insert into public.qms_uploaded_documents as target (
    department_id, storage_object_id, submission_id, registered_document_id, qms_file_id,
    document_name, document_code, file_number, document_type, version, status,
    original_file_name, content_type, size_bytes, uploaded_by, uploaded_by_name, uploaded_at
  ) values (
    o.department_id, o.id, s.id, d.id, v_file,
    v_name, v_code, v_file_number, v_type, v_version, v_status,
    o.original_file_name, o.content_type, coalesce(o.size_bytes, o.expected_size_bytes),
    o.uploaded_by, v_uploader, coalesce(o.uploaded_at, o.created_at)
  )
  on conflict (storage_object_id) do update set
    department_id = excluded.department_id,
    submission_id = excluded.submission_id,
    registered_document_id = excluded.registered_document_id,
    qms_file_id = excluded.qms_file_id,
    document_name = excluded.document_name,
    document_code = excluded.document_code,
    file_number = excluded.file_number,
    document_type = excluded.document_type,
    version = excluded.version,
    status = excluded.status,
    original_file_name = excluded.original_file_name,
    content_type = excluded.content_type,
    size_bytes = excluded.size_bytes,
    uploaded_by = excluded.uploaded_by,
    uploaded_by_name = excluded.uploaded_by_name,
    uploaded_at = excluded.uploaded_at,
    updated_at = now()
  where (
    target.department_id, target.submission_id, target.registered_document_id, target.qms_file_id,
    target.document_name, target.document_code, target.file_number, target.document_type,
    target.version, target.status, target.original_file_name, target.content_type,
    target.size_bytes, target.uploaded_by, target.uploaded_by_name, target.uploaded_at
  ) is distinct from (
    excluded.department_id, excluded.submission_id, excluded.registered_document_id, excluded.qms_file_id,
    excluded.document_name, excluded.document_code, excluded.file_number, excluded.document_type,
    excluded.version, excluded.status, excluded.original_file_name, excluded.content_type,
    excluded.size_bytes, excluded.uploaded_by, excluded.uploaded_by_name, excluded.uploaded_at
  );
end;
$$;

create or replace function public.qms_uploaded_documents_changed()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  n jsonb := '{}'::jsonb;
  p jsonb := '{}'::jsonb;
  r record;
begin
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then p := to_jsonb(old); end if;

  if tg_table_name = 'qms_storage_objects' then
    perform public.qms_sync_uploaded_document((n ->> 'id')::uuid);
  elsif tg_table_name in ('qms_submissions', 'qms_document_versions', 'qms_completed_audits') then
    for r in
      select x.id
        from (
          select (n ->> 'storage_object_id')::uuid as id
          union
          select (p ->> 'storage_object_id')::uuid
          union
          select dv.storage_object_id
            from public.qms_document_versions dv
           where tg_table_name = 'qms_submissions'
             and dv.source_submission_id = coalesce((n ->> 'id')::uuid, (p ->> 'id')::uuid)
        ) x
       where x.id is not null
       order by x.id
    loop
      perform public.qms_sync_uploaded_document(r.id);
    end loop;
  elsif tg_table_name in ('qms_documents', 'qms_form_issues') then
    for r in
      select x.id
        from (
          select ud.storage_object_id as id
            from public.qms_uploaded_documents ud
           where ud.department_id in ((n ->> 'department_id')::uuid, (p ->> 'department_id')::uuid)
             and (
               (tg_table_name = 'qms_documents'
                 and ud.registered_document_id in ((n ->> 'id')::uuid, (p ->> 'id')::uuid))
               or upper(ud.document_code) in (
                 upper(n ->> 'document_code'), upper(p ->> 'document_code'),
                 upper(n ->> 'document_id'), upper(p ->> 'document_id')
               )
             )
          union
          select sub.storage_object_id
            from public.qms_submissions sub
           where tg_table_name = 'qms_documents'
             and sub.storage_object_id is not null
             and sub.document_id in ((n ->> 'id')::uuid, (p ->> 'id')::uuid)
        ) x
       order by x.id
    loop
      perform public.qms_sync_uploaded_document(r.id);
    end loop;
  elsif tg_table_name = 'qms_files' then
    for r in
      select ud.storage_object_id
        from public.qms_uploaded_documents ud
       where ud.department_id = (n ->> 'department_id')::uuid
         and (ud.qms_file_id is null or ud.qms_file_id = (n ->> 'id')::uuid)
       order by ud.storage_object_id
    loop
      perform public.qms_sync_uploaded_document(r.storage_object_id);
    end loop;
  end if;
  return null;
end;
$$;

create or replace function public.qms_link_file()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_code text;
  v_file_number text;
  v_file_name text;
  v_file_type text;
  v_year text;
  v_id uuid;
begin
  if tg_table_name = 'qms_form_issues' then
    v_file_number := upper(btrim(new.file_number));
    v_file_type := upper(btrim(new.document_type));
    v_year := new.financial_year;
    if new.template_code in ('IT_DAILY_AUDIT_ROSTER', 'IT_WEEKLY_AUDIT_REPORT') then
      v_file_name := 'IT & Automation audit reports';
    elsif new.template_code in ('FACILITY_DAILY_AUDIT_ROSTER', 'FACILITY_WEEKLY_AUDIT_ROSTER') then
      v_file_name := 'Facilities and Laboratory Safety audit reports';
    else
      v_file_name := new.department_label || ' ' || v_file_type;
    end if;
  else
    v_code := upper(btrim(new.document_code));
    select i.qms_file_id into v_id
      from public.qms_form_issues i
     where upper(i.document_id) = v_code
       and i.department_id = new.department_id
       and i.qms_file_id is not null
     limit 1;
    if v_id is not null then
      new.qms_file_id := v_id;
      return new;
    end if;

    v_file_number := coalesce(
      substring(v_code from '^(30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]+)(?:/|$)'),
      v_code
    );
    v_file_name := new.document_name;
    select upper(t.code) into v_file_type
      from public.qms_document_types t
     where t.id = new.document_type_id;
    if v_file_number ~ '^30M/[0-9]{2}-[0-9]{2}/' then
      v_year := split_part(v_file_number, '/', 2);
    end if;
  end if;

  -- New documents with custom identifiers use the department's file for their type.
  if tg_table_name = 'qms_documents' and tg_op = 'INSERT'
     and v_code !~ '^30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]+(?:/|$)'
     and not exists (
       select 1 from public.qms_files f
        where f.department_id = new.department_id and f.file_number = v_file_number
     )
  then
    select ud.qms_file_id into v_id
      from public.qms_uploaded_documents ud
     where ud.department_id = new.department_id
       and upper(ud.document_code) = v_code
       and ud.qms_file_id is not null
     order by ud.uploaded_at desc, ud.id desc
     limit 1;

    if v_id is null then
      select f.id into v_id
        from public.qms_files f
       where f.department_id = new.department_id
         and upper(f.file_type) = v_file_type
         and f.financial_year = (
           select lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0')
             from (
               select extract(year from (now() at time zone 'Asia/Kolkata'))::integer
                      - case when extract(month from (now() at time zone 'Asia/Kolkata')) < 4
                             then 1 else 0 end as y
             ) years
         )
         and f.file_number ~ '^30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]{3}$'
       order by f.file_number
       limit 1;
    end if;

    if v_id is not null then
      new.qms_file_id := v_id;
      return new;
    end if;
  end if;

  insert into public.qms_files (department_id, file_number, file_name, file_type, financial_year)
  values (
    new.department_id,
    v_file_number,
    coalesce(nullif(btrim(v_file_name), ''), v_file_number),
    coalesce(nullif(btrim(v_file_type), ''), 'DOCUMENT'),
    v_year
  )
  on conflict (department_id, file_number) do nothing;

  select f.id into v_id
    from public.qms_files f
   where f.department_id = new.department_id
     and f.file_number = v_file_number;

  new.qms_file_id := v_id;
  return new;
end;
$$;

drop trigger if exists qms_storage_objects_uploaded_documents on public.qms_storage_objects;
create trigger qms_storage_objects_uploaded_documents
after insert or update of status, department_id, original_file_name, content_type, size_bytes, uploaded_at
on public.qms_storage_objects
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_submissions_uploaded_documents on public.qms_submissions;
create trigger qms_submissions_uploaded_documents
after insert or update or delete on public.qms_submissions
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_document_versions_uploaded_documents on public.qms_document_versions;
create trigger qms_document_versions_uploaded_documents
after insert or update or delete on public.qms_document_versions
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_completed_audits_uploaded_documents on public.qms_completed_audits;
create trigger qms_completed_audits_uploaded_documents
after insert or update or delete on public.qms_completed_audits
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_documents_uploaded_documents on public.qms_documents;
create trigger qms_documents_uploaded_documents
after insert or update of document_code, document_name, department_id, document_type_id, qms_file_id, lifecycle_status
on public.qms_documents
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_form_issues_uploaded_documents on public.qms_form_issues;
create trigger qms_form_issues_uploaded_documents
after insert or update of document_id, document_title, department_id, document_type, version, qms_file_id
on public.qms_form_issues
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_files_uploaded_documents_insert on public.qms_files;
create trigger qms_files_uploaded_documents_insert
after insert on public.qms_files
for each row execute procedure public.qms_uploaded_documents_changed();

drop trigger if exists qms_files_uploaded_documents_update on public.qms_files;
create trigger qms_files_uploaded_documents_update
after update of file_number on public.qms_files
for each row when (old.file_number is distinct from new.file_number)
execute procedure public.qms_uploaded_documents_changed();

select public.qms_sync_uploaded_document(id)
  from public.qms_storage_objects
 where status = 'UPLOADED'
 order by created_at, id;

alter table public.qms_uploaded_documents enable row level security;
drop policy if exists qms_uploaded_documents_deny_all on public.qms_uploaded_documents;
create policy qms_uploaded_documents_deny_all on public.qms_uploaded_documents
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on public.qms_uploaded_documents to hr_app;
alter table public.qms_uploaded_documents owner to hr_app;
alter function public.qms_sync_uploaded_document(uuid) owner to hr_app;
alter function public.qms_uploaded_documents_changed() owner to hr_app;
alter function public.qms_link_file() owner to hr_app;

commit;

notify pgrst, 'reload schema';
