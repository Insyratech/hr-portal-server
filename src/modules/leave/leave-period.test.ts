import { describe, expect, it } from 'vitest';
import {
  allocationPeriodForType,
  carriesQuarterBalance,
  calendarQuarter,
  datesCrossQuarters,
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

  it('credits CL, SL, and UL by three-month quarter from 2027', () => {
    expect(calendarQuarter('2027-01-01')).toBe(1);
    expect(calendarQuarter('2027-03-31')).toBe(1);
    expect(calendarQuarter('2027-04-01')).toBe(2);
    expect(calendarQuarter('2027-10-01')).toBe(4);
    expect(quarterPeriod('2027-01-01')).toBe('2027-Q1');
    expect(quarterPeriod('2027-04-01')).toBe('2027-Q2');
    expect(periodCredit('CL', 1)).toBe(2);
    expect(periodCredit('SL', 4)).toBe(1);
    expect(periodCredit('UL', 2)).toBe(3);
    expect(allocationPeriodForType('CL', '2027-03-31')).toBe('2027-Q1');
    expect(allocationPeriodForType('SL', '2027-04-01')).toBe('2027-Q2');
    expect(allocationPeriodForType('UL', '2027-01-15')).toBe('2027-Q1');
  });

  it('credits ML by month from 2027', () => {
    expect(allocationPeriodForType('ML', '2027-01-15')).toBe('2027-01');
    expect(allocationPeriodForType('EL', '2027-06-01')).toBe('2027');
  });

  it('detects a request that crosses a quarter', () => {
    expect(datesCrossQuarters('2027-03-31', '2027-04-01')).toBe(true);
    expect(datesCrossQuarters('2027-01-30', '2027-02-02')).toBe(false);
  });

  it('carries unused CL and SL only inside the same year', () => {
    expect(carriesQuarterBalance('CL', '2027-04-01')).toBe(true);
    expect(carriesQuarterBalance('SL', '2027-10-01')).toBe(true);
    expect(carriesQuarterBalance('CL', '2028-01-01')).toBe(false);
    expect(carriesQuarterBalance('UL', '2027-04-01')).toBe(false);
  });

  it('walks to the previous quarter and month', () => {
    expect(previousQuarterPeriod('2027-Q1')).toBe('2026-Q4');
    expect(previousQuarterPeriod('2027-Q3')).toBe('2027-Q2');
    expect(previousMonthPeriod('2027-01')).toBe('2026-12');
    expect(previousMonthPeriod('2027-03')).toBe('2027-02');
  });
});
