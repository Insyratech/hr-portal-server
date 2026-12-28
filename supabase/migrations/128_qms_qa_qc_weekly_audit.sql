-- Add the QA & QC weekly audit roster to Quality Assurance (QA).
begin;

do $$
declare
  v_department uuid;
  v_year text;
begin
  select id into v_department from public.qms_departments where code = 'QA';
  if v_department is null then
    raise exception 'Quality Assurance (QA) department is not configured.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('qms_files:' || v_department::text, 0));

  for v_year in
    select distinct financial_year
      from public.qms_files
     where department_id = v_department and financial_year is not null
    union
    select public.qms_financial_year(now())
    order by 1
  loop
    perform public.qms_seed_department_files(v_department, v_year);

    if not exists (
      select 1 from public.qms_files
       where department_id = v_department
         and financial_year = v_year
         and file_key = 'NAME:qa qc weekly audit roster'
    ) then
      insert into public.qms_files
        (department_id, file_number, file_name, file_type, financial_year, file_key)
      values (
        v_department,
        public.qms_next_file_number(v_department, v_year),
        'QA & QC – Weekly audit roster',
        'REPORT',
        v_year,
        'NAME:qa qc weekly audit roster'
      );
    end if;
  end loop;
end;
$$;

create or replace function public.qms_form_file_key(p_template_code text)
returns text language sql immutable set search_path = public as $$
  select case p_template_code
    when 'IT_DAILY_AUDIT_ROSTER' then 'TYPE:REPORT'
    when 'IT_WEEKLY_AUDIT_REPORT' then 'TYPE:REPORT'
    when 'FACILITY_DAILY_AUDIT_ROSTER' then 'NAME:lab daily audit roster'
    when 'FACILITY_WEEKLY_AUDIT_ROSTER' then 'NAME:qc weekly audit plan'
    when 'QA_QC_WEEKLY_AUDIT_ROSTER' then 'NAME:qa qc weekly audit roster'
  end;
$$;

alter function public.qms_form_file_key(text) owner to hr_app;

commit;

notify pgrst, 'reload schema';
