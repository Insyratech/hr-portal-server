-- Store the multiplex targets selected on a PCR usage log.
-- Each selected name is Target 1 to Target 20, IC 225bp, or IC 100bp.

begin;

alter table public.inventory_lab_usage_submissions
  add column if not exists pcr_targets text[];

alter table public.inventory_lab_usage_submissions
  drop constraint if exists inventory_lab_usage_pcr_targets_check;

alter table public.inventory_lab_usage_submissions
  add constraint inventory_lab_usage_pcr_targets_check
  check (
    pcr_targets is null
    or (
      cardinality(pcr_targets) >= 2
      and cardinality(pcr_targets) <= 20
    )
  );

comment on column public.inventory_lab_usage_submissions.pcr_targets is
  'Selected multiplex targets. Each value is Target 1 to Target 20, IC 225bp, or IC 100bp.';

commit;

notify pgrst, 'reload schema';
