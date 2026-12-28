-- Organize QMS into departments and subdepartments and update File IDs and Document IDs.
begin;

select pg_advisory_xact_lock(hashtextextended('qms_document_codes', 0));

lock table public.qms_departments, public.qms_user_department_roles,
           public.qms_storage_objects, public.qms_submissions, public.qms_document_versions,
           public.qms_completed_audits, public.qms_documents, public.qms_form_issues,
           public.qms_files, public.qms_uploaded_documents, public.qms_bmr_records
  in share row exclusive mode;

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'qms_departments' and column_name = 'file_prefix'
  ) then
    raise exception 'Migration 131 has already been applied.';
  end if;
end;
$$;

create temporary table qms_131_triggers on commit drop as
select c.oid::regclass as table_name, t.tgname
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and not t.tgisinternal
   and t.tgenabled = 'O'
   and c.relname in ('qms_storage_objects','qms_submissions','qms_document_versions',
                     'qms_completed_audits','qms_documents','qms_form_issues',
                     'qms_files','qms_uploaded_documents','qms_bmr_records',
                     'qms_user_department_roles');

do $$
declare r record;
begin
  for r in select * from qms_131_triggers loop
    execute format('alter table %s disable trigger %I', r.table_name, r.tgname);
  end loop;
end;
$$;

alter table public.qms_departments
  add column parent_code text,
  add column parent_name text,
  add column file_prefix text;

insert into public.qms_departments (code, name, gcs_folder_prefix, storage_sa_email, sort_order)
select 'FINANCE', 'Finance', 'management/finance', d.storage_sa_email, 50
  from public.qms_departments d where d.code = 'MANAGEMENT';

do $$
declare v_storage text;
begin
  select service_account_email into v_storage
    from public.qms_storage_identities
   where identity_kind = 'admin' and is_active;
  if v_storage is null then
    raise exception 'QMS administrative storage is not configured for Production.';
  end if;
  insert into public.qms_departments (code, name, gcs_folder_prefix, storage_sa_email, sort_order)
  values ('PRODUCTION', 'Production', 'production', v_storage, 100);
end;
$$;

create temporary table qms_131_departments (
  code text primary key,
  name text,
  parent_code text not null,
  parent_name text not null,
  file_prefix text not null,
  sort_order integer not null
) on commit drop;

insert into qms_131_departments values
  ('MANAGEMENT',          'Admin', 'M', 'Management', 'M/ADM', 10),
  ('FACILITIES',          null, 'M', 'Management', 'M/LAB', 20),
  ('IT_LIS',              null, 'M', 'Management', 'M/IT', 30),
  ('HR',                  null, 'M', 'Management', 'M/HR', 40),
  ('FINANCE',             null, 'M', 'Management', 'M/FIN', 50),
  ('QA',                  'QA & QC', 'QAQC', 'QA&QC', 'QAQC', 60),
  ('EQUIPMENT_TECHNICAL', null, 'QAQC', 'QA&QC', 'QAQC/EQP', 70),
  ('QC_STORES',           null, 'QAQC', 'QA&QC', 'QAQC/REA', 80),
  ('RD',                  'R&D', 'RD', 'R&D', 'RD', 90),
  ('PRODUCTION',          null, 'PROD', 'Production', 'PROD', 100),
  ('TESTING',             null, 'TEST', 'Testing', 'TEST/RPT', 110),
  ('SAMPLE_MANAGEMENT',   null, 'TEST', 'Testing', 'TEST/SMP', 120);

do $$
begin
  if exists (
    select 1 from qms_131_departments m
     where not exists (select 1 from public.qms_departments d where d.code = m.code)
  ) or not exists (select 1 from public.qms_departments where code = 'QC') then
    raise exception 'One or more expected QMS departments are missing.';
  end if;
end;
$$;

update public.qms_departments d
   set name = coalesce(m.name, d.name),
       parent_code = m.parent_code,
       parent_name = m.parent_name,
       file_prefix = m.file_prefix,
       sort_order = m.sort_order,
       updated_at = now()
  from qms_131_departments m
 where d.code = m.code;

