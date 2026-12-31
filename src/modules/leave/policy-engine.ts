import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { isLeaveStartWithinBookingWindow, leaveTooFarInAdvanceMessage } from './booking-window';
import { countLeaveQuantity, parseIsoDate, serviceDays } from './day-count';
import {
  leaveNoticeMet,
  noticeHoursValue,
  noticePeriodNotMetMessage,
  skipNoticeForHalfDaySickLeave,
} from './notice-deadline';
import type { ApplicationInput, EngineResult, LeaveTypeFlags, PolicyRules, Violation } from './types';

function add(violations: Violation[], code: string, message: string): void {
  violations.push({ code, message });
}

export function isEligible(input: {
  rules: PolicyRules;
  joiningDate: string;
  now: Date;
  employmentType: string;
  departmentId: string | null;
  designationId: string | null;
}): boolean {
  if (serviceDays(input.joiningDate, input.now) < input.rules.minimumServiceDays) {
    return false;
  }
  if (input.rules.employmentTypes && !input.rules.employmentTypes.includes(input.employmentType)) {
    return false;
  }
  if (input.rules.departmentIds && (!input.departmentId || !input.rules.departmentIds.includes(input.departmentId))) {
    return false;
  }
  if (input.rules.designationIds && (!input.designationId || !input.rules.designationIds.includes(input.designationId))) {
    return false;
  }
  return true;
}

