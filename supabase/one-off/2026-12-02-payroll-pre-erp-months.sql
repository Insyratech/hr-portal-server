-- Self-contained: schema + Apr–Aug 2026 seed for new-regime YTD (Nov+ calculate).
-- Safe to re-run. Paste the ENTIRE file into the HR Portal Supabase SQL editor.
-- Wrong DB symptom: ERROR relation "public.employees" does not exist

-- Pre-ERP salary history (Apr–Aug FY) for new-regime YTD.
-- Does not modify published Sept/Oct slips; merged at calculate time for later months (e.g. Nov).
-- Run in the HR Portal Supabase SQL editor (project with public.employees), not an empty branch/DB.

do $$
begin
  if to_regclass('public.employees') is null then
    raise exception
      'public.employees not found — wrong database. Open SQL Editor on the HR Portal Supabase project (the one that already has employees / payroll_runs), then paste the FULL one-off file.';
  end if;
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_updated_at'
  ) then
    raise exception
      'public.set_updated_at() not found — wrong or incomplete database. Use the HR Portal production project.';
  end if;
end $$;

create table if not exists public.payroll_pre_erp_months (
  id uuid primary key default gen_random_uuid(),
  employee_code text not null,
  employee_id uuid references public.employees (id) on delete set null,
  financial_year text not null default '2026-27',
  period text not null,
  employer text not null,
  include_in_ytd boolean not null default true,
  basic numeric(14, 2) not null default 0,
  da numeric(14, 2) not null default 0,
  hra numeric(14, 2) not null default 0,
  fuel numeric(14, 2) not null default 0,
  incentives numeric(14, 2) not null default 0,
  other_earnings numeric(14, 2) not null default 0,
  professional_tax numeric(14, 2) not null default 0,
  tds numeric(14, 2) not null default 0,
  employee_welfare numeric(14, 2) not null default 0,
  kpi numeric(14, 2) not null default 0,
  other_deductions numeric(14, 2) not null default 0,
  lop_amount numeric(14, 2) not null default 0,
  gross numeric(14, 2) not null default 0,
  source_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_pre_erp_months_period_check check (period ~ '^\d{4}-\d{2}$'),
  constraint payroll_pre_erp_months_employer_check check (employer in ('insyra', 'thirty_m')),
  constraint payroll_pre_erp_months_unique unique (employee_code, period, employer)
);

create index if not exists payroll_pre_erp_months_employee_id_idx
  on public.payroll_pre_erp_months (employee_id)
  where employee_id is not null;

create index if not exists payroll_pre_erp_months_fy_period_idx
  on public.payroll_pre_erp_months (financial_year, period);

drop trigger if exists payroll_pre_erp_months_set_updated_at on public.payroll_pre_erp_months;
create trigger payroll_pre_erp_months_set_updated_at
  before update on public.payroll_pre_erp_months
  for each row execute procedure public.set_updated_at();

alter table public.payroll_pre_erp_months enable row level security;

drop policy if exists payroll_pre_erp_months_select on public.payroll_pre_erp_months;
create policy payroll_pre_erp_months_select on public.payroll_pre_erp_months for select to authenticated
  using (
    public.authorize('payroll.view')
    or public.authorize('payroll.manage')
  );

grant select, insert, update, delete on public.payroll_pre_erp_months to authenticated, service_role;

notify pgrst, 'reload schema';

