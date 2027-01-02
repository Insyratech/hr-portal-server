-- Read-only check after applying 156_inventory_pcr_primer_targets.sql.

select column_name, data_type, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'inventory_lab_usage_submissions'
   and column_name in ('pcr_primer_assay', 'pcr_target_count', 'pcr_targets')
 order by column_name;

select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where conrelid = 'public.inventory_lab_usage_submissions'::regclass
   and conname = 'inventory_lab_usage_pcr_targets_check';

select count(*) as multiplex_logs_with_targets
  from public.inventory_lab_usage_submissions
 where pcr_primer_assay = 'multiplex'
   and pcr_targets is not null;
