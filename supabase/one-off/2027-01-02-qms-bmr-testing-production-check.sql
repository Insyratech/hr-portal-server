-- Read-only check after applying 155_qms_bmr_testing_production.sql.
-- Expected:
--   QC/Stores BMR stays on 30M/26-27/QAQC/REA/003
--   Testing BMR is 30M/26-27/TEST/RPT/017
--   Production BMR is 30M/26-27/PROD/001
--   qms_bmr_records has template_code and unique (template_code, financial_year, sequence_no)

select public.qms_form_file_key('REAGENT_BMR') as reagent_bmr_key,
       public.qms_form_file_key('TESTING_BMR') as testing_bmr_key,
       public.qms_form_file_key('PRODUCTION_BMR') as production_bmr_key;

select d.code as department_code,
       f.file_number,
       f.file_name,
       f.file_key,
       f.financial_year
  from public.qms_files f
  join public.qms_departments d on d.id = f.department_id
 where f.file_key in (
         'NAME:reagent preparation sheet',
         'NAME:testing batch manufacturing record',
         'NAME:production batch manufacturing record'
       )
 order by d.code, f.financial_year, f.file_number;

select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'qms_bmr_records'
   and column_name = 'template_code';

select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where conrelid = 'public.qms_bmr_records'::regclass
   and conname in (
         'qms_bmr_records_sequence_unique',
         'qms_bmr_records_template_code_check'
       )
 order by conname;

select template_code, count(*) as records
  from public.qms_bmr_records
 group by template_code
 order by template_code;
