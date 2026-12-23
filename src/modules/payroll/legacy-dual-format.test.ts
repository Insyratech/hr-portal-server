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
  it('doubles basic into salary and applies Option A 80/20', () => {
    // Published basic 11000 → salary 22000 → Fixed 17600 / Variable 4400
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
    // salary 20000 → Fixed 16000 / Var 4000 → Basic 8000 HRA 4000 Special 4000
    expect(derived.compensation.basic).toBe(8_000);
    expect(derived.compensation.other).toBe(900);
    expect(derived.compensation.incentives).toBe(4_000);
    expect(derived.money.gross).toBe(8_000 + 4_000 + 4_000 + 900 + 4_000);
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
    expect(ytd.basic).toBe(8_800);
    expect(ytd.da).toBe(4_400);
    expect(ytd.incentives).toBe(4_400);
    expect(ytd.other).toBe(100);
  });
});

describe('Sandip Jun–Aug paid package', () => {
  const sandipJunAug = {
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
  };

  it('keeps the same ₹52,000 / ₹51,300 package as Sep–Nov', () => {
    const derived = deriveNewRegimeFromLegacyBasic(sandipJunAug, {
      period: '2026-06',
      employeeCode: 'ID2025009',
    });
    expect(derived.salary).toBe(52_000);
    expect(derived.compensation.basic).toBe(20_800);
    expect(derived.compensation.hra).toBe(10_400);
    expect(derived.compensation.da).toBe(10_400);
    expect(derived.compensation.incentives).toBe(10_400);
    expect(derived.money.gross).toBe(52_000);
    expect(derived.money.net).toBe(51_300);
  });

  it('still uses 2 × basic for other employees and later months', () => {
    const other = deriveNewRegimeFromLegacyBasic(sandipJunAug, {
      period: '2026-06',
      employeeCode: 'ID2025010',
    });
    expect(other.salary).toBe(50_050);

    const september = deriveNewRegimeFromLegacyBasic(
      { ...sandipJunAug, basic: 26_000 },
      { period: '2026-09', employeeCode: 'ID2025009' },
    );
    expect(september.salary).toBe(52_000);
    expect(september.compensation.basic).toBe(20_800);
  });
});
