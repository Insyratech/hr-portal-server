-- One evening leave-approval digest per responsible person per IST date.
-- The 8:00 pm job claims this row before sending mail, in-app alert, and push.

create table if not exists public.leave_approval_reminder_log (
  employee_id uuid not null references public.employees (id) on delete cascade,
  reminder_date date not null,
  created_at timestamptz not null default now(),
  primary key (employee_id, reminder_date)
);

alter table public.leave_approval_reminder_log enable row level security;

drop policy if exists leave_approval_reminder_log_select on public.leave_approval_reminder_log;
create policy leave_approval_reminder_log_select on public.leave_approval_reminder_log
  for select to authenticated
  using (
    exists (select 1 from public.employees e where e.id = employee_id and e.user_id = auth.uid())
  );

grant all on public.leave_approval_reminder_log to service_role;

notify pgrst, 'reload schema';
