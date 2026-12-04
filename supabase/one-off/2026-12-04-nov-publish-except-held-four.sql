-- Publish Nov 2026 slips except four held for incentives:
-- Amogh Bellurkar, Badur Chakritha, Dudekula Hazi Moulali, Vengalaraju Raghavaraju.
-- Requires migration 109_salary_slips_published.sql.
-- Prefer the Payroll UI (multi-select → Publish) when the app is available.
-- This script does not send employee notifications.

begin;

-- 1) Publish everyone in Nov except the held four (name match).
update public.salary_slips s
set published_at = now()
from public.payroll_runs r
where s.run_id = r.id
  and r.period = '2026-11'
  and s.published_at is null
  and s.employee_name not ilike '%Amogh%Bellurkar%'
  and s.employee_name not ilike '%Chakrit%ha%'
  and s.employee_name not ilike '%Dudekula%Hazi%Moulali%'
  and s.employee_name not ilike '%Raghavaraju%';

-- 2) Mark run PARTIALLY_PUBLISHED while any Nov slip is still held.
update public.payroll_runs r
set
  status = case
    when exists (
      select 1 from public.salary_slips s
      where s.run_id = r.id and s.published_at is null
    ) then 'PARTIALLY_PUBLISHED'
    else 'PUBLISHED'
  end,
  published_at = case
    when exists (
      select 1 from public.salary_slips s
      where s.run_id = r.id and s.published_at is null
    ) then r.published_at
    else coalesce(r.published_at, now())
  end
where r.period = '2026-11';

-- Verify held remain unpublished:
-- select employee_code, employee_name, published_at
-- from public.salary_slips s
-- join public.payroll_runs r on r.id = s.run_id
-- where r.period = '2026-11'
--   and (
--     s.employee_name ilike '%Amogh%Bellurkar%'
--     or s.employee_name ilike '%Chakrit%ha%'
--     or s.employee_name ilike '%Dudekula%Hazi%Moulali%'
--     or s.employee_name ilike '%Raghavaraju%'
--   );

commit;
