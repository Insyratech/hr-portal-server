-- Map QMS documents to the standard File ID for their department and document type.
begin;

lock table public.qms_storage_objects, public.qms_submissions, public.qms_document_versions,
           public.qms_completed_audits, public.qms_documents, public.qms_form_issues,
           public.qms_files in share row exclusive mode;

create or replace function public.qms_financial_year(p_time timestamptz)
returns text
language sql
immutable
set search_path = public
as $$
  select lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0')
    from (
      select extract(year from (p_time at time zone 'Asia/Kolkata'))::integer
             - case when extract(month from (p_time at time zone 'Asia/Kolkata')) < 4
                    then 1 else 0 end as y
    ) years;
$$;

create or replace function public.qms_file_for_document_type(
  p_department_id uuid,
  p_type text,
  p_year text,
  p_create boolean
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_prefix text;
  v_label text;
  v_series text;
  v_name text;
  v_department_code text;
  v_number text;
  v_id uuid;
  v_existing_type text;
begin
  select d.code, dep.prefix, dep.label
    into v_department_code, v_prefix, v_label
    from public.qms_departments d
    join (values
  ('MANAGEMENT', 'MGMT', 'Management'),
  ('QA', 'QA', 'Quality Assurance (QA)'),
  ('HR', 'HR', 'Human Resources (HR)'),
  ('FACILITIES', 'LAB', 'Facilities and Laboratory Safety'),
  ('EQUIPMENT_TECHNICAL', 'EQP', 'Equipment and Technical Documentation'),
  ('QC_STORES', 'RGNT', 'Reagent and Consumable Management (QC/Stores)'),
  ('SAMPLE_MANAGEMENT', 'SMP', 'Sample Management'),
  ('RD', 'RD', 'R&D and Molecular Diagnostics'),
  ('QC', 'QC', 'Quality Control (QC)'),
  ('TESTING', 'TEST', 'Testing and Reporting'),
  ('IT_LIS', 'IT', 'IT & LIS')
    ) as dep(code, prefix, label) on dep.code = d.code
   where d.id = p_department_id;

  select t.series, t.name into v_series, v_name
    from (values
  ('001', 'policies', 'POLICY'),
  ('002', 'standard operating procedures', 'SOP'),
  ('003', 'plans', 'PLAN'),
  ('004', 'reports', 'REPORT'),
  ('005', 'general documents', 'DOCUMENT'),
  ('006', 'forms', 'FORM'),
  ('007', 'registers', 'REGISTER'),
  ('008', 'manuals', 'MANUAL'),
  ('009', 'records', 'RECORDS'),
  ('010', 'templates', 'TEMPLATE'),
  ('011', 'schedules', 'SCHEDULE')
    ) as t(series, name, file_type)
   where t.file_type = upper(p_type);

  if v_prefix is null or v_series is null or p_year is null then
    return null;
  end if;

  v_number := '30M/' || p_year || '/' || v_prefix || '/' || v_series;
  select f.id, f.file_type into v_id, v_existing_type
    from public.qms_files f
   where f.department_id = p_department_id and f.file_number = v_number;

  if v_id is null and p_create then
    v_name := case
      when v_series = '004' and v_department_code = 'IT_LIS' then 'IT & Automation audit reports'
      when v_series = '004' and v_department_code = 'FACILITIES' then 'Facilities and Laboratory Safety audit reports'
      else v_label || ' ' || v_name
    end;
    insert into public.qms_files (department_id, file_number, file_name, file_type, financial_year)
    values (p_department_id, v_number, v_name, upper(p_type), p_year)
    on conflict (department_id, file_number) do nothing;

    select f.id, f.file_type into v_id, v_existing_type
      from public.qms_files f
     where f.department_id = p_department_id and f.file_number = v_number;
  end if;

  if v_id is not null and upper(v_existing_type) <> upper(p_type) then
    raise exception 'File ID % has a different file type', v_number;
  end if;
  return v_id;
end;
$$;

create or replace function public.qms_document_file_year(
  p_department_id uuid,
  p_code text,
  p_time timestamptz
)
returns text
language sql
stable
set search_path = public
as $$
  select coalesce(
    (select i.financial_year from public.qms_form_issues i
      where i.department_id = p_department_id
        and upper(i.document_id) = upper(btrim(p_code))
      limit 1),
    substring(upper(btrim(p_code)) from '^30M/([0-9]{2}-[0-9]{2})/[^/]+/[0-9]+(?:/|$)'),
    public.qms_financial_year(p_time)
  );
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
  v_time timestamptz;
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
    select upper(t.code) into v_file_type
      from public.qms_document_types t
     where t.id = new.document_type_id;

    if tg_op = 'UPDATE' then
      if old.department_id = new.department_id then
        select f.financial_year into v_year
          from public.qms_files f
         where f.id = old.qms_file_id
           and f.department_id = new.department_id
           and upper(f.file_type) = v_file_type
           and f.file_number ~ '^30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]{3}$';
      end if;
    end if;

    if v_year is null then
      select coalesce(o.uploaded_at, o.created_at) into v_time
        from public.qms_submissions s
        join public.qms_storage_objects o on o.id = s.storage_object_id
       where s.department_id = new.department_id
         and (s.document_id = new.id
              or (s.submission_kind = 'NEW_DOCUMENT'
                  and upper(s.proposed_document_code) = v_code))
       order by coalesce(o.uploaded_at, o.created_at), o.id
       limit 1;
      v_year := public.qms_document_file_year(
        new.department_id, v_code, coalesce(v_time, new.created_at, now())
      );
    end if;

    v_id := public.qms_file_for_document_type(
      new.department_id, v_file_type, v_year, true
    );
    if v_id is not null then
      new.qms_file_id := v_id;
      return new;
    end if;

    -- Preserve existing behavior for departments or document types outside the standard series.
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

  v_file := d.qms_file_id;
  if v_file is null and v_type is not null then
    v_year := public.qms_document_file_year(
      o.department_id, v_code, coalesce(o.uploaded_at, o.created_at)
    );
    v_file := public.qms_file_for_document_type(o.department_id, v_type, v_year, true);
  end if;
  v_file := coalesce(v_file, i.qms_file_id);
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

drop trigger if exists qms_documents_link_file on public.qms_documents;
create trigger qms_documents_link_file
  before insert or update of document_code, department_id, document_type_id, lifecycle_status, qms_file_id
  on public.qms_documents
  for each row execute procedure public.qms_link_file();

drop trigger if exists qms_documents_file_count on public.qms_documents;
create trigger qms_documents_file_count
  after insert or delete or update of document_code, department_id, document_type_id, lifecycle_status, qms_file_id
  on public.qms_documents
  for each row execute procedure public.qms_update_file_count();

alter table public.qms_documents disable trigger qms_documents_set_updated_at;
update public.qms_documents
   set qms_file_id = qms_file_id
 where lifecycle_status = 'EFFECTIVE';
alter table public.qms_documents enable trigger qms_documents_set_updated_at;

select public.qms_sync_uploaded_document(storage_object_id)
  from public.qms_uploaded_documents
 order by storage_object_id;

alter function public.qms_financial_year(timestamptz) owner to hr_app;
alter function public.qms_file_for_document_type(uuid, text, text, boolean) owner to hr_app;
alter function public.qms_document_file_year(uuid, text, timestamptz) owner to hr_app;
alter function public.qms_link_file() owner to hr_app;
alter function public.qms_sync_uploaded_document(uuid) owner to hr_app;

commit;

notify pgrst, 'reload schema';
