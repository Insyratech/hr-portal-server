-- Assign QMS File IDs by ISO checklist document, with type-based grouping for IT except registers.
begin;

lock table public.qms_storage_objects, public.qms_submissions, public.qms_document_versions,
           public.qms_completed_audits, public.qms_documents, public.qms_form_issues,
           public.qms_files, public.qms_uploaded_documents in share row exclusive mode;

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'qms_files' and column_name = 'file_key'
  ) then
    raise exception 'Migration 127 has already been applied.';
  end if;
end;
$$;

alter table public.qms_files
  add column file_key text,
  add column name_aliases text[] not null default '{}';

create unique index qms_files_department_year_key
  on public.qms_files (department_id, financial_year, file_key)
  where file_key is not null;

create temporary table qms_127_seed (
  department_code text not null,
  prefix text not null,
  series text not null,
  file_name text not null,
  file_type text not null,
  file_key text not null,
  name_aliases text[] not null,
  primary key (department_code, series)
) on commit drop;

insert into qms_127_seed values
  ('MANAGEMENT','MGMT','001','Quality Policy','POLICY','NAME:quality policy',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','002','Quality Manual / QMS Overview','MANUAL','NAME:quality manual qms overview',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','003','Roles and Responsibilities','DOCUMENT','NAME:roles and responsibilities',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','004','Legal Entity Registration Documents','RECORDS','NAME:legal entity registration documents',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','005','Regulatory Compliance Register','REGISTER','NAME:regulatory compliance register',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','006','Laboratory Director Appointment Letter','RECORDS','NAME:laboratory director appointment letter',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','007','Impartiality Policy','POLICY','NAME:impartiality policy',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','008','Confidentiality Policy','POLICY','NAME:confidentiality policy',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','009','Patient Rights and Consent Policy','POLICY','NAME:patient rights and consent policy',ARRAY[]::text[]),
  ('MANAGEMENT','MGMT','010','Quality Objectives and Monitoring Plan','PLAN','NAME:quality objectives and monitoring plan',ARRAY[]::text[]),
  ('QA','QA','001','Document Control SOP','SOP','NAME:document control sop',ARRAY[]::text[]),
  ('QA','QA','002','Record Control SOP','SOP','NAME:record control sop',ARRAY[]::text[]),
  ('QA','QA','003','SOP Master List','REGISTER','NAME:sop master list',ARRAY[]::text[]),
  ('QA','QA','004','Risk Management SOP','SOP','NAME:risk management sop',ARRAY[]::text[]),
  ('QA','QA','005','Internal Audit SOP','SOP','NAME:internal audit sop',ARRAY[]::text[]),
  ('QA','QA','006','Annual Internal Audit Plan','PLAN','NAME:annual internal audit plan',ARRAY[]::text[]),
  ('QA','QA','007','Internal Audit Checklist','FORM','NAME:internal audit checklist',ARRAY[]::text[]),
  ('QA','QA','008','Internal Audit Reports','REPORT','NAME:internal audit reports',ARRAY[]::text[]),
  ('QA','QA','009','Non-Conformity SOP','SOP','NAME:non conformity sop',ARRAY[]::text[]),
  ('QA','QA','010','Non-Conformity Register','REGISTER','NAME:non conformity register',ARRAY[]::text[]),
  ('QA','QA','011','CAPA SOP','SOP','NAME:capa sop',ARRAY[]::text[]),
  ('QA','QA','012','CAPA Register','REGISTER','NAME:capa register',ARRAY[]::text[]),
  ('QA','QA','013','Change Control SOP','SOP','NAME:change control sop',ARRAY[]::text[]),
  ('QA','QA','014','Change Control Register','REGISTER','NAME:change control register',ARRAY[]::text[]),
  ('QA','QA','015','Customer Complaint Handling SOP','SOP','NAME:customer complaint handling sop',ARRAY[]::text[]),
  ('QA','QA','016','Complaint Register','REGISTER','NAME:complaint register',ARRAY[]::text[]),
  ('QA','QA','017','Customer Feedback Register','REGISTER','NAME:customer feedback register',ARRAY[]::text[]),
  ('QA','QA','018','Management Review SOP','SOP','NAME:management review sop',ARRAY[]::text[]),
  ('HR','HR','001','Recruitment and Selection SOP','SOP','NAME:recruitment and selection sop',ARRAY[]::text[]),
  ('HR','HR','002','Employee Joining Form','FORM','NAME:employee joining form',ARRAY[]::text[]),
  ('HR','HR','003','Employee Personal Files','RECORDS','NAME:employee personal files',ARRAY[]::text[]),
  ('HR','HR','004','Employee Qualification Certificates','RECORDS','NAME:employee qualification certificates',ARRAY[]::text[]),
  ('HR','HR','005','Job Description','DOCUMENT','NAME:job description',ARRAY[]::text[]),
  ('HR','HR','006','Training and Competency SOP','SOP','NAME:training and competency sop',ARRAY[]::text[]),
  ('HR','HR','007','Annual Training Plan','PLAN','NAME:annual training plan',ARRAY[]::text[]),
  ('HR','HR','008','Training Attendance Records','RECORDS','NAME:training attendance records',ARRAY[]::text[]),
  ('HR','HR','009','Training Effectiveness Assessment','FORM','NAME:training effectiveness assessment',ARRAY[]::text[]),
  ('HR','HR','010','Employee Competency Assessment Form','FORM','NAME:employee competency assessment form',ARRAY[]::text[]),
  ('HR','HR','011','Employee Performance Appraisal Records','RECORDS','NAME:employee performance appraisal records',ARRAY[]::text[]),
  ('HR','HR','012','Employee Memorandum','DOCUMENT','NAME:employee memorandum',ARRAY['employee memorandums','employee memoranda']::text[]),
  ('FACILITIES','LAB','001','Laboratory Cleaning SOP','SOP','NAME:laboratory cleaning sop',ARRAY[]::text[]),
  ('FACILITIES','LAB','002','Laboratory Layout Plan','DOCUMENT','NAME:laboratory layout plan',ARRAY[]::text[]),
  ('FACILITIES','LAB','003','Daily Housekeeping Checklist','FORM','NAME:daily housekeeping checklist',ARRAY[]::text[]),
  ('FACILITIES','LAB','004','Environmental Monitoring Register','REGISTER','NAME:environmental monitoring register',ARRAY[]::text[]),
  ('FACILITIES','LAB','005','Laboratory Temperature Monitoring Register','REGISTER','NAME:laboratory temperature monitoring register',ARRAY[]::text[]),
  ('FACILITIES','LAB','006','Refrigerator and Freezer Temperature Log','REGISTER','NAME:refrigerator and freezer temperature log',ARRAY[]::text[]),
  ('FACILITIES','LAB','007','Laboratory Access Control SOP','SOP','NAME:laboratory access control sop',ARRAY[]::text[]),
  ('FACILITIES','LAB','008','Biosafety Manual','MANUAL','NAME:biosafety manual',ARRAY[]::text[]),
  ('FACILITIES','LAB','009','Laboratory Safety SOP','SOP','NAME:laboratory safety sop',ARRAY[]::text[]),
  ('FACILITIES','LAB','010','Waste Management SOP','SOP','NAME:waste management sop',ARRAY[]::text[]),
  ('FACILITIES','LAB','011','Biomedical Waste Disposal Records','RECORDS','NAME:biomedical waste disposal records',ARRAY[]::text[]),
  ('FACILITIES','LAB','012','Incident and Accident Reporting Form','FORM','NAME:incident and accident reporting form',ARRAY[]::text[]),
  ('FACILITIES','LAB','013','Fire Safety and Emergency Response Plan','PLAN','NAME:fire safety and emergency response plan',ARRAY[]::text[]),
  ('FACILITIES','LAB','014','Spill Management SOP','SOP','NAME:spill management sop',ARRAY[]::text[]),
  ('FACILITIES','LAB','015','Lab – Daily audit roster','REPORT','NAME:lab daily audit roster',ARRAY[]::text[]),
  ('FACILITIES','LAB','016','QC – Weekly audit plan','PLAN','NAME:qc weekly audit plan',ARRAY['qa qc weekly audit roster']::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','001','Equipment Master Register','REGISTER','NAME:equipment master register',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','002','Equipment Installation and Qualification Records','RECORDS','NAME:equipment installation and qualification records',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','003','Equipment Operation SOPs','SOP','NAME:equipment operation sops',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','004','Equipment Usage Logbook','REGISTER','NAME:equipment usage logbook',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','005','Equipment Calibration Certificates','RECORDS','NAME:equipment calibration certificates',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','006','Equipment Calibration Register','REGISTER','NAME:equipment calibration register',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','007','Equipment Preventive Maintenance Schedule','SCHEDULE','NAME:equipment preventive maintenance schedule',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','008','Equipment Maintenance Records','RECORDS','NAME:equipment maintenance records',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','009','Equipment Breakdown Register','REGISTER','NAME:equipment breakdown register',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','010','Equipment Verification Records','RECORDS','NAME:equipment verification records',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','011','Pipette Calibration / Verification Records','RECORDS','NAME:pipette calibration verification records',ARRAY[]::text[]),
  ('EQUIPMENT_TECHNICAL','EQP','012','Equipment Out-of-Service Records','RECORDS','NAME:equipment out of service records',ARRAY[]::text[]),
  ('QC_STORES','RGNT','001','Reagent and Consumable Management SOP','SOP','NAME:reagent and consumable management sop',ARRAY[]::text[]),
  ('QC_STORES','RGNT','002','Reagent Preparation SOP','SOP','NAME:reagent preparation sop',ARRAY[]::text[]),
  ('QC_STORES','RGNT','003','Reagent Preparation Sheet','FORM','NAME:reagent preparation sheet',ARRAY[]::text[]),
  ('QC_STORES','RGNT','004','Reagent QC Approval Form','FORM','NAME:reagent qc approval form',ARRAY[]::text[]),
  ('QC_STORES','RGNT','005','Reagent Inventory Register','REGISTER','NAME:reagent inventory register',ARRAY[]::text[]),
  ('QC_STORES','RGNT','006','Consumables Inventory Register','REGISTER','NAME:consumables inventory register',ARRAY[]::text[]),
  ('QC_STORES','RGNT','007','Reagent Lot Number Register','REGISTER','NAME:reagent lot number register',ARRAY[]::text[]),
  ('QC_STORES','RGNT','008','Reagent Expiry Monitoring Register','REGISTER','NAME:reagent expiry monitoring register',ARRAY[]::text[]),
  ('QC_STORES','RGNT','009','Reagent Storage Temperature Log','REGISTER','NAME:reagent storage temperature log',ARRAY[]::text[]),
  ('QC_STORES','RGNT','010','Material Receipt and Inspection Form','FORM','NAME:material receipt and inspection form',ARRAY[]::text[]),
  ('QC_STORES','RGNT','011','Purchase and Procurement Records','RECORDS','NAME:purchase and procurement records',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','001','Sample Collection SOP','SOP','NAME:sample collection sop',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','002','Sample Transportation SOP','SOP','NAME:sample transportation sop',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','003','Sample Receipt SOP','SOP','NAME:sample receipt sop',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','004','Sample Acceptance and Rejection Policy','POLICY','NAME:sample acceptance and rejection policy',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','005','Patient Preparation Instructions','DOCUMENT','NAME:patient preparation instructions',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','006','Sample Receipt Register','REGISTER','NAME:sample receipt register',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','007','Sample Identification and Labelling SOP','SOP','NAME:sample identification and labelling sop',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','008','Sample Processing SOP','SOP','NAME:sample processing sop',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','009','Sample Storage Register','REGISTER','NAME:sample storage register',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','010','Sample Tracking Register','REGISTER','NAME:sample tracking register',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','011','Sample Rejection Register','REGISTER','NAME:sample rejection register',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','012','Sample Retention and Disposal SOP','SOP','NAME:sample retention and disposal sop',ARRAY[]::text[]),
  ('SAMPLE_MANAGEMENT','SMP','013','Sample Disposal Records','RECORDS','NAME:sample disposal records',ARRAY[]::text[]),
  ('RD','RD','001','Research Project Proposal','DOCUMENT','NAME:research project proposal',ARRAY[]::text[]),
  ('RD','RD','002','Project Plan and Timeline','PLAN','NAME:project plan and timeline',ARRAY[]::text[]),
  ('RD','RD','003','Project Progress Report','REPORT','NAME:project progress report',ARRAY[]::text[]),
  ('RD','RD','004','Research Laboratory Notebook','RECORDS','NAME:research laboratory notebook',ARRAY[]::text[]),
  ('RD','RD','005','Experiment Planning Sheet','FORM','NAME:experiment planning sheet',ARRAY[]::text[]),
  ('RD','RD','006','Equipment’s SOP','SOP','NAME:equipment s sop',ARRAY[]::text[]),
  ('RD','RD','007','Repeatability and Reproducibility Study','REPORT','NAME:repeatability and reproducibility study',ARRAY[]::text[]),
  ('RD','RD','008','Internal Control Validation Report','REPORT','NAME:internal control validation report',ARRAY[]::text[]),
  ('RD','RD','009','Assay Acceptance Criteria','DOCUMENT','NAME:assay acceptance criteria',ARRAY[]::text[]),
  ('RD','RD','010','Assay Change Control Records','RECORDS','NAME:assay change control records',ARRAY[]::text[]),
  ('QC','QC','001','Internal Quality Control SOP','SOP','NAME:internal quality control sop',ARRAY[]::text[]),
  ('QC','QC','002','Daily QC Monitoring Register','REGISTER','NAME:daily qc monitoring register',ARRAY[]::text[]),
  ('QC','QC','003','QC Deviation Register','REGISTER','NAME:qc deviation register',ARRAY[]::text[]),
  ('QC','QC','004','QC Data Review and Approval Records','RECORDS','NAME:qc data review and approval records',ARRAY[]::text[]),
  ('TESTING','TEST','001','Testing Procedure SOP','SOP','NAME:testing procedure sop',ARRAY[]::text[]),
  ('TESTING','TEST','002','Testing Request Form','FORM','NAME:testing request form',ARRAY[]::text[]),
  ('TESTING','TEST','003','Testing Worksheet','FORM','NAME:testing worksheet',ARRAY[]::text[]),
  ('TESTING','TEST','004','Examination SOPs','SOP','NAME:examination sops',ARRAY[]::text[]),
  ('TESTING','TEST','005','Result Analysis Worksheet','FORM','NAME:result analysis worksheet',ARRAY[]::text[]),
  ('TESTING','TEST','006','Test Report Template','TEMPLATE','NAME:test report template',ARRAY[]::text[]),
  ('TESTING','TEST','007','Result Reporting SOP','SOP','NAME:result reporting sop',ARRAY[]::text[]),
  ('TESTING','TEST','008','Critical Result Communication SOP','SOP','NAME:critical result communication sop',ARRAY[]::text[]),
  ('TESTING','TEST','009','Turnaround Time Monitoring Register','REGISTER','NAME:turnaround time monitoring register',ARRAY[]::text[]),
  ('IT_LIS','IT','001','IT & LIS policies','POLICY','TYPE:POLICY',ARRAY['access control policy']::text[]),
  ('IT_LIS','IT','002','IT & LIS standard operating procedures','SOP','TYPE:SOP',ARRAY['data integrity sop','data backup sop']::text[]),
  ('IT_LIS','IT','003','IT & LIS plans','PLAN','TYPE:PLAN',ARRAY['disaster recovery plan']::text[]),
  ('IT_LIS','IT','004','User Access Register','REGISTER','NAME:user access register',ARRAY[]::text[]),
  ('IT_LIS','IT','005','IT & LIS records','RECORDS','TYPE:RECORDS',ARRAY['software validation records','data recovery testing records']::text[]),
  ('IT_LIS','IT','006','Backup Monitoring Register','REGISTER','NAME:backup monitoring register',ARRAY[]::text[]),
  ('IT_LIS','IT','007','IT Incident Register','REGISTER','NAME:it incident register',ARRAY[]::text[]),
  ('IT_LIS','IT','008','IT & Automation audit reports','REPORT','TYPE:REPORT',ARRAY['it automation daily alternate day audit roster','weekly it automation audit report']::text[]);

create temporary table qms_127_triggers on commit drop as
select c.oid::regclass as table_name, t.tgname
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and not t.tgisinternal
   and t.tgenabled = 'O'
   and c.relname in ('qms_storage_objects','qms_submissions','qms_document_versions',
                     'qms_completed_audits','qms_documents','qms_form_issues',
                     'qms_files','qms_uploaded_documents');

do $$
declare r record;
begin
  for r in select * from qms_127_triggers loop
    execute format('alter table %s disable trigger %I', r.table_name, r.tgname);
  end loop;
end;
$$;

create or replace function public.qms_normalize_file_name(p_name text)
returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(lower(coalesce(split_part(p_name, ' -- ', 1), '')), '[^[:alnum:]]+', ' ', 'g'));
$$;

