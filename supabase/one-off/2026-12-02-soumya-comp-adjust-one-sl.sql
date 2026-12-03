-- One-off (Supabase SQL editor). Soumya: use 1 COMP to restore 1 Paid Sick Leave day
-- from APPROVED SL 2026-11-28 (leave_id ae292acc-8ce5-4839-8d58-8b5a16c8c983, Convocation).
--
-- What APPLY does (same as portal COMP adjustment approve):
--   • inserts APPROVED comp_off_adjustments for leave_date 2026-11-28
--   • consumes 1 COMP (ledger COMP_ADJUSTMENT -1)
--   • restores 1 SL (ledger COMP_ADJUSTMENT +1 on SL) → paid leave freed
--   • does NOT change the original leave application row (history stays)
--   • clears leave/LOP on that date in open attendance imports (if any)
--
-- Alternate half-day option: leave_id d7b587ae-57a8-480d-9e82-611f56daab1a (2026-11-27, qty 0.5).
-- Run STEP 1 first, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select e.id, e.employee_code, e.full_name
from public.employees e
where e.status = 'active' and e.full_name ilike '%soumya kanta hati%';

select
  la.id as leave_id,
  lt.code,
  lt.paid,
  la.start_date,
  la.end_date,
  la.duration,
  la.quantity,
  la.status,
  la.reason
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.full_name ilike '%soumya kanta hati%'
  and la.status = 'APPROVED'
  and la.start_date >= date '2026-11-01'
  and la.start_date <= date '2026-11-30'
order by la.start_date;

select lt.code, a.allocated, a.used, a.adjusted, a.earned, a.available, a.id as allocation_id
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.full_name ilike '%soumya kanta hati%'
  and a.period = '2026'
  and lt.code in ('COMP', 'SL')
order by lt.code;

select r.id, r.kind, r.status, r.work_date, r.quantity, r.work_confirmed_at
from public.employees e
join public.comp_off_work_requests r on r.employee_id = e.id
where e.full_name ilike '%soumya kanta hati%'
  and r.kind = 'EARN'
  and r.status = 'APPROVED';

select a.*
from public.comp_off_adjustments a
join public.employees e on e.id = a.employee_id
where e.full_name ilike '%soumya kanta hati%';

-- =============================================================================
-- STEP 2 — apply (1 COMP → 1 SL day on 2026-11-28). Run alone after STEP 1 looks good.
-- =============================================================================

begin;

do $$
declare
  v_emp_id uuid;
  v_emp_name text;
  v_leave_id uuid := 'ae292acc-8ce5-4839-8d58-8b5a16c8c983'; -- SL full day 2026-11-28
  v_leave_date date := date '2026-11-28';
  v_qty numeric(8, 2) := 1;
  v_sl_type_id uuid;
  v_comp_type_id uuid;
  v_sl_alloc_id uuid;
  v_comp_alloc_id uuid;
  v_adj_id uuid;
  v_comp_avail numeric;
