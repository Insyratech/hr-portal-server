-- One-off (Supabase SQL editor). Same as migration 108.
-- Optional Shift allowance column for new-regime payslips.

alter table public.salary_slips
  add column if not exists shift_allowance numeric(12, 2) not null default 0;

comment on column public.salary_slips.shift_allowance is
  'Shift allowance for the month (0 when none). Shown on new-regime slip only when > 0.';
