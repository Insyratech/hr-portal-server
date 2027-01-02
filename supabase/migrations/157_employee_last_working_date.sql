-- Last day the employee remained on rolls. Attendance and payroll stop after this date.
-- Inactive leavers stay eligible for a month when last_working_date is on or after that month start.

begin;

alter table public.employees
  add column if not exists last_working_date date;

alter table public.employees
  drop constraint if exists employees_last_working_date_check;

alter table public.employees
  add constraint employees_last_working_date_check
  check (
    last_working_date is null
    or last_working_date >= joining_date
  );

notify pgrst, 'reload schema';

commit;
