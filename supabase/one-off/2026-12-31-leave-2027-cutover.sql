-- 2027 leave cutover. Do not rewrite 2026 allocation quantities.
-- Run after 138_leave_policy_2027.sql.
-- 2027 balances are created by the calendar job on/after 2027-01-01.

update public.employees
set gender = 'female'
where id = '4a788d23-0b1f-4244-a7d8-cdd10467010d'
  and full_name = 'Badur Chakritha';

update public.employees
set status = 'inactive'
where id in (
  '8eb2b9cd-4a53-4803-851e-552e4b42adc0', -- Dheetan Parth Sarthi
  'a9d32fcf-180f-47ff-ac6a-267b190f5b36', -- Priyanka Devi
  '3ae76d2b-c234-4f04-a232-5b2800b051cd'  -- Venkata Sai Nikitha Teku
)
and status = 'active';

update public.project_member_history
set left_at = now(),
    left_reason = 'employee_deactivate'
where employee_id in (
  '8eb2b9cd-4a53-4803-851e-552e4b42adc0',
  'a9d32fcf-180f-47ff-ac6a-267b190f5b36',
  '3ae76d2b-c234-4f04-a232-5b2800b051cd'
)
and left_at is null;

delete from public.project_members
where employee_id in (
  '8eb2b9cd-4a53-4803-851e-552e4b42adc0',
  'a9d32fcf-180f-47ff-ac6a-267b190f5b36',
  '3ae76d2b-c234-4f04-a232-5b2800b051cd'
);

update public.projects
set lead_employee_id = null
where lead_employee_id in (
  '8eb2b9cd-4a53-4803-851e-552e4b42adc0',
  'a9d32fcf-180f-47ff-ac6a-267b190f5b36',
  '3ae76d2b-c234-4f04-a232-5b2800b051cd'
);