-- ===== seed upserts (from pre-erp-seed-data.ts) =====

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250014', '2026-27', '2026-04', 'thirty_m', false,
  0, 0, 0, 0, 2500, 9500,
  0, 0, 416.67, 0, 0, 3104.17, 12000,
  'Shivam Shekhar: 30M Mar–Apr intern — excluded (Insyra from May 16)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250014', '2026-27', '2026-05', 'thirty_m', false,
  0, 0, 0, 0, 0, 4839,
  0, 0, 0, 0, 0, 968, 4839,
  'Shivam Shekhar: 30M May 1–15 intern — excluded'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250014', '2026-27', '2026-05', 'insyra', true,
  9895, 3958, 4947, 1484, 0, 0,
  200, 0, 500, 0, 0, 0, 20284,
  'Shivam Shekhar: Insyra May 16–31 (hold ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250014', '2026-27', '2026-06', 'insyra', true,
  19171, 7668, 9586, 2876, 1334, 0,
  200, 0, 500, 0, 0, 5333, 40635,
  'Shivam Shekhar: Insyra Jun 2026 (hold ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250014', '2026-27', '2026-07', 'insyra', true,
  19171, 7668, 9586, 2876, 90, 0,
  200, 0, 500, 0, 0, 20645, 39391,
  'Shivam Shekhar: Insyra Jul 2026 (hold ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250014', '2026-27', '2026-08', 'insyra', true,
  19171, 7668, 9586, 2876, 105, 0,
  200, 0, 500, 0, 0, 0, 39406,
  'Shivam Shekhar: Insyra Aug 2026 (hold other ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20250020', '2026-27', '2026-04', 'thirty_m', true,
  0, 0, 0, 0, 0, 5700,
  0, 0, 375, 0, 0, 0, 5700,
  'Vengalaraju Raghavaraju: Mar 26–Apr 18 fellowship (prorated into Apr; 24 calendar days)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260008', '2026-27', '2026-04', 'thirty_m', true,
  0, 0, 0, 0, 0, 9500,
  0, 0, 500, 0, 0, 0, 9500,
  'Badur Chakritha: Apr 2026 intern fellowship'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260008', '2026-27', '2026-05', 'thirty_m', true,
  0, 0, 0, 0, 0, 9500,
  0, 0, 500, 0, 0, 1613, 9500,
  'Badur Chakritha: May 2026 intern fellowship'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260008', '2026-27', '2026-06', 'thirty_m', true,
  10390, 4156, 5195, 1559, 1295, 0,
  200, 0, 500, 0, 0, 3667, 22595,
  'Badur Chakritha: Jun 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260008', '2026-27', '2026-07', 'thirty_m', true,
  10390, 4156, 5195, 1559, 1120, 0,
  200, 0, 500, 0, 0, 0, 22420,
  'Badur Chakritha: Jul 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260008', '2026-27', '2026-08', 'thirty_m', true,
  10390, 4156, 5195, 1559, 140, 0,
  200, 0, 500, 0, 0, 4258, 21440,
  'Badur Chakritha: Aug 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260018', '2026-27', '2026-04', 'insyra', true,
  0, 0, 0, 0, 0, 9500,
  0, 0, 416.67, 0, 0, 413.33, 9500,
  'Dheetan Parthsarthi: Mar 26–Apr 30 intern (prorated into Apr)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260018', '2026-27', '2026-05', 'insyra', true,
  9895, 3958, 4947, 1484, 0, 4839,
  200, 0, 500, 0, 0, 0, 25123,
  'Dheetan Parthsarthi: May 1–15 intern; May 16–31 FT (hold ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260018', '2026-27', '2026-06', 'insyra', true,
  19171, 7668, 9586, 2876, 0, 0,
  200, 0, 500, 0, 0, 9333, 39301,
  'Dheetan Parthsarthi: Jun 2026 FT (hold ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260018', '2026-27', '2026-07', 'insyra', true,
  19171, 7668, 9586, 2876, 0, 0,
  200, 0, 500, 0, 0, 18065, 39301,
  'Dheetan Parthsarthi: Jul 2026 FT (hold other ignored)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260018', '2026-27', '2026-08', 'insyra', true,
  19171, 7668, 9586, 2876, 0, 0,
  200, 0, 500, 0, 0, 0, 39301,
  'Dheetan Parthsarthi: Aug 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260023', '2026-27', '2026-06', 'thirty_m', true,
  10390, 4156, 5195, 1559, 0, 0,
  200, 0, 500, 0, 0, 0, 21300,
  'Amogh: Jun 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260023', '2026-27', '2026-07', 'thirty_m', true,
  10390, 4156, 5195, 1559, 1410, 0,
  200, 0, 500, 0, 0, 0, 22710,
  'Amogh: Jul 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260023', '2026-27', '2026-08', 'thirty_m', true,
  10390, 4156, 5195, 1559, 1635, 0,
  200, 0, 500, 0, 0, 0, 22935,
  'Amogh: Aug 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260024', '2026-27', '2026-06', 'thirty_m', true,
  10390, 4156, 5195, 1559, 0, 0,
  200, 0, 500, 0, 0, 0, 21300,
  'Venkata Sai Nikitha Teku: Jun 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260024', '2026-27', '2026-07', 'thirty_m', true,
  10390, 4156, 5195, 1559, 1925, 0,
  200, 0, 500, 0, 0, 1419, 23225,
  'Venkata Sai Nikitha Teku: Jul 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  '20260024', '2026-27', '2026-08', 'thirty_m', true,
  10390, 4156, 5195, 1559, 2940, 0,
  200, 0, 500, 0, 0, 710, 24240,
  'Venkata Sai Nikitha Teku: Aug 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID20250018', '2026-27', '2026-04', 'insyra', true,
  14293.33, 5717.5, 7146.67, 2144.17, 0, 0,
  166.67, 0, 416.67, 0, 0, 830, 29301.67,
  'Vengalaraju Naveen Kumar: Mar 26–Apr 30 FT (prorated into Apr; 36 days)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID20250018', '2026-27', '2026-05', 'insyra', true,
  14293, 5717, 7147, 2144, 0, 0,
  200, 0, 500, 0, 0, 2903, 29301,
  'Vengalaraju Naveen Kumar: May 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID20250018', '2026-27', '2026-06', 'insyra', true,
  14293, 5717, 7147, 2144, 0, 0,
  200, 0, 500, 0, 0, 0, 29301,
  'Vengalaraju Naveen Kumar: Jun 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID20250018', '2026-27', '2026-07', 'insyra', true,
  14293, 5717, 7147, 2144, 0, 0,
  200, 0, 500, 0, 0, 0, 29301,
  'Vengalaraju Naveen Kumar: Jul 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID20250018', '2026-27', '2026-08', 'insyra', true,
  14293, 5717, 7147, 2144, 0, 0,
  200, 0, 500, 0, 0, 968, 29301,
  'Vengalaraju Naveen Kumar: Aug 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID2025009', '2026-27', '2026-04', 'insyra', true,
  25025, 10010, 12513, 3754, 0, 0,
  200, 0, 500, 0, 0, 0, 51302,
  'Sandip Kumar Yadav: Apr 2026 FT (slip labeled Mar26–Apr30, 30 days)'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID2025009', '2026-27', '2026-05', 'insyra', true,
  25025, 10010, 12513, 3754, 0, 5000,
  200, 0, 500, 0, 0, 0, 56302,
  'Sandip Kumar Yadav: May 2026 FT + Other(Bonus) 5000'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID2025009', '2026-27', '2026-06', 'insyra', true,
  25025, 10010, 12513, 3754, 0, 0,
  200, 0, 500, 0, 0, 0, 51302,
  'Sandip Kumar Yadav: Jun 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID2025009', '2026-27', '2026-07', 'insyra', true,
  25025, 10010, 12513, 3754, 0, 0,
  200, 0, 500, 0, 0, 0, 51302,
  'Sandip Kumar Yadav: Jul 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

