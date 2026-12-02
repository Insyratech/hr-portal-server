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