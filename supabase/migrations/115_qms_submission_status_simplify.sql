-- Simplify QMS submission statuses to:
-- UPLOADED → SUBMITTED → UNDER_REVIEW → APPROVED | REJECTED
-- Migrate legacy DRAFT / CHANGES_REQUESTED / WITHDRAWN rows.

-- Drop status check first so legacy values can be rewritten.
do $$
declare
  constraint_name text;
begin
  select con.conname into constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'qms_submissions'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%status%';
  if constraint_name is not null then
    execute format('alter table public.qms_submissions drop constraint %I', constraint_name);
  end if;
end $$;

update public.qms_submissions
set status = 'UPLOADED'
where status in ('DRAFT', 'CHANGES_REQUESTED');

update public.qms_submissions
set status = 'REJECTED'
where status = 'WITHDRAWN';

alter table public.qms_submissions
  alter column status set default 'UPLOADED';

alter table public.qms_submissions
  add constraint qms_submissions_status_check
  check (status in (
    'UPLOADED',
    'SUBMITTED',
    'UNDER_REVIEW',
    'APPROVED',
    'REJECTED'
  ));

drop index if exists public.qms_submissions_open_revision_uidx;
create unique index qms_submissions_open_revision_uidx
  on public.qms_submissions (document_id)
  where document_id is not null
    and status in ('UPLOADED', 'SUBMITTED', 'UNDER_REVIEW');

notify pgrst, 'reload schema';
