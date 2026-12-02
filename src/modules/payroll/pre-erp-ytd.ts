/**
 * Pre-ERP (Apr–Aug) month history → YTD components for new-regime slips.
 * Hold / ON HOLD lines are ignored; fellowship maps to other earnings.
 */

import { roundMoney } from './calc';
import type { YtdSlipComponents } from './playground-ytd';

export type PreErpEmployer = 'insyra' | 'thirty_m';

/** First payroll period that merges pre-ERP Apr–Aug into new-regime YTD (Sep/Oct stay as published). */
export const PRE_ERP_YTD_MERGE_FROM_PERIOD = '2026-11';

export function shouldMergePreErpIntoYtd(periodKey: string): boolean {
  return periodKey >= PRE_ERP_YTD_MERGE_FROM_PERIOD;
}

export type PreErpMonthRow = {
  employeeCode: string;
  employeeId: string | null;
  financialYear: string;
  period: string;
  employer: PreErpEmployer;
  includeInYtd: boolean;
  basic: number;
  da: number;
  hra: number;
  fuel: number;
  incentives: number;
  other: number;
  professionalTax: number;
  tds: number;
  employeeWelfare: number;
  kpi: number;
  otherDeductions: number;
  lopAmount: number;
  gross: number;
  sourceNote: string | null;
};

export type RawPreErpSlip = {
  employeeCode: string;
  employeeName: string;
  employer: PreErpEmployer;
  /** Inclusive slip coverage */
  periodStart: string;
  periodEnd: string;
  /** When true, fellowship is the primary earning. */
  isIntern: boolean;
  fellowship?: number;
  basic?: number;
  da?: number;
  hra?: number;
  fuel?: number;
  incentives?: number;
  /** Printed "Other"; ignored when otherIsHold. */
  other?: number;
  otherIsHold?: boolean;
  professionalTax?: number;
  tds?: number;
  employeeWelfare?: number;
  internWelfare?: number;
  kpi?: number;
  otherDeductions?: number;
  internet?: number;
  lopAmount?: number;
  onHold?: number;
  /** When false, store but exclude from YTD (e.g. Shivam @ 30M). */
  includeInYtd?: boolean;
  sourceNote?: string;
};

function parseIsoDate(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function daysInclusive(start: string, end: string): number {
  const a = parseIsoDate(start);
  const b = parseIsoDate(end);
  if (!a || !b) return 0;
  const ms = Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d);
  return Math.max(0, Math.floor(ms / 86_400_000) + 1);
}

function daysInMonthWithinRange(start: string, end: string, year: number, month: number): number {
  const a = parseIsoDate(start);
  const b = parseIsoDate(end);
  if (!a || !b) return 0;
  const rangeStart = Date.UTC(a.y, a.m - 1, a.d);
  const rangeEnd = Date.UTC(b.y, b.m - 1, b.d);
  const monthStart = Date.UTC(year, month - 1, 1);
  const monthEnd = Date.UTC(year, month, 0);
  const from = Math.max(rangeStart, monthStart);
  const to = Math.min(rangeEnd, monthEnd);
  if (to < from) return 0;
  return Math.floor((to - from) / 86_400_000) + 1;
}

/**
 * Map a raw slip onto FY periods (Apr onward). Pure March days are dropped.
 * Combined Mar–Apr amounts are prorated by April days / total slip days.
 * Multiple May segments are separate contributions that callers sum.
 */
