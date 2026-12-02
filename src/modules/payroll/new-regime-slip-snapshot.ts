/**
 * Build frozen new-regime slip display payload at payroll calculate time.
 * TDS on the slip stays manual (compensation / adjustments); tax section is informational.
 */

import { amountInWordsInr } from './amount-in-words';
import { grossPay, roundMoney, type CompensationParts } from './calc';
import {
  computeNewRegimeAnnualTax,
  financialYearForPeriod,
  monthsLeftInFy,
  projectAnnualGrossSalary,
  type AnnualTaxResult,
} from './new-regime-tax';
import {
  countMissingPriorMonths,
  expectedYtdPeriods,
  filterSlipsForYtd,
  joiningPeriodFromDate,
  sumYtdFromSlips,
  type PlaygroundYtdTotals,
  type YtdSlipComponents,
} from './playground-ytd';

export type SalarySlipFormat = 'legacy' | 'new_regime';

export type RegimeSlipLine = { label: string; amount: number; ytd: number };

export type RegimeLeaveRow = {
  code: string;
  name: string;
  opening: number;
  accrued: number;
  availed: number;
  closing: number;
};

export type RegimeSlipSnapshot = {
  financialYear: string;
  taxRegime: 'new';
  netInWords: string;
  tdsSource: 'manual';
  attendance: {
    calendarDays: number;
    workingDays: number;
    nonWorkingDays: number;
    lopDays: number;
  };
  earnings: RegimeSlipLine[];
  deductions: RegimeSlipLine[];
  grossYtd: number;
  leave: RegimeLeaveRow[];
  ytd: PlaygroundYtdTotals;
  tax: AnnualTaxResult;
};

function line(label: string, amount: number, ytdAmount: number): RegimeSlipLine {
  return { label, amount, ytd: ytdAmount };
}

export function parseSlipFormat(value: unknown): SalarySlipFormat {
  return value === 'new_regime' ? 'new_regime' : 'legacy';
}

export function mapLeaveAllocationRows(rows: Record<string, unknown>[]): RegimeLeaveRow[] {
  return rows.map((row) => {
    const raw = row.leave_types as
      | { code?: string; name?: string }
      | { code?: string; name?: string }[]
      | null
      | undefined;
    const type = !raw ? null : Array.isArray(raw) ? (raw[0] ?? null) : raw;
    const allocated = Number(row.allocated ?? 0);
    const carried = Number(row.carried_forward ?? 0);
    const adjusted = Number(row.adjusted ?? 0);
    const used = Number(row.used ?? 0);
    const available = Number(row.available ?? 0);
    return {
      code: type?.code ?? '',
      name: type?.name ?? '',
      opening: roundMoney(carried),
      accrued: roundMoney(allocated + adjusted),
      availed: used,
      closing: available,
    };
  });
}

export function buildNewRegimeSlipSnapshot(input: {
  periodKey: string;
  joiningDate: string | null;
  compensation: CompensationParts;
  calendarDays: number;
  workingDays: number;
  nonWorkingDays: number;
  lopDays: number;
  lopAmount: number;
  nonWorkingAmount: number;
  gross: number;
  net: number;
  /** Manual TDS stored on the slip (compensation / override). */
  tds: number;
  priorPublishedSlips: YtdSlipComponents[];
  leave: RegimeLeaveRow[];
}): RegimeSlipSnapshot {
  const fy = financialYearForPeriod(input.periodKey);
  const calendarMonth = Number(input.periodKey.slice(5, 7));
  const monthsLeft = monthsLeftInFy(calendarMonth);
  const joinPeriod = joiningPeriodFromDate(input.joiningDate);
  // Caller merges ERP + curated pre-ERP history. Do not re-apply joining filter here —
  // rejoins (e.g. Raghav Sep) still need earlier FY earnings that were intentionally loaded.
  const priorSlips = filterSlipsForYtd(input.priorPublishedSlips, input.periodKey, null);
  const ytd = sumYtdFromSlips(priorSlips);
  const missingPriorMonths = countMissingPriorMonths(
    expectedYtdPeriods(input.periodKey, joinPeriod),
    ytd.periods,
  );

  const fixedMonthly = roundMoney(
    input.compensation.basic +
      input.compensation.da +
      input.compensation.hra +
      input.compensation.fuel +
      input.compensation.other,
  );
  const thisMonthEarnings = roundMoney(grossPay(input.compensation) - input.lopAmount);
  const annualGrossSalary = projectAnnualGrossSalary({
    ytdEarnings: ytd.earnings,
    thisMonthEarnings,
    fixedMonthly,
    monthsLeftIncludingThis: monthsLeft,
    missingPriorMonths,
  });

  const taxComputed = computeNewRegimeAnnualTax({
    annualGrossSalary,
    otherIncome: 0,
    relief89: 0,
    taxDeductedTillPreviousMonth: ytd.tds,
    monthsLeftIncludingThis: monthsLeft,
  });

  const manualTds = roundMoney(Math.max(0, input.tds));
  const tax: AnnualTaxResult = {
    ...taxComputed,
    tdsThisMonth: manualTds,
    taxRemainingAfterThisMonth: roundMoney(Math.max(0, taxComputed.balanceTax - manualTds)),
  };

  const c = input.compensation;
  const earnings: RegimeSlipLine[] = [
    line('Basic', c.basic, roundMoney(ytd.basic + c.basic)),
    line('DA', c.da, roundMoney(ytd.da + c.da)),
    line('HRA', c.hra, roundMoney(ytd.hra + c.hra)),
    line('Fuel', c.fuel, roundMoney(ytd.fuel + c.fuel)),
    line('Incentives', c.incentives, roundMoney(ytd.incentives + c.incentives)),
    line('Other', c.other, roundMoney(ytd.other + c.other)),
  ];

  const deductions: RegimeSlipLine[] = [
    line('Professional tax', c.professionalTax, roundMoney(ytd.professionalTax + c.professionalTax)),
    line('TDS', manualTds, roundMoney(ytd.tds + manualTds)),
    line('Employee welfare', c.employeeWelfare, roundMoney(ytd.employeeWelfare + c.employeeWelfare)),
    line('KPI', c.kpi, roundMoney(ytd.kpi + c.kpi)),
    line('Other', c.otherDeductions, roundMoney(ytd.otherDeductions + c.otherDeductions)),
    line(
      `Non-working days (${input.nonWorkingDays})`,
      input.nonWorkingAmount,
      input.nonWorkingAmount,
    ),
    line('LOP', input.lopAmount, roundMoney(ytd.lopAmount + input.lopAmount)),
  ];

  return {
    financialYear: fy.label,
    taxRegime: 'new',
    netInWords: amountInWordsInr(input.net),
    tdsSource: 'manual',
    attendance: {
      calendarDays: input.calendarDays,
      workingDays: input.workingDays,
      nonWorkingDays: input.nonWorkingDays,
      lopDays: input.lopDays,
    },
    earnings,
    deductions,
    grossYtd: roundMoney(ytd.gross + input.gross),
    leave: input.leave,
    ytd,
    tax,
  };
}