create temporary table qms_131_files on commit drop as
with base as (
  select f.*, d.code as department_code,
         case when d.code = 'QC'
              then (select id from public.qms_departments where code = 'QA')
              else d.id end as target_department_id,
         substring(f.file_number from '^30M/[0-9]{2}-[0-9]{2}/[^/]+/([0-9]+)$') as series
    from public.qms_files f
    join public.qms_departments d on d.id = f.department_id
), matched as (
  select b.*,
         case when b.department_code = 'QC' and b.file_key is not null then (
           select q.id from public.qms_files q
            where q.department_id = b.target_department_id
              and q.financial_year is not distinct from b.financial_year
              and q.file_key = b.file_key
            limit 1
         ) end as duplicate_of
    from base b
), numbered as (
  select m.*,
         case when m.department_code = 'QC' and m.duplicate_of is null then
           coalesce((
             select max(substring(q.file_number from '/([0-9]+)$')::integer)
               from public.qms_files q
              where q.department_id = m.target_department_id
                and q.financial_year is not distinct from m.financial_year
           ), 0)
           + row_number() over (
               partition by m.department_code, m.financial_year, (m.duplicate_of is null)
               order by m.series::integer nulls last, m.file_number
             )
         end as merged_series
    from matched m
)
select n.id,
       n.department_id as old_department_id,
       n.target_department_id,
       n.file_number as old_file,
       coalesce(n.duplicate_of, n.id) as target_file_id,
       case
         when n.duplicate_of is not null then (
           select '30M/' || split_part(q.file_number, '/', 2) || '/' || 'QAQC' || '/' ||
                  split_part(q.file_number, '/', 4)
             from public.qms_files q where q.id = n.duplicate_of
         )
         when n.series is not null then
           '30M/' || split_part(n.file_number, '/', 2) || '/' || target.file_prefix || '/' ||
           case when n.merged_series is not null
                then lpad(n.merged_series::text, greatest(3, length(n.merged_series::text)), '0')
                else n.series end
         else n.file_number
       end as new_file
  from numbered n
  join public.qms_departments target on target.id = n.target_department_id;

create function pg_temp.qms_131_convert(p_department uuid, p_code text)
returns text language plpgsql as $$
declare
  v_result text;
  v_parts text[];
  v_prefix text;
begin
  if p_code is null then return null; end if;
  select m.new_file || substring(p_code from length(m.old_file) + 1)
    into v_result
    from qms_131_files m
   where m.old_department_id = p_department
     and (upper(p_code) = upper(m.old_file)
          or left(upper(p_code), length(m.old_file) + 1) = upper(m.old_file) || '/')
   limit 1;
  if v_result is not null then return v_result; end if;

  v_parts := string_to_array(p_code, '/');
  if array_length(v_parts, 1) >= 4
     and upper(v_parts[1]) = '30M'
     and v_parts[2] ~ '^[0-9]{2}-[0-9]{2}$'
     and v_parts[4] ~ '^[0-9]+$' then
    select t.file_prefix into v_prefix
      from public.qms_departments d
      join public.qms_departments t
        on t.code = case when d.code = 'QC' then 'QA' else d.code end
     where d.id = p_department;
    if v_prefix is not null then
      return '30M/' || v_parts[2] || '/' || v_prefix || '/' ||
             array_to_string(v_parts[4:array_length(v_parts, 1)], '/');
    end if;
  end if;
  return p_code;
end;
$$;

-- Update reference identifiers stored inside form payloads.
create temporary table qms_131_identifiers on commit drop as
select distinct old_id, new_id
  from (
    select old_file as old_id, new_file as new_id from qms_131_files
    union all
    select x.code, pg_temp.qms_131_convert(x.department_id, x.code)
      from (
        select department_id, document_id as code from public.qms_form_issues
        union all select department_id, document_code from public.qms_documents
        union all select department_id, proposed_document_code from public.qms_submissions
        union all select department_id, document_code from public.qms_completed_audits
        union all select department_id, document_code from public.qms_uploaded_documents
        union all select department_id, document_id from public.qms_bmr_records
      ) x
     where x.code is not null
  ) ids
 where old_id is distinct from new_id;

create function pg_temp.qms_131_json(p_value jsonb)
returns jsonb language plpgsql as $$
declare
  v_result jsonb;
  v_text text;
  v_output text;
  v_rest text;
  v_match text;
  v_file text;
  v_new text;
  v_pos integer;
begin
  if p_value is null then return null; end if;
  case jsonb_typeof(p_value)
    when 'object' then
      select coalesce(jsonb_object_agg(key, pg_temp.qms_131_json(value)), '{}'::jsonb)
        into v_result from jsonb_each(p_value);
      return v_result;
    when 'array' then
      select coalesce(jsonb_agg(pg_temp.qms_131_json(value) order by ordinality), '[]'::jsonb)
        into v_result from jsonb_array_elements(p_value) with ordinality;
      return v_result;
    when 'string' then
      v_text := p_value #>> '{}';
      if v_text like '%30M/%' then
        v_output := '';
        v_rest := v_text;
        while v_rest <> '' loop
          v_match := substring(v_rest from '(30M/[0-9]{2}-[0-9]{2}/[A-Za-z0-9]+/[0-9]+(?:/(?:[A-Z]+/[0-9]+|[0-9]+))?)');
          exit when v_match is null;
          v_pos := position(v_match in v_rest);
          select i.new_id into v_new from qms_131_identifiers i where i.old_id = v_match limit 1;
          if v_new is null then
            -- Preserve any document suffix when only the containing File ID is mapped.
            v_file := substring(v_match from '^(30M/[0-9]{2}-[0-9]{2}/[A-Za-z0-9]+/[0-9]+)');
            select i.new_id || substring(v_match from length(v_file) + 1)
              into v_new from qms_131_identifiers i where i.old_id = v_file limit 1;
          end if;
          v_output := v_output || left(v_rest, v_pos - 1) || coalesce(v_new, v_match);
          v_rest := substring(v_rest from v_pos + length(v_match));
        end loop;
        v_text := v_output;
      end if;
      return to_jsonb(v_text);
    else
      return p_value;
  end case;