create or replace function public.qms_department_file_prefix(p_department_id uuid)
returns text language sql stable set search_path = public as $$
  select dep.prefix
    from public.qms_departments d
    join (values
      ('MANAGEMENT','MGMT'), ('QA','QA'), ('HR','HR'), ('FACILITIES','LAB'),
      ('EQUIPMENT_TECHNICAL','EQP'), ('QC_STORES','RGNT'), ('SAMPLE_MANAGEMENT','SMP'),
      ('RD','RD'), ('QC','QC'), ('TESTING','TEST'), ('IT_LIS','IT')
    ) dep(code, prefix) on dep.code = d.code
   where d.id = p_department_id;
$$;

create or replace function public.qms_effective_file_type(
  p_department_id uuid, p_name text, p_type text
)
returns text language sql stable set search_path = public as $$
  select case
    when exists (select 1 from public.qms_departments d where d.id = p_department_id and d.code = 'IT_LIS')
     and upper(coalesce(p_type, '')) in ('REPORT', 'DOCUMENT')
     and (
       public.qms_normalize_file_name(p_name) = 'plan'
       or public.qms_normalize_file_name(p_name) like '% plan'
       or public.qms_normalize_file_name(p_name) like '%audit plan mitigation strategy'
     )
    then 'PLAN'
    when upper(p_type) = 'RECORD' then 'RECORDS'
    when upper(p_type) = 'REPORTS' then 'REPORT'
    else upper(p_type)
  end;
