/**
 * Generates self-contained one-off SQL (DDL + seed) for payroll_pre_erp_months.
 * Run: npx tsx scripts/generate-pre-erp-sql.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRE_ERP_FINANCIAL_YEAR, PRE_ERP_RAW_SLIPS } from '../src/modules/payroll/pre-erp-seed-data';
import { aggregateRawPreErpSlips } from '../src/modules/payroll/pre-erp-ytd';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rows = aggregateRawPreErpSlips(PRE_ERP_RAW_SLIPS);
const migration = readFileSync(join(root, 'supabase/migrations/106_payroll_pre_erp_months.sql'), 'utf8').trim();
const lines: string[] = [];

lines.push('-- Self-contained: schema + Apr–Aug 2026 seed for new-regime YTD (Nov+ calculate).');
lines.push('-- Safe to re-run. Paste the ENTIRE file into the HR Portal Supabase SQL editor.');
lines.push('-- Wrong DB symptom: ERROR relation "public.employees" does not exist');
lines.push('');
lines.push(migration);
lines.push('');
lines.push('-- ===== seed upserts (from pre-erp-seed-data.ts) =====');
lines.push('');

for (const row of rows) {
  const c = row.components;
  const note = `${row.employeeName}: ${row.sourceNote}`.replace(/'/g, "''");
  lines.push('insert into public.payroll_pre_erp_months (');
  lines.push('  employee_code, financial_year, period, employer, include_in_ytd,');
  lines.push('  basic, da, hra, fuel, incentives, other_earnings,');
  lines.push(
    '  professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note',
  );
  lines.push(') values (');
  lines.push(
    `  '${row.employeeCode}', '${PRE_ERP_FINANCIAL_YEAR}', '${row.period}', '${row.employer}', ${row.includeInYtd},`,
  );
  lines.push(`  ${c.basic}, ${c.da}, ${c.hra}, ${c.fuel}, ${c.incentives}, ${c.other},`);
  lines.push(
    `  ${c.professionalTax}, ${c.tds}, ${c.employeeWelfare}, ${c.kpi}, ${c.otherDeductions}, ${c.lopAmount}, ${c.gross},`,
  );
  lines.push(`  '${note}'`);
  lines.push(')');
  lines.push('on conflict (employee_code, period, employer) do update set');
  lines.push('  include_in_ytd = excluded.include_in_ytd,');
  lines.push('  basic = excluded.basic,');
  lines.push('  da = excluded.da,');
  lines.push('  hra = excluded.hra,');
  lines.push('  fuel = excluded.fuel,');
  lines.push('  incentives = excluded.incentives,');
  lines.push('  other_earnings = excluded.other_earnings,');
  lines.push('  professional_tax = excluded.professional_tax,');
  lines.push('  tds = excluded.tds,');
  lines.push('  employee_welfare = excluded.employee_welfare,');
  lines.push('  kpi = excluded.kpi,');
  lines.push('  other_deductions = excluded.other_deductions,');
  lines.push('  lop_amount = excluded.lop_amount,');
  lines.push('  gross = excluded.gross,');
  lines.push('  source_note = excluded.source_note,');
  lines.push('  updated_at = now();');
  lines.push('');
}

lines.push('-- Resolve employee_id (exact code, then zero-padded / trim-zero variants).');
lines.push('update public.payroll_pre_erp_months p');
lines.push('set employee_id = e.id');
lines.push('from public.employees e');
lines.push('where p.employee_id is null');
lines.push('  and (');
lines.push('    e.employee_code = p.employee_code');
lines.push("    or e.employee_code = lpad(p.employee_code, length(e.employee_code), '0')");
lines.push("    or ltrim(e.employee_code, '0') = ltrim(p.employee_code, '0')");
lines.push('  );');
lines.push('');
lines.push(
  'select employee_code, period, employer, include_in_ytd, basic, other_earnings, gross, employee_id is not null as linked',
);
lines.push('from public.payroll_pre_erp_months');
lines.push(`where financial_year = '${PRE_ERP_FINANCIAL_YEAR}'`);
lines.push('order by employee_code, period, employer;');

const out = join(root, 'supabase/one-off/2026-12-02-payroll-pre-erp-months.sql');
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`Wrote DDL + ${rows.length} seed rows → ${out}`);
