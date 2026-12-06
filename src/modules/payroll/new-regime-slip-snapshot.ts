/**
 * Build frozen new-regime slip display payload at payroll calculate time.
 * New earnings structure (Basic / HRA / Special / Other / Incentive/Variable Pay).
 * TDS defaults to computed new-regime rebate math; optional manual override supported.
 */

import { amountInWordsInr } from './amount-in-words';
import { formatPayrollDays, grossPay, roundMoney, type CompensationParts } from './calc';
import {
  computeNewRegimeAnnualTax,
  financialYearForPeriod,
  monthsLeftInFy,
  projectAnnualGrossSalary,
  type AnnualTaxResult,
} from './new-regime-tax';
import { remapYtdToNewStructure } from './new-structure';
import {
  countMissingPriorMonths,
  expectedYtdPeriods,
  filterSlipsForYtd,
  joiningPeriodFromDate,
  resolvePlaygroundTds,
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
  tdsSource: 'manual' | 'computed' | 'override';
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

function normalizeEarningsLabel(label: string): string {
  const key = label.trim().toLowerCase().replace(/\s+/g, ' ');
  if (
    key === 'incentive/variable pay' ||
    key === 'bonus / variable' ||
    key === 'bonus/variable' ||
    key === 'bonus / variable pay' ||
    (key.includes('variable') && (key.includes('bonus') || key.includes('incentive')))
  ) {
    return 'Incentive/Variable Pay';
  }
  return label.trim();
}

function syncLine(lineRow: RegimeSlipLine, amount: number, label = lineRow.label): RegimeSlipLine {
  const next = roundMoney(amount);
  const prev = roundMoney(lineRow.amount);
  if (prev === next && label === lineRow.label) return lineRow;
  return { label, amount: next, ytd: roundMoney(lineRow.ytd - prev + next) };
}

/**
 * Keep a frozen snapshot aligned with live slip columns after SQL/manual edits.
 * Renames legacy "Bonus / Variable" → "Incentive/Variable Pay" and refreshes netInWords.
 */
export function reconcileRegimeSlipSnapshot(
  snap: RegimeSlipSnapshot,
  live: {
    basic: number;
    da: number;
    hra: number;
    fuel: number;
    incentives: number;
    other: number;
    professionalTax: number;
    tds: number;
    employeeWelfare: number;
    otherDeductions: number;
    lopDays: number;
    lopAmount: number;
    nonWorkingAmount: number;
    gross: number;
    net: number;
  },
): RegimeSlipSnapshot {
  const special = roundMoney(live.da + live.fuel);
  const snapMonthGross = roundMoney(snap.earnings.reduce((sum, row) => sum + Number(row.amount ?? 0), 0));
  const earnings = snap.earnings.map((row) => {
    const label = normalizeEarningsLabel(row.label);
    if (label === 'Basic') return syncLine(row, live.basic, label);
    if (label === 'HRA') return syncLine(row, live.hra, label);
    if (label === 'Special Allowance') return syncLine(row, special, label);
    if (label === 'Other Allowance') return syncLine(row, live.other, label);
    if (label === 'Incentive/Variable Pay') return syncLine(row, live.incentives, label);
    return { ...row, label };
  });
  const deductions = snap.deductions.map((row) => {
    if (/^loss of pay/i.test(row.label)) {
      return syncLine(row, live.lopAmount, `Loss of Pay (${formatPayrollDays(live.lopDays)} days)`);
    }
    if (/^professional tax$/i.test(row.label)) return syncLine(row, live.professionalTax, 'Professional tax');
    if (/^income tax \(tds\)$/i.test(row.label)) return syncLine(row, live.tds, 'Income Tax (TDS)');
    if (/^employee welfare$/i.test(row.label)) return syncLine(row, live.employeeWelfare, 'Employee welfare');
    if (/^other deductions$/i.test(row.label)) return syncLine(row, live.otherDeductions, 'Other Deductions');
    if (/^non-working days/i.test(row.label)) return syncLine(row, live.nonWorkingAmount, row.label);
    return row;
  });
  return {
    ...snap,
    earnings,
    deductions,
    grossYtd: roundMoney(Number(snap.grossYtd ?? 0) - snapMonthGross + live.gross),
    netInWords: amountInWordsInr(live.net),
  };
}

export function parseSlipFormat(value: unknown): SalarySlipFormat {
  return value === 'new_regime' ? 'new_regime' : 'legacy';
}

/**
 * Map leave_allocations → payslip Opening / Accrued / Availed / Closing.
 *
 * Ledger semantics (recompute_leave_allocation):
 *   available ≈ carried + allocated + earned + adjusted − used − expired
 * where COMP earn credits `earned`, COMP→other-leave consumption is negative
 * `adjusted` on COMP, and restore is positive `adjusted` on the target type.
 *
 * Payslip columns HR expects:
 *   Accrued  = policy/earn credits only (allocated + earned) — not adjustments
 *   Availed  = consumption net of restores
 *              (used + |negative adjusted| + expired − positive adjusted)
 */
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
    const earned = Number(row.earned ?? 0);
    const adjusted = Number(row.adjusted ?? 0);
    const used = Number(row.used ?? 0);
    const expired = Number(row.expired ?? 0);
    const available = Number(row.available ?? 0);
    const creditAdj = Math.max(0, adjusted);
    const debitAdj = Math.max(0, -adjusted);
    return {
      code: type?.code ?? '',
      name: type?.name ?? '',
      opening: roundMoney(carried),
      accrued: roundMoney(allocated + earned),
      availed: roundMoney(Math.max(0, used + debitAdj + expired - creditAdj)),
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
  /** Final TDS on the slip (already resolved computed/override). */
  tds: number;
  tdsSource: 'manual' | 'computed' | 'override';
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
  const displayYtd = remapYtdToNewStructure(ytd);

  const c = input.compensation;
  // Fixed monthly for forward projection excludes Incentive/Variable Pay (not projected).
  const fixedMonthly = roundMoney(c.basic + c.da + c.hra + c.fuel + c.other);
  const thisMonthEarnings = roundMoney(grossPay(c) - input.lopAmount);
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

  const slipTds = roundMoney(Math.max(0, input.tds));
  const tax: AnnualTaxResult = {
    ...taxComputed,
    tdsThisMonth: slipTds,
    taxRemainingAfterThisMonth: roundMoney(Math.max(0, taxComputed.balanceTax - slipTds)),
  };

  const specialThisMonth = roundMoney(c.da + c.fuel);
  const earnings: RegimeSlipLine[] = [
    line('Basic', c.basic, roundMoney(displayYtd.basic + c.basic)),
    line('HRA', c.hra, roundMoney(displayYtd.hra + c.hra)),
    line('Special Allowance', specialThisMonth, roundMoney(displayYtd.specialAllowance + specialThisMonth)),
    line('Other Allowance', c.other, roundMoney(displayYtd.otherAllowance + c.other)),
    line('Incentive/Variable Pay', c.incentives, roundMoney(displayYtd.bonusVariable + c.incentives)),
  ];

  const deductions: RegimeSlipLine[] = [
    line('PF Employee', 0, displayYtd.pfEmployee),
    line('Professional tax', c.professionalTax, roundMoney(displayYtd.professionalTax + c.professionalTax)),
    line('Income Tax (TDS)', slipTds, roundMoney(displayYtd.tds + slipTds)),
    line('Employee welfare', c.employeeWelfare, roundMoney(displayYtd.employeeWelfare + c.employeeWelfare)),
    line(
      `Loss of Pay (${formatPayrollDays(input.lopDays)} days)`,
      input.lopAmount,
      roundMoney(displayYtd.lopAmount + input.lopAmount),
    ),
    line('Other Deductions', c.otherDeductions, roundMoney(displayYtd.otherDeductions + c.otherDeductions)),
  ];
  if (input.nonWorkingAmount > 0 || input.nonWorkingDays > 0) {
    deductions.push(
      line(
        `Non-working days (${formatPayrollDays(input.nonWorkingDays)})`,
        input.nonWorkingAmount,
        input.nonWorkingAmount,
      ),
    );
  }

  return {
    financialYear: fy.label,
    taxRegime: 'new',
    netInWords: amountInWordsInr(input.net),
    tdsSource: input.tdsSource,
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

/** Resolve TDS for a new-regime slip: computed by default, override when provided. */
export function resolveNewRegimeSlipTds(
  computedTds: number,
  tdsOverride: number | null | undefined,
): { tds: number; source: 'computed' | 'override' } {
  return resolvePlaygroundTds(computedTds, tdsOverride);
}

/** Tax preview used before finalizing slip TDS (rebate-based auto TDS). */
export function previewNewRegimeTax(input: {
  periodKey: string;
  joiningDate: string | null;
  compensation: CompensationParts;
  lopAmount: number;
  priorPublishedSlips: YtdSlipComponents[];
}): AnnualTaxResult {
  const fyMonth = Number(input.periodKey.slice(5, 7));
  const monthsLeft = monthsLeftInFy(fyMonth);
  const joinPeriod = joiningPeriodFromDate(input.joiningDate);
  const priorSlips = filterSlipsForYtd(input.priorPublishedSlips, input.periodKey, null);
  const ytd = sumYtdFromSlips(priorSlips);
  const missingPriorMonths = countMissingPriorMonths(
    expectedYtdPeriods(input.periodKey, joinPeriod),
    ytd.periods,
  );
  const c = input.compensation;
  const fixedMonthly = roundMoney(c.basic + c.da + c.hra + c.fuel + c.other);
  const thisMonthEarnings = roundMoney(grossPay(c) - input.lopAmount);
  const annualGrossSalary = projectAnnualGrossSalary({
    ytdEarnings: ytd.earnings,
    thisMonthEarnings,
    fixedMonthly,
    monthsLeftIncludingThis: monthsLeft,
    missingPriorMonths,
  });
  return computeNewRegimeAnnualTax({
    annualGrossSalary,
    otherIncome: 0,
    relief89: 0,
    taxDeductedTillPreviousMonth: ytd.tds,
    monthsLeftIncludingThis: monthsLeft,
  });
}
