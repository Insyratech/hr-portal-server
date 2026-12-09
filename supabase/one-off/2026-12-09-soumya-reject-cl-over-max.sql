-- One-off: reject Soumya's PENDING CL apps from 7 Dec 2026 (over max 2 CL / request).
-- Employee: 20260032 Soumya Kanta Hati
-- Current apps: 7–11 Dec qty 5 + 12 Dec qty 1 → reject both so she can re-apply Fri+Sat only.
--
-- Remark for employee:
--   Only 2 CL working days can be applied in one request. Please apply again for
--   Friday and Saturday only (2 days). For any additional days, use another leave type
--   (for example unpaid).
--
-- Run STEP 1, then STEP 2, then STEP 3.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select
  la.id,
  la.start_date,
  la.end_date,
  la.quantity,
  la.status,
  la.reason,
  la.reviewer_comment,
  la.created_at
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20260032'
  and lt.code = 'CL'
  and la.start_date >= date '2026-12-07'
  and la.status = 'PENDING'
order by la.start_date;

-- =============================================================================
-- STEP 2 — reject both PENDING CL apps + restore balance + set remark
-- =============================================================================

begin;

do $$
declare
  v_comment text :=
    'Only 2 CL working days can be applied in one request. Please apply again for Friday and Saturday only (2 days). For any additional days, use another leave type (for example unpaid).';
  r record;
  v_alloc_id uuid;
begin
  for r in
    select la.id as application_id
    from public.employees e
    join public.leave_applications la on la.employee_id = e.id
    join public.leave_types lt on lt.id = la.leave_type_id
    where e.employee_code = '20260032'
      and lt.code = 'CL'
      and la.start_date >= date '2026-12-07'
      and la.status = 'PENDING'
    order by la.start_date
  loop
    -- Ledger-safe reject (status + reverse LEAVE_PENDING + recompute)
    perform public.finalise_leave_application(
      r.application_id,
      'reject',
      null,          -- actor (manual HR SQL)
      v_comment
    );

    -- Employee-visible remark on the application
    update public.leave_applications
    set reviewer_comment = v_comment
    where id = r.application_id;

    -- Mark any remaining PENDING approval steps as rejected (handover / PL / HR)
    update public.leave_approvals
    set
      status = 'REJECTED',
      comment = coalesce(comment, v_comment),
      decided_at = coalesce(decided_at, now())
    where application_id = r.application_id
      and status = 'PENDING';

    raise notice 'Rejected CL application %', r.application_id;
  end loop;

  -- Ensure CL balance is recomputed (finalise already does this; belt-and-braces)
  select a.id
  into v_alloc_id
  from public.employees e
  join public.leave_allocations a on a.employee_id = e.id
  join public.leave_types lt on lt.id = a.leave_type_id
  where e.employee_code = '20260032'
    and lt.code = 'CL'
    and a.period = '2026';

  if v_alloc_id is not null then
    perform public.recompute_leave_allocation(v_alloc_id);
  end if;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — verify (should be REJECTED with remark; no PENDING CL from 7 Dec)
-- =============================================================================

select
  la.id,
  la.start_date,
  la.end_date,
  la.quantity,
  la.status,
  la.reviewer_comment
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20260032'
  and lt.code = 'CL'
  and la.start_date >= date '2026-12-07'
order by la.start_date;

select lt.code, a.used, a.available, a.adjusted
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20260032'
  and a.period = '2026'
  and lt.code = 'CL';
