import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { countLeaveQuantity, serviceDays } from './day-count';
import { isEligible, validateApplication } from './policy-engine';
import type { ApplicationInput, LeaveTypeFlags, PolicyRules } from './types';

const workingDays = ['MON', 'TUE', 'WED', 'THU', 'FRI'];

const flags: LeaveTypeFlags = {
  active: true,
  requiresApproval: true,
  requiresPlApproval: true,
  requiresHrApproval: true,
  requiresHandover: true,
  requiresAttachment: false,
  allowHalfDay: true,
  allowMultipleDays: true,
};

const casual: PolicyRules = {
  noticePeriod: { value: 24, unit: 'hours' },
  requiresApproval: true,
  requiresPlApproval: true,
  requiresHrApproval: true,
  requiresHandover: true,
  requiresAttachment: false,
  allowHalfDay: true,
  allowNegativeBalance: false,
  minimumServiceDays: 0,
  maximumConsecutiveDays: 2,
  annualAllocation: 12,
  carryForward: 0,
  employmentTypes: null,
  departmentIds: null,
  designationIds: null,
  sandwich: false,
  maxPeoplePerDay: null,
  allocationCadence: 'annual',
  quarterlyAmounts: null,
  monthlyAllocation: null,
  maxDaysPerMonth: null,
  attachmentAfterDays: null,
  oneBlockPerYear: false,
  lapseUnused: false,
  eligibleGender: null,
};

const earned: PolicyRules = {
  ...casual,
  requiresHandover: false,
  minimumServiceDays: 365,
  annualAllocation: 18,
  maximumConsecutiveDays: null,
};

function baseInput(overrides: Partial<ApplicationInput> = {}): ApplicationInput {
  return {
    startDate: '2026-08-24',
    endDate: '2026-08-24',
    duration: 'full',
    handover: 'Alex',
    now: new Date('2026-08-21T00:00:00.000Z'),
    joiningDate: '2025-08-12',
    employmentType: 'full_time',
    departmentId: null,
    designationId: null,
    employeeStatus: 'active',
    available: 12,
    overlapping: false,
    workingDays,
    holidayDates: ['2026-08-15'],
    ...overrides,
  };
}

describe('day-count', () => {
  it('skips weekends using configurable working days, not hardcoded Saturday/Sunday', () => {
    expect(
      countLeaveQuantity({
        startDate: '2026-08-26',
        endDate: '2026-08-28',
        duration: 'full',
        workingDays,
        holidayDates: [],
      }),
    ).toBe(3);
  });

  it('skips holidays', () => {
    expect(
      countLeaveQuantity({
        startDate: '2026-08-14',
        endDate: '2026-08-17',
        duration: 'full',
        workingDays,
        holidayDates: ['2026-08-15'],
      }),
    ).toBe(2);
  });

  it('counts 2nd and 4th Saturday as week off when that pattern is set', () => {
    expect(
      countLeaveQuantity({
        startDate: '2026-08-08',
        endDate: '2026-08-08',
        duration: 'full',
        workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        holidayDates: [],
        weekPatternForDate: () => 'SECOND_FOURTH_SATURDAY',
      }),
    ).toBe(0);
    expect(
      countLeaveQuantity({
        startDate: '2026-08-15',
        endDate: '2026-08-15',
        duration: 'full',
        workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        holidayDates: [],
        weekPatternForDate: () => 'SECOND_FOURTH_SATURDAY',
      }),
    ).toBe(1);
  });

  it('counts a sandwiched Sunday when the request covers both sides', () => {
    expect(
      countLeaveQuantity({
        startDate: '2027-01-02',
        endDate: '2027-01-04',
        duration: 'full',
        workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        holidayDates: [],
        weekPatternForDate: () => 'SUNDAY_OFF',
        sandwich: true,
      }),
    ).toBe(3);
  });

  it('does not sandwich a Sunday that is only at the edge of the request', () => {
    expect(
      countLeaveQuantity({
        startDate: '2027-01-02',
        endDate: '2027-01-03',
        duration: 'full',
        workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        holidayDates: [],
        weekPatternForDate: () => 'SUNDAY_OFF',
        sandwich: true,
      }),
    ).toBe(1);
  });

  it('counts half-day as 0.5', () => {
    expect(
      countLeaveQuantity({
        startDate: '2026-08-21',
        endDate: '2026-08-21',
        duration: 'half',
        workingDays,
        holidayDates: [],
      }),
    ).toBe(0.5);
  });
});

