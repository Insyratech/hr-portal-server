import type { WeekPattern } from './day-count';

export type NoticeUnit = 'hours' | 'days';
export type AllocationCadence = 'annual' | 'quarterly' | 'monthly';
export type HalfDaySlot = 'first' | 'second';

export type PolicyRules = {
  noticePeriod: { value: number; unit: NoticeUnit };
  /** True when either PL or HR approval is required (legacy / convenience). */
  requiresApproval: boolean;
  requiresPlApproval: boolean;
  requiresHrApproval: boolean;
  requiresHandover: boolean;
  requiresAttachment: boolean;
  allowHalfDay: boolean;
  allowNegativeBalance: boolean;
  minimumServiceDays: number;
  maximumConsecutiveDays: number | null;
  annualAllocation: number;
  carryForward: number;
  employmentTypes: string[] | null;
  departmentIds: string[] | null;
  designationIds: string[] | null;
  sandwich: boolean;
  maxPeoplePerDay: number | null;
  allocationCadence: AllocationCadence;
  quarterlyAmounts: number[] | null;
  monthlyAllocation: number | null;
  maxDaysPerMonth: number | null;
  attachmentAfterDays: number | null;
  oneBlockPerYear: boolean;
  lapseUnused: boolean;
  eligibleGender: string | null;
};

export type LeaveTypeFlags = {
  active: boolean;
  /** Leave type code (e.g. SL, CL). Used for half-day sick-leave notice exemption. */
  code?: string;
  /** True when either PL or HR approval is required (legacy / convenience). */
  requiresApproval: boolean;
  requiresPlApproval: boolean;
  requiresHrApproval: boolean;
  requiresHandover: boolean;
  requiresAttachment: boolean;
  allowHalfDay: boolean;
  allowMultipleDays: boolean;
};

export type LeaveDuration = 'full' | 'half';

export type LeaveNoticeShift = {
  name: string;
  startTime: string;
  endTime?: string;
  minimumDurationMinutes?: number;
  flexible: boolean;
};

export type ApplicationInput = {
  startDate: string;
  endDate: string;
  duration: LeaveDuration;
  halfDaySlot?: HalfDaySlot | null;
  /** Leave type code (SL, CL, …). Half-day SL skips the pre-shift notice rule. */
  leaveTypeCode?: string;
  reason?: string;
  handover?: string;
  handoverEmployeeId?: string;
  attachmentUrl?: string;
  now: Date;
  joiningDate: string;
  employmentType: string;
  departmentId: string | null;
  designationId: string | null;
  employeeStatus: 'active' | 'inactive';
  available: number;
  overlapping: boolean;
  sandwich?: boolean;
  monthlyUsed?: number;
  vacationAlreadyTaken?: boolean;
  gender?: string | null;
  dailyCapReached?: boolean;
  /** 2027 policy: half-day leave must name the first or second half of the shift. */
  requireHalfDaySlot?: boolean;
  workingDays: string[];
  holidayDates: string[];
  weekPatternForDate?: (isoDate: string) => WeekPattern | null;
  /** When false, skip the global max-advance booking window (e.g. pending edit with unchanged start date). */
  enforceAdvanceBookingWindow?: boolean;
  /**
   * Shift on the first leave day (assignment or approved override).
   * Notice is measured from this start time in Asia/Kolkata, not midnight.
   */
  shift?: LeaveNoticeShift | null;
  /** When false, skip notice (pending edit with unchanged start date). */
  enforceNoticePeriod?: boolean;
};

export type Violation = {
  code: string;
  message: string;
};

export type EngineResult = {
  valid: boolean;
  violations: Violation[];
  quantity: number;
  /** True when either PL or HR approval is required. */
  requiresApproval: boolean;
  requiresPlApproval: boolean;
  requiresHrApproval: boolean;
  requiresHandover: boolean;
  requiresAttachment: boolean;
};
