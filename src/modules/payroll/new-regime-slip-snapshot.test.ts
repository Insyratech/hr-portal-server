import { describe, expect, it } from 'vitest';
import type { CompensationParts } from './calc';
import { applyNewStructureFromLegacy } from './new-structure';
import { buildNewRegimeSlipSnapshot } from './new-regime-slip-snapshot';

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
});
