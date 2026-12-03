-- One-off (Supabase SQL editor). Raghav: record missed portal SL on 2026-11-05.
-- Context: he intended COMP (Sunday week-off work) but that was blocked by org issue.
-- So apply as normal Sick Leave against his SL balance (available 3 → 2). Do NOT create COMP.
--
-- Default leave date: 2026-11-05 (Thu). Change v_leave_date if HR meant 2026-12-05.
-- Employee: Vengalaraju Raghavaraju / 20250020
--
-- Run STEP 1 first, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select e.id, e.employee_code, e.full_name, e.status
from public.employees e
where e.status = 'active'
  and (
    e.full_name ilike '%raghavaraju%'
    or e.employee_code = '20250020'
  );

select lt.code, a.allocated, a.used, a.adjusted, a.available, a.id as allocation_id
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250020'
  and a.period = '2026'
  and lt.code in ('SL', 'CL', 'COMP')
order by lt.code;

select
  la.id, lt.code, la.status, la.start_date, la.end_date, la.duration, la.quantity, la.reason
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20250020'
  and la.start_date <= date '2026-11-05'
  and la.end_date >= date '2026-11-05'
order by la.created_at desc;

select r.id, r.kind, r.status, r.work_date, r.leave_date, r.quantity, r.reason
from public.employees e
join public.comp_off_work_requests r on r.employee_id = e.id
where e.employee_code = '20250020'
order by r.created_at desc;

-- =============================================================================
-- STEP 2 — apply APPROVED SL on 2026-11-05 (debits SL balance). No COMP.
-- =============================================================================

begin;

do $$
declare
  v_emp_id uuid;
  v_emp_name text;
  v_emp_code text;
  v_leave_date date := date '2026-11-05'; -- change to 2026-12-05 if needed
  v_qty numeric(8, 2) := 1;
  v_sl_type_id uuid := '00000000-0000-4000-8000-000000000102';
  v_policy_version_id uuid := '5dfae8b1-64a4-4bd3-828f-a5383c634272';
  v_alloc_id uuid;
  v_avail numeric;
  v_app_id uuid;
  v_result jsonb;
begin
  select e.id, e.full_name, e.employee_code
  into v_emp_id, v_emp_name, v_emp_code
  from public.employees e
  where e.status = 'active'
    and e.employee_code = '20250020';

  if v_emp_id is null then
    raise exception 'Raghav (20250020) not found';
  end if;

  -- Already has leave covering that day?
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
    and a.leave_type_id = v_sl_type_id
    and a.period = '2026';

  if v_alloc_id is null then
    raise exception 'SL allocation missing for % period 2026', v_emp_name;
  end if;

  if v_avail + 1e-9 < v_qty then
    raise exception '% SL available=% — need %', v_emp_name, v_avail, v_qty;
  end if;

  -- Uses DB RPC: inserts leave_applications APPROVED + LEAVE_APPROVED ledger + recompute
  select public.apply_leave_application(
    v_emp_id,
    v_sl_type_id,
    v_policy_version_id,
    v_leave_date,
    v_leave_date,
    'full',
    v_qty,
    'Manual HR: SL on ' || v_leave_date::text || ' (COMP Sunday week-off path blocked by org; applied against SL balance; not applied via portal).',
    null,
    null,
    'APPROVED',
    '2026',
    3,
    false
  ) into v_result;

  v_app_id := (v_result->>'id')::uuid;

  -- Portal-visible HR approval row
  insert into public.leave_approvals (
    application_id, step_order, approver_role, status, comment, decided_at
  ) values (
    v_app_id,
    1,
    'HR_MANAGER',
    'APPROVED',
    'Manual backfill by HR — COMP offset not used; balanced with SL.',
    now()
  );

  -- Attendance overlay if Nov import exists for him
  update public.attendance_day_reviews d
  set
    leave_type_name = 'Sick Leave',
    leave_paid = true,
    leave_duration = 'full',
    proposed_lop = 0,
    final_lop = 0,
    hr_action = 'NO_LOP',
    needs_hr_decision = false,
    skipped_from_lop = false,
    reason = case
      when coalesce(trim(d.reason), '') = '' then
        'Manual SL backfill ' || v_leave_date::text || ' (COMP path not used).'
      else d.reason
    end
  from public.attendance_imports i
  where d.import_id = i.id
    and d.employee_id = v_emp_id
    and d.attendance_date = v_leave_date
    and i.status in ('PARSED', 'IN_REVIEW', 'CONFIRMED');

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, new_values)
  values (
    v_emp_id,
    'leave.manual_sl_backfill',
    'leave_application',
    v_app_id,
    jsonb_build_object(
      'employeeId', v_emp_id,
      'employeeCode', v_emp_code,
      'employeeName', v_emp_name,
      'leaveDate', v_leave_date,
      'leaveType', 'SL',
      'quantity', v_qty,
      'note', 'COMP Sunday week-off blocked; applied as SL against SL balance'
    )
  );

  raise notice 'Raghav SL backfill: date=% app=% SL-1 (no COMP)', v_leave_date, v_app_id;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select
  e.employee_code,
  e.full_name,
  lt.code,
  la.id as leave_id,
  la.status,
  la.start_date,
  la.end_date,
  la.duration,
  la.quantity,
  la.reason
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20250020'
  and la.start_date = date '2026-11-05';

select lt.code, a.used, a.adjusted, a.earned, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250020'
  and a.period = '2026'
  and lt.code in ('SL', 'COMP', 'CL')
order by lt.code;
