import { describe, expect, it } from 'vitest';
import {
  aggregateRawPreErpSlips,
  allocateRawSlipToFyPeriods,
  mergeYtdSources,
  normalizeRawSlipComponents,
  shouldMergePreErpIntoYtd,
  type RawPreErpSlip,
} from './pre-erp-ytd';

describe('shouldMergePreErpIntoYtd', () => {
  it('starts at November 2026 so Sep/Oct stay untouched', () => {
    expect(shouldMergePreErpIntoYtd('2026-09')).toBe(false);
    expect(shouldMergePreErpIntoYtd('2026-10')).toBe(false);
    expect(shouldMergePreErpIntoYtd('2026-11')).toBe(true);
    expect(shouldMergePreErpIntoYtd('2026-12')).toBe(true);
  });
});

describe('allocateRawSlipToFyPeriods', () => {
  it('excludes pure March slips from FY 2026-27', () => {
    expect(
      allocateRawSlipToFyPeriods({
        employeeCode: '2026008',
        employeeName: 'Badur Chakritha',
        employer: 'thirty_m',
        periodStart: '2026-03-23',
        periodEnd: '2026-03-31',
        isIntern: true,
        fellowship: 2758,
      }),
    ).toEqual([]);
  });

  it('prorates Mar–Apr into April only by day weight', () => {
    const parts = allocateRawSlipToFyPeriods({
      employeeCode: '20250021',
      employeeName: 'V. Raghava Raju',
      employer: 'thirty_m',
      periodStart: '2026-03-26',
      periodEnd: '2026-04-18',
      isIntern: true,
      fellowship: 7600,
    });
    expect(parts).toEqual([{ period: '2026-04', weight: 18 / 24 }]);
  });

  it('maps both May halves to 2026-05', () => {
    expect(
      allocateRawSlipToFyPeriods({
        employeeCode: 'x',
        employeeName: 'x',
        employer: 'insyra',
        periodStart: '2026-05-01',
        periodEnd: '2026-05-15',
        isIntern: true,
      }),
    ).toEqual([{ period: '2026-05', weight: 1 }]);
    expect(
      allocateRawSlipToFyPeriods({
        employeeCode: 'x',
        employeeName: 'x',
        employer: 'insyra',
        periodStart: '2026-05-16',
        periodEnd: '2026-05-31',
        isIntern: false,
      }),
    ).toEqual([{ period: '2026-05', weight: 1 }]);
  });
});

describe('normalizeRawSlipComponents', () => {
  it('maps fellowship → other and intern welfare → employeeWelfare', () => {
    expect(
      normalizeRawSlipComponents({
        employeeCode: '1',
        employeeName: 'A',
        employer: 'thirty_m',
        periodStart: '2026-04-01',
        periodEnd: '2026-04-30',
        isIntern: true,
        fellowship: 9500,
        incentives: 100,
        internWelfare: 500,
        lopAmount: 200,
      }),
    ).toMatchObject({
      other: 9500,
      incentives: 100,
      employeeWelfare: 500,
      lopAmount: 200,
      gross: 9600,
    });
  });

  it('ignores hold earnings and ON HOLD deductions', () => {
    const comps = normalizeRawSlipComponents({
      employeeCode: '1',
      employeeName: 'A',
      employer: 'insyra',
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
      isIntern: false,
      basic: 19171,
      da: 7668,
      hra: 9586,
      fuel: 2876,
      incentives: 105,
      other: 24292,
      otherIsHold: true,
      professionalTax: 200,
      employeeWelfare: 500,
      onHold: 0,
    });
    expect(comps.other).toBe(0);
    expect(comps.gross).toBe(19171 + 7668 + 9586 + 2876 + 105);
    expect(comps.otherDeductions).toBe(0);
  });
});

describe('aggregateRawPreErpSlips', () => {
  it('sums May halves for the same employer', () => {
    const slips: RawPreErpSlip[] = [
      {
        employeeCode: '20250014',
        employeeName: 'Shivam Shekhar',
        employer: 'insyra',
        periodStart: '2026-05-16',
        periodEnd: '2026-05-31',
        isIntern: false,
        basic: 9895,
        da: 3958,
        hra: 4947,
        fuel: 1484,
        employeeWelfare: 500,
        professionalTax: 200,
        onHold: 6295,
      },
      {
        employeeCode: '20250014',
        employeeName: 'Shivam Shekhar',
        employer: 'insyra',
        periodStart: '2026-07-01',
        periodEnd: '2026-07-31',
        isIntern: false,
        basic: 19171,
        da: 7668,
        hra: 9586,
        fuel: 2876,
        incentives: 90,
        employeeWelfare: 500,
        professionalTax: 200,
        lopAmount: 20645,
        onHold: 5597,
      },
    ];
    const rows = aggregateRawPreErpSlips(slips);
    expect(rows.map((r) => r.period).sort()).toEqual(['2026-05', '2026-07']);
    const may = rows.find((r) => r.period === '2026-05')!;
    expect(may.components.basic).toBe(9895);
    expect(may.components.other).toBe(0);
  });

  it('respects includeInYtd=false for Shivam 30M slips', () => {
    const rows = aggregateRawPreErpSlips([
      {
        employeeCode: '20250014',
        employeeName: 'Shivam Shekhar',
        employer: 'thirty_m',
        periodStart: '2026-04-01',
        periodEnd: '2026-04-30',
        isIntern: true,
        fellowship: 11400,
        incentives: 3000,
        includeInYtd: false,
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.includeInYtd).toBe(false);
  });
});

describe('mergeYtdSources', () => {
  it('lets ERP published slip win on duplicate period', () => {
    const merged = mergeYtdSources(
      [{ period: '2026-09', basic: 10, da: 0, hra: 0, fuel: 0, incentives: 0, other: 0, professionalTax: 0, tds: 0, employeeWelfare: 0, otherDeductions: 0, lopAmount: 0, gross: 10 }],
      [{ period: '2026-09', basic: 1, da: 0, hra: 0, fuel: 0, incentives: 0, other: 0, professionalTax: 0, tds: 0, employeeWelfare: 0, otherDeductions: 0, lopAmount: 0, gross: 1 },
       { period: '2026-05', basic: 5, da: 0, hra: 0, fuel: 0, incentives: 0, other: 0, professionalTax: 0, tds: 0, employeeWelfare: 0, otherDeductions: 0, lopAmount: 0, gross: 5 }],
    );
    expect(merged.find((r) => r.period === '2026-09')!.basic).toBe(10);
    expect(merged.find((r) => r.period === '2026-05')!.basic).toBe(5);
  });
});
