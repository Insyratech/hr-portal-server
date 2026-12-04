-- One-off (read-only). Extract FY 2026-27 earnings/deductions for new payslip structure work.
-- Run in Supabase SQL editor. Share the result grids (or CSV export) before we implement.
--
-- Scope:
--   A) Published salary_slips for 2026-09 and 2026-10 (and 2026-11 if present)
--   B) Pre-ERP Apr–Aug curated months (payroll_pre_erp_months) when include_in_ytd
--   C) Proposed remap preview (does NOT write):
--        special_allowance_proxy = da + fuel   (old DA+Fuel → new Special Allowance bucket for YTD display)
--        other_allowance_proxy   = other_earnings (+ fellowship already in other for pre-ERP)
--        variable_proxy          = incentives  (old incentives → Bonus/Variable; this month full variable)
--        basic/hra stay as stored on old slips until we recompute Nov+ from Basic input
--
-- Published Sep/Oct rows are left untouched by design.

-- =============================================================================
-- A) Payroll runs status
-- =============================================================================
select
  r.period,
  r.status,
  r.slip_format,
  r.published_at,
  r.calculated_at,
  (select count(*) from public.salary_slips s where s.run_id = r.id) as slip_count
from public.payroll_runs r
where r.period >= '2026-09'
  and r.period <= '2026-12'
order by r.period;

-- =============================================================================
-- B) Published slips Sep/Oct/(Nov) — raw columns (source of truth for YTD)
-- =============================================================================
select
  r.period,
  r.status as run_status,
  s.employee_code,
  s.employee_name,
  s.slip_format,
  s.basic,
  s.da,
  s.hra,
  s.fuel,
  s.incentives,
  s.other_earnings,
  s.professional_tax,
  s.tds,
  s.employee_welfare,
  s.kpi,
  s.other_deductions,
  s.lop_days,
  s.lop_amount,
  s.gross,
  s.net,
  s.calendar_days,
  s.working_days,
  round((s.basic + s.da + s.hra + s.fuel + s.incentives + s.other_earnings)::numeric, 2) as earnings_sum,
  -- Proposed display remap for NEW-format YTD (preview only)
  s.basic as map_basic,
  s.hra as map_hra,
  round((s.da + s.fuel)::numeric, 2) as map_special_allowance_from_da_fuel,
  s.other_earnings as map_other_allowance,
  s.incentives as map_bonus_variable,
  round((s.da + s.fuel + s.other_earnings)::numeric, 2) as map_other_plus_special
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period in ('2026-09', '2026-10', '2026-11')
  and r.status = 'PUBLISHED'
order by r.period, s.employee_name;

-- =============================================================================
-- C) Per-employee YTD totals from published Sep+Oct only
-- =============================================================================
select
  s.employee_code,
  s.employee_name,
  count(*) as published_slip_count,
  string_agg(r.period, ', ' order by r.period) as periods,
  round(sum(s.basic)::numeric, 2) as ytd_basic,
  round(sum(s.da)::numeric, 2) as ytd_da,
  round(sum(s.hra)::numeric, 2) as ytd_hra,
  round(sum(s.fuel)::numeric, 2) as ytd_fuel,
  round(sum(s.incentives)::numeric, 2) as ytd_incentives,
  round(sum(s.other_earnings)::numeric, 2) as ytd_other_earnings,
  round(sum(s.professional_tax)::numeric, 2) as ytd_pt,
  round(sum(s.tds)::numeric, 2) as ytd_tds,
  round(sum(s.employee_welfare)::numeric, 2) as ytd_welfare,
  round(sum(s.kpi)::numeric, 2) as ytd_kpi,
  round(sum(s.other_deductions)::numeric, 2) as ytd_other_ded,
  round(sum(s.lop_amount)::numeric, 2) as ytd_lop,
  round(sum(s.gross)::numeric, 2) as ytd_gross,
  -- Proposed new-format YTD buckets (preview)
  round(sum(s.basic)::numeric, 2) as new_ytd_basic,
  round(sum(s.hra)::numeric, 2) as new_ytd_hra,
  round(sum(s.da + s.fuel)::numeric, 2) as new_ytd_special_allowance,
  round(sum(s.other_earnings)::numeric, 2) as new_ytd_other_allowance,
  round(sum(s.incentives)::numeric, 2) as new_ytd_bonus_variable
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period in ('2026-09', '2026-10')
  and r.status = 'PUBLISHED'
group by s.employee_code, s.employee_name
order by s.employee_name;

-- =============================================================================
-- D) Pre-ERP Apr–Aug (already curated) — include_in_ytd rows
-- =============================================================================
select
  coalesce(e.employee_code, p.employee_code) as employee_code,
  coalesce(e.full_name, p.employee_code) as full_name,
  p.period,
  p.employer,
  p.include_in_ytd,
  p.basic,
  p.da,
  p.hra,
  p.fuel,
  p.incentives,
  p.other_earnings,
  p.professional_tax,
  p.tds,
  p.employee_welfare,
  p.other_deductions,
  p.lop_amount,
  p.gross,
  p.source_note
