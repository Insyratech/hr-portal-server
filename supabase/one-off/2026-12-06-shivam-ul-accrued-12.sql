-- One-off: Shivam UL annual allocation → 12 (not 14), refresh Nov payslip leave grid.
--
-- Payslip showed UL Accrued 15 = allocated 14 + COMP restore adjusted +1.
-- HR wants Accrued 12 only; DB leave_allocations.allocated must also be 12.
--
-- Accrued on slip = allocated + earned (adjustments do not inflate Accrued).
-- Positive COMP restore reduces Availed instead.
--
-- Employee: 20250014 Shivam Shekhar · leave period 2026 · payroll 2026-11
-- Safe to re-run.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select lt.code, a.id as allocation_id, a.allocated, a.earned, a.adjusted, a.used, a.expired, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250014'
  and a.period = '2026'
  and lt.code = 'UL';

select
  l.id, l.transaction_type, l.quantity, l.reference_type, l.created_at
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
join public.leave_ledger l on l.allocation_id = a.id
where e.employee_code = '20250014'
  and a.period = '2026'
  and lt.code = 'UL'
order by l.created_at, l.id;

select
  elem->>'code' as code,
  elem->>'accrued' as accrued,
  elem->>'availed' as availed,
  elem->>'closing' as closing
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
cross join lateral jsonb_array_elements(coalesce(s.regime_snapshot -> 'leave', '[]'::jsonb)) elem
where r.period = '2026-11'
  and s.employee_code = '20250014'
order by elem->>'code';

-- =============================================================================
-- STEP 2 — set UL allocated to 12 via ALLOCATION ledger delta + recompute
--          then rebuild Nov regime_snapshot.leave
-- =============================================================================

begin;

do $$
declare
  v_emp_id uuid;
  v_ul_type_id uuid;
  v_alloc_id uuid;
  v_allocated numeric;
  v_delta numeric;
begin
  select e.id into v_emp_id
  from public.employees e
  where e.employee_code = '20250014';

  if v_emp_id is null then
    raise exception 'Shivam 20250014 not found';
  end if;

  select id into v_ul_type_id from public.leave_types where code = 'UL';
  if v_ul_type_id is null then
    raise exception 'UL leave type missing';
  end if;

  select a.id, a.allocated
  into v_alloc_id, v_allocated
  from public.leave_allocations a
  where a.employee_id = v_emp_id
    and a.leave_type_id = v_ul_type_id
    and a.period = '2026';

  if v_alloc_id is null then
    raise exception 'Shivam UL allocation for 2026 missing';
  end if;

  v_delta := 12 - coalesce(v_allocated, 0);
  if v_delta = 0 then
    raise notice 'UL allocated already 12 — no ledger change';
  else
    insert into public.leave_ledger (
      employee_id, leave_type_id, allocation_id,
      transaction_type, quantity, reference_type, reference_id
    ) values (
      v_emp_id, v_ul_type_id, v_alloc_id,
      'ALLOCATION', v_delta, 'period', null
    );
    perform public.recompute_leave_allocation(v_alloc_id);
    raise notice 'UL allocated % → 12 (delta %)', v_allocated, v_delta;
  end if;
end;
$$;

with rebuilt as (
  select
    e.id as employee_id,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'code', lt.code,
          'name', lt.name,
          'opening', round(coalesce(a.carried_forward, 0)::numeric, 2),
          'accrued', round(
            (coalesce(a.allocated, 0) + coalesce(a.earned, 0))::numeric,
            2
          ),
          'availed', round(
            greatest(
              coalesce(a.used, 0)
              + greatest(-coalesce(a.adjusted, 0), 0)
              + coalesce(a.expired, 0)
              - greatest(coalesce(a.adjusted, 0), 0),
              0
            )::numeric,
            2
          ),
          'closing', round(coalesce(a.available, 0)::numeric, 2)
        )
        order by lt.code
      ),
      '[]'::jsonb
    ) as leave_json
  from public.employees e
  join public.leave_allocations a on a.employee_id = e.id and a.period = '2026'
  join public.leave_types lt on lt.id = a.leave_type_id
  where e.employee_code = '20250014'
  group by e.id
)
update public.salary_slips s
set regime_snapshot = jsonb_set(
  s.regime_snapshot,
  '{leave}',
  rebuilt.leave_json,
  true
)
from public.payroll_runs r, rebuilt
where s.run_id = r.id
  and r.period = '2026-11'
  and s.employee_id = rebuilt.employee_id
  and s.employee_code = '20250014'
  and s.regime_snapshot is not null;

commit;

-- =============================================================================
-- STEP 3 — verify (UL Accrued 12; allocated 12)
-- =============================================================================

select lt.code, a.allocated, a.earned, a.adjusted, a.used, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250014'
  and a.period = '2026'
  and lt.code in ('UL', 'COMP')
order by lt.code;

select
  elem->>'code' as code,
  elem->>'opening' as opening,
  elem->>'accrued' as accrued,
  elem->>'availed' as availed,
  elem->>'closing' as closing
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
cross join lateral jsonb_array_elements(coalesce(s.regime_snapshot -> 'leave', '[]'::jsonb)) elem
where r.period = '2026-11'
  and s.employee_code = '20250014'
order by elem->>'code';
