-- Safe to re-run. Adds slip format + regime snapshot for new-regime payslips.

alter table public.payroll_runs
  add column if not exists slip_format text not null default 'legacy';

alter table public.payroll_runs
  drop constraint if exists payroll_runs_slip_format_check;

alter table public.payroll_runs
  add constraint payroll_runs_slip_format_check
  check (slip_format in ('legacy', 'new_regime'));

alter table public.salary_slips
  add column if not exists slip_format text not null default 'legacy';

alter table public.salary_slips
  drop constraint if exists salary_slips_slip_format_check;

alter table public.salary_slips
  add constraint salary_slips_slip_format_check
  check (slip_format in ('legacy', 'new_regime'));

alter table public.salary_slips
  add column if not exists regime_snapshot jsonb;

select column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in ('payroll_runs', 'salary_slips')
  and column_name in ('slip_format', 'regime_snapshot')
order by table_name, column_name;
