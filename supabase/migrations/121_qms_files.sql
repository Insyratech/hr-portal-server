-- One record per QMS File ID in each department.
-- qms_form_issues and qms_documents remain the records of individual documents.

begin;

lock table public.qms_form_issues, public.qms_documents in share row exclusive mode;

create table if not exists public.qms_files (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.qms_departments (id) on delete restrict,
  file_number text not null check (btrim(file_number) <> ''),
  file_name text not null check (btrim(file_name) <> ''),
  file_type text not null check (btrim(file_type) <> ''),
  financial_year text,
  document_count integer not null default 0 check (document_count >= 0),
  last_document_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qms_files_department_file_unique unique (department_id, file_number)
);

alter table public.qms_form_issues
  add column if not exists qms_file_id uuid references public.qms_files (id) on delete restrict;
alter table public.qms_documents
  add column if not exists qms_file_id uuid references public.qms_files (id) on delete restrict;

create index if not exists qms_form_issues_qms_file_idx on public.qms_form_issues (qms_file_id);
create index if not exists qms_documents_qms_file_idx on public.qms_documents (qms_file_id);

drop trigger if exists qms_files_set_updated_at on public.qms_files;
create trigger qms_files_set_updated_at
  before update on public.qms_files
  for each row execute procedure public.set_updated_at();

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

create or replace function public.qms_refresh_file_count(p_file_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  if p_file_id is null then
    return;
  end if;

  perform 1 from public.qms_files where id = p_file_id for update;

  update public.qms_files f
     set document_count = totals.document_count,
         last_document_at = totals.last_document_at
    from (
      select count(distinct docs.code)::integer as document_count,
             max(docs.created_at) as last_document_at
        from (
          select upper(i.document_id) as code, i.downloaded_at as created_at
            from public.qms_form_issues i
           where i.qms_file_id = p_file_id
          union all
          select upper(d.document_code) as code, d.created_at as created_at
            from public.qms_documents d
           where d.qms_file_id = p_file_id
        ) docs
    ) totals
   where f.id = p_file_id;
end;
$$;

create or replace function public.qms_update_file_count()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_id uuid;
begin
  if tg_op = 'INSERT' then
    perform public.qms_refresh_file_count(new.qms_file_id);
  elsif tg_op = 'DELETE' then
    perform public.qms_refresh_file_count(old.qms_file_id);
  else
    for v_id in
      select distinct ids.id
        from (values (old.qms_file_id), (new.qms_file_id)) as ids(id)
       where ids.id is not null
       order by ids.id
    loop
      perform public.qms_refresh_file_count(v_id);
    end loop;
  end if;
  return null;
end;
$$;

drop trigger if exists qms_form_issues_link_file on public.qms_form_issues;
create trigger qms_form_issues_link_file
  before insert or update of file_number, department_id, document_id, qms_file_id
  on public.qms_form_issues
  for each row execute procedure public.qms_link_file();

drop trigger if exists qms_documents_link_file on public.qms_documents;
create trigger qms_documents_link_file
  before insert or update of document_code, department_id, qms_file_id
  on public.qms_documents
  for each row execute procedure public.qms_link_file();

drop trigger if exists qms_form_issues_file_count on public.qms_form_issues;
create trigger qms_form_issues_file_count
  after insert or delete or update of file_number, department_id, document_id, qms_file_id
  on public.qms_form_issues
  for each row execute procedure public.qms_update_file_count();

drop trigger if exists qms_documents_file_count on public.qms_documents;
create trigger qms_documents_file_count
  after insert or delete or update of document_code, department_id, qms_file_id
  on public.qms_documents
  for each row execute procedure public.qms_update_file_count();

-- File definitions from the IT master document register.
insert into public.qms_files (department_id, file_number, file_name, file_type, financial_year)
select d.id, seed.file_number, seed.file_name, seed.file_type, '26-27'
  from public.qms_departments d
 cross join (
   values
     ('30M/26-27/IT/001', 'IT & LIS policies', 'POLICY'),
     ('30M/26-27/IT/002', 'IT & LIS standard operating procedures', 'SOP'),
     ('30M/26-27/IT/003', 'IT & LIS plans', 'PLAN'),
     ('30M/26-27/IT/004', 'IT & Automation audit reports', 'REPORT')
 ) as seed(file_number, file_name, file_type)
 where d.code = 'IT_LIS'
on conflict (department_id, file_number) do nothing;

-- Backfill links without changing the historical update timestamps.
alter table public.qms_form_issues disable trigger qms_form_issues_set_updated_at;
alter table public.qms_documents disable trigger qms_documents_set_updated_at;

update public.qms_form_issues
   set qms_file_id = qms_file_id
 where qms_file_id is null;

update public.qms_documents
   set qms_file_id = qms_file_id
 where qms_file_id is null;

alter table public.qms_form_issues enable trigger qms_form_issues_set_updated_at;
alter table public.qms_documents enable trigger qms_documents_set_updated_at;

alter table public.qms_files enable row level security;
drop policy if exists qms_files_deny_all on public.qms_files;
create policy qms_files_deny_all on public.qms_files
  for all to authenticated
  using (false)
  with check (false);

grant select, insert, update, delete on public.qms_files to hr_app;
alter table public.qms_files owner to hr_app;
alter function public.qms_link_file() owner to hr_app;
alter function public.qms_refresh_file_count(uuid) owner to hr_app;
alter function public.qms_update_file_count() owner to hr_app;

commit;

notify pgrst, 'reload schema';
