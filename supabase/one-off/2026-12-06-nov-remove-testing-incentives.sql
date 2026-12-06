-- One-off (Supabase SQL editor).
-- Nov 2026: remove testing incentives from Incentive/Variable Pay.
-- Keep only package variable = 50% of Basic (Option A 20% of salary).
-- Rebuilds incentives / gross / daily_rate / lop_amount / net + regime_snapshot.
-- Does NOT change Basic / HRA / Special / Other Allowance / PT / TDS / welfare.
--
-- Example: Basic 8800 → Variable 4400 only (if testing 870 was added, incentives drop 5270 → 4400).
--
-- Run STEP 1 → review → STEP 2 → STEP 3.

-- =============================================================================
-- STEP 1 — who has testing add-on (incentives > 50% of Basic)
-- =============================================================================

select
  r.status as run_status,
  s.employee_code,
  s.employee_name,
  s.published_at is not null as published,
  s.basic,
  round((s.basic * 0.5)::numeric, 2) as package_variable,
  s.incentives as incentives_now,
  round((s.incentives - round((s.basic * 0.5)::numeric, 2))::numeric, 2) as testing_incentive_to_remove,
  s.other_earnings,
  s.gross as gross_now,
  s.net as net_now
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.slip_format = 'new_regime'
  and round(s.incentives::numeric, 2) > round((s.basic * 0.5)::numeric, 2)
order by s.employee_name;

-- =============================================================================
-- STEP 2 — set incentives = Basic × 50%, rebuild money + snapshot
-- =============================================================================

begin;

with target as (
  select
    s.id as slip_id,
    s.incentives as old_incentives,
    round((s.basic * 0.5)::numeric, 2) as new_incentives,
    round((round((s.basic * 0.5)::numeric, 2) - s.incentives)::numeric, 2) as delta,
    s.gross as old_gross,
    round(
      (
        s.basic + s.da + s.hra + s.fuel
        + round((s.basic * 0.5)::numeric, 2)
        + coalesce(s.shift_allowance, 0)
        + s.other_earnings
      )::numeric,
      2
    ) as new_gross,
    s.calendar_days,
    coalesce(s.working_days, s.calendar_days) as working_days,
    s.lop_days,
    s.professional_tax,
    s.tds,
    s.employee_welfare,
    s.kpi,
    s.other_deductions,
    s.regime_snapshot
  from public.salary_slips s
  join public.payroll_runs r on r.id = s.run_id
  where r.period = '2026-11'
    and s.slip_format = 'new_regime'
    and round(s.incentives::numeric, 2) <> round((s.basic * 0.5)::numeric, 2)
),
computed as (
  select
    t.*,
    round((t.new_gross / greatest(t.calendar_days, 1))::numeric, 2) as new_daily_rate,
    case
      when (t.calendar_days - t.working_days) = 0 then 0::numeric
      else round(
        (
          t.new_gross
          - round(((t.new_gross / greatest(t.calendar_days, 1)) * t.working_days)::numeric, 2)
        )::numeric,
        2
      )
    end as new_non_working_amount
  from target t
),
final as (
  select
    c.*,
    round((c.new_daily_rate * c.lop_days)::numeric, 2) as new_lop_amount,
    round(
      (
        c.new_gross
        - c.new_non_working_amount
        - c.professional_tax
        - c.tds
        - c.employee_welfare
        - coalesce(c.kpi, 0)
        - c.other_deductions
        - round((c.new_daily_rate * c.lop_days)::numeric, 2)
      )::numeric,
      2
    ) as new_net
  from computed c
)
update public.salary_slips s
set
  incentives = f.new_incentives,
  gross = f.new_gross,
  daily_rate = f.new_daily_rate,
  lop_amount = f.new_lop_amount,
  net = f.new_net,
  regime_snapshot = case
    when f.regime_snapshot is null then null
    else
      jsonb_set(
        jsonb_set(
          jsonb_set(
            f.regime_snapshot,
            '{grossYtd}',
            to_jsonb(
              round(
                (
                  coalesce((f.regime_snapshot->>'grossYtd')::numeric, f.old_gross)
                  + f.delta
                )::numeric,
                2
              )
            ),
            true
          ),
          '{earnings}',
          (
            select coalesce(
              jsonb_agg(
                case
                  when lower(elem->>'label') in (
                    'incentive/variable pay',
                    'bonus / variable',
                    'bonus/variable'
                  )
                  or (elem->>'label') ilike '%variable%' then
                    jsonb_build_object(
                      'label', 'Incentive/Variable Pay',
                      'amount', f.new_incentives,
                      'ytd', round(
                        (
                          coalesce((elem->>'ytd')::numeric, 0)
                          - coalesce((elem->>'amount')::numeric, 0)
                          + f.new_incentives
                        )::numeric,
                        2
                      )
                    )
                  else elem
                end
                order by ord
              ),
              '[]'::jsonb
            )
            from jsonb_array_elements(coalesce(f.regime_snapshot -> 'earnings', '[]'::jsonb))
              with ordinality as t(elem, ord)
          ),
          true
        ),
        '{deductions}',
        (
          select coalesce(
            jsonb_agg(
              case
                when elem->>'label' like 'Loss of Pay%' then
                  jsonb_build_object(
                    'label',
                    'Loss of Pay ('
                      || regexp_replace(trim(to_char(f.lop_days, 'FM999990.99')), '\.$', '')
                      || ' days)',
                    'amount', f.new_lop_amount,
                    'ytd', round(
                      (
                        coalesce((elem->>'ytd')::numeric, 0)
                        - coalesce((elem->>'amount')::numeric, 0)
                        + f.new_lop_amount
                      )::numeric,
                      2
                    )
                  )
                when elem->>'label' like 'Non-working days%' then
                  jsonb_build_object(
                    'label', elem->>'label',
                    'amount', f.new_non_working_amount,
                    'ytd', f.new_non_working_amount
                  )
                else elem
              end
              order by ord
            ),
            '[]'::jsonb
          )
          from jsonb_array_elements(coalesce(f.regime_snapshot -> 'deductions', '[]'::jsonb))
            with ordinality as t(elem, ord)
        ),
        true
      )
  end
from final f
where s.id = f.slip_id;

commit;

-- =============================================================================
-- STEP 3 — confirmation table (full Nov new-regime pay structure)
-- =============================================================================

select
  s.employee_code,
  s.employee_name,
  case when s.published_at is null then 'Not published' else 'Published' end as slip_status,
  s.basic,
  s.hra,
  s.da as special_allowance,
  s.other_earnings as other_allowance,
  round((s.basic * 0.5)::numeric, 2) as expected_package_variable,
  s.incentives as incentive_variable_pay,
  round((s.incentives - round((s.basic * 0.5)::numeric, 2))::numeric, 2) as remaining_testing_should_be_0,
  s.professional_tax,
  s.employee_welfare,
  s.tds,
  s.lop_days,
  s.lop_amount,
  s.gross,
  s.net,
  round(
    (
      s.basic + s.da + s.hra + s.fuel + s.incentives
      + coalesce(s.shift_allowance, 0) + s.other_earnings
    )::numeric,
    2
  ) as components_sum_should_equal_gross
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.slip_format = 'new_regime'
order by s.employee_name;

-- Optional: only people who still have testing add-on (should return 0 rows)
-- select employee_code, employee_name, basic, incentives
-- from public.salary_slips s
-- join public.payroll_runs r on r.id = s.run_id
-- where r.period = '2026-11'
--   and s.slip_format = 'new_regime'
--   and round(s.incentives::numeric, 2) <> round((s.basic * 0.5)::numeric, 2);