describe('eligibility', () => {
  it('treats 374 days tenure as eligible for earned leave', () => {
    expect(
      isEligible({
        rules: earned,
        joiningDate: '2025-08-12',
        now: new Date('2026-08-21T00:00:00.000Z'),
        employmentType: 'full_time',
        departmentId: null,
        designationId: null,
      }),
    ).toBe(true);
    expect(serviceDays('2025-08-12', new Date('2026-08-21T00:00:00.000Z'))).toBe(374);
  });

  it('treats 232 days tenure as ineligible when policy requires 365', () => {
    expect(
      isEligible({
        rules: earned,
        joiningDate: '2026-01-01',
        now: new Date('2026-08-21T00:00:00.000Z'),
        employmentType: 'full_time',
        departmentId: null,
        designationId: null,
      }),
    ).toBe(false);
    expect(serviceDays('2026-01-01', new Date('2026-08-21T00:00:00.000Z'))).toBe(232);
  });
});

describe('validateApplication', () => {
  it('returns NOT_ELIGIBLE for earned leave under 365 days', () => {
    const result = validateApplication(flags, earned, baseInput({ joiningDate: '2026-01-01' }));
    expect(result.valid).toBe(false);
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.NOT_ELIGIBLE)).toBe(true);
  });

  it('returns NOTICE_PERIOD_NOT_MET when applying too late', () => {
    const result = validateApplication(
      flags,
      casual,
      baseInput({ startDate: '2026-08-21', endDate: '2026-08-21', now: new Date('2026-08-21T12:00:00.000Z') }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.NOTICE_PERIOD_NOT_MET)).toBe(true);
  });

  it('allows same-day leave until 1 hour before evening shift start', () => {
    const result = validateApplication(
      flags,
      { ...casual, noticePeriod: { value: 1, unit: 'hours' } },
      baseInput({
        startDate: '2026-09-16',
        endDate: '2026-09-16',
        now: new Date('2026-09-16T03:07:00.000Z'),
        shift: { name: 'Evening Shift', startTime: '13:30', flexible: false },
      }),
    );
    expect(result.valid).toBe(true);
  });

  it('rejects leave after the shift-based notice deadline', () => {
    const result = validateApplication(
      flags,
      { ...casual, noticePeriod: { value: 1, unit: 'hours' } },
      baseInput({
        startDate: '2026-09-16',
        endDate: '2026-09-16',
        now: new Date('2026-09-16T07:15:00.000Z'),
        shift: { name: 'Evening Shift', startTime: '13:30', flexible: false },
      }),
    );
    const notice = result.violations.find((item) => item.code === API_ERROR_CODES.NOTICE_PERIOD_NOT_MET);
    expect(notice).toBeTruthy();
    expect(notice?.message).toContain('at least 1 hour before');
    expect(notice?.message).toContain('12:30 pm');
  });

  it('allows half-day sick leave after the shift-based notice deadline', () => {
    const result = validateApplication(
      { ...flags, code: 'SL' },
      { ...casual, noticePeriod: { value: 1, unit: 'hours' } },
      baseInput({
        startDate: '2026-09-16',
        endDate: '2026-09-16',
        duration: 'half',
        leaveTypeCode: 'SL',
        now: new Date('2026-09-16T07:15:00.000Z'),
        shift: { name: 'Evening Shift', startTime: '13:30', flexible: false },
      }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.NOTICE_PERIOD_NOT_MET)).toBe(
      false,
    );
    expect(result.quantity).toBe(0.5);
  });

  it('still requires notice for full-day sick leave after the deadline', () => {
    const result = validateApplication(
      { ...flags, code: 'SL' },
      { ...casual, noticePeriod: { value: 1, unit: 'hours' } },
      baseInput({
        startDate: '2026-09-16',
        endDate: '2026-09-16',
        duration: 'full',
        leaveTypeCode: 'SL',
        now: new Date('2026-09-16T07:15:00.000Z'),
        shift: { name: 'Evening Shift', startTime: '13:30', flexible: false },
      }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.NOTICE_PERIOD_NOT_MET)).toBe(true);
  });

  it('skips notice when enforceNoticePeriod is false', () => {
    const result = validateApplication(
      flags,
      { ...casual, noticePeriod: { value: 1, unit: 'hours' } },
      baseInput({
        startDate: '2026-09-16',
        endDate: '2026-09-16',
        now: new Date('2026-09-16T07:15:00.000Z'),
        shift: { name: 'Evening Shift', startTime: '13:30', flexible: false },
        enforceNoticePeriod: false,
      }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.NOTICE_PERIOD_NOT_MET)).toBe(false);
  });

  it('returns LEAVE_OVERLAP when another application exists', () => {
    const result = validateApplication(flags, casual, baseInput({ overlapping: true }));
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.LEAVE_OVERLAP)).toBe(true);
  });

  it('returns HOLIDAY_OR_WEEKEND when quantity is zero', () => {
    const result = validateApplication(
      flags,
      casual,
      baseInput({ startDate: '2026-08-15', endDate: '2026-08-15' }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.HOLIDAY_OR_WEEKEND)).toBe(true);
  });

  it('returns HANDOVER_REQUIRED when handover is missing', () => {
    const result = validateApplication(flags, casual, baseInput({ handover: '' }));
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.HANDOVER_REQUIRED)).toBe(true);
  });

  it('allows exactly maximumConsecutiveDays working days', () => {
    const result = validateApplication(
      flags,
      casual,
      baseInput({ startDate: '2026-08-24', endDate: '2026-08-25' }),
    );
    expect(result.quantity).toBe(2);
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.MAX_CONSECUTIVE_DAYS_EXCEEDED)).toBe(
      false,
    );
  });

  it('returns MAX_CONSECUTIVE_DAYS_EXCEEDED when CL quantity exceeds 2', () => {
    const result = validateApplication(
      flags,
      casual,
      baseInput({ startDate: '2026-08-24', endDate: '2026-08-26' }),
    );
    expect(result.quantity).toBe(3);
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.MAX_CONSECUTIVE_DAYS_EXCEEDED)).toBe(
      true,
    );
  });

  it('returns INSUFFICIENT_LEAVE_BALANCE unless LOP allows negative', () => {
    const result = validateApplication(flags, casual, baseInput({ available: 0 }));
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.INSUFFICIENT_LEAVE_BALANCE)).toBe(
      true,
    );
    const lop = validateApplication(flags, { ...casual, allowNegativeBalance: true }, baseInput({ available: 0 }));
    expect(lop.violations.some((item) => item.code === API_ERROR_CODES.INSUFFICIENT_LEAVE_BALANCE)).toBe(false);
  });

  it('returns LEAVE_TOO_FAR_IN_ADVANCE when start date is more than one month ahead', () => {
    const now = new Date('2026-10-03T00:00:00.000Z');
    const result = validateApplication(
      flags,
      casual,
      baseInput({ startDate: '2026-12-01', endDate: '2026-12-01', now }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.LEAVE_TOO_FAR_IN_ADVANCE)).toBe(true);
  });

  it('allows leave starting within one month from today', () => {
    const now = new Date('2026-10-03T00:00:00.000Z');
    const result = validateApplication(
      flags,
      { ...casual, noticePeriod: { value: 0, unit: 'hours' } },
      baseInput({ startDate: '2026-11-03', endDate: '2026-11-03', now }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.LEAVE_TOO_FAR_IN_ADVANCE)).toBe(false);
  });

  it('counts sandwich days toward quantity when the 2027 rule is on', () => {
    const result = validateApplication(
      flags,
      { ...casual, sandwich: true, maximumConsecutiveDays: 4, noticePeriod: { value: 0, unit: 'hours' } },
      baseInput({
        startDate: '2027-01-02',
        endDate: '2027-01-04',
        now: new Date('2026-12-20T00:00:00.000Z'),
        workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        weekPatternForDate: () => 'SUNDAY_OFF',
        holidayDates: [],
        sandwich: true,
      }),
    );
    expect(result.quantity).toBe(3);
  });

  it('requires a medical attachment for sick leave of two or more days', () => {
    const result = validateApplication(
      { ...flags, requiresAttachment: false, requiresHandover: false },
      { ...casual, attachmentAfterDays: 2, requiresHandover: false, noticePeriod: { value: 0, unit: 'hours' } },
      baseInput({
        startDate: '2026-08-24',
        endDate: '2026-08-25',
        handover: undefined,
        now: new Date('2026-08-20T00:00:00.000Z'),
      }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.ATTACHMENT_REQUIRED)).toBe(true);
  });

  it('skips advance booking window when enforceAdvanceBookingWindow is false', () => {
    const now = new Date('2026-10-03T00:00:00.000Z');
    const result = validateApplication(
      flags,
      { ...casual, noticePeriod: { value: 0, unit: 'hours' } },
      baseInput({
        startDate: '2027-01-15',
        endDate: '2027-01-15',
        now,
        enforceAdvanceBookingWindow: false,
      }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.LEAVE_TOO_FAR_IN_ADVANCE)).toBe(false);
  });

  it('requires first or second half when the 2027 half-day slot is on', () => {
    const result = validateApplication(
      flags,
      casual,
      baseInput({
        duration: 'half',
        requireHalfDaySlot: true,
      }),
    );
    expect(result.violations.some((item) => item.code === API_ERROR_CODES.HALF_DAY_SLOT_REQUIRED)).toBe(true);
  });

  it('accepts a valid casual leave request', () => {
    const result = validateApplication(flags, casual, baseInput());
    expect(result.valid).toBe(true);
    expect(result.quantity).toBe(1);
    expect(result.requiresApproval).toBe(true);
  });
});