end;
$$;

update public.qms_form_issues
   set form_payload = pg_temp.qms_131_json(form_payload)
 where form_payload::text like '%30M/%';
update public.qms_bmr_records
   set initial_data = pg_temp.qms_131_json(initial_data),
       qc_data = pg_temp.qms_131_json(qc_data)
 where initial_data::text like '%30M/%' or qc_data::text like '%30M/%';

update public.qms_documents x
   set document_code = pg_temp.qms_131_convert(x.department_id, x.document_code),
       qms_file_id = coalesce((select m.target_file_id from qms_131_files m where m.id = x.qms_file_id), x.qms_file_id);

update public.qms_form_issues x
   set document_id = pg_temp.qms_131_convert(x.department_id, x.document_id),
       file_number = pg_temp.qms_131_convert(x.department_id, x.file_number),
       qms_file_id = coalesce((select m.target_file_id from qms_131_files m where m.id = x.qms_file_id), x.qms_file_id);

update public.qms_submissions x
   set proposed_document_code = pg_temp.qms_131_convert(x.department_id, x.proposed_document_code)
 where x.proposed_document_code is not null;

update public.qms_completed_audits x
   set document_code = pg_temp.qms_131_convert(x.department_id, x.document_code),
       file_number = pg_temp.qms_131_convert(x.department_id, x.file_number);

update public.qms_uploaded_documents x
   set document_code = pg_temp.qms_131_convert(x.department_id, x.document_code),
       file_number = pg_temp.qms_131_convert(x.department_id, x.file_number),
       qms_file_id = coalesce((select m.target_file_id from qms_131_files m where m.id = x.qms_file_id), x.qms_file_id);

update public.qms_bmr_records x
   set document_id = pg_temp.qms_131_convert(x.department_id, x.document_id),
       file_number = pg_temp.qms_131_convert(x.department_id, x.file_number);

-- Merge only files that represent the same document name in QA and QC.
update public.qms_files target
   set name_aliases = array(
         select distinct alias
           from unnest(target.name_aliases || source.name_aliases) alias
          order by alias
       ),
       document_count = target.document_count + source.document_count,
       last_document_at = greatest(target.last_document_at, source.last_document_at)
  from qms_131_files m
  join public.qms_files source on source.id = m.id
 where m.id <> m.target_file_id and target.id = m.target_file_id;

delete from public.qms_files f
 using qms_131_files m
 where f.id = m.id and m.id <> m.target_file_id;

update public.qms_files f
   set file_number = m.new_file,
       department_id = m.target_department_id
  from qms_131_files m
 where f.id = m.id;

-- Move QC records into the combined QA & QC area. Stored objects retain their
-- original storage account and object key, so existing files remain downloadable.
do $$
declare
  v_qa uuid := (select id from public.qms_departments where code = 'QA');
  v_qc uuid := (select id from public.qms_departments where code = 'QC');
  v_table text;
begin
  foreach v_table in array array[
    'qms_documents', 'qms_storage_objects', 'qms_submissions', 'qms_form_issues',
    'qms_completed_audits', 'qms_uploaded_documents', 'qms_bmr_records'
  ] loop
    execute format('update public.%I set department_id = $1 where department_id = $2', v_table)
      using v_qa, v_qc;
  end loop;

  update public.qms_user_department_roles qa
     set is_active = qa.is_active or qc.is_active
    from public.qms_user_department_roles qc
   where qa.department_id = v_qa and qc.department_id = v_qc
     and qa.employee_id = qc.employee_id
     and qa.access_level = qc.access_level;

  delete from public.qms_user_department_roles qc
   where qc.department_id = v_qc
     and exists (
       select 1 from public.qms_user_department_roles qa
        where qa.department_id = v_qa and qa.employee_id = qc.employee_id
          and qa.access_level = qc.access_level
     );

  update public.qms_user_department_roles set department_id = v_qa where department_id = v_qc;
  update public.qms_departments set is_active = false, updated_at = now() where code = 'QC';
end;
$$;

create or replace function public.qms_department_file_prefix(p_department_id uuid)
returns text language sql stable set search_path = public as $$
  select d.file_prefix from public.qms_departments d where d.id = p_department_id;
$$;

