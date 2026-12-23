-- One-off: publish Sandip Kumar Yadav (ID2025009) Jun–Aug 2026 salary slips.
-- Source amounts stay the curated pre-ERP legacy package (same as old PDFs).
-- After Backend deploy, opening these slips offers the new-regime view
-- (salary = 2 × basic → Option A 80/20), same as Sep/Oct.
--
-- Safe to re-run. Does not change other employees, Sep–Nov slips, or pre-ERP YTD rows.
-- Run STEP 1 first. Then STEP 2. Then STEP 3 to confirm.

-- =============================================================================
-- STEP 1 — inspect (read only)
-- =============================================================================
select
  e.id as employee_id,
  e.employee_code,
  e.full_name
from public.employees e
where e.employee_code = 'ID2025009';

select
  p.period,
  p.basic,
  p.da,
  p.hra,
  p.fuel,
  p.incentives,
  p.other_earnings,
  p.professional_tax,
  p.tds,
  p.employee_welfare,
  p.gross,
  round((p.gross - p.professional_tax - p.tds - p.employee_welfare - p.kpi - p.other_deductions - p.lop_amount)::numeric, 2) as net
from public.payroll_pre_erp_months p
where p.employee_code = 'ID2025009'
  and p.period in ('2026-06', '2026-07', '2026-08')
order by p.period;

select
  r.period,
  r.status,
  r.slip_format,
  s.id as slip_id,
  s.published_at,
  s.basic,
  s.gross,
  s.net
from public.payroll_runs r
left join public.salary_slips s
  on s.run_id = r.id
 and s.employee_id = (select id from public.employees where employee_code = 'ID2025009')
where r.period in ('2026-06', '2026-07', '2026-08', '2026-09')
order by r.period;

-- =============================================================================
-- STEP 2 — insert Sandip-only published slips for Jun / Jul / Aug
-- =============================================================================
do $$
declare
  v_employee_id uuid;
  v_template public.salary_slips%rowtype;
  v_run_id uuid;
  v_period text;
  v_calendar integer;
  v_basic numeric(12, 2);
  v_da numeric(12, 2);
  v_hra numeric(12, 2);
  v_fuel numeric(12, 2);
  v_incentives numeric(12, 2);
  v_other numeric(12, 2);
  v_pt numeric(12, 2);
  v_tds numeric(12, 2);
  v_welfare numeric(12, 2);
  v_kpi numeric(12, 2);
  v_other_ded numeric(12, 2);
  v_lop numeric(12, 2);
  v_gross numeric(12, 2);
  v_net numeric(12, 2);
  v_daily numeric(12, 2);
  v_particulars jsonb;