$$;

create or replace function public.qms_file_source_year(p_department_id uuid, p_year text)
returns text language sql stable set search_path = public as $$
  select f.financial_year
    from public.qms_files f
   where f.department_id = p_department_id
     and f.file_key is not null
     and f.financial_year is not null
   order by (f.financial_year = p_year) desc,
            (f.financial_year < p_year) desc,
            case when f.financial_year <= p_year then f.financial_year end desc,
            f.financial_year asc
   limit 1;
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
           '30M/' || p_year || '/' || v_prefix || '/' || split_part(f.file_number, '/', 4),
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
      select coalesce(max(split_part(f.file_number, '/', 4)::integer), 0) + 1 as n
        from public.qms_files f
       where f.department_id = p_department_id
         and f.file_key is not null
         and f.financial_year = public.qms_file_source_year(p_department_id, p_year)
         and split_part(f.file_number, '/', 4) ~ '^[0-9]+$'
    ) numbers;
$$;

create or replace function public.qms_find_document_file(
  p_department_id uuid,
  p_name text,
  p_type text,
  p_year text,
  p_code text default null
)
returns uuid language plpgsql stable set search_path = public as $$
declare
  v_department text;
  v_type text;
  v_name text := public.qms_normalize_file_name(p_name);
  v_year text;
  v_id uuid;
