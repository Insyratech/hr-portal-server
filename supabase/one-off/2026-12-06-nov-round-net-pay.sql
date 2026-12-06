-- One-off (Supabase SQL editor).
-- Round Nov 2026 published slip net pay to whole rupees (math half-up).
--   20,566.67 → 20,567.00
--   24,768.33 → 24,768.00
--   28,433.37 → 28,433.00
-- Gross / incentives / deductions unchanged — only net (payable) is rounded.
-- Net-in-words on screen/PDF follows live net via API reconcile.
--
-- Run STEP 1 → STEP 2 → STEP 3.

-- =============================================================================
-- STEP 1 — who has paisa on net (before)
-- =============================================================================

select
  s.employee_code,
  s.employee_name,
  s.net as net_now,
  round(s.net, 0) as net_rounded,
  round((round(s.net, 0) - s.net)::numeric, 2) as round_delta,
  s.gross,
  s.published_at
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.published_at is not null
  and s.net <> round(s.net, 0)
order by s.employee_name;

-- =============================================================================
-- STEP 2 — apply round half-up to whole rupees
-- =============================================================================

begin;

update public.salary_slips s
set net = round(s.net, 0)
from public.payroll_runs r
where s.run_id = r.id
  and r.period = '2026-11'
  and s.published_at is not null
  and s.net <> round(s.net, 0);

commit;

-- =============================================================================
-- STEP 3 — confirm (should show no paisa left on published Nov nets)
-- =============================================================================

select
  s.employee_code,
  s.employee_name,
  s.basic,
  s.hra,
  s.da as special_allowance,
  s.other_earnings as other_allowance,
  s.incentives as incentive_variable_pay,
  s.professional_tax,
  s.employee_welfare,
  s.lop_amount,
  s.gross,
  s.net,
  case
    when s.net = round(s.net, 0) then 'OK whole rupees'
    else 'STILL HAS PAISA'
  end as net_check
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.published_at is not null
order by s.employee_name;

-- Optional: any remaining fractional nets (should be 0 rows)
-- select employee_code, employee_name, net
-- from public.salary_slips s
-- join public.payroll_runs r on r.id = s.run_id
-- where r.period = '2026-11'
--   and s.published_at is not null
--   and s.net <> round(s.net, 0);
