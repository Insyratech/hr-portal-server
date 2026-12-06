-- One-off: Shivam Nov 2026 published payslip — show COMP adjustment under Availed.
--
-- Root cause: regime_snapshot.leave mapped Accrued = allocated + adjusted and
-- ignored earned. COMP earn is in `earned`; COMP→UL consumption is adjusted = -1
-- (not `used`), so the slip showed Accrued −1 / Availed 0.
--
-- Correct payslip columns:
--   Accrued = allocated + earned + max(adjusted, 0)
--   Availed = used + max(-adjusted, 0) + expired
--
-- Employee: Shivam Shekhar 20250014 · period 2026-11
-- Safe to re-run. Does not change salary amounts — only regime_snapshot.leave.

-- =============================================================================
-- STEP 1 — inspect live COMP/UL + published leave grid
-- =============================================================================

select lt.code, a.allocated, a.earned, a.adjusted, a.used, a.expired, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20250014'
  and a.period = '2026'
  and lt.code in ('COMP', 'UL', 'CL', 'SL')
order by lt.code;

select
  s.employee_code,
  s.employee_name,
  s.published_at,
  elem->>'code' as code,
  elem->>'name' as name,
  elem->>'opening' as opening,
  elem->>'accrued' as accrued,
  elem->>'availed' as availed,
  elem->>'closing' as closing
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
cross join lateral jsonb_array_elements(coalesce(s.regime_snapshot -> 'leave', '[]'::jsonb)) elem
where r.period = '2026-11'
  and s.employee_code = '20250014'
  and s.regime_snapshot is not null
order by elem->>'code';

-- =============================================================================
-- STEP 2 — rebuild leave[] on Shivam's Nov slip from live allocations
-- =============================================================================

begin;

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
            (
              coalesce(a.allocated, 0)
              + coalesce(a.earned, 0)
              + greatest(coalesce(a.adjusted, 0), 0)
            )::numeric,
            2
          ),
          'availed', round(
            (
              coalesce(a.used, 0)
              + greatest(-coalesce(a.adjusted, 0), 0)
              + coalesce(a.expired, 0)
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
-- STEP 3 — verify (COMP should be Accrued 1 / Availed 1 when earned=1, adjusted=-1)
-- =============================================================================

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