begin
  select code into v_department from public.qms_departments where id = p_department_id;
  v_year := public.qms_file_source_year(p_department_id, p_year);
  v_type := public.qms_effective_file_type(p_department_id, p_name, p_type);

  if p_code is not null then
    select f.id into v_id
      from public.qms_form_issues i
      join public.qms_files issued on issued.id = i.qms_file_id
      join public.qms_files f
        on f.department_id = issued.department_id
       and f.file_key = issued.file_key
       and f.financial_year = v_year
     where i.department_id = p_department_id
       and upper(i.document_id) = upper(btrim(p_code))
     limit 1;
    if v_id is not null then return v_id; end if;
  end if;

  if v_department = 'IT_LIS' and v_type is not null and v_type <> 'REGISTER' then
    select f.id into v_id from public.qms_files f
     where f.department_id = p_department_id
       and f.financial_year = v_year
       and f.file_key = 'TYPE:' || v_type;
    return v_id;
  end if;

  select f.id into v_id
    from public.qms_files f
   where f.department_id = p_department_id
     and f.financial_year = v_year
     and f.file_key is not null
     and (
       f.file_key = 'NAME:' || v_name
       or public.qms_normalize_file_name(f.file_name) = v_name
       or v_name = any(f.name_aliases)
     )
     and (v_department <> 'IT_LIS' or f.file_type = 'REGISTER')
   order by (f.file_key = 'NAME:' || v_name) desc, f.file_number
   limit 1;
  return v_id;
