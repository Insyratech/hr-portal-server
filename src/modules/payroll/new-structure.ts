/**
 * New payslip earnings structure (from Nov 2026 new_regime slips).
 *
 * Option A — total package stays the same:
 *   Fixed = 80% of salary · Variable = 20% of salary
 *   Basic = 50% of Fixed · HRA = 50% of Basic · Special = 50% of Basic
 *
 * Storage mapping (existing salary_slips columns, Sep/Oct untouched):
 *   special → da (fuel = 0) · variable → incentives · other allowance → other
 */

import { roundMoney, type CompensationParts } from './calc';
import type { PlaygroundYtdTotals } from './playground-ytd';

export type NewStructureSplit = {
  salary: number;
  fixedPay: number;
  basic: number;
  hra: number;
  specialAllowance: number;
  variable: number;
};

type MasterPay = Pick<CompensationParts, 'basic' | 'da' | 'hra' | 'fuel'>;

/** Legacy fixed package used as "Salary" for the 80/20 split (excludes incentives). */
export function legacyPackageSalary(c: MasterPay): number {
  return roundMoney(c.basic + c.da + c.hra + c.fuel);
}

/**
 * A saved master row already uses the new structure when Fuel is 0 and
 * HRA / Special are the amounts derived from Basic. Older rows still carry Fuel.
 */
export function isNewStructureMaster(c: MasterPay): boolean {
  if (roundMoney(c.fuel) !== 0) return false;
  const { hra, specialAllowance } = deriveAllowancesFromBasic(c.basic);
  return roundMoney(c.hra) === hra && roundMoney(c.da) === specialAllowance;
}

/** Basic on the new payslip, whether the master row is legacy or already converted. */
export function newStructureBasic(c: MasterPay): number {
  if (isNewStructureMaster(c)) return roundMoney(Math.max(0, c.basic));
  return splitSalaryPackage(legacyPackageSalary(c)).basic;
}

/**
 * Rebuild the previous Basic / DA / HRA / Fuel master from a new-structure Basic.
 * Old master: package = 2 × old Basic; DA 40%, HRA 45%, Fuel 15% of old Basic.
 * New Basic is 80% of old Basic, so old Basic = new Basic × 1.25.
 */
export function toLegacyMaster<T extends CompensationParts>(master: T): T {
  if (!isNewStructureMaster(master)) return master;
  const oldBasic = roundMoney(roundMoney(Math.max(0, master.basic)) * 1.25);
  const packageSalary = roundMoney(oldBasic * 2);
  const da = roundMoney(oldBasic * 0.4);
  const hra = roundMoney(oldBasic * 0.45);
  const fuel = roundMoney(packageSalary - oldBasic - da - hra);
  return { ...master, basic: oldBasic, da, hra, fuel };
}

/** HRA + Special from Basic (each 50%). Special absorbs rounding so Basic+HRA+Special = 2×Basic. */
export function deriveAllowancesFromBasic(basic: number): { hra: number; specialAllowance: number } {
  const b = roundMoney(Math.max(0, basic));
  const hra = roundMoney(b * 0.5);
  const specialAllowance = roundMoney(b * 2 - b - hra);
  return { hra, specialAllowance };
}

/**
 * Split total salary into Fixed 80% / Variable 20%, then Basic / HRA / Special.
 * Rounding: variable = salary − fixed so they always sum; special fills fixed − basic − hra.
 */
export function splitSalaryPackage(salary: number): NewStructureSplit {
  const s = roundMoney(Math.max(0, salary));
  const fixedPay = roundMoney(s * 0.8);
  const variable = roundMoney(s - fixedPay);
  const basic = roundMoney(fixedPay * 0.5);
  const hra = roundMoney(basic * 0.5);
  const specialAllowance = roundMoney(fixedPay - basic - hra);
  return { salary: s, fixedPay, basic, hra, specialAllowance, variable };
}

/** Option A: Variable = 50% of Basic (= 20% of salary when Basic = 40% of salary). */
export function defaultVariableFromBasic(basic: number): number {
  return roundMoney(Math.max(0, basic) * 0.5);
}

/**
 * Remap a legacy compensation master into new-structure columns for this month's slip.
 * Past incentives stay in YTD only — this month gets full default variable from the package.
 */
