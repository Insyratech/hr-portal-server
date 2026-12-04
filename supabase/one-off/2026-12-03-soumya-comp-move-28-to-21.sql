-- One-off (Supabase SQL editor).
-- Soumya Kanta Hati (20260032):
-- Wrong: COMP adjusted against SL on 2026-11-28 (Convocation — she still used that SL).
-- Right: she took 2026-11-21 off instead (attendance ABSENT); cover 21 Nov with COMP.
--
-- What APPLY does:
--   1) Cancel Nov-28 COMP→SL adjustment; reverse ledger; SL stays used
--   2) Nov-28 attendance back to Sick Leave
--   3) Create APPROVED COMP leave on 2026-11-21 + consume COMP via LEAVE_APPROVED
--   4) Nov-21 attendance → Compensatory Leave (no LOP)
--
-- Net balances: COMP available stays 0; SL adjusted 1→0 (avail 6.5→5.5); used SL still 1.5
-- Run STEP 1, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select e.employee_code, e.full_name, a.id as adj_id, a.leave_date, a.status, a.comp_consumed, a.original_restored, a.reason
from public.comp_off_adjustments a
join public.employees e on e.id = a.employee_id
where e.employee_code = '20260032'
order by a.created_at;

select lt.code, a.used, a.adjusted, a.earned, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20260032' and a.period = '2026' and lt.code in ('COMP','SL','CL')
order by lt.code;

select d.attendance_date, d.status, d.leave_type_name, d.final_lop, d.hr_action, d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = '20260032'
  and i.period = '2026-11'
  and d.attendance_date in (date '2026-11-21', date '2026-11-28')
order by d.attendance_date;

-- =============================================================================
-- STEP 2 — fix (move COMP from 28 → 21)
-- =============================================================================

begin;

do $$
declare
  v_emp_id uuid := '52f6052d-163d-4d20-b33e-2e3a2d1f5126';
  v_emp_name text;
  v_old_adj_id uuid := 'fc4124f8-7daf-4fd0-8267-2d947457bf42';
  v_sl_type_id uuid := '00000000-0000-4000-8000-000000000102';
  v_comp_type_id uuid := '00000000-0000-4000-8000-000000000106';
  -- Compensatory Leave Policy v2 (published)
  v_comp_policy_version_id uuid := 'c2e654dd-b60f-4d1c-a3a7-6e2a9ecfea77';
  v_sl_alloc_id uuid;
  v_comp_alloc_id uuid;
  v_comp_app_id uuid;
  v_result jsonb;