end;
$$;

create or replace function public.qms_resolve_document_file(
  p_department_id uuid,
  p_name text,
  p_type text,
  p_year text,
  p_code text default null
)
returns uuid language plpgsql set search_path = public as $$
declare
  v_id uuid;
  v_department text;
  v_type text;
  v_name text := btrim(coalesce(split_part(p_name, ' -- ', 1), ''));
  v_key text;
begin
  if public.qms_department_file_prefix(p_department_id) is null or p_year is null then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('qms_files:' || p_department_id::text, 0));
  perform public.qms_seed_department_files(p_department_id, p_year);

  v_id := public.qms_find_document_file(p_department_id, p_name, p_type, p_year, p_code);
  if v_id is not null then return v_id; end if;

  select code into v_department from public.qms_departments where id = p_department_id;
  v_type := coalesce(nullif(public.qms_effective_file_type(p_department_id, p_name, p_type), ''), 'DOCUMENT');
  if v_name = '' then v_name := coalesce(nullif(btrim(p_code), ''), 'Document'); end if;

  if v_department = 'IT_LIS' and v_type <> 'REGISTER' then
    v_key := 'TYPE:' || v_type;
    v_name := 'IT & LIS ' || case v_type
      when 'POLICY' then 'policies'
      when 'SOP' then 'standard operating procedures'
      when 'PLAN' then 'plans'
      when 'REPORT' then 'reports'
      when 'DOCUMENT' then 'general documents'
      when 'FORM' then 'forms'
      when 'MANUAL' then 'manuals'
      when 'RECORDS' then 'records'
      when 'TEMPLATE' then 'templates'
      when 'SCHEDULE' then 'schedules'
      else lower(v_type)
    end;
  else
    v_key := 'NAME:' || public.qms_normalize_file_name(v_name);
  end if;

  insert into public.qms_files
    (department_id, file_number, file_name, file_type, financial_year, file_key)
  values (
    p_department_id, public.qms_next_file_number(p_department_id, p_year),
    v_name, v_type, p_year, v_key
  )
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.qms_align_document_code(
  p_department_id uuid,
  p_code text,
  p_file_id uuid
)
returns text language plpgsql set search_path = public as $$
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
    substring(v_code from '^30M/[0-9]{2}-[0-9]{2}/[^/]+/[0-9]+/(.+)$'),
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
$$;

-- Seed the corrected file register for every financial year already present.
create temporary table qms_127_years on commit drop as
select distinct financial_year as year
  from public.qms_files where financial_year is not null
union select financial_year from public.qms_form_issues
union select public.qms_financial_year(now());

insert into public.qms_files
  (department_id, file_number, file_name, file_type, financial_year, file_key, name_aliases)
select d.id, '30M/' || y.year || '/' || s.prefix || '/' || s.series,
       s.file_name, s.file_type, y.year, s.file_key, s.name_aliases
  from qms_127_seed s
  join public.qms_departments d on d.code = s.department_code
 cross join qms_127_years y
on conflict (department_id, file_number) do update
   set file_name = excluded.file_name,
       file_type = excluded.file_type,
       financial_year = excluded.financial_year,
       file_key = excluded.file_key,
       name_aliases = excluded.name_aliases,
       updated_at = now();

create or replace function public.qms_form_file_key(p_template_code text)
returns text language sql immutable set search_path = public as $$
  select case p_template_code
    when 'IT_DAILY_AUDIT_ROSTER' then 'TYPE:REPORT'
    when 'IT_WEEKLY_AUDIT_REPORT' then 'TYPE:REPORT'
    when 'FACILITY_DAILY_AUDIT_ROSTER' then 'NAME:lab daily audit roster'
    when 'FACILITY_WEEKLY_AUDIT_ROSTER' then 'NAME:qc weekly audit plan'
  end;
$$;

-- Collect every existing document identifier before changing any of them.
create temporary table qms_127_map (
  department_id uuid not null,
  old_code text not null,
  document_name text,
  document_type text,
  file_id uuid,
  new_code text,
  temporary_code text not null default ('MIGRATION/' || gen_random_uuid()::text),
  priority integer not null,
  created_at timestamptz,
  primary key (department_id, old_code)
) on commit drop;