export function applyNewStructureFromLegacy(legacy: CompensationParts): CompensationParts {
  const split = splitSalaryPackage(legacyPackageSalary(legacy));
  return {
    basic: split.basic,
    da: split.specialAllowance,
    hra: split.hra,
    fuel: 0,
    incentives: split.variable,
    shiftAllowance: 0,
    other: roundMoney(legacy.other + (legacy.shiftAllowance ?? 0)),
    professionalTax: legacy.professionalTax,
    tds: 0,
    employeeWelfare: legacy.employeeWelfare,
    kpi: 0,
    otherDeductions: legacy.otherDeductions,
  };
}

/**
 * Seed this month's new-structure slip from the compensation master.
 * Legacy rows still split Basic+DA+HRA+Fuel. Converted rows keep the saved Basic.
 */
export function applyNewStructureFromMaster(master: CompensationParts): CompensationParts {
  if (!isNewStructureMaster(master)) return applyNewStructureFromLegacy(master);
  const basic = roundMoney(Math.max(0, master.basic));
  const { hra, specialAllowance } = deriveAllowancesFromBasic(basic);
  return {
    basic,
    da: specialAllowance,
    hra,
    fuel: 0,
    incentives: defaultVariableFromBasic(basic),
    shiftAllowance: 0,
    other: roundMoney(master.other + (master.shiftAllowance ?? 0)),
    professionalTax: master.professionalTax,
    tds: 0,
    employeeWelfare: master.employeeWelfare,
    kpi: 0,
    otherDeductions: master.otherDeductions,
  };
}

export type NewRegimeAdjustment = {
  basic?: number;
  /** Incentive/Variable Pay — defaults to seeded full 20% when omitted. */
  incentives?: number;
  /** Other allowance (shift / food). */
  other?: number;
  professionalTax?: number;
  employeeWelfare?: number;
  otherDeductions?: number;
  /** Optional TDS override; omit for auto rebate-based TDS. */
  tds?: number;
};

/**
 * Apply HR calculate-screen overrides on top of a seeded new-structure compensation.
 * Always re-derives HRA + Special from Basic; forces fuel/shift/kpi to 0.
 */
export function mergeNewRegimeCompensation(
  seeded: CompensationParts,
  adjustment?: NewRegimeAdjustment | null,
): CompensationParts {
  const basic = roundMoney(adjustment?.basic ?? seeded.basic);
  const { hra, specialAllowance } = deriveAllowancesFromBasic(basic);
  return {
    basic,
    da: specialAllowance,
    hra,
    fuel: 0,
    incentives: roundMoney(adjustment?.incentives ?? seeded.incentives),
    shiftAllowance: 0,
    other: roundMoney(adjustment?.other ?? seeded.other),
    professionalTax: roundMoney(adjustment?.professionalTax ?? seeded.professionalTax),
    tds: roundMoney(adjustment?.tds ?? seeded.tds),
    employeeWelfare: roundMoney(adjustment?.employeeWelfare ?? seeded.employeeWelfare),
    kpi: 0,
    otherDeductions: roundMoney(adjustment?.otherDeductions ?? seeded.otherDeductions),
  };
}

/** Display / line YTD buckets remapped from stored old+new columns. */
export type NewStructureYtdDisplay = {
  basic: number;
  hra: number;
  specialAllowance: number;
  otherAllowance: number;
  bonusVariable: number;
  professionalTax: number;
  tds: number;
  employeeWelfare: number;
  otherDeductions: number;
  lopAmount: number;
  pfEmployee: number;
};

export function remapYtdToNewStructure(ytd: PlaygroundYtdTotals): NewStructureYtdDisplay {
  return {
    basic: ytd.basic,
    hra: ytd.hra,
    specialAllowance: roundMoney(ytd.da + ytd.fuel),
    otherAllowance: ytd.other,
    bonusVariable: ytd.incentives,
    professionalTax: ytd.professionalTax,
    tds: ytd.tds,
    employeeWelfare: ytd.employeeWelfare,
    otherDeductions: ytd.otherDeductions,
    lopAmount: ytd.lopAmount,
    pfEmployee: 0,
  };
}