insert into public.payroll_pre_erp_months (
  employee_code, financial_year, period, employer, include_in_ytd,
  basic, da, hra, fuel, incentives, other_earnings,
  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note
) values (
  'ID2025009', '2026-27', '2026-08', 'insyra', true,
  25025, 10010, 12513, 3754, 0, 0,
  200, 0, 500, 0, 0, 0, 51302,
  'Sandip Kumar Yadav: Aug 2026 FT'
)
on conflict (employee_code, period, employer) do update set
  include_in_ytd = excluded.include_in_ytd,
  basic = excluded.basic,
  da = excluded.da,
  hra = excluded.hra,
  fuel = excluded.fuel,
  incentives = excluded.incentives,
  other_earnings = excluded.other_earnings,
  professional_tax = excluded.professional_tax,
  tds = excluded.tds,
  employee_welfare = excluded.employee_welfare,
  kpi = excluded.kpi,
  other_deductions = excluded.other_deductions,
  lop_amount = excluded.lop_amount,
  gross = excluded.gross,
  source_note = excluded.source_note,
  updated_at = now();

-- Resolve employee_id (exact code, then zero-padded / trim-zero variants).
update public.payroll_pre_erp_months p
set employee_id = e.id
from public.employees e
where p.employee_id is null
  and (
    e.employee_code = p.employee_code
    or e.employee_code = lpad(p.employee_code, length(e.employee_code), '0')
    or ltrim(e.employee_code, '0') = ltrim(p.employee_code, '0')
  );

select employee_code, period, employer, include_in_ytd, basic, other_earnings, gross, employee_id is not null as linked
from public.payroll_pre_erp_months
where financial_year = '2026-27'
order by employee_code, period, employer;