export function allocateRawSlipToFyPeriods(slip: RawPreErpSlip): Array<{ period: string; weight: number }> {
  const totalDays = daysInclusive(slip.periodStart, slip.periodEnd);
  if (totalDays <= 0) return [];

  const start = parseIsoDate(slip.periodStart);
  const end = parseIsoDate(slip.periodEnd);
  if (!start || !end) return [];

  const contributions: Array<{ period: string; weight: number }> = [];
  let y = start.y;
  let m = start.m;
  const endKey = end.y * 100 + end.m;
  while (y * 100 + m <= endKey) {
    const period = `${y}-${String(m).padStart(2, '0')}`;
    const inMonth = daysInMonthWithinRange(slip.periodStart, slip.periodEnd, y, m);
    // FY 2026-27 starts Apr 2026 — drop pure March (and any pre-Apr) for this cutover year.
    if (inMonth > 0 && !(y === 2026 && m < 4)) {
      contributions.push({ period, weight: inMonth / totalDays });
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return contributions;
}

function emptyComponents(): Omit<YtdSlipComponents, 'period'> {
  return {
    basic: 0,
    da: 0,
    hra: 0,
    fuel: 0,
    incentives: 0,
    other: 0,
    professionalTax: 0,
    tds: 0,
    employeeWelfare: 0,
    kpi: 0,
    otherDeductions: 0,
    lopAmount: 0,
    gross: 0,
  };
}

/** Normalize one raw slip into component totals (hold ignored). */
export function normalizeRawSlipComponents(slip: RawPreErpSlip): Omit<YtdSlipComponents, 'period'> {
  const other = slip.otherIsHold ? 0 : roundMoney(Number(slip.other ?? 0));
  const fellowship = slip.isIntern ? roundMoney(Number(slip.fellowship ?? 0)) : 0;
  const welfare = roundMoney(
    Number(slip.employeeWelfare ?? 0) + Number(slip.internWelfare ?? 0),
  );
  const otherDeductions = roundMoney(
    Number(slip.otherDeductions ?? 0) + Number(slip.internet ?? 0),
  );
  // ON HOLD is ignored — already settled on later slips.
  const basic = roundMoney(Number(slip.basic ?? 0));
  const da = roundMoney(Number(slip.da ?? 0));
  const hra = roundMoney(Number(slip.hra ?? 0));
  const fuel = roundMoney(Number(slip.fuel ?? 0));
  const incentives = roundMoney(Number(slip.incentives ?? 0));
  const otherEarnings = roundMoney(other + fellowship);
  const professionalTax = roundMoney(Number(slip.professionalTax ?? 0));
  const tds = roundMoney(Number(slip.tds ?? 0));
  const kpi = roundMoney(Number(slip.kpi ?? 0));
  const lopAmount = roundMoney(Number(slip.lopAmount ?? 0));
  const gross = roundMoney(basic + da + hra + fuel + incentives + otherEarnings);
  return {
    basic,
    da,
    hra,
    fuel,
    incentives,
    other: otherEarnings,
    professionalTax,
    tds,
    employeeWelfare: welfare,
    kpi,
    otherDeductions,
    lopAmount,
    gross,
  };
}

function scaleComponents(
  base: Omit<YtdSlipComponents, 'period'>,
  weight: number,
): Omit<YtdSlipComponents, 'period'> {
  const s = (n: number) => roundMoney(n * weight);
  return {
    basic: s(base.basic),
    da: s(base.da),
    hra: s(base.hra),
    fuel: s(base.fuel),
    incentives: s(base.incentives),
    other: s(base.other),
    professionalTax: s(base.professionalTax),
    tds: s(base.tds),
    employeeWelfare: s(base.employeeWelfare),
    kpi: s(Number(base.kpi ?? 0)),
    otherDeductions: s(base.otherDeductions),
    lopAmount: s(base.lopAmount),
    gross: s(base.gross),
  };
}

function addComponents(
  a: Omit<YtdSlipComponents, 'period'>,
  b: Omit<YtdSlipComponents, 'period'>,
): Omit<YtdSlipComponents, 'period'> {
  return {
    basic: roundMoney(a.basic + b.basic),
    da: roundMoney(a.da + b.da),
    hra: roundMoney(a.hra + b.hra),
    fuel: roundMoney(a.fuel + b.fuel),
    incentives: roundMoney(a.incentives + b.incentives),
    other: roundMoney(a.other + b.other),
    professionalTax: roundMoney(a.professionalTax + b.professionalTax),
    tds: roundMoney(a.tds + b.tds),
    employeeWelfare: roundMoney(a.employeeWelfare + b.employeeWelfare),
    kpi: roundMoney(Number(a.kpi ?? 0) + Number(b.kpi ?? 0)),
    otherDeductions: roundMoney(a.otherDeductions + b.otherDeductions),
    lopAmount: roundMoney(a.lopAmount + b.lopAmount),
    gross: roundMoney(a.gross + b.gross),
  };
}

export type AggregatedPreErpMonth = {
  employeeCode: string;
  employeeName: string;
  period: string;
  employer: PreErpEmployer;
  includeInYtd: boolean;
  components: Omit<YtdSlipComponents, 'period'>;
  sourceNote: string;
};

/**
 * Collapse raw slips into one row per (employeeCode, period, employer).
 * May halves sum; Mar–Apr prorates into April only.
 */
export function aggregateRawPreErpSlips(slips: RawPreErpSlip[]): AggregatedPreErpMonth[] {
  const map = new Map<string, AggregatedPreErpMonth>();

  for (const slip of slips) {
    const includeInYtd = slip.includeInYtd !== false;
    const base = normalizeRawSlipComponents(slip);
    const allocations = allocateRawSlipToFyPeriods(slip);
    for (const { period, weight } of allocations) {
      if (weight <= 0) continue;
      const key = `${slip.employeeCode}|${period}|${slip.employer}`;
      const scaled = scaleComponents(base, weight);
      const existing = map.get(key);
      const note = slip.sourceNote ?? `${slip.periodStart}→${slip.periodEnd}`;
      if (!existing) {
        map.set(key, {
          employeeCode: slip.employeeCode,
          employeeName: slip.employeeName,
          period,
          employer: slip.employer,
          includeInYtd,
          components: scaled,
          sourceNote: note,
        });
      } else {
        existing.components = addComponents(existing.components, scaled);
        existing.includeInYtd = existing.includeInYtd && includeInYtd;
        existing.sourceNote = `${existing.sourceNote}; ${note}`;
      }
    }
  }

  return [...map.values()].sort((a, b) =>
    a.employeeCode === b.employeeCode
      ? a.period.localeCompare(b.period)
      : a.employeeCode.localeCompare(b.employeeCode),
  );
}

export function preErpRowToYtdComponents(row: PreErpMonthRow): YtdSlipComponents {
  return {
    period: row.period,
    basic: Number(row.basic),
    da: Number(row.da),
    hra: Number(row.hra),
    fuel: Number(row.fuel),
    incentives: Number(row.incentives),
    other: Number(row.other),
    professionalTax: Number(row.professionalTax),
    tds: Number(row.tds),
    employeeWelfare: Number(row.employeeWelfare),
    kpi: Number(row.kpi),
    otherDeductions: Number(row.otherDeductions),
    lopAmount: Number(row.lopAmount),
    gross: Number(row.gross),
  };
}

export function mapPreErpDbRow(row: Record<string, unknown>): PreErpMonthRow {
  return {
    employeeCode: String(row.employee_code ?? ''),
    employeeId: (row.employee_id as string | null) ?? null,
    financialYear: String(row.financial_year ?? '2026-27'),
    period: String(row.period ?? ''),
    employer: row.employer === 'insyra' ? 'insyra' : 'thirty_m',
    includeInYtd: row.include_in_ytd !== false,
    basic: Number(row.basic ?? 0),
    da: Number(row.da ?? 0),
    hra: Number(row.hra ?? 0),
    fuel: Number(row.fuel ?? 0),
    incentives: Number(row.incentives ?? 0),
    other: Number(row.other_earnings ?? 0),
    professionalTax: Number(row.professional_tax ?? 0),
    tds: Number(row.tds ?? 0),
    employeeWelfare: Number(row.employee_welfare ?? 0),
    kpi: Number(row.kpi ?? 0),
    otherDeductions: Number(row.other_deductions ?? 0),
    lopAmount: Number(row.lop_amount ?? 0),
    gross: Number(row.gross ?? 0),
    sourceNote: (row.source_note as string | null) ?? null,
  };
}

/** Merge ERP published slips with pre-ERP months (ERP wins on duplicate period). */
export function mergeYtdSources(
  erpSlips: YtdSlipComponents[],
  preErpSlips: YtdSlipComponents[],
): YtdSlipComponents[] {
  const byPeriod = new Map<string, YtdSlipComponents>();
  for (const slip of preErpSlips) {
    byPeriod.set(slip.period, slip);
  }
  for (const slip of erpSlips) {
    byPeriod.set(slip.period, slip);
  }
  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

export function emptyComponentTotals(): Omit<YtdSlipComponents, 'period'> {
  return emptyComponents();
}
