import { describe, expect, it } from 'vitest';
import {
  allocationPeriodForType,
  datesCrossQuarters,
  previousMonthPeriod,
  previousQuarterPeriod,
  quarterPeriod,
  quarterlyCredit,
  usesNewLeavePolicy,
} from './leave-period';

describe('leave period', () => {
  it('keeps 2026 leave on the calendar year', () => {
    expect(usesNewLeavePolicy('2026-12-31')).toBe(false);
    expect(allocationPeriodForType('CL', '2026-12-31')).toBe('2026');
    expect(allocationPeriodForType('ML', '2026-12-02')).toBe('2026');
  });

  it('credits CL and SL by quarter from 2027', () => {
    expect(quarterPeriod('2027-01-01')).toBe('2027-Q1');
    expect(quarterPeriod('2027-04-01')).toBe('2027-Q2');
    expect(quarterlyCredit(1)).toBe(2);
    expect(quarterlyCredit(4)).toBe(1);
    expect(allocationPeriodForType('CL', '2027-03-31')).toBe('2027-Q1');
    expect(allocationPeriodForType('SL', '2027-10-01')).toBe('2027-Q4');
  });

  it('credits ML by month from 2027', () => {
    expect(allocationPeriodForType('ML', '2027-01-15')).toBe('2027-01');
    expect(allocationPeriodForType('EL', '2027-06-01')).toBe('2027');
  });

  it('detects a request that crosses a quarter', () => {
    expect(datesCrossQuarters('2027-03-31', '2027-04-01')).toBe(true);
    expect(datesCrossQuarters('2027-01-30', '2027-02-02')).toBe(false);
  });

  it('walks to the previous quarter and month', () => {
    expect(previousQuarterPeriod('2027-Q1')).toBe('2026-Q4');
    expect(previousQuarterPeriod('2027-Q3')).toBe('2027-Q2');
    expect(previousMonthPeriod('2027-01')).toBe('2026-12');
    expect(previousMonthPeriod('2027-03')).toBe('2027-02');
  });
});
