-- Optional Shift allowance on salary slips (variable earning; entered at calculate).
-- New-regime payslip shows the line only when amount > 0.

alter table public.salary_slips
  add column if not exists shift_allowance numeric(12, 2) not null default 0;

comment on column public.salary_slips.shift_allowance is
  'Shift allowance for the month (0 when none). Shown on new-regime slip only when > 0.';
