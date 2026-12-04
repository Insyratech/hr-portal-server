-- Per-slip publish: hold some employees while releasing others in the same month.
-- Run status gains PARTIALLY_PUBLISHED when at least one slip is live but not all.

alter table public.salary_slips
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references public.employees (id) on delete set null;

comment on column public.salary_slips.published_at is
  'When set, the employee can see this slip. Null = calculated but not released.';

alter table public.payroll_runs
  drop constraint if exists payroll_runs_status_check;

alter table public.payroll_runs
  add constraint payroll_runs_status_check
  check (status in ('DRAFT', 'CALCULATED', 'PARTIALLY_PUBLISHED', 'PUBLISHED'));

-- Backfill: slips on already-published runs are treated as published.
update public.salary_slips s
set
  published_at = coalesce(s.published_at, r.published_at, r.calculated_at, now()),
  published_by = coalesce(s.published_by, r.published_by)
from public.payroll_runs r
where s.run_id = r.id
  and r.status = 'PUBLISHED'
  and s.published_at is null;

drop policy if exists salary_slips_select on public.salary_slips;
create policy salary_slips_select on public.salary_slips for select to authenticated
  using (
    public.authorize('payroll.view')
    or public.authorize('payroll.manage')
    or exists (
      select 1 from public.employees e
      where e.id = employee_id
        and e.user_id = auth.uid()
        and published_at is not null
    )
  );

notify pgrst, 'reload schema';