begin
  select e.full_name into v_emp_name
  from public.employees e
  where e.id = v_emp_id and e.employee_code = '20260032';

  if v_emp_name is null then
    raise exception 'Soumya (20260032) not found';
  end if;

  select a.id into v_sl_alloc_id
  from public.leave_allocations a
  where a.employee_id = v_emp_id and a.leave_type_id = v_sl_type_id and a.period = '2026';

  select a.id into v_comp_alloc_id
  from public.leave_allocations a
  where a.employee_id = v_emp_id and a.leave_type_id = v_comp_type_id and a.period = '2026';

  if v_sl_alloc_id is null or v_comp_alloc_id is null then
    raise exception 'SL or COMP allocation missing';
  end if;

  ------------------------------------------------------------------
  -- 1) Reverse wrong Nov-28 COMP→SL adjustment
  ------------------------------------------------------------------
  if exists (
    select 1 from public.comp_off_adjustments
    where id = v_old_adj_id and status = 'APPROVED' and leave_date = date '2026-11-28'
  ) then
    -- Remove ledger rows created by that adjustment
    delete from public.leave_ledger
    where reference_type = 'comp_off_adjustment'
      and reference_id = v_old_adj_id;

    update public.comp_off_adjustments
    set
      status = 'CANCELLED',
      reason = reason || ' [CANCELLED: COMP moved to 2026-11-21; Nov-28 SL was actually used]',
      updated_at = now()
    where id = v_old_adj_id;

    perform public.recompute_leave_allocation(v_comp_alloc_id);
    perform public.recompute_leave_allocation(v_sl_alloc_id);
  end if;

  -- Nov-28 attendance back to Sick Leave (Convocation SL stays used)
  update public.attendance_day_reviews d
  set
    status = 'LEAVE',
    leave_type_name = 'Sick Leave',
    leave_paid = true,
    leave_duration = 'full',
    proposed_lop = 0,
    final_lop = 0,
    hr_action = 'NO_LOP',
    needs_hr_decision = false,
    skipped_from_lop = true,
    reason = 'Sick Leave 2026-11-28 (Convocation). COMP adjustment removed — SL was used.',
    updated_at = now()
  from public.attendance_imports i
  where d.import_id = i.id
    and d.employee_id = v_emp_id
    and i.period = '2026-11'
    and i.status in ('PARSED', 'IN_REVIEW')
    and d.attendance_date = date '2026-11-28';

  ------------------------------------------------------------------
  -- 2) Apply COMP leave on 2026-11-21 (the day she actually took off)
  ------------------------------------------------------------------
  if exists (
    select 1 from public.leave_applications la
    where la.employee_id = v_emp_id
      and la.status in ('PENDING', 'APPROVED')
      and la.start_date <= date '2026-11-21'
      and la.end_date >= date '2026-11-21'
  ) then
    raise exception 'Soumya already has leave covering 2026-11-21';
  end if;

  -- After reversing Nov-28 adjustment, COMP available should be 1 again
  if (
    select a.available from public.leave_allocations a where a.id = v_comp_alloc_id
  ) + 1e-9 < 1 then
    raise exception 'COMP available is not 1 after reversing Nov-28 adjustment';
  end if;

  select public.apply_leave_application(
    v_emp_id,
    v_comp_type_id,
    v_comp_policy_version_id,
    date '2026-11-21',
    date '2026-11-21',
    'full',
    1,
    'Manual HR: COMP leave on 2026-11-21 (took day off using COMP; previously wrongly adjusted against 28 Nov SL).',
    null,
    null,
    'APPROVED',
    '2026',
    0,
    false
  ) into v_result;

  v_comp_app_id := (v_result->>'id')::uuid;

  insert into public.leave_approvals (
    application_id, step_order, approver_role, status, comment, decided_at
  ) values (
    v_comp_app_id, 1, 'HR_MANAGER', 'APPROVED',
    'Manual backfill — COMP covers 21 Nov; Nov-28 SL remains used.', now()
  );

  update public.attendance_day_reviews d
  set
    status = 'LEAVE',
    leave_type_name = 'Compensatory Leave',
    leave_paid = true,
    leave_duration = 'full',
    proposed_lop = 0,
    final_lop = 0,
    hr_action = 'NO_LOP',
    needs_hr_decision = false,
    skipped_from_lop = true,
    reason = 'COMP leave 2026-11-21 (moved from wrong Nov-28 SL adjustment).',
    updated_at = now()
  from public.attendance_imports i
  where d.import_id = i.id
    and d.employee_id = v_emp_id
    and i.period = '2026-11'
    and i.status in ('PARSED', 'IN_REVIEW')
    and d.attendance_date = date '2026-11-21';

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, new_values)
  values (
    v_emp_id,
    'comp_off.move_adjustment',
    'leave_application',
    v_comp_app_id,
    jsonb_build_object(
      'employeeName', v_emp_name,
      'cancelledAdjId', v_old_adj_id,
      'fromLeaveDate', '2026-11-28',
      'toLeaveDate', '2026-11-21',
      'note', 'COMP moved off used SL 28 Nov onto actual day off 21 Nov'
    )
  );

  raise notice 'Soumya COMP moved: cancelled adj %; COMP leave app % on 2026-11-21', v_old_adj_id, v_comp_app_id;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select a.id, a.leave_date, a.status, a.reason
from public.comp_off_adjustments a
join public.employees e on e.id = a.employee_id
where e.employee_code = '20260032'
order by a.created_at;

select la.id, lt.code, la.status, la.start_date, la.quantity, la.reason
from public.leave_applications la
join public.employees e on e.id = la.employee_id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20260032'
  and la.start_date in (date '2026-11-21', date '2026-11-28')
order by la.start_date;

select lt.code, a.used, a.adjusted, a.earned, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20260032' and a.period = '2026' and lt.code in ('COMP','SL')
order by lt.code;

select d.attendance_date, d.status, d.leave_type_name, d.final_lop, d.hr_action, d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = '20260032'
  and i.period = '2026-11'
  and d.attendance_date in (date '2026-11-21', date '2026-11-28')
order by d.attendance_date;
