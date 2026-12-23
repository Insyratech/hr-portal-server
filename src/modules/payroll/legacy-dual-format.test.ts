import { describe, expect, it } from 'vitest';
import {
  deriveNewRegimeFromLegacyBasic,
  isDualFormatPeriod,
  legacyRowToDualFormatYtdComponents,
} from './legacy-dual-format';

describe('isDualFormatPeriod', () => {
  it('is true for Jun–Oct 2026 legacy months', () => {
    expect(isDualFormatPeriod('2026-06')).toBe(true);
    expect(isDualFormatPeriod('2026-07')).toBe(true);
    expect(isDualFormatPeriod('2026-08')).toBe(true);
    expect(isDualFormatPeriod('2026-09')).toBe(true);
    expect(isDualFormatPeriod('2026-10')).toBe(true);
    expect(isDualFormatPeriod('2026-11')).toBe(false);
    expect(isDualFormatPeriod('2026-05')).toBe(false);
  });
});

describe('deriveNewRegimeFromLegacyBasic', () => {
  it('keeps the published package and applies Option A 80/20', () => {
    // Package 11000+4400+4950+1650 = 22000 → Fixed 17600 / Variable 4400
    // Basic 8800, HRA 4400, Special 4400; incentives line = 4400 + 500
    const derived = deriveNewRegimeFromLegacyBasic({
      basic: 11_000,
      da: 4_400,
      hra: 4_950,
      fuel: 1_650,
      incentives: 500,
      otherEarnings: 0,
      professionalTax: 200,
      tds: 0,
      employeeWelfare: 500,
      kpi: 0,
      otherDeductions: 0,
      calendarDays: 30,
      workingDays: 30,
      lopDays: 0,
    });
    expect(derived.salary).toBe(22_000);
    expect(derived.packageVariable).toBe(4_400);
    expect(derived.compensation.basic).toBe(8_800);
    expect(derived.compensation.hra).toBe(4_400);
    expect(derived.compensation.da).toBe(4_400);
    expect(derived.compensation.fuel).toBe(0);
    expect(derived.compensation.incentives).toBe(4_900);
    expect(derived.money.gross).toBe(8_800 + 4_400 + 4_400 + 4_900);
    expect(derived.money.net).toBe(derived.money.gross - 200 - 500);
  });

  it('does not shrink an old-structure package just because basic is not half of CTC', () => {
    // Sandip Jun–Aug: 25025+10010+12513+3754 = 51302; 2×basic would have been 50050.
    const derived = deriveNewRegimeFromLegacyBasic({
      basic: 25_025,
      da: 10_010,
      hra: 12_513,
      fuel: 3_754,
      incentives: 0,
      otherEarnings: 0,
      professionalTax: 200,
      tds: 0,
      employeeWelfare: 500,
      kpi: 0,
      otherDeductions: 0,
      calendarDays: 30,
      workingDays: 30,
      lopDays: 0,
    });
    expect(derived.salary).toBe(51_302);
    expect(derived.compensation.basic).toBe(20_520.8);
    expect(derived.compensation.hra).toBe(10_260.4);
    expect(derived.compensation.da).toBe(10_260.4);
    expect(derived.compensation.incentives).toBe(10_260.4);
    expect(derived.money.gross).toBe(51_302);
    expect(derived.money.net).toBe(50_602);
  });

  it('keeps other allowance and recomputes LOP from new daily rate', () => {
    const derived = deriveNewRegimeFromLegacyBasic({
      basic: 10_000,
      da: 0,
      hra: 0,
      fuel: 0,
      incentives: 0,
      otherEarnings: 900,
      professionalTax: 200,
      tds: 0,
      employeeWelfare: 500,
      kpi: 0,
      otherDeductions: 0,
      calendarDays: 30,
      workingDays: 30,
      lopDays: 0.5,
    });
    // package 10000 → Fixed 8000 / Var 2000 → Basic 4000 HRA 2000 Special 2000
    expect(derived.salary).toBe(10_000);
    expect(derived.compensation.basic).toBe(4_000);
    expect(derived.compensation.other).toBe(900);
    expect(derived.compensation.incentives).toBe(2_000);
    expect(derived.money.gross).toBe(4_000 + 2_000 + 2_000 + 900 + 2_000);
    expect(derived.money.lopAmount).toBeGreaterThan(0);
  });
});

describe('legacyRowToDualFormatYtdComponents', () => {
  it('exports new-structure columns for YTD merge', () => {
    const ytd = legacyRowToDualFormatYtdComponents('2026-09', {
      basic: 11_000,
      da: 0,
      hra: 0,
      fuel: 0,
      incentives: 0,
      otherEarnings: 100,
      professionalTax: 200,
      tds: 0,
      employeeWelfare: 500,
      kpi: 0,
      otherDeductions: 0,
      calendarDays: 30,
      workingDays: 30,
      lopDays: 0,
    });
    expect(ytd.period).toBe('2026-09');
    expect(ytd.basic).toBe(4_400);
    expect(ytd.da).toBe(2_200);
    expect(ytd.incentives).toBe(2_200);
    expect(ytd.other).toBe(100);
  });
});
