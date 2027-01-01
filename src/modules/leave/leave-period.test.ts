import { describe, expect, it } from 'vitest';
import {
  allocationPeriodForType,
  datesCrossQuarters,
  fourMonthPeriod,
  periodCredit,
  previousMonthPeriod,
  previousQuarterPeriod,
  quarterPeriod,
  usesNewLeavePolicy,
} from './leave-period';

describe('leave period', () => {
  it('keeps 2026 leave on the calendar year', () => {
    expect(usesNewLeavePolicy('2026-12-31')).toBe(false);
    expect(allocationPeriodForType('CL', '2026-12-31')).toBe('2026');
    expect(allocationPeriodForType('UL', '2026-12-31')).toBe('2026');
    expect(allocationPeriodForType('ML', '2026-12-02')).toBe('2026');
  });

  it('credits CL, SL, and UL by four-month period from 2027', () => {
    expect(fourMonthPeriod('2027-01-01')).toBe(1);
    expect(fourMonthPeriod('2027-04-30')).toBe(1);
    expect(fourMonthPeriod('2027-05-01')).toBe(2);
    expect(fourMonthPeriod('2027-09-01')).toBe(3);
    expect(quarterPeriod('2027-01-01')).toBe('2027-Q1');
    expect(quarterPeriod('2027-04-01')).toBe('2027-Q1');
    expect(quarterPeriod('2027-05-01')).toBe('2027-Q2');
    expect(periodCredit('CL', 1)).toBe(2);
    expect(periodCredit('SL', 3)).toBe(3);
    expect(periodCredit('UL', 2)).toBe(4);
    expect(allocationPeriodForType('CL', '2027-04-30')).toBe('2027-Q1');
    expect(allocationPeriodForType('SL', '2027-09-01')).toBe('2027-Q3');
    expect(allocationPeriodForType('UL', '2027-01-15')).toBe('2027-Q1');
  });

  it('credits ML by month from 2027', () => {
    expect(allocationPeriodForType('ML', '2027-01-15')).toBe('2027-01');
    expect(allocationPeriodForType('EL', '2027-06-01')).toBe('2027');
  });

  it('detects a request that crosses a four-month period', () => {
    expect(datesCrossQuarters('2027-04-30', '2027-05-01')).toBe(true);
    expect(datesCrossQuarters('2027-03-31', '2027-04-01')).toBe(false);
    expect(datesCrossQuarters('2027-01-30', '2027-02-02')).toBe(false);
  });

  it('walks to the previous four-month period and month', () => {
    expect(previousQuarterPeriod('2027-Q1')).toBe('2026-Q3');
    expect(previousQuarterPeriod('2027-Q3')).toBe('2027-Q2');
    expect(previousMonthPeriod('2027-01')).toBe('2026-12');
    expect(previousMonthPeriod('2027-03')).toBe('2027-02');
  });
});
