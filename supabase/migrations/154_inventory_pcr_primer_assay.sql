-- Store singleplex or multiplex, and the target count, on each PCR usage log.
-- Notes still carry the same text so the log stays readable before this migration.

begin;

alter table public.inventory_lab_usage_submissions
  add column if not exists pcr_primer_assay text,
  add column if not exists pcr_target_count integer;

alter table public.inventory_lab_usage_submissions
  drop constraint if exists inventory_lab_usage_pcr_primer_assay_check;
alter table public.inventory_lab_usage_submissions
  add constraint inventory_lab_usage_pcr_primer_assay_check
  check (
    pcr_primer_assay is null
    or pcr_primer_assay in ('singleplex', 'multiplex')
  );

alter table public.inventory_lab_usage_submissions
  drop constraint if exists inventory_lab_usage_pcr_target_count_check;
alter table public.inventory_lab_usage_submissions
  add constraint inventory_lab_usage_pcr_target_count_check
  check (
    pcr_target_count is null
    or (pcr_target_count >= 1 and pcr_target_count <= 20)
  );

comment on column public.inventory_lab_usage_submissions.pcr_primer_assay is
  'PCR primer assay: singleplex or multiplex. Null when no primer was used.';
comment on column public.inventory_lab_usage_submissions.pcr_target_count is
  'PCR target count. 1 for singleplex, 2 to 20 for multiplex.';

notify pgrst, 'reload schema';

commit;
