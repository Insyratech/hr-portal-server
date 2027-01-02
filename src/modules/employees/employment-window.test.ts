import { describe, expect, it } from 'vitest';
import {
  employeeEligibleForAttendancePeriod,
  employedDatesInPeriod,
  isEmployedOnDate,
} from './employment-window';

describe('isEmployedOnDate', () => {
  it('includes the joining date and last working date', () => {
    expect(isEmployedOnDate('2026-12-01', '2026-06-01', '2026-12-11')).toBe(true);
    expect(isEmployedOnDate('2026-12-11', '2026-06-01', '2026-12-11')).toBe(true);
  });

  it('excludes days after the last working date', () => {
    expect(isEmployedOnDate('2026-12-12', '2026-06-01', '2026-12-11')).toBe(false);
    expect(isEmployedOnDate('2026-12-31', '2026-06-01', '2026-12-11')).toBe(false);
  });
});

describe('employedDatesInPeriod', () => {
  it('keeps December dates only through 11 Dec', () => {
    const dates = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    expect(employedDatesInPeriod(dates, '2026-06-01', '2026-12-11')).toEqual([
      '2026-12-10',
      '2026-12-11',
    ]);
  });
});

describe('employeeEligibleForAttendancePeriod', () => {
  it('keeps inactive leavers whose last working date falls in the month', () => {
    expect(
      employeeEligibleForAttendancePeriod(
        { status: 'inactive', lastWorkingDate: '2026-12-11' },
        '2026-12-01',
      ),
    ).toBe(true);
  });

  it('skips inactive employees with no last working date', () => {
    expect(
      employeeEligibleForAttendancePeriod({ status: 'inactive', lastWorkingDate: null }, '2026-12-01'),
    ).toBe(false);
  });

  it('skips deleted employees', () => {
    expect(
      employeeEligibleForAttendancePeriod(
        { status: 'inactive', deletedAt: '2026-12-31T00:00:00.000Z', lastWorkingDate: '2026-12-11' },
        '2026-12-01',
      ),
    ).toBe(false);
  });
});