insert into qms_127_map
  (department_id, old_code, document_name, document_type, priority, created_at)
select distinct on (x.department_id, upper(x.code))
       x.department_id, upper(x.code), x.name, x.type, x.priority, x.created_at
  from (
    select i.department_id, i.document_id as code, i.document_title as name,
           i.document_type as type, 1 as priority, i.created_at
      from public.qms_form_issues i
    union all
    select d.department_id, d.document_code, d.document_name, t.code, 2, d.created_at
      from public.qms_documents d
      join public.qms_document_types t on t.id = d.document_type_id
    union all
    select s.department_id, s.proposed_document_code, s.proposed_document_name, t.code, 3, s.created_at
      from public.qms_submissions s
      left join public.qms_document_types t on t.id = s.document_type_id
     where s.submission_kind = 'NEW_DOCUMENT'
    union all
    select a.department_id, a.document_code, a.title, 'REPORT', 4, a.created_at
      from public.qms_completed_audits a
    union all
    select u.department_id, u.document_code, u.document_name, u.document_type, 5, u.created_at
      from public.qms_uploaded_documents u
  ) x
 where nullif(btrim(x.code), '') is not null
   and public.qms_department_file_prefix(x.department_id) is not null
 order by x.department_id, upper(x.code), x.priority, x.created_at;

do $$
declare
  r record;
  v_issue public.qms_form_issues%rowtype;
  v_year text;
  v_file uuid;
begin
  for r in select * from qms_127_map order by priority, created_at, old_code loop
    select * into v_issue from public.qms_form_issues i
     where i.department_id = r.department_id and upper(i.document_id) = r.old_code
     limit 1;
    v_file := null;
    if v_issue.id is not null then
      perform public.qms_seed_department_files(r.department_id, v_issue.financial_year);
      select f.id into v_file from public.qms_files f
       where f.department_id = r.department_id
         and f.financial_year = v_issue.financial_year
         and f.file_key = public.qms_form_file_key(v_issue.template_code);
    end if;
    if v_file is null then
      v_year := public.qms_document_file_year(r.department_id, r.old_code, coalesce(r.created_at, now()));
      -- Ignore links to issued forms until their corrected files have been assigned.
      v_file := public.qms_resolve_document_file(
        r.department_id, r.document_name, r.document_type, v_year, null
      );
    end if;
    update qms_127_map set file_id = v_file
     where department_id = r.department_id and old_code = r.old_code;
  end loop;
end;
$$;

-- Move existing identifiers aside so renumbering cannot collide with another existing document.
update public.qms_documents d set document_code = m.temporary_code
  from qms_127_map m where d.department_id = m.department_id and upper(d.document_code) = m.old_code;
update public.qms_form_issues i set document_id = m.temporary_code
  from qms_127_map m where i.department_id = m.department_id and upper(i.document_id) = m.old_code;
update public.qms_submissions s set proposed_document_code = m.temporary_code
  from qms_127_map m where s.department_id = m.department_id and upper(s.proposed_document_code) = m.old_code;
update public.qms_completed_audits a set document_code = m.temporary_code
  from qms_127_map m where a.department_id = m.department_id and upper(a.document_code) = m.old_code;
update public.qms_uploaded_documents u set document_code = m.temporary_code
  from qms_127_map m where u.department_id = m.department_id and upper(u.document_code) = m.old_code;

do $$
declare r record;
begin
  for r in select * from qms_127_map order by priority, created_at, old_code loop
    update qms_127_map m
       set new_code = public.qms_align_document_code(r.department_id, r.old_code, r.file_id)
     where m.department_id = r.department_id and m.old_code = r.old_code;

    update public.qms_documents d
       set document_code = m.new_code, qms_file_id = m.file_id
      from qms_127_map m
     where m.department_id = r.department_id and m.old_code = r.old_code
       and d.department_id = m.department_id and d.document_code = m.temporary_code;

    update public.qms_form_issues i
       set document_id = m.new_code,
           qms_file_id = m.file_id,
           file_number = f.file_number,
           document_type = case when i.template_code = 'FACILITY_WEEKLY_AUDIT_ROSTER'
                                 and i.document_title like 'QC – Weekly audit plan%'
                                then 'PLAN' else i.document_type end
      from qms_127_map m
      join public.qms_files f on f.id = m.file_id
     where m.department_id = r.department_id and m.old_code = r.old_code
       and i.department_id = m.department_id and i.document_id = m.temporary_code;

    update public.qms_submissions s set proposed_document_code = m.new_code
      from qms_127_map m
     where m.department_id = r.department_id and m.old_code = r.old_code
       and s.department_id = m.department_id and s.proposed_document_code = m.temporary_code;
    update public.qms_completed_audits a
       set document_code = m.new_code, file_number = f.file_number
      from qms_127_map m join public.qms_files f on f.id = m.file_id
     where m.department_id = r.department_id and m.old_code = r.old_code
       and a.department_id = m.department_id and a.document_code = m.temporary_code;
    update public.qms_uploaded_documents u
       set document_code = m.new_code, qms_file_id = m.file_id, file_number = f.file_number
      from qms_127_map m join public.qms_files f on f.id = m.file_id
     where m.department_id = r.department_id and m.old_code = r.old_code
       and u.department_id = m.department_id and u.document_code = m.temporary_code;
  end loop;
