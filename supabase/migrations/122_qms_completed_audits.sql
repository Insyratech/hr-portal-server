-- Facilities and Laboratory Safety audit reports and completed audit uploads.
begin;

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

insert into public.qms_files (department_id, file_number, file_name, file_type, financial_year)
select d.id, '30M/26-27/LAB/004', 'Facilities and Laboratory Safety audit reports', 'REPORT', '26-27'
  from public.qms_departments d
 where d.code = 'FACILITIES'
on conflict (department_id, file_number) do nothing;

create table if not exists public.qms_completed_audits (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  form_issue_id uuid references public.qms_form_issues (id) on delete set null,
  submission_id uuid references public.qms_submissions (id) on delete cascade,
  storage_object_id uuid not null references public.qms_storage_objects (id) on delete restrict,
  title text not null check (btrim(title) <> ''),
  file_number text,
  document_code text,
  uploaded_by uuid references public.employees (id) on delete set null,
  uploaded_by_name text not null,
  is_complete boolean not null default false,
  uploaded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint qms_completed_audits_submission_unique unique (submission_id),
  constraint qms_completed_audits_storage_unique unique (storage_object_id)
);

create index if not exists qms_completed_audits_department_idx
  on public.qms_completed_audits (department_id, uploaded_at desc, id desc)
  where is_complete;
create index if not exists qms_completed_audits_issue_idx
  on public.qms_completed_audits (form_issue_id);

-- Include signed copies submitted through the existing Submissions page.
create or replace function public.qms_record_completed_audit()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_issue public.qms_form_issues%rowtype;
  v_code text;
  v_uploader uuid;
  v_name text;
begin
  if new.status not in ('SUBMITTED', 'UNDER_REVIEW') or new.storage_object_id is null then
    return new;
  end if;

  v_code := new.proposed_document_code;
  if new.submission_kind = 'REVISION' then
    select d.document_code into v_code
      from public.qms_documents d
     where d.id = new.document_id;
  end if;

  select i.* into v_issue
    from public.qms_form_issues i
   where upper(i.document_id) = upper(btrim(v_code))
     and i.department_id = new.department_id
   limit 1;
  if not found then
    return new;
  end if;

  select o.uploaded_by into v_uploader
    from public.qms_storage_objects o
   where o.id = new.storage_object_id
     and o.status = 'UPLOADED';
  if not found then
    return new;
  end if;

  select coalesce(nullif(btrim(e.full_name), ''), 'Unknown') into v_name
    from public.employees e
   where e.id = v_uploader;

  insert into public.qms_completed_audits (
    department_id, form_issue_id, submission_id, storage_object_id,
    title, file_number, document_code, uploaded_by, uploaded_by_name,
    is_complete, uploaded_at
  ) values (
    new.department_id, v_issue.id, new.id, new.storage_object_id,
    v_issue.document_title, v_issue.file_number, v_issue.document_id,
    v_uploader, coalesce(v_name, 'Unknown'), true, coalesce(new.submitted_at, now())
  )
  on conflict (submission_id) do update
     set storage_object_id = excluded.storage_object_id,
         uploaded_by = excluded.uploaded_by,
         uploaded_by_name = excluded.uploaded_by_name,
         is_complete = true,
         uploaded_at = excluded.uploaded_at
   where not public.qms_completed_audits.is_complete;

  return new;
end;
$$;

drop trigger if exists qms_submissions_record_completed_audit on public.qms_submissions;
create trigger qms_submissions_record_completed_audit
  after insert or update of status, storage_object_id on public.qms_submissions
  for each row execute procedure public.qms_record_completed_audit();

-- Backfill previously submitted completed audit forms.
insert into public.qms_completed_audits (
  department_id, form_issue_id, submission_id, storage_object_id,
  title, file_number, document_code, uploaded_by, uploaded_by_name,
  is_complete, uploaded_at
)
select s.department_id, i.id, s.id, o.id,
       i.document_title, i.file_number, i.document_id,
       o.uploaded_by, coalesce(nullif(btrim(e.full_name), ''), 'Unknown'),
       true, coalesce(s.submitted_at, o.uploaded_at, s.created_at)
  from public.qms_submissions s
  left join public.qms_documents d on d.id = s.document_id
  join public.qms_form_issues i
    on i.department_id = s.department_id
   and upper(i.document_id) = upper(btrim(
         case when s.submission_kind = 'REVISION' then d.document_code
              else s.proposed_document_code end))
  join public.qms_storage_objects o
    on o.id = s.storage_object_id and o.status = 'UPLOADED'
  left join public.employees e on e.id = o.uploaded_by
 where s.status in ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED')
on conflict do nothing;

alter table public.qms_completed_audits enable row level security;
drop policy if exists qms_completed_audits_deny_all on public.qms_completed_audits;
create policy qms_completed_audits_deny_all on public.qms_completed_audits
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on public.qms_completed_audits to hr_app;
alter table public.qms_completed_audits owner to hr_app;
alter function public.qms_link_file() owner to hr_app;
alter function public.qms_record_completed_audit() owner to hr_app;

commit;

notify pgrst, 'reload schema';
