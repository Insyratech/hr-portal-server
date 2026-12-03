-- One-off (Supabase SQL editor). Shivam: use 1 COMP to restore 1 Unpaid Leave day
-- from APPROVED UL 2026-11-09 → 2026-11-17 (leave_id 9d60e7cb-5163-4993-88c4-a3b00a8c038e).
--
-- What APPLY does (same as portal COMP adjustment approve):
--   • inserts APPROVED comp_off_adjustments for ONE leave_date (default 2026-11-09)
--   • consumes 1 COMP (ledger COMP_ADJUSTMENT -1)
--   • restores 1 UL (ledger COMP_ADJUSTMENT +1 on UL)
--   • does NOT change the original leave application row (history stays qty 8)
--   • refreshes open attendance for that leave_date if any import exists
--
-- Change v_leave_date below if HR wants a different day in 09–17 (not Sunday 15).
-- Run STEP 1 first, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select e.id, e.employee_code, e.full_name
from public.employees e
where e.status = 'active' and e.full_name ilike '%shivam shekhar%';

select
  la.id as leave_id,
  lt.code,
  la.start_date,
  la.end_date,
  la.quantity,
  la.status,
  la.reason
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.full_name ilike '%shivam shekhar%'
  and la.id = '9d60e7cb-5163-4993-88c4-a3b00a8c038e';

select lt.code, a.allocated, a.used, a.adjusted, a.earned, a.available, a.id as allocation_id
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.full_name ilike '%shivam shekhar%'
  and a.period = '2026'
  and lt.code in ('COMP', 'UL')
order by lt.code;

select r.id, r.kind, r.status, r.work_date, r.quantity, r.work_confirmed_at
from public.employees e
join public.comp_off_work_requests r on r.employee_id = e.id
where e.full_name ilike '%shivam shekhar%'
  and r.kind = 'EARN'
  and r.status = 'APPROVED';

select *
from public.comp_off_adjustments a
join public.employees e on e.id = a.employee_id
where e.full_name ilike '%shivam shekhar%'
  and a.leave_application_id = '9d60e7cb-5163-4993-88c4-a3b00a8c038e';

-- =============================================================================
-- STEP 2 — apply (1 COMP → 1 UL day). Edit v_leave_date if needed.
-- =============================================================================

begin;

do $$
declare
  v_emp_id uuid;
  v_emp_name text;
  v_leave_id uuid := '9d60e7cb-5163-4993-88c4-a3b00a8c038e';
  v_leave_date date := date '2026-11-09'; -- change to any working day in 09–17 except Sun 15
  v_qty numeric(8, 2) := 1;
  v_ul_type_id uuid;
  v_comp_type_id uuid;
  v_ul_alloc_id uuid;
  v_comp_alloc_id uuid;
  v_adj_id uuid;
  v_comp_avail numeric;
begin
  select e.id, e.full_name into v_emp_id, v_emp_name
  from public.employees e
  where e.status = 'active' and e.full_name ilike '%shivam shekhar%';

  if v_emp_id is null then
    raise exception 'Shivam Shekhar not found';
  end if;

  if v_leave_date < date '2026-11-09' or v_leave_date > date '2026-11-17' then
    raise exception 'leave_date % is outside UL range 2026-11-09..17', v_leave_date;
  end if;

  if extract(dow from v_leave_date) = 0 then
    raise exception 'leave_date % is Sunday (week-off for Shivam)', v_leave_date;
  end if;

  -- Already adjusted?
  if exists (
    select 1 from public.comp_off_adjustments
    where leave_application_id = v_leave_id
      and leave_date = v_leave_date
      and status in ('PENDING', 'APPROVED')
  ) then
    raise exception 'Adjustment already exists for leave_date %', v_leave_date;
  end if;

  select id into v_comp_type_id from public.leave_types where code = 'COMP';
  select id into v_ul_type_id from public.leave_types where code = 'UL';
  if v_comp_type_id is null or v_ul_type_id is null then
    raise exception 'COMP or UL leave type missing';
  end if;

  select a.id, a.available into v_comp_alloc_id, v_comp_avail
  from public.leave_allocations a
  where a.employee_id = v_emp_id and a.leave_type_id = v_comp_type_id and a.period = '2026';

  if v_comp_alloc_id is null or v_comp_avail + 1e-9 < v_qty then
    raise exception 'Shivam COMP available=% — need %', coalesce(v_comp_avail, 0), v_qty;
  end if;

  select a.id into v_ul_alloc_id
  from public.leave_allocations a
  where a.employee_id = v_emp_id and a.leave_type_id = v_ul_type_id and a.period = '2026';

  if v_ul_alloc_id is null then
    raise exception 'Shivam UL allocation for 2026 missing';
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
    'Manual COMP adjustment: restore 1 Unpaid Leave day from Chhath Puja UL (2026-11-09..17) using earned COMP (work 2026-11-01).',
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

  -- Restore UL
  insert into public.leave_ledger (
    employee_id, leave_type_id, allocation_id,
    transaction_type, quantity, reference_type, reference_id
  ) values (
    v_emp_id, v_ul_type_id, v_ul_alloc_id,
    'COMP_ADJUSTMENT', v_qty, 'comp_off_adjustment', v_adj_id
  );
  perform public.recompute_leave_allocation(v_ul_alloc_id);

  -- Clear leave/LOP on that date in open Nov attendance imports (if any)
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
        'Adjusted against COMP (earned work 2026-11-01). Manual COMP adjustment by HR.'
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
      'ulRestored', v_qty
    )
  );

  raise notice 'Shivam COMP→UL: leave_date=% adj=% COMP-1 UL+1', v_leave_date, v_adj_id;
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
where e.full_name ilike '%shivam shekhar%'
  and a.leave_application_id = '9d60e7cb-5163-4993-88c4-a3b00a8c038e';

select lt.code, a.used, a.adjusted, a.earned, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.full_name ilike '%shivam shekhar%'
  and a.period = '2026'
  and lt.code in ('COMP', 'UL')
order by lt.code;