begin
  select e.id, e.full_name into v_emp_id, v_emp_name
  from public.employees e
  where e.status = 'active' and e.full_name ilike '%soumya kanta hati%';

  if v_emp_id is null then
    raise exception 'Soumya Kanta Hati not found';
  end if;

  if not exists (
    select 1
    from public.leave_applications la
    join public.leave_types lt on lt.id = la.leave_type_id
    where la.id = v_leave_id
      and la.employee_id = v_emp_id
      and la.status = 'APPROVED'
      and lt.code = 'SL'
      and la.start_date <= v_leave_date
      and la.end_date >= v_leave_date
  ) then
    raise exception 'Approved SL covering % not found for Soumya (leave_id %)', v_leave_date, v_leave_id;
  end if;

  if exists (
    select 1 from public.comp_off_adjustments
    where leave_application_id = v_leave_id
      and leave_date = v_leave_date
      and status in ('PENDING', 'APPROVED')
  ) then
    raise exception 'Adjustment already exists for leave_date %', v_leave_date;
  end if;

  select id into v_comp_type_id from public.leave_types where code = 'COMP';
  select id into v_sl_type_id from public.leave_types where code = 'SL';
  if v_comp_type_id is null or v_sl_type_id is null then
    raise exception 'COMP or SL leave type missing';
  end if;

  select a.id, a.available into v_comp_alloc_id, v_comp_avail
  from public.leave_allocations a
  where a.employee_id = v_emp_id and a.leave_type_id = v_comp_type_id and a.period = '2026';

  if v_comp_alloc_id is null or v_comp_avail + 1e-9 < v_qty then
    raise exception 'Soumya COMP available=% — need %', coalesce(v_comp_avail, 0), v_qty;
  end if;

  select a.id into v_sl_alloc_id
  from public.leave_allocations a
  where a.employee_id = v_emp_id and a.leave_type_id = v_sl_type_id and a.period = '2026';

  if v_sl_alloc_id is null then
    raise exception 'Soumya SL allocation for 2026 missing';
  end if;

  insert into public.comp_off_adjustments (
    employee_id,
    leave_application_id,
    leave_date,
    quantity,
    reason,
    status,
    comp_consumed,
    original_restored,
    decided_at
  )
  values (
    v_emp_id,
    v_leave_id,
    v_leave_date,
    v_qty,
    'Manual COMP adjustment: restore 1 Sick Leave day (2026-11-28 Convocation) using earned COMP (work 2026-11-15).',
    'APPROVED',
    v_qty,
    v_qty,
    now()
  )
  returning id into v_adj_id;

  -- Consume COMP
  insert into public.leave_ledger (
    employee_id, leave_type_id, allocation_id,
    transaction_type, quantity, reference_type, reference_id
  ) values (
    v_emp_id, v_comp_type_id, v_comp_alloc_id,
    'COMP_ADJUSTMENT', -v_qty, 'comp_off_adjustment', v_adj_id
  );
  perform public.recompute_leave_allocation(v_comp_alloc_id);

  -- Restore SL (paid leave freed)
  insert into public.leave_ledger (
    employee_id, leave_type_id, allocation_id,
    transaction_type, quantity, reference_type, reference_id
  ) values (
    v_emp_id, v_sl_type_id, v_sl_alloc_id,
    'COMP_ADJUSTMENT', v_qty, 'comp_off_adjustment', v_adj_id
  );
  perform public.recompute_leave_allocation(v_sl_alloc_id);

  update public.attendance_day_reviews d
  set
    leave_type_name = null,
    leave_paid = null,
    leave_duration = null,
    proposed_lop = 0,
    final_lop = 0,
    hr_action = 'NO_LOP',
    needs_hr_decision = false,
    skipped_from_lop = true,
    reason = case
      when coalesce(trim(d.reason), '') = '' then
        'Adjusted against COMP (earned work 2026-11-15). Manual COMP adjustment by HR.'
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
    'comp_off.manual_adjustment',
    'comp_off_adjustment',
    v_adj_id,
    jsonb_build_object(
      'employeeId', v_emp_id,
      'employeeName', v_emp_name,
      'leaveApplicationId', v_leave_id,
      'leaveDate', v_leave_date,
      'quantity', v_qty,
      'compConsumed', v_qty,
      'slRestored', v_qty
    )
  );

  raise notice 'Soumya COMP→SL: leave_date=% adj=% COMP-1 SL+1', v_leave_date, v_adj_id;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select
  e.full_name,
  a.id,
  a.status,
  a.leave_date,
  a.quantity,
  a.comp_consumed,
  a.original_restored,
  a.reason
from public.comp_off_adjustments a
join public.employees e on e.id = a.employee_id
where e.full_name ilike '%soumya kanta hati%';

select lt.code, a.used, a.adjusted, a.earned, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.full_name ilike '%soumya kanta hati%'
  and a.period = '2026'
  and lt.code in ('COMP', 'SL')
order by lt.code;
