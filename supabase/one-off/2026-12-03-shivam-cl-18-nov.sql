-- One-off (Supabase SQL editor).
-- Shivam Shekhar (20250014): backfill APPROVED Casual Leave on 2026-11-18.
-- He could not apply CL in portal (prior leave still pending/blocked).
-- Attendance currently ABSENT / FULL_LOP 1 → set to paid Casual Leave, LOP 0.
-- Debits CL balance (available 4 → 3).
--
-- Run STEP 1, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select e.id, e.employee_code, e.full_name
from public.employees e
where e.employee_code = '20250014';

select lt.code, a.allocated, a.used, a.available, a.id as allocation_id
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250014'
  and a.period = '2026'
  and lt.code = 'CL';

select la.id, lt.code, la.status, la.start_date, la.end_date, la.quantity, la.reason
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20250014'
  and la.start_date <= date '2026-11-18'
  and la.end_date >= date '2026-11-18'
order by la.created_at desc;

select
  d.attendance_date, d.status, d.leave_type_name, d.final_lop, d.hr_action, i.status as import_status
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = '20250014'
  and i.period = '2026-11'
  and d.attendance_date = date '2026-11-18';

-- =============================================================================
-- STEP 2 — approve CL + update Nov attendance
-- =============================================================================

begin;

do $$
declare
  v_emp_id uuid;
  v_emp_name text;
  v_leave_date date := date '2026-11-18';
  v_qty numeric(8, 2) := 1;
  v_cl_type_id uuid := '00000000-0000-4000-8000-000000000101';
  v_policy_version_id uuid := '01e584cf-727b-482b-bb82-6fe29af3cf2b';
  v_alloc_id uuid;
  v_avail numeric;
  v_app_id uuid;
  v_result jsonb;
begin
  select e.id, e.full_name into v_emp_id, v_emp_name
  from public.employees e
  where e.status = 'active' and e.employee_code = '20250014';

  if v_emp_id is null then
    raise exception 'Shivam Shekhar (20250014) not found';
  end if;

  if exists (
    select 1
    from public.leave_applications la
    where la.employee_id = v_emp_id
      and la.status in ('PENDING', 'APPROVED')
      and la.start_date <= v_leave_date
      and la.end_date >= v_leave_date
  ) then
    raise exception '% already has PENDING/APPROVED leave covering %', v_emp_name, v_leave_date;
  end if;

  select a.id, a.available into v_alloc_id, v_avail
  from public.leave_allocations a
  where a.employee_id = v_emp_id
    and a.leave_type_id = v_cl_type_id
    and a.period = '2026';

  if v_alloc_id is null then
    raise exception 'CL allocation missing for %', v_emp_name;
  end if;

  if v_avail + 1e-9 < v_qty then
    raise exception '% CL available=% — need %', v_emp_name, v_avail, v_qty;
  end if;

  select public.apply_leave_application(
    v_emp_id,
    v_cl_type_id,
    v_policy_version_id,
    v_leave_date,
    v_leave_date,
    'full',
    v_qty,
    'Manual HR backfill: CL on 2026-11-18 (could not apply in portal while prior leave was pending).',
    null,
    null,
    'APPROVED',
    '2026',
    7,
    false
  ) into v_result;

  v_app_id := (v_result->>'id')::uuid;

  insert into public.leave_approvals (
    application_id, step_order, approver_role, status, comment, decided_at
  ) values (
    v_app_id,
    1,
    'HR_MANAGER',
    'APPROVED',
    'Manual backfill by HR — portal apply blocked by prior leave.',
    now()
  );

  update public.attendance_day_reviews d
  set
    status = 'LEAVE',
    leave_type_name = 'Casual Leave',
    leave_paid = true,
    leave_duration = 'full',
    proposed_lop = 0,
    final_lop = 0,
    hr_action = 'NO_LOP',
    needs_hr_decision = false,
    skipped_from_lop = true,
    reason = 'Manual CL backfill 2026-11-18 (approved; was ABSENT/LOP).',
    updated_at = now()
  from public.attendance_imports i
  where d.import_id = i.id
    and d.employee_id = v_emp_id
    and d.attendance_date = v_leave_date
    and i.period = '2026-11'
    and i.status in ('PARSED', 'IN_REVIEW');

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, new_values)
  values (
    v_emp_id,
    'leave.manual_cl_backfill',
    'leave_application',
    v_app_id,
    jsonb_build_object(
      'employeeId', v_emp_id,
      'employeeName', v_emp_name,
      'leaveDate', v_leave_date,
      'leaveType', 'CL',
      'quantity', v_qty,
      'note', 'CL approved + Nov attendance cleared from ABSENT/LOP'
    )
  );

  raise notice 'Shivam CL backfill: date=% app=% CL-1 attendance LOP cleared', v_leave_date, v_app_id;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select la.id, lt.code, la.status, la.start_date, la.quantity, la.reason
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20250014'
  and la.start_date = date '2026-11-18';

select lt.code, a.used, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250014'
  and a.period = '2026'
  and lt.code = 'CL';

select d.attendance_date, d.status, d.leave_type_name, d.leave_paid, d.final_lop, d.hr_action, d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = '20250014'
  and i.period = '2026-11'
  and d.attendance_date = date '2026-11-18';
