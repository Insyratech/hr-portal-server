-- One-off (Supabase SQL editor).
-- FIX Nov 2026 held-four: Incentive/Variable = package variable (50% of Basic) + testing incentive.
-- Previous run REPLACED variable with testing only (gross dropped). This restores and adds.
--
-- Testing incentives (add-on only):
--   Chakritha 2080 · Amogh 870 · Raghavaraju 290 · Moulali 90
-- Expected totals:
--   Chakritha 5000+2080=7080 · Amogh 4400+870=5270 · Raghav 7000+290=7290 · Moulali 7000+90=7090
--
-- Rebuilds incentives / gross / daily_rate / lop_amount / net + regime_snapshot
-- (Incentive line, grossYtd, LOP line, netInWords).
-- Only unpublished Nov 2026 slips. Run STEP 1 → STEP 2 → STEP 3.

-- =============================================================================
-- STEP 1 — inspect (before)
-- =============================================================================

select
  r.status as run_status,
  s.employee_code,
  s.employee_name,
  s.published_at,
  s.basic,
  round((s.basic * 0.5)::numeric, 2) as package_variable,
  s.incentives as incentives_now,
  s.other_earnings,
  s.da,
  s.hra,
  s.fuel,
  coalesce(s.shift_allowance, 0) as shift_allowance,
  s.gross,
  round(
    (
      s.basic + s.da + s.hra + s.fuel + s.incentives
      + coalesce(s.shift_allowance, 0) + s.other_earnings
    )::numeric,
    2
  ) as components_sum,
  s.net,
  (
    select jsonb_agg(jsonb_build_object('label', elem->>'label', 'amount', elem->>'amount'))
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'earnings', '[]'::jsonb)) elem
  ) as snap_earnings
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.employee_code in ('20260008', '20260023', '20250020', '20260031')
order by s.employee_name;

-- =============================================================================
-- STEP 2 — set incentives = (basic × 50%) + testing, rebuild money + snapshot
-- =============================================================================

begin;

with amounts as (
  select * from (
    values
      ('20260008'::text, 2080::numeric), -- Chakritha testing
      ('20260023', 870),                 -- Amogh testing
      ('20250020', 290),                 -- Raghavaraju testing
      ('20260031', 90)                   -- Moulali testing
  ) as t(employee_code, testing_incentive)
),
target as (
  select
    s.id as slip_id,
    s.employee_code,
    s.incentives as old_incentives,
    s.gross as old_gross,
    s.net as old_net,
    round((s.basic * 0.5)::numeric, 2) as package_variable,
    a.testing_incentive,
    round((round((s.basic * 0.5)::numeric, 2) + a.testing_incentive)::numeric, 2) as new_incentives,
    s.basic,
    s.da,
    s.hra,
    s.fuel,
    coalesce(s.shift_allowance, 0) as shift_allowance,
    s.other_earnings,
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
  join amounts a on a.employee_code = s.employee_code
  where r.period = '2026-11'
    and r.status in ('CALCULATED', 'PARTIALLY_PUBLISHED')
    and s.published_at is null
),
with_gross as (
  select
    t.*,
    round(
      (
        t.basic + t.da + t.hra + t.fuel + t.new_incentives
        + t.shift_allowance + t.other_earnings
      )::numeric,
      2
    ) as new_gross
  from target t
),
computed as (
  select
    g.*,
    round((g.new_gross / greatest(g.calendar_days, 1))::numeric, 2) as new_daily_rate,
    case
      when (g.calendar_days - g.working_days) = 0 then 0::numeric
      else round(
        (
          g.new_gross
          - round(((g.new_gross / greatest(g.calendar_days, 1)) * g.working_days)::numeric, 2)
        )::numeric,
        2
      )
    end as new_non_working_amount
  from with_gross g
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
),
words as (
  -- netInWords for the expected nets after this fix (round-trip verified against calc.ts)
  select * from (
    values
      ('20260008'::text, 'Twenty Six Thousand Eight Hundred Thirteen Rupees and Sixty Six Paise Only'::text),
      ('20260023', 'Twenty Four Thousand Three Hundred Twenty Rupees Only'),
      ('20250020', 'Thirty Five Thousand Five Hundred Ninety Rupees Only'),
      ('20260031', 'Thirty Six Thousand Six Hundred Ninety Rupees Only')
  ) as t(employee_code, net_in_words)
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
            jsonb_set(
              f.regime_snapshot,
              '{grossYtd}',
              to_jsonb(
                round(
                  (
                    coalesce((f.regime_snapshot->>'grossYtd')::numeric, f.old_gross)
                    - f.old_gross
                    + f.new_gross
                  )::numeric,
                  2
                )
              ),
              true
            ),
            '{netInWords}',
            to_jsonb(coalesce(w.net_in_words, f.regime_snapshot->>'netInWords')),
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
left join words w on w.employee_code = f.employee_code
where s.id = f.slip_id;

commit;

-- =============================================================================
-- STEP 3 — verify (components_sum must equal gross; incentives = package + testing)
-- =============================================================================

select
  r.status as run_status,
  s.employee_code,
  s.employee_name,
  s.basic,
  round((s.basic * 0.5)::numeric, 2) as package_variable,
  s.incentives,
  s.other_earnings,
  s.gross,
  round(
    (
      s.basic + s.da + s.hra + s.fuel + s.incentives
      + coalesce(s.shift_allowance, 0) + s.other_earnings
    )::numeric,
    2
  ) as components_sum,
  s.daily_rate,
  s.lop_days,
  s.lop_amount,
  s.net,
  s.regime_snapshot->>'netInWords' as snap_net_words,
  (
    select elem
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'earnings', '[]'::jsonb)) elem
    where lower(elem->>'label') in (
      'incentive/variable pay', 'bonus / variable', 'bonus/variable'
    )
    or (elem->>'label') ilike '%variable%'
    limit 1
  ) as snap_variable_line,
  s.regime_snapshot->>'grossYtd' as snap_gross_ytd
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.employee_code in ('20260008', '20260023', '20250020', '20260031')
order by s.employee_name;
