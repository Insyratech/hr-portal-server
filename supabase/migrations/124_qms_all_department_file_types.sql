-- The same File ID series per file type for every QMS department.
-- Includes all Facilities files from migration 123 and preserves existing files.
begin;

lock table public.qms_files in share row exclusive mode;

create temporary table department_file_departments (
  department_code text primary key,
  prefix text not null unique,
  label text not null
) on commit drop;

insert into department_file_departments (department_code, prefix, label) values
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
  ('IT_LIS', 'IT', 'IT & LIS');

create temporary table department_file_types (
  series text primary key,
  name text not null,
  file_type text not null unique
) on commit drop;

insert into department_file_types (series, name, file_type) values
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
  ('011', 'schedules', 'SCHEDULE');

do $$
declare
  v_missing text;
  v_conflict text;
begin
  select string_agg(s.department_code, ', ' order by s.department_code)
    into v_missing
    from department_file_departments s
   where not exists (
     select 1 from public.qms_departments d where d.code = s.department_code
   );
  if v_missing is not null then
    raise exception 'QMS departments were not found: %', v_missing;
  end if;

  select string_agg(f.file_number, ', ' order by f.file_number)
    into v_conflict
    from public.qms_files f
    join department_file_departments s
      on split_part(f.file_number, '/', 3) = s.prefix
    join public.qms_departments d on d.code = s.department_code
    join department_file_types t
      on f.file_number = '30M/26-27/' || s.prefix || '/' || t.series
   where f.department_id <> d.id
      or upper(f.file_type) <> t.file_type;
  if v_conflict is not null then
    raise exception 'Existing File IDs have a different department or file type: %', v_conflict;
  end if;
end;
$$;

insert into public.qms_document_types (code, name, sort_order)
values ('SCHEDULE', 'Schedule', 110)
on conflict (code) do nothing;

insert into public.qms_files (department_id, file_number, file_name, file_type, financial_year)
select d.id,
       '30M/26-27/' || s.prefix || '/' || t.series,
       case
         when t.series = '004' and d.code = 'IT_LIS' then 'IT & Automation audit reports'
         when t.series = '004' and d.code = 'FACILITIES' then 'Facilities and Laboratory Safety audit reports'
         else s.label || ' ' || t.name
       end,
       t.file_type,
       '26-27'
  from public.qms_departments d
  join department_file_departments s on s.department_code = d.code
 cross join department_file_types t
 order by d.sort_order, t.series
on conflict (department_id, file_number) do nothing;

commit;

notify pgrst, 'reload schema';
