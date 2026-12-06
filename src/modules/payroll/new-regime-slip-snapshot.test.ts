import { describe, expect, it } from 'vitest';
import type { CompensationParts } from './calc';
import { applyNewStructureFromLegacy } from './new-structure';
import {
  buildNewRegimeSlipSnapshot,
  mapLeaveAllocationRows,
  reconcileRegimeSlipSnapshot,
  type RegimeSlipSnapshot,
} from './new-regime-slip-snapshot';

const legacy: CompensationParts = {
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

function snapshot(
  compensation: CompensationParts,
  prior: Parameters<typeof buildNewRegimeSlipSnapshot>[0]['priorPublishedSlips'] = [],
) {
  const gross =
    compensation.basic +
    compensation.da +
    compensation.hra +
    compensation.fuel +
    compensation.incentives +
    compensation.other;
  return buildNewRegimeSlipSnapshot({
    periodKey: '2026-11',
    joiningDate: '2024-01-01',
    compensation,
    calendarDays: 30,
    workingDays: 30,
    nonWorkingDays: 0,
    lopDays: 0,
    lopAmount: 0,
    nonWorkingAmount: 0,
    gross,
    net: gross - compensation.professionalTax - compensation.employeeWelfare - compensation.tds,
    tds: compensation.tds,
    tdsSource: 'computed',
    priorPublishedSlips: prior,
    leave: [],
  });
}

describe('buildNewRegimeSlipSnapshot new structure', () => {
  it('renders Basic / HRA / Special / Other / Incentive lines and no KPI or DA/Fuel', () => {
    const compensation = applyNewStructureFromLegacy(legacy);
    const snap = snapshot(compensation);
    expect(snap.earnings.map((line) => line.label)).toEqual([
      'Basic',
      'HRA',
      'Special Allowance',
      'Other Allowance',
      'Incentive/Variable Pay',
    ]);
    expect(snap.earnings.find((l) => l.label === 'Basic')?.amount).toBe(8_800);
    expect(snap.earnings.find((l) => l.label === 'HRA')?.amount).toBe(4_400);
    expect(snap.earnings.find((l) => l.label === 'Special Allowance')?.amount).toBe(4_400);
    expect(snap.earnings.find((l) => l.label === 'Incentive/Variable Pay')?.amount).toBe(4_400);
    expect(snap.deductions.map((line) => line.label)).toEqual([
      'PF Employee',
      'Professional tax',
      'Income Tax (TDS)',
      'Employee welfare',
      'Loss of Pay (0 days)',
      'Other Deductions',
    ]);
    expect(snap.deductions.find((l) => l.label === 'PF Employee')?.amount).toBe(0);
    expect(snap.tdsSource).toBe('computed');
  });

  it('folds prior DA+Fuel into Special YTD and prior incentives into Incentive YTD', () => {
    const compensation = applyNewStructureFromLegacy(legacy);
    const snap = snapshot(compensation, [
      {
        period: '2026-10',
        basic: 11_000,
        da: 4_400,
        hra: 4_950,
        fuel: 1_650,
        incentives: 2_000,
        other: 100,
        professionalTax: 200,
        tds: 0,
        employeeWelfare: 500,
        kpi: 0,
        otherDeductions: 0,
        lopAmount: 0,
        gross: 22_100,
      },
    ]);
    expect(snap.earnings.find((l) => l.label === 'Special Allowance')?.ytd).toBe(
      4_400 + 1_650 + 4_400,
    );
    expect(snap.earnings.find((l) => l.label === 'Incentive/Variable Pay')?.ytd).toBe(2_000 + 4_400);
    expect(snap.earnings.find((l) => l.label === 'Other Allowance')?.ytd).toBe(100);
    expect(snap.earnings.find((l) => l.label === 'Basic')?.ytd).toBe(11_000 + 8_800);
  });

  it('omits non-working deduction line when amount is 0', () => {
    const compensation = applyNewStructureFromLegacy(legacy);
    const snap = snapshot(compensation);
    expect(snap.deductions.some((l) => l.label.startsWith('Non-working'))).toBe(false);
  });

  it('reconciles Bonus/Variable label and netInWords from live slip columns', () => {
    const stale = {
      financialYear: '2026-27',
      taxRegime: 'new' as const,
      netInWords: 'Twenty Three Thousand Four Hundred Fifty Rupees Only',
      tdsSource: 'computed' as const,
      attendance: { calendarDays: 30, workingDays: 30, nonWorkingDays: 0, lopDays: 0 },
      earnings: [
        { label: 'Basic', amount: 8_800, ytd: 61_970 },
        { label: 'HRA', amount: 4_400, ytd: 29_885 },
        { label: 'Special Allowance', amount: 4_400, ytd: 33_645 },
        { label: 'Other Allowance', amount: 2_150, ytd: 2_150 },
        { label: 'Bonus / Variable', amount: 4_400, ytd: 8_840 },
      ],
      deductions: [
        { label: 'Professional tax', amount: 200, ytd: 1_200 },
        { label: 'Employee welfare', amount: 500, ytd: 3_000 },
        { label: 'Loss of Pay (0 days)', amount: 0, ytd: 0 },
      ],
      grossYtd: 132_960,
      leave: [],
      ytd: {} as RegimeSlipSnapshot['ytd'],
      tax: {} as RegimeSlipSnapshot['tax'],
    };
    const next = reconcileRegimeSlipSnapshot(stale, {
      basic: 8_800,
      da: 4_400,
      hra: 4_400,
      fuel: 0,
      incentives: 5_270,
      other: 2_150,
      professionalTax: 200,
      tds: 0,
      employeeWelfare: 500,
      otherDeductions: 0,
      lopDays: 0,
      lopAmount: 0,
      nonWorkingAmount: 0,
      gross: 25_020,
      net: 24_320,
    });
    const variable = next.earnings.find((l) => l.label === 'Incentive/Variable Pay');
    expect(variable?.amount).toBe(5_270);
    expect(variable?.ytd).toBe(8_840 - 4_400 + 5_270);
    expect(next.earnings.some((l) => /bonus/i.test(l.label))).toBe(false);
    expect(next.netInWords).toBe('Twenty Four Thousand Three Hundred Twenty Rupees Only');
    expect(next.grossYtd).toBe(132_960 - (8_800 + 4_400 + 4_400 + 2_150 + 4_400) + 25_020);
  });
});

describe('mapLeaveAllocationRows', () => {
  it('puts COMP earn in Accrued and COMP adjustment consumption in Availed', () => {
    const rows = mapLeaveAllocationRows([
      {
        allocated: 0,
        carried_forward: 0,
        earned: 1,
        adjusted: -1,
        used: 0,
        expired: 0,
        available: 0,
        leave_types: { code: 'COMP', name: 'Compensatory Leave' },
      },
    ]);
    expect(rows).toEqual([
      {
        code: 'COMP',
        name: 'Compensatory Leave',
        opening: 0,
        accrued: 1,
        availed: 1,
        closing: 0,
      },
    ]);
  });

  it('keeps positive adjustments in Accrued and approved use in Availed', () => {
    const rows = mapLeaveAllocationRows([
      {
        allocated: 12,
        carried_forward: 2,
        earned: 0,
        adjusted: 1,
        used: 3.5,
        expired: 0,
        available: 11.5,
        leave_types: { code: 'SL', name: 'Sick Leave' },
      },
    ]);
    expect(rows[0]).toMatchObject({
      code: 'SL',
      opening: 2,
      accrued: 13,
      availed: 3.5,
      closing: 11.5,
    });
  });
});