export function validateApplication(
  flags: LeaveTypeFlags,
  rules: PolicyRules,
  input: ApplicationInput,
): EngineResult {
  const violations: Violation[] = [];
  const requiresPlApproval = flags.requiresPlApproval || rules.requiresPlApproval;
  const requiresHrApproval = flags.requiresHrApproval || rules.requiresHrApproval;
  const requiresApproval = requiresPlApproval || requiresHrApproval;
  const requiresHandover = flags.requiresHandover || rules.requiresHandover;
  const requiresAttachment = flags.requiresAttachment || rules.requiresAttachment;
  const allowHalfDay = input.requireHalfDaySlot ? rules.allowHalfDay : flags.allowHalfDay && rules.allowHalfDay;

  if (!flags.active) {
    add(violations, API_ERROR_CODES.VALIDATION_ERROR, 'This leave type is not active.');
  }

  if (input.employeeStatus !== 'active') {
    add(violations, API_ERROR_CODES.FORBIDDEN, 'Inactive employees cannot apply for leave.');
  }

  const start = parseIsoDate(input.startDate);
  const end = parseIsoDate(input.endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    add(violations, API_ERROR_CODES.VALIDATION_ERROR, 'Leave dates are invalid.');
  }

  if (input.duration === 'half' && input.startDate !== input.endDate) {
    add(violations, API_ERROR_CODES.VALIDATION_ERROR, 'Half-day leave must be a single date.');
  }

  if (input.duration === 'half' && !allowHalfDay) {
    add(violations, API_ERROR_CODES.VALIDATION_ERROR, 'Half-day leave is not allowed for this type.');
  }

  if (
    input.requireHalfDaySlot &&
    input.duration === 'half' &&
    input.halfDaySlot !== 'first' &&
    input.halfDaySlot !== 'second'
  ) {
    add(violations, API_ERROR_CODES.HALF_DAY_SLOT_REQUIRED, 'Specify whether this is the first half or the second half of the shift.');
  }

  if (input.startDate !== input.endDate && !flags.allowMultipleDays) {
    add(violations, API_ERROR_CODES.VALIDATION_ERROR, 'Multiple-day leave is not allowed for this type.');
  }

  if (input.enforceAdvanceBookingWindow !== false && !isLeaveStartWithinBookingWindow(input.startDate, input.now)) {
    add(violations, API_ERROR_CODES.LEAVE_TOO_FAR_IN_ADVANCE, leaveTooFarInAdvanceMessage(input.now));
  }

  if (!isEligible({ rules, ...input })) {
    add(violations, API_ERROR_CODES.NOT_ELIGIBLE, 'You are not eligible for this leave type.');
  }

  const quantity = countLeaveQuantity({
    startDate: input.startDate,
    endDate: input.endDate,
    duration: input.duration,
    workingDays: input.workingDays,
    holidayDates: input.holidayDates,
    weekPatternForDate: input.weekPatternForDate,
    sandwich: Boolean(input.sandwich ?? rules.sandwich),
  });

  if (quantity <= 0) {
    add(
      violations,
      API_ERROR_CODES.HOLIDAY_OR_WEEKEND,
      'Selected dates are not working days for this person.',
    );
  }

  if (rules.maximumConsecutiveDays !== null && quantity > rules.maximumConsecutiveDays) {
    add(
      violations,
      API_ERROR_CODES.MAX_CONSECUTIVE_DAYS_EXCEEDED,
      `Maximum consecutive leave is ${rules.maximumConsecutiveDays} day(s).`,
    );
  }

  const noticeHours = noticeHoursValue(rules.noticePeriod);
  const skipHalfDaySlNotice = skipNoticeForHalfDaySickLeave({
    leaveTypeCode: input.leaveTypeCode ?? flags.code,
    duration: input.duration,
  });
  if (
    input.enforceNoticePeriod !== false &&
    !skipHalfDaySlNotice &&
    noticeHours > 0 &&
    !leaveNoticeMet({
      startDate: input.startDate,
      now: input.now,
      noticeHours,
      shift: input.shift,
    })
  ) {
    add(
      violations,
      API_ERROR_CODES.NOTICE_PERIOD_NOT_MET,
      noticePeriodNotMetMessage({
        noticePeriod: rules.noticePeriod,
        startDate: input.startDate,
        shift: input.shift,
      }),
    );
  }

  if (!rules.allowNegativeBalance && quantity > input.available) {
    add(violations, API_ERROR_CODES.INSUFFICIENT_LEAVE_BALANCE, 'Insufficient leave balance.');
  }

  if (input.overlapping) {
    add(violations, API_ERROR_CODES.LEAVE_OVERLAP, 'This request overlaps another leave application.');
  }

  if (requiresHandover && !input.handoverEmployeeId && !input.handover?.trim()) {
    add(violations, API_ERROR_CODES.HANDOVER_REQUIRED, 'Handover is required for this leave.');
  }

  const needsAttachment =
    requiresAttachment || (rules.attachmentAfterDays !== null && quantity >= rules.attachmentAfterDays);
  if (needsAttachment && !input.attachmentUrl?.trim()) {
    add(violations, API_ERROR_CODES.ATTACHMENT_REQUIRED, 'An attachment is required for this leave.');
  }

  if (rules.eligibleGender && String(input.gender ?? '').toLowerCase() !== rules.eligibleGender.toLowerCase()) {
    add(violations, API_ERROR_CODES.NOT_ELIGIBLE, 'You are not eligible for this leave type.');
  }

  if (rules.maxDaysPerMonth !== null && (input.monthlyUsed ?? 0) + quantity > rules.maxDaysPerMonth) {
    add(
      violations,
      API_ERROR_CODES.LEAVE_MONTHLY_CAP,
      `This leave type allows at most ${rules.maxDaysPerMonth} day(s) in a calendar month.`,
    );
  }

  if (rules.oneBlockPerYear && input.vacationAlreadyTaken) {
    add(
      violations,
      API_ERROR_CODES.VACATION_ALREADY_TAKEN,
      'Vacation leave must be taken as one continuous period in the year.',
    );
  }

  if (input.dailyCapReached) {
    add(
      violations,
      API_ERROR_CODES.LEAVE_DAILY_CAP,
      'Only 2 people can be on approved leave on the same day.',
    );
  }

  return {
    valid: violations.length === 0,
    violations,
    quantity,
    requiresApproval,
    requiresPlApproval,
    requiresHrApproval,
    requiresHandover,
    requiresAttachment,
  };
}
