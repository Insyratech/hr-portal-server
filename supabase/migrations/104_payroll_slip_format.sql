-- Salary slip layout chosen at calculate time.
-- legacy = existing landscape slip; new_regime = playground-style portrait + tax section.
-- Historical runs without this column behave as legacy after default.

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

-- Frozen YTD / tax / leave display for new_regime slips (immutable after calculate).
alter table public.salary_slips
  add column if not exists regime_snapshot jsonb;

comment on column public.payroll_runs.slip_format is
  'legacy | new_regime — chosen when payroll is calculated.';

comment on column public.salary_slips.slip_format is
  'Copied from the payroll run at calculate time.';

comment on column public.salary_slips.regime_snapshot is
  'new_regime only: YTD lines, leave balances, tax breakdown, net in words.';