create or replace function public.qms_seed_department_files(p_department_id uuid, p_year text)
returns void language plpgsql set search_path = public as $$
declare
  v_prefix text := public.qms_department_file_prefix(p_department_id);
  v_source text;
begin
  if v_prefix is null or p_year is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('qms_files:' || p_department_id::text, 0));
  if exists (
    select 1 from public.qms_files
     where department_id = p_department_id and financial_year = p_year and file_key is not null
  ) then return; end if;

  v_source := public.qms_file_source_year(p_department_id, p_year);
  if v_source is not null then
    insert into public.qms_files
      (department_id, file_number, file_name, file_type, financial_year, file_key, name_aliases)
    select p_department_id,
           '30M/' || p_year || '/' || v_prefix || '/' || substring(f.file_number from '/([0-9]+)$'),
           f.file_name, f.file_type, p_year, f.file_key, f.name_aliases
      from public.qms_files f
     where f.department_id = p_department_id
       and f.financial_year = v_source
       and f.file_key is not null
     order by f.file_number;
  end if;
end;
$$;

create or replace function public.qms_next_file_number(p_department_id uuid, p_year text)
returns text language sql stable set search_path = public as $$
  select '30M/' || p_year || '/' || public.qms_department_file_prefix(p_department_id) || '/' ||
         lpad(n::text, greatest(3, length(n::text)), '0')
    from (
      select coalesce(max(substring(f.file_number from '/([0-9]+)$')::integer), 0) + 1 as n
        from public.qms_files f
       where f.department_id = p_department_id
         and f.file_key is not null
         and f.financial_year = public.qms_file_source_year(p_department_id, p_year)
    ) numbers;
$$;

CREATE OR REPLACE FUNCTION public.qms_align_document_code(p_department_id uuid, p_code text, p_file_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_file text;
  v_code text := upper(btrim(p_code));
  v_suffix text;
  v_candidate text;
  v_sequence integer;
begin
  if v_code is null or v_code = '' or p_file_id is null then return p_code; end if;
  select file_number into v_file from public.qms_files
   where id = p_file_id and department_id = p_department_id;
  if v_file is null then return p_code; end if;

  if left(v_code, length(v_file) + 1) = upper(v_file) || '/' then
    return v_code;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('qms_document_codes', 0));

  v_suffix := coalesce(
    substring(v_code from '^30M/[0-9]{2}-[0-9]{2}/[^/]+(?:/[A-Z][A-Z0-9-]*)?/[0-9]+/(.+)$'),
    substring(v_code from '/([0-9]+)$'),
    '001'
  );
  v_candidate := v_file || '/' || v_suffix;

  if exists (
    select 1 from (
      select document_code as code from public.qms_documents
      union all
      select document_id from public.qms_form_issues
      union all
      select proposed_document_code from public.qms_submissions
      union all
      select document_code from public.qms_completed_audits
      union all
      select document_code from public.qms_uploaded_documents
    ) used
    where upper(used.code) = upper(v_candidate)
  ) then
    select coalesce(max(substring(used.code from '/([0-9]+)$')::integer), 0) + 1
      into v_sequence
      from (
        select document_code as code from public.qms_documents
        union all
        select document_id from public.qms_form_issues
        union all
        select proposed_document_code from public.qms_submissions
        union all
        select document_code from public.qms_completed_audits
        union all
        select document_code from public.qms_uploaded_documents
      ) used
     where left(upper(used.code), length(v_file) + 1) = upper(v_file) || '/';
    v_candidate := v_file || '/' || lpad(v_sequence::text, greatest(3, length(v_sequence::text)), '0');
  end if;
  return v_candidate;
end;
$function$;

CREATE OR REPLACE FUNCTION public.qms_document_file_year(p_department_id uuid, p_code text, p_time timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select i.financial_year from public.qms_form_issues i
      where i.department_id = p_department_id
        and upper(i.document_id) = upper(btrim(p_code))
      limit 1),
    substring(upper(btrim(p_code)) from '^30M/([0-9]{2}-[0-9]{2})/[^/]+(?:/[A-Z][A-Z0-9-]*)?/[0-9]+(?:/|$)'),
    public.qms_financial_year(p_time)
  );
$function$;

do $$
declare r record;
begin
  if exists (
    select 1 from public.qms_files f
    join public.qms_departments d on d.id = f.department_id
    where f.file_key is not null
      and (d.file_prefix is null
           or f.file_number !~ ('^30M/[0-9]{2}-[0-9]{2}/' || d.file_prefix || '/[0-9]+$'))
  ) then
    raise exception 'Some QMS File IDs do not match the new department structure.';
  end if;

  for r in select * from qms_131_triggers loop
    execute format('alter table %s enable trigger %I', r.table_name, r.tgname);
  end loop;
end;
$$;

commit;

notify pgrst, 'reload schema';
