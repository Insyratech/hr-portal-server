/**
 * Jun–Oct 2026 dual-format view: keep stored legacy slips untouched.
 * New-regime view is derived at read time:
 *   salary = published basic + DA + HRA + fuel (package stays the same)
 *   Option A 80/20 split → Basic / HRA / Special / Variable
 *   Incentive/Variable Pay = package variable + published incentives
 *   Other Allowance = published other_earnings
 *   Deductions (PT/TDS/welfare/etc.) stay as published; gross/net/LOP recomputed.
 *
 * Sep/Oct Sandip basic was already half of CTC, so 2 × basic equalled the package.
 * Jun–Aug basic was not half of CTC; using 2 × basic understated gross and net.
 */

import {
  calculateSlipMoney,
  roundMoney,
  type CompensationParts,
  type LeaveParticulars,
} from './calc';
import { legacyPackageSalary, splitSalaryPackage } from './new-structure';
import type { PreErpMonthRow } from './pre-erp-ytd';
import type { YtdSlipComponents } from './playground-ytd';

/** Published legacy months that also offer a derived new-regime view. */
export const DUAL_FORMAT_PERIODS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'] as const;

export type DualFormatPeriod = (typeof DUAL_FORMAT_PERIODS)[number];

export function isDualFormatPeriod(period: string): period is DualFormatPeriod {
  return (DUAL_FORMAT_PERIODS as readonly string[]).includes(period);
}

export type LegacySlipMoneyRow = {
  basic: number;
  da: number;
  hra: number;
  fuel: number;
  incentives: number;
  otherEarnings: number;
  shiftAllowance?: number;
  professionalTax: number;
  tds: number;
  employeeWelfare: number;
  kpi: number;
  otherDeductions: number;
  calendarDays: number;
  workingDays: number;
  lopDays: number;
};

export type DerivedNewRegimeMoney = {
  /** Published fixed package: basic + DA + HRA + fuel */
  salary: number;
  packageVariable: number;
  publishedIncentives: number;
  compensation: CompensationParts;
  money: ReturnType<typeof calculateSlipMoney>;
};

/**
 * salary = published package → Option A Fixed/Variable → Basic/HRA/Special.
 * Incentive line = package variable + published incentives column.
 */
export function deriveNewRegimeFromLegacyBasic(row: LegacySlipMoneyRow): DerivedNewRegimeMoney {
  const publishedIncentives = roundMoney(Math.max(0, row.incentives));
  const other = roundMoney(Math.max(0, row.otherEarnings) + Math.max(0, row.shiftAllowance ?? 0));
  const salary = legacyPackageSalary({
    basic: row.basic,
    da: row.da,
    hra: row.hra,
    fuel: row.fuel,
  });
  const split = splitSalaryPackage(salary);
  const compensation: CompensationParts = {
    basic: split.basic,
    da: split.specialAllowance,
    hra: split.hra,
    fuel: 0,
    incentives: roundMoney(split.variable + publishedIncentives),
    shiftAllowance: 0,
    other,
    professionalTax: roundMoney(row.professionalTax),
    tds: roundMoney(row.tds),
    employeeWelfare: roundMoney(row.employeeWelfare),
    kpi: roundMoney(row.kpi),
    otherDeductions: roundMoney(row.otherDeductions),
  };
  const money = calculateSlipMoney({
    compensation,
    calendarDays: row.calendarDays,
    workingDays: row.workingDays,
    lopDays: row.lopDays,
  });
  return {
    salary,
    packageVariable: split.variable,
    publishedIncentives,
    compensation,
    money,
  };
}

/** Convert a stored legacy slip row into YTD components under the dual-format new view. */
export function legacyRowToDualFormatYtdComponents(
  period: string,
  row: LegacySlipMoneyRow,
): YtdSlipComponents {
  const derived = deriveNewRegimeFromLegacyBasic(row);
  const c = derived.compensation;
  const m = derived.money;
  return {
    period,
    basic: c.basic,
    da: c.da,
    hra: c.hra,
    fuel: c.fuel,
    incentives: c.incentives,
    other: c.other,
    professionalTax: c.professionalTax,
    tds: c.tds,
    employeeWelfare: c.employeeWelfare,
    kpi: c.kpi,
    otherDeductions: c.otherDeductions,
    lopAmount: m.lopAmount,
    gross: m.gross,
  };
}

/** Remap curated Apr–Aug history into the same new-structure YTD buckets. */
export function preErpRowToDualFormatYtdComponents(row: PreErpMonthRow): YtdSlipComponents {
  const derived = deriveNewRegimeFromLegacyBasic({
    basic: row.basic,
    da: row.da,
    hra: row.hra,
    fuel: row.fuel,
    incentives: row.incentives,
    otherEarnings: row.other,
    professionalTax: row.professionalTax,
    tds: row.tds,
    employeeWelfare: row.employeeWelfare,
    kpi: row.kpi,
    otherDeductions: row.otherDeductions,
    calendarDays: 30,
    workingDays: 30,
    lopDays: 0,
  });
  const c = derived.compensation;
  const gross = roundMoney(derived.money.gross - derived.money.lopAmount);
  return {
    period: row.period,
    basic: c.basic,
    da: c.da,
    hra: c.hra,
    fuel: c.fuel,
    incentives: c.incentives,
    other: c.other,
    professionalTax: c.professionalTax,
    tds: c.tds,
    employeeWelfare: c.employeeWelfare,
    kpi: c.kpi,
    otherDeductions: c.otherDeductions,
    lopAmount: roundMoney(row.lopAmount),
    gross: roundMoney(gross - row.lopAmount),
  };
}

export function legacySlipRowFromDb(row: Record<string, unknown>): LegacySlipMoneyRow {
  return {
    basic: Number(row.basic ?? 0),
    da: Number(row.da ?? 0),
    hra: Number(row.hra ?? 0),
    fuel: Number(row.fuel ?? 0),
    incentives: Number(row.incentives ?? 0),
    otherEarnings: Number(row.other_earnings ?? 0),
    shiftAllowance: Number(row.shift_allowance ?? 0),
    professionalTax: Number(row.professional_tax ?? 0),
    tds: Number(row.tds ?? 0),
    employeeWelfare: Number(row.employee_welfare ?? 0),
    kpi: Number(row.kpi ?? 0),
    otherDeductions: Number(row.other_deductions ?? 0),
    calendarDays: Number(row.calendar_days ?? 30),
    workingDays: Number(row.working_days ?? row.calendar_days ?? 30),
    lopDays: Number(row.lop_days ?? 0),
  };
}

export function emptyParticularsSafe(
  value: unknown,
  empty: () => LeaveParticulars,
): LeaveParticulars {
  if (value && typeof value === 'object') return value as LeaveParticulars;
  return empty();
}
