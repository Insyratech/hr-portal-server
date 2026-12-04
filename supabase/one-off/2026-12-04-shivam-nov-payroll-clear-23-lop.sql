-- One-off (Supabase SQL editor).
-- Shivam (20250014): sync Nov 2026 CALCULATED salary slip LOP from attendance
-- after 2026-11-23 permission was approved and attendance final_lop cleared.
--
-- Prefer recalculate in portal when possible. This patches the frozen slip when
-- you only need LOP/net/snapshot LOP line corrected.
--
-- Run STEP 1, then STEP 2, then STEP 3.

-- =============================================================================
-- STEP 1 — inspect attendance total LOP vs slip LOP
-- =============================================================================

-- Attendance total final_lop for Nov (source of truth after permission fix)
select
  e.employee_code,
  e.full_name,
  i.period,
  round(coalesce(sum(d.final_lop), 0)::numeric, 2) as attendance_total_lop,
  count(*) filter (where coalesce(d.final_lop, 0) > 0) as lop_day_rows
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = '20250014'
  and i.period = '2026-11'
group by e.employee_code, e.full_name, i.period;

-- Days that still have LOP
select
  d.attendance_date,
  d.status,
  d.final_lop,
  d.permission_minutes,
  d.permission_covered,
  d.hr_action,
  d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = '20250014'
  and i.period = '2026-11'
  and coalesce(d.final_lop, 0) > 0
order by d.attendance_date;

-- Current Nov slip (must be CALCULATED, not PUBLISHED)
select
  r.id as run_id,
  r.period,
  r.status as run_status,
  s.id as slip_id,
  s.employee_code,
  s.lop_days,
  s.lop_amount,
  s.daily_rate,
  s.gross,
  s.net,
  s.slip_format,
  s.particulars ->> 'totalLop' as particulars_total_lop,
  s.regime_snapshot -> 'attendance' ->> 'lopDays' as snap_lop_days
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
join public.employees e on e.id = s.employee_id
where e.employee_code = '20250014'
  and r.period = '2026-11';

-- =============================================================================
-- STEP 2 — update CALCULATED slip from attendance LOP total
-- =============================================================================

begin;

with att as (
  select
    e.id as employee_id,
    round(coalesce(sum(d.final_lop), 0)::numeric, 2) as new_lop_days
  from public.attendance_day_reviews d
  join public.attendance_imports i on i.id = d.import_id
  join public.employees e on e.id = d.employee_id
  where e.employee_code = '20250014'
    and i.period = '2026-11'
  group by e.id
),
target as (
  select
    s.id as slip_id,
    s.lop_days as old_lop_days,
    s.lop_amount as old_lop_amount,
    s.daily_rate,
    s.gross,
    s.professional_tax,
    s.tds,
    s.employee_welfare,
    s.kpi,
    s.other_deductions,
    s.calendar_days,
    s.working_days,
    s.particulars,
    s.regime_snapshot,
    a.new_lop_days,
    round((s.daily_rate * a.new_lop_days)::numeric, 2) as new_lop_amount
  from public.salary_slips s
  join public.payroll_runs r on r.id = s.run_id
  join att a on a.employee_id = s.employee_id
  where r.period = '2026-11'
    and r.status = 'CALCULATED' -- refuse published
    and s.employee_code = '20250014'
)
update public.salary_slips s
set
  lop_days = t.new_lop_days,
  lop_amount = t.new_lop_amount,
  -- Stored net kept in sync (UI also recomputes from columns on read)
  net = round(
    (
      t.gross
      - case
          when (t.calendar_days - t.working_days) = 0 then 0
          else round((t.gross - round((t.daily_rate * t.working_days)::numeric, 2))::numeric, 2)
        end
      - t.professional_tax
      - t.tds
      - t.employee_welfare
      - coalesce(t.kpi, 0)
      - t.other_deductions
      - t.new_lop_amount
    )::numeric,
    2
  ),
  particulars = jsonb_set(
    coalesce(t.particulars, '{}'::jsonb),
    '{totalLop}',
    to_jsonb(t.new_lop_days),
    true
  ),
  regime_snapshot = case
    when t.regime_snapshot is null then null
    else
      jsonb_set(
        jsonb_set(
          t.regime_snapshot,
          '{attendance,lopDays}',
          to_jsonb(t.new_lop_days),
          true
        ),
        '{deductions}',
        (
          select coalesce(jsonb_agg(
            case
              when elem->>'label' like 'Loss of Pay%' then
                jsonb_build_object(
                  'label',
                  'Loss of Pay ('
                    || regexp_replace(trim(to_char(t.new_lop_days, 'FM999990.99')), '\.$', '')
                    || ' days)',
                  'amount', t.new_lop_amount,
                  -- Keep prior YTD portion: old_ytd - old_amount + new_amount
                  'ytd', round(
                    (
                      coalesce((elem->>'ytd')::numeric, 0)
                      - coalesce(t.old_lop_amount, 0)
                      + t.new_lop_amount
                    )::numeric,
                    2
                  )
                )
              else elem
            end
          ), '[]'::jsonb)
        from jsonb_array_elements(coalesce(t.regime_snapshot -> 'deductions', '[]'::jsonb)) elem
      ),
      true
    )
  end
from target t
where s.id = t.slip_id;

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select
  r.status as run_status,
  s.lop_days,
  s.lop_amount,
  s.daily_rate,
  s.net,
  s.particulars ->> 'totalLop' as particulars_total_lop,
  s.regime_snapshot -> 'attendance' ->> 'lopDays' as snap_lop_days,
  (
    select elem
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'deductions', '[]'::jsonb)) elem
    where elem->>'label' like 'Loss of Pay%'
    limit 1
  ) as snap_lop_line
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where s.employee_code = '20250014'
  and r.period = '2026-11';
