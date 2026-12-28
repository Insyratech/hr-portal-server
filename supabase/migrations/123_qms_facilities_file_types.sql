-- One File ID per document type for Facilities and Laboratory Safety.
-- Preserve the existing report file 004 and any renamed files.
begin;

lock table public.qms_files in share row exclusive mode;

create temporary table facilities_file_seed (
  series text primary key,
  file_name text not null,
  file_type text not null
) on commit drop;

insert into facilities_file_seed (series, file_name, file_type) values
  ('001', 'Facilities and Laboratory Safety policies', 'POLICY'),
  ('002', 'Facilities and Laboratory Safety standard operating procedures', 'SOP'),
  ('003', 'Facilities and Laboratory Safety plans', 'PLAN'),
  ('004', 'Facilities and Laboratory Safety audit reports', 'REPORT'),
  ('005', 'Facilities and Laboratory Safety general documents', 'DOCUMENT'),
  ('006', 'Facilities and Laboratory Safety forms', 'FORM'),
  ('007', 'Facilities and Laboratory Safety registers', 'REGISTER'),
  ('008', 'Facilities and Laboratory Safety manuals', 'MANUAL'),
  ('009', 'Facilities and Laboratory Safety records', 'RECORDS');

do $$
begin
  if not exists (select 1 from public.qms_departments where code = 'FACILITIES') then
    raise exception 'Facilities and Laboratory Safety department was not found.';
  end if;

  if exists (
    select 1
      from public.qms_files f
      join public.qms_departments d on d.id = f.department_id
      join facilities_file_seed s on f.file_number = '30M/26-27/LAB/' || s.series
     where d.code = 'FACILITIES'
       and upper(f.file_type) <> s.file_type
  ) then
    raise exception 'An existing Facilities and Laboratory Safety File ID has a different file type.';
  end if;
end;
$$;

insert into public.qms_files (department_id, file_number, file_name, file_type, financial_year)
select d.id, '30M/26-27/LAB/' || s.series, s.file_name, s.file_type, '26-27'
  from public.qms_departments d
 cross join facilities_file_seed s
 where d.code = 'FACILITIES'
 order by s.series
on conflict (department_id, file_number) do nothing;

commit;

notify pgrst, 'reload schema';