from public.payroll_pre_erp_months p
left join public.employees e on e.id = p.employee_id
where p.include_in_ytd = true
order by coalesce(e.full_name, p.employee_code), p.period, p.employer;

-- =============================================================================
-- E) Combined FY YTD till Oct (pre-ERP + Sep + Oct) per employee — preview
-- =============================================================================
with pre as (
  select
    p.employee_id,
    sum(p.basic) as basic,
    sum(p.da) as da,
    sum(p.hra) as hra,
    sum(p.fuel) as fuel,
    sum(p.incentives) as incentives,
    sum(p.other_earnings) as other_earnings,
    sum(p.professional_tax) as professional_tax,
    sum(p.tds) as tds,
    sum(p.employee_welfare) as employee_welfare,
    sum(p.other_deductions) as other_deductions,
    sum(p.lop_amount) as lop_amount,
    sum(p.gross) as gross
  from public.payroll_pre_erp_months p
  where p.include_in_ytd = true
  group by p.employee_id
),
erp as (
  select
    s.employee_id,
    sum(s.basic) as basic,
    sum(s.da) as da,
    sum(s.hra) as hra,
    sum(s.fuel) as fuel,
    sum(s.incentives) as incentives,
    sum(s.other_earnings) as other_earnings,
    sum(s.professional_tax) as professional_tax,
    sum(s.tds) as tds,
    sum(s.employee_welfare) as employee_welfare,
    sum(s.kpi) as kpi,
    sum(s.other_deductions) as other_deductions,
    sum(s.lop_amount) as lop_amount,
    sum(s.gross) as gross
  from public.salary_slips s
  join public.payroll_runs r on r.id = s.run_id
  where r.period in ('2026-09', '2026-10')
    and r.status = 'PUBLISHED'
  group by s.employee_id
),
ids as (
  select employee_id from pre
  union
  select employee_id from erp
)
select
  e.employee_code,
  e.full_name,
  round((coalesce(pre.basic, 0) + coalesce(erp.basic, 0))::numeric, 2) as ytd_basic,
  round((coalesce(pre.da, 0) + coalesce(erp.da, 0))::numeric, 2) as ytd_da,
  round((coalesce(pre.hra, 0) + coalesce(erp.hra, 0))::numeric, 2) as ytd_hra,
  round((coalesce(pre.fuel, 0) + coalesce(erp.fuel, 0))::numeric, 2) as ytd_fuel,
  round((coalesce(pre.incentives, 0) + coalesce(erp.incentives, 0))::numeric, 2) as ytd_incentives,
  round((coalesce(pre.other_earnings, 0) + coalesce(erp.other_earnings, 0))::numeric, 2) as ytd_other,
  round((coalesce(pre.gross, 0) + coalesce(erp.gross, 0))::numeric, 2) as ytd_gross,
  -- New-format display remap (preview only)
  round((coalesce(pre.basic, 0) + coalesce(erp.basic, 0))::numeric, 2) as new_basic,
  round((coalesce(pre.hra, 0) + coalesce(erp.hra, 0))::numeric, 2) as new_hra,
  round((coalesce(pre.da, 0) + coalesce(pre.fuel, 0) + coalesce(erp.da, 0) + coalesce(erp.fuel, 0))::numeric, 2)
    as new_special_allowance,
  round((coalesce(pre.other_earnings, 0) + coalesce(erp.other_earnings, 0))::numeric, 2) as new_other_allowance,
  round((coalesce(pre.incentives, 0) + coalesce(erp.incentives, 0))::numeric, 2) as new_bonus_variable
from ids
join public.employees e on e.id = ids.employee_id
left join pre on pre.employee_id = ids.employee_id
left join erp on erp.employee_id = ids.employee_id
order by e.full_name;

-- =============================================================================
-- F) Current compensation masters (latest effective_from only — not YTD)
-- Naveen etc. can have multiple history rows; keep the newest package.
-- =============================================================================
select
  e.employee_code,
  e.full_name,
  c.effective_from,
  c.basic,
  c.da,
  c.hra,
  c.fuel,
  c.incentives,
  c.other_earnings,
  c.professional_tax,
  c.employee_welfare,
  c.tds,
  round((c.basic + c.da + c.hra + c.fuel)::numeric, 2) as fixed_like_sum,
  round((c.basic + c.da + c.hra + c.fuel + c.incentives + c.other_earnings)::numeric, 2) as package_sum
from public.employee_compensation c
join public.employees e on e.id = c.employee_id
where e.status = 'active'
  and e.deleted_at is null
  and c.effective_from = (
    select max(c2.effective_from)
    from public.employee_compensation c2
    where c2.employee_id = c.employee_id
  )
order by e.full_name;
