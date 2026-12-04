import { describe, expect, it } from 'vitest';
import type { CompensationParts } from './calc';
import {
  applyNewStructureFromLegacy,
  defaultVariableFromBasic,
  deriveAllowancesFromBasic,
  legacyPackageSalary,
  mergeNewRegimeCompensation,
  remapYtdToNewStructure,
  splitSalaryPackage,
} from './new-structure';
import { emptyYtdTotals } from './playground-ytd';

const amoghLegacy: CompensationParts = {
  basic: 11_000,
  da: 4_400,
  hra: 4_950,
  fuel: 1_650,
  incentives: 0,
  shiftAllowance: 0,
  other: 0,
  professionalTax: 200,
  tds: 0,
  employeeWelfare: 500,
  kpi: 0,
  otherDeductions: 0,
};

describe('splitSalaryPackage Option A', () => {
  it('splits 22000 into Fixed 17600 / Variable 4400 with Basic 8800', () => {
    const split = splitSalaryPackage(22_000);
    expect(split).toEqual({
      salary: 22_000,
      fixedPay: 17_600,
      basic: 8_800,
      hra: 4_400,
      specialAllowance: 4_400,
      variable: 4_400,
    });
    expect(split.basic + split.hra + split.specialAllowance).toBe(split.fixedPay);
    expect(split.fixedPay + split.variable).toBe(split.salary);
  });

  it('splits 40000 as in the handwritten example', () => {
    const split = splitSalaryPackage(40_000);
    expect(split.fixedPay).toBe(32_000);
    expect(split.basic).toBe(16_000);
    expect(split.hra).toBe(8_000);
    expect(split.specialAllowance).toBe(8_000);
    expect(split.variable).toBe(8_000);
  });

  it('keeps fixed + variable = salary under odd rounding', () => {
    const split = splitSalaryPackage(12_345);
    expect(split.fixedPay + split.variable).toBe(split.salary);
    expect(split.basic + split.hra + split.specialAllowance).toBe(split.fixedPay);
  });
});

describe('deriveAllowancesFromBasic / defaultVariableFromBasic', () => {
  it('derives HRA and Special as 50% of Basic', () => {
    expect(deriveAllowancesFromBasic(8_800)).toEqual({ hra: 4_400, specialAllowance: 4_400 });
    expect(defaultVariableFromBasic(8_800)).toBe(4_400);
  });
});

describe('applyNewStructureFromLegacy', () => {
  it('remaps Amogh master package without changing total gross', () => {
    expect(legacyPackageSalary(amoghLegacy)).toBe(22_000);
    const next = applyNewStructureFromLegacy(amoghLegacy);
    expect(next.basic).toBe(8_800);
    expect(next.hra).toBe(4_400);
    expect(next.da).toBe(4_400);
    expect(next.fuel).toBe(0);
    expect(next.incentives).toBe(4_400);
    expect(next.kpi).toBe(0);
    expect(next.basic + next.da + next.hra + next.fuel + next.incentives + next.other).toBe(22_000);
    expect(next.professionalTax).toBe(200);
    expect(next.employeeWelfare).toBe(500);
  });

  it('folds shift allowance into other', () => {
    const next = applyNewStructureFromLegacy({ ...amoghLegacy, shiftAllowance: 1_000, other: 500 });
    expect(next.other).toBe(1_500);
    expect(next.shiftAllowance).toBe(0);
  });
});

describe('mergeNewRegimeCompensation', () => {
  it('re-derives HRA/Special when Basic is overridden', () => {
    const seeded = applyNewStructureFromLegacy(amoghLegacy);
    const merged = mergeNewRegimeCompensation(seeded, { basic: 10_000, incentives: 3_000, other: 200 });
    expect(merged.basic).toBe(10_000);
    expect(merged.hra).toBe(5_000);
    expect(merged.da).toBe(5_000);
    expect(merged.incentives).toBe(3_000);
    expect(merged.other).toBe(200);
    expect(merged.fuel).toBe(0);
    expect(merged.kpi).toBe(0);
  });
});

describe('remapYtdToNewStructure', () => {
  it('maps DA+Fuel → special and incentives → variable', () => {
    const ytd = emptyYtdTotals();
    ytd.basic = 100;
    ytd.da = 40;
    ytd.fuel = 10;
    ytd.hra = 50;
    ytd.incentives = 25;
    ytd.other = 5;
    expect(remapYtdToNewStructure(ytd)).toMatchObject({
      basic: 100,
      hra: 50,
      specialAllowance: 50,
      otherAllowance: 5,
      bonusVariable: 25,
      pfEmployee: 0,
    });
  });
});
