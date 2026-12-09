-- One-off: Sep joiners Soumya (20260032) + Moulali (20260031)
-- Set 2026 CL and SL allocated = 3 each. Keep existing used; available recomputes.
--
-- Expected after (from known usage):
--   Moulali CL used 2 → available 1; SL used 1 → available 2
--   Soumya  CL used 0 → available 3; SL used 1.5 → available 1.5
--
-- Run STEP 1, then STEP 2, then STEP 3.

-- =============================================================================
-- STEP 1 — inspect current balances
-- =============================================================================

select
  e.employee_code,
  e.full_name,
  e.joining_date,
  lt.code,
  a.allocated,
  a.used,
  a.adjusted,
  a.earned,
  a.available,
  a.id as allocation_id
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code in ('20260031', '20260032')
  and a.period = '2026'
  and lt.code in ('CL', 'SL')
order by e.employee_code, lt.code;

-- =============================================================================
-- STEP 2 — set allocated → 3 via ALLOCATION ledger delta + recompute
-- =============================================================================

begin;

do $$
declare
  v_target numeric := 3;
  r record;
  v_delta numeric;
begin
  for r in
    select
      e.employee_code,
      e.full_name,
      e.id as employee_id,
      lt.id as leave_type_id,
      lt.code as leave_code,
      a.id as allocation_id,
      a.allocated,
      a.used
    from public.employees e
    join public.leave_allocations a on a.employee_id = e.id
    join public.leave_types lt on lt.id = a.leave_type_id
    where e.employee_code in ('20260031', '20260032')
      and a.period = '2026'
      and lt.code in ('CL', 'SL')
    order by e.employee_code, lt.code
  loop
    if r.used > v_target then
      raise exception
        '% % used (%) exceeds new allocation (%). Raise target or review apps first.',
        r.full_name, r.leave_code, r.used, v_target;
    end if;

    v_delta := v_target - coalesce(r.allocated, 0);

    if v_delta = 0 then
      raise notice '% % already allocated=% — skip', r.employee_code, r.leave_code, r.allocated;
    else
      insert into public.leave_ledger (
        employee_id, leave_type_id, allocation_id,
        transaction_type, quantity, reference_type, reference_id
      ) values (
        r.employee_id, r.leave_type_id, r.allocation_id,
        'ALLOCATION', v_delta, 'period', null
      );
      raise notice '% % allocated % → % (delta %)',
        r.employee_code, r.leave_code, r.allocated, v_target, v_delta;
    end if;

    perform public.recompute_leave_allocation(r.allocation_id);
  end loop;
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
  a.allocated,
  a.used,
  a.adjusted,
  a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code in ('20260031', '20260032')
  and a.period = '2026'
  and lt.code in ('CL', 'SL')
order by e.employee_code, lt.code;
