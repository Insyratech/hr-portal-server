-- One-off (Supabase SQL editor).
-- Nov 2026 CALCULATED slips: set Other Allowance (shift) for listed employees.
-- Amounts replace current other_earnings (expected 0) and rebuild gross / daily_rate /
-- lop_amount / net + regime_snapshot Other Allowance line + grossYtd.
--
-- Chakritha 900 · Raghavaraju 1000 · Amogh 2150 · Shivam 950 · Moulali 2300 · Soumya 3250
--
-- Run STEP 1, then STEP 2, then STEP 3. Only touches period 2026-11 + status CALCULATED.

-- =============================================================================
-- STEP 1 — inspect (codes + current other / gross)
-- =============================================================================

select e.employee_code, e.full_name, e.status
from public.employees e
where e.employee_code in (
  '20260008', -- Badur Chakritha
  '20250020', -- Vengalaraju Raghavaraju
  '20260023', -- Amogh Bellurkar
  '20250014', -- Shivam Shekhar
  '20260031', -- Dudekula Hazi Moulali
  '20260032'  -- Soumya Kanta Hati
)
order by e.full_name;

select
  r.status as run_status,
  s.employee_code,
  s.employee_name,
  s.other_earnings,
  s.basic,
  s.incentives,
  s.gross,
  s.daily_rate,
  s.lop_days,
  s.lop_amount,
  s.net,
  s.calendar_days,
  s.working_days,
  s.slip_format,
  (
    select elem
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'earnings', '[]'::jsonb)) elem
    where elem->>'label' = 'Other Allowance'
    limit 1
  ) as snap_other_line
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.employee_code in (
    '20260008', '20250020', '20260023', '20250014', '20260031', '20260032'
  )
order by s.employee_name;

-- =============================================================================
-- STEP 2 — apply Other Allowance + recompute money + snapshot lines
-- =============================================================================

begin;

with amounts as (
  select * from (
    values
      ('20260008'::text, 900::numeric),   -- Chakritha
      ('20250020', 1000),                 -- Raghavaraju
      ('20260023', 2150),                 -- Amogh
      ('20250014', 950),                  -- Shivam
      ('20260031', 2300),                 -- Moulali
      ('20260032', 3250)                  -- Soumya
  ) as t(employee_code, other_allowance)
),
target as (
  select
    s.id as slip_id,
    s.other_earnings as old_other,
    a.other_allowance as new_other,
    round((a.other_allowance - s.other_earnings)::numeric, 2) as delta,
    s.gross as old_gross,
    round((s.gross + (a.other_allowance - s.other_earnings))::numeric, 2) as new_gross,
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
    and r.status = 'CALCULATED'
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
  other_earnings = f.new_other,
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
                  when elem->>'label' = 'Other Allowance' then
                    jsonb_build_object(
                      'label', 'Other Allowance',
                      'amount', f.new_other,
                      'ytd', round(
                        (
                          coalesce((elem->>'ytd')::numeric, 0)
                          - coalesce(f.old_other, 0)
                          + f.new_other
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
-- STEP 3 — verify
-- =============================================================================

select
  r.status as run_status,
  s.employee_code,
  s.employee_name,
  s.other_earnings,
  s.gross,
  s.daily_rate,
  s.lop_days,
  s.lop_amount,
  s.net,
  (
    select elem
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'earnings', '[]'::jsonb)) elem
    where elem->>'label' = 'Other Allowance'
    limit 1
  ) as snap_other_line,
  s.regime_snapshot->>'grossYtd' as snap_gross_ytd
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where r.period = '2026-11'
  and s.employee_code in (
    '20260008', '20250020', '20260023', '20250014', '20260031', '20260032'
  )
order by s.employee_name;