end;
$$;

-- Correct IT audit plans that were previously uploaded as reports.
update public.qms_documents d
   set document_type_id = p.id
  from public.qms_document_types t, public.qms_document_types p, public.qms_files f
 where t.id = d.document_type_id
   and p.code = 'PLAN'
   and f.id = d.qms_file_id
   and f.file_type = 'PLAN'
   and upper(t.code) <> 'PLAN'
   and public.qms_effective_file_type(d.department_id, d.document_name, t.code) = 'PLAN';

update public.qms_submissions s
   set document_type_id = p.id
  from public.qms_document_types t, public.qms_document_types p
 where t.id = s.document_type_id
   and p.code = 'PLAN'
   and upper(t.code) <> 'PLAN'
   and public.qms_effective_file_type(s.department_id, s.proposed_document_name, t.code) = 'PLAN';

update public.qms_form_issues i
   set form_payload = jsonb_set(
         i.form_payload, '{referenceDocument,documentId}', to_jsonb(m.new_code), false
       )
  from qms_127_map m
 where m.department_id = i.department_id
   and upper(i.form_payload #>> '{referenceDocument,documentId}') = m.old_code;

create or replace function public.qms_link_file()
returns trigger language plpgsql set search_path = public as $$
declare
  v_code text;
  v_type text;
  v_year text;
  v_id uuid;
  v_time timestamptz;
  v_file public.qms_files%rowtype;
  v_issue public.qms_form_issues%rowtype;
  v_effective text;
begin
  if tg_table_name = 'qms_form_issues' then
    perform public.qms_seed_department_files(new.department_id, new.financial_year);
    select f.* into v_file from public.qms_files f
     where f.department_id = new.department_id
       and f.financial_year = new.financial_year
       and f.file_key = public.qms_form_file_key(new.template_code);
    if v_file.id is null then
      select f.* into v_file from public.qms_files f
       where f.id = public.qms_resolve_document_file(
         new.department_id, new.document_title, new.document_type, new.financial_year, null
       );
    end if;
    if v_file.id is null then
      raise exception 'Unable to assign a File ID to form %', new.template_code;
    end if;
    new.qms_file_id := v_file.id;
    new.file_number := v_file.file_number;
    new.document_id := public.qms_align_document_code(new.department_id, new.document_id, v_file.id);
    return new;
  end if;

  v_code := upper(btrim(new.document_code));
  select upper(t.code) into v_type from public.qms_document_types t where t.id = new.document_type_id;

  if tg_op = 'UPDATE' then
    if old.department_id = new.department_id
       and old.document_name = new.document_name
       and old.document_type_id = new.document_type_id
       and old.document_code = new.document_code then
      select f.* into v_file from public.qms_files f
       where f.id = old.qms_file_id and f.department_id = new.department_id
         and f.file_key is not null;
      if v_file.id is not null then
        new.qms_file_id := v_file.id;
        return new;
      end if;
    end if;
    select f.financial_year into v_year from public.qms_files f
     where f.id = old.qms_file_id and f.department_id = new.department_id;
  end if;

  if v_year is null then
    select coalesce(o.uploaded_at, o.created_at) into v_time
      from public.qms_submissions s
      join public.qms_storage_objects o on o.id = s.storage_object_id
     where s.department_id = new.department_id
       and (s.document_id = new.id
            or (s.submission_kind = 'NEW_DOCUMENT' and upper(s.proposed_document_code) = v_code))
     order by coalesce(o.uploaded_at, o.created_at), o.id
     limit 1;
    v_year := public.qms_document_file_year(
      new.department_id, v_code, coalesce(v_time, new.created_at, now())
    );
  end if;

  v_id := public.qms_resolve_document_file(
    new.department_id, new.document_name, v_type, v_year, v_code
  );
  if v_id is null then
    raise exception 'Unable to assign a File ID to document %', new.document_name;
  end if;

  new.qms_file_id := v_id;
  select * into v_issue from public.qms_form_issues i
   where i.department_id = new.department_id and upper(i.document_id) = v_code limit 1;
  if v_issue.id is null then
    new.document_code := public.qms_align_document_code(new.department_id, v_code, v_id);
  end if;

  v_effective := public.qms_effective_file_type(new.department_id, new.document_name, v_type);
  if v_effective is distinct from v_type and v_effective = 'PLAN' then
    select t.id into new.document_type_id from public.qms_document_types t where t.code = 'PLAN';
    if new.document_type_id is null then
      raise exception 'The PLAN document type is not configured.';
    end if;
  end if;

  if new.document_code <> v_code then
    update public.qms_submissions s
       set proposed_document_code = new.document_code,
           document_type_id = case when s.submission_kind = 'NEW_DOCUMENT'
                                   then new.document_type_id else s.document_type_id end
     where s.department_id = new.department_id
       and (s.document_id = new.id
            or (s.submission_kind = 'NEW_DOCUMENT' and upper(s.proposed_document_code) = v_code));
    update public.qms_completed_audits a
       set document_code = new.document_code,
           file_number = (select f.file_number from public.qms_files f where f.id = v_id)
     where a.department_id = new.department_id and upper(a.document_code) = v_code;
    update public.qms_uploaded_documents u
       set document_code = new.document_code
     where u.department_id = new.department_id and upper(u.document_code) = v_code;
  end if;
  return new;
end;
$$;

create or replace function public.qms_align_submission_file()
returns trigger language plpgsql set search_path = public as $$
declare
  v_type text;
  v_effective text;
  v_year text;
  v_file uuid;
begin
  if new.submission_kind <> 'NEW_DOCUMENT'
     or public.qms_department_file_prefix(new.department_id) is null then
    return new;
  end if;
  select upper(t.code) into v_type from public.qms_document_types t where t.id = new.document_type_id;
  v_year := public.qms_document_file_year(new.department_id, new.proposed_document_code, now());
  v_file := public.qms_resolve_document_file(
    new.department_id, new.proposed_document_name, v_type, v_year, new.proposed_document_code
  );
  if not exists (
    select 1 from public.qms_form_issues i
     where i.department_id = new.department_id
       and upper(i.document_id) = upper(btrim(new.proposed_document_code))
  ) then
    new.proposed_document_code := public.qms_align_document_code(
      new.department_id, new.proposed_document_code, v_file
    );
  end if;
  v_effective := public.qms_effective_file_type(new.department_id, new.proposed_document_name, v_type);
  if v_effective is distinct from v_type and v_effective = 'PLAN' then
    select t.id into new.document_type_id from public.qms_document_types t where t.code = 'PLAN';
    if new.document_type_id is null then
      raise exception 'The PLAN document type is not configured.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists qms_submissions_align_file on public.qms_submissions;
create trigger qms_submissions_align_file
  before insert on public.qms_submissions
  for each row execute procedure public.qms_align_submission_file();

-- Prevent an earlier deployed backend from recreating the previous type-based file register.
create or replace function public.qms_ignore_legacy_file_seed()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.file_key is null and public.qms_department_file_prefix(new.department_id) is not null then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists qms_files_ignore_legacy_seed on public.qms_files;
create trigger qms_files_ignore_legacy_seed
  before insert on public.qms_files
  for each row execute procedure public.qms_ignore_legacy_file_seed();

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
  if v_file is null then
    v_file := i.qms_file_id;
  end if;
  if v_file is null and v_type is not null then
    v_year := public.qms_document_file_year(
      o.department_id, v_code, coalesce(o.uploaded_at, o.created_at)
    );
    v_file := public.qms_resolve_document_file(o.department_id, v_name, v_type, v_year, v_code);
  end if;
  if v_file is null then
    v_file := u.qms_file_id;
  end if;

  select f.file_number into v_file_number from public.qms_files f
   where f.id = v_file and f.department_id = o.department_id;
  if v_file_number is null then v_file := null; end if;

  if a.id is not null and v_file_number is not null
     and a.file_number is distinct from v_file_number then
    update public.qms_completed_audits set file_number = v_file_number where id = a.id;
  end if;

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
  before insert or update of document_code, document_name, department_id, document_type_id, lifecycle_status, qms_file_id
  on public.qms_documents
  for each row execute procedure public.qms_link_file();

-- Synchronize uploads, including standalone uploads without a Document ID.
select public.qms_sync_uploaded_document(storage_object_id)
  from public.qms_uploaded_documents
 order by storage_object_id;

do $$
declare r record;
begin
  if exists (
    select 1 from public.qms_files f
     where f.file_key is null
       and public.qms_department_file_prefix(f.department_id) is not null
       and (
         exists (select 1 from public.qms_documents d where d.qms_file_id = f.id)
         or exists (select 1 from public.qms_form_issues i where i.qms_file_id = f.id)
         or exists (select 1 from public.qms_uploaded_documents u where u.qms_file_id = f.id)
       )
  ) then
    raise exception 'Some documents are still linked to the previous file register.';
  end if;

  delete from public.qms_files f
   where f.file_key is null
     and public.qms_department_file_prefix(f.department_id) is not null;

  for r in select id from public.qms_files order by id loop
    perform public.qms_refresh_file_count(r.id);
  end loop;

  for r in select * from qms_127_triggers loop
    execute format('alter table %s enable trigger %I', r.table_name, r.tgname);
  end loop;

  for r in
    select p.oid::regprocedure as signature
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'qms_normalize_file_name','qms_department_file_prefix','qms_effective_file_type',
         'qms_file_source_year','qms_seed_department_files','qms_next_file_number',
         'qms_find_document_file','qms_resolve_document_file','qms_align_document_code',
         'qms_form_file_key','qms_link_file','qms_align_submission_file',
         'qms_ignore_legacy_file_seed','qms_sync_uploaded_document'
       )
  loop
    execute format('alter function %s owner to hr_app', r.signature);
  end loop;
end;
$$;

drop function public.qms_file_for_document_type(uuid, text, text, boolean);

commit;

notify pgrst, 'reload schema';