begin
  select e.id
    into v_employee_id
  from public.employees e
  where e.employee_code = 'ID2025009';

  if v_employee_id is null then
    raise exception 'Sandip employee_code ID2025009 not found.';
  end if;

  -- Letterhead / identity from his latest published ERP slip (Sep).
  select s.*
    into v_template
  from public.salary_slips s
  join public.payroll_runs r on r.id = s.run_id
  where s.employee_id = v_employee_id
    and r.period = '2026-09'
  limit 1;

  if v_template.id is null then
    raise exception 'Sandip September 2026 slip not found — cannot copy company / bank snapshot.';
  end if;

  for v_period, v_calendar, v_particulars in
    select *
    from (
      values
        (
          '2026-06',
          30,
          '{"cl":0,"sl":0,"ml":0,"el":7,"maternityPaternity":0,"missPunch":0,"permissionsCount":1,"permissionHours":0,"lateDays":0,"absent":0,"totalLop":0}'::jsonb
        ),
        (
          '2026-07',
          31,
          '{"cl":0,"sl":0,"ml":0,"el":0,"maternityPaternity":0,"missPunch":0,"permissionsCount":0,"permissionHours":0,"lateDays":0,"absent":0,"totalLop":0}'::jsonb
        ),
        (
          '2026-08',
          31,
          '{"cl":1,"sl":1,"ml":0,"el":0,"maternityPaternity":0,"missPunch":0,"permissionsCount":1,"permissionHours":0,"lateDays":0,"absent":0,"totalLop":0}'::jsonb
        )
    ) as months(period, calendar_days, particulars)
  loop
    select
      p.basic, p.da, p.hra, p.fuel, p.incentives, p.other_earnings,
      p.professional_tax, p.tds, p.employee_welfare, p.kpi, p.other_deductions,
      p.lop_amount, p.gross
    into
      v_basic, v_da, v_hra, v_fuel, v_incentives, v_other,
      v_pt, v_tds, v_welfare, v_kpi, v_other_ded,
      v_lop, v_gross
    from public.payroll_pre_erp_months p
    where p.employee_code = 'ID2025009'
      and p.period = v_period
      and p.include_in_ytd = true
    limit 1;

    if v_gross is null then
      raise exception 'Missing pre-ERP row for Sandip %.', v_period;
    end if;

    v_net := round(v_gross - v_pt - v_tds - v_welfare - v_kpi - v_other_ded - v_lop, 2);
    v_daily := round(v_gross / v_calendar, 2);

    insert into public.payroll_runs (period, status, slip_format, published_at, calculated_at)
    values (v_period, 'PARTIALLY_PUBLISHED', 'legacy', now(), now())
    on conflict (period) do nothing;

    select r.id into v_run_id
    from public.payroll_runs r
    where r.period = v_period;

    if exists (
      select 1
      from public.payroll_runs r
      where r.id = v_run_id
        and r.status = 'PUBLISHED'
    ) then
      raise exception 'Payroll run % is already fully PUBLISHED — stop and review before adding a slip.', v_period;
    end if;

    update public.payroll_runs
    set
      status = case
        when status in ('DRAFT', 'CALCULATED') then 'PARTIALLY_PUBLISHED'
        else status
      end,
      slip_format = coalesce(nullif(slip_format, ''), 'legacy'),
      published_at = coalesce(published_at, now()),
      calculated_at = coalesce(calculated_at, now())
    where id = v_run_id
      and status <> 'PUBLISHED';

    if exists (
      select 1
      from public.salary_slips s
      where s.run_id = v_run_id
        and s.employee_id = v_employee_id
    ) then
      update public.salary_slips s
      set
        published_at = coalesce(s.published_at, now()),
        slip_format = 'legacy'
      where s.run_id = v_run_id
        and s.employee_id = v_employee_id;
    else
      insert into public.salary_slips (
        run_id,
        employee_id,
        employee_code,
        employee_name,
        designation_name,
        department_name,
        company_name,
        company_address,
        company_logo_path,
        pan_masked,
        bank_account_masked,
        bank_name_masked,
        ifsc_masked,
        basic, da, hra, fuel, incentives, other_earnings,
        professional_tax, tds, employee_welfare, kpi, other_deductions,
        calendar_days, working_days,
        gross, daily_rate, lop_days, lop_amount, net,
        particulars,
        slip_format,
        published_at
      ) values (
        v_run_id,
        v_employee_id,
        v_template.employee_code,
        v_template.employee_name,
        v_template.designation_name,
        v_template.department_name,
        v_template.company_name,
        v_template.company_address,
        v_template.company_logo_path,
        v_template.pan_masked,
        v_template.bank_account_masked,
        v_template.bank_name_masked,
        v_template.ifsc_masked,
        v_basic, v_da, v_hra, v_fuel, v_incentives, v_other,
        v_pt, v_tds, v_welfare, v_kpi, v_other_ded,
        v_calendar, v_calendar,
        v_gross, v_daily, 0, v_lop, v_net,
        v_particulars,
        'legacy',
        now()
      );
    end if;
  end loop;
end $$;

-- =============================================================================
-- STEP 3 — confirm Sandip now has Jun–Aug published slips
-- =============================================================================
select
  r.period,
  r.status as run_status,
  s.slip_format,
  s.published_at is not null as published,
  s.basic,
  s.da,
  s.hra,
  s.fuel,
  s.incentives,
  s.other_earnings,
  s.professional_tax,
  s.employee_welfare,
  s.gross,
  s.net,
  -- New-format preview (salary = 2 × basic; Option A 80/20)
  round(s.basic * 2, 2) as new_salary,
  round(round(s.basic * 2, 2) * 0.8, 2) as new_fixed,
  round(round(s.basic * 2, 2) - round(round(s.basic * 2, 2) * 0.8, 2), 2) as new_variable,
  round(round(round(s.basic * 2, 2) * 0.8, 2) * 0.5, 2) as new_basic,
  round(round(round(round(s.basic * 2, 2) * 0.8, 2) * 0.5, 2) * 0.5, 2) as new_hra
from public.salary_slips s
join public.payroll_runs r on r.id = s.run_id
where s.employee_id = (select id from public.employees where employee_code = 'ID2025009')
  and r.period in ('2026-06', '2026-07', '2026-08')
order by r.period;
