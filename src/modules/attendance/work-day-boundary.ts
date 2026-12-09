/**
 * Attendance work-day cycle: 06:00 → next day 05:59 (not midnight–midnight).
 *
 * Refinements:
 * - Morning-style shifts: allow IN from 05:00 same calendar day
 * - Overnight shifts (end ≤ start): allow OUT until 09:00 next morning (6/7/8 AM)
 * - Evening late stay (~01:00): stays on previous work day (< 06:00 next morning)
 */

import { addUtcDays, formatIsoDate, parseIsoDate } from '../leave/day-count';
import type { ShiftDefinition } from './types';

function combineDateAndTime(isoDate: string, time: string): Date {
  const base = parseIsoDate(isoDate);
  const [hours, minutes] = time.slice(0, 5).split(':').map(Number);
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hours ?? 0, minutes ?? 0, 0, 0));
}

/** Civil clock minutes when the new work day starts (inclusive). */
export const WORK_DAY_START_MINUTES = 6 * 60;

/** Morning-style shifts may punch IN from this time on the work-day calendar date. */
export const MORNING_EARLY_IN_MINUTES = 5 * 60;

/**
 * Overnight shift OUT window on the next calendar morning (exclusive end).
 * Includes 06:00, 07:00, 08:xx — not 09:00+.
 */
export const NIGHT_OUT_END_MINUTES = 9 * 60;

export type ShiftWindow = Pick<ShiftDefinition, 'startTime' | 'endTime'> & {
  flexible?: boolean;
};

export type CalendarPunch = {
  /** Excel / device calendar date (YYYY-MM-DD). */
  calendarDate: string;
  /** HH:mm */
  time: string;
};

export type WorkDayPunch = {
  /** Civil date the punch physically occurred. */
  physicalDate: string;
  time: string;
};

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function addCalendarDays(isoDate: string, days: number): string {
  return formatIsoDate(addUtcDays(parseIsoDate(isoDate), days));
}

/** Night / graveyard: scheduled end is earlier than (or equal to) start on the clock. */
export function isOvernightShift(shift: ShiftWindow | null | undefined): boolean {
  if (!shift || shift.flexible) return false;
  return timeToMinutes(shift.endTime) <= timeToMinutes(shift.startTime);
}

/**
 * Day/morning shifts that may punch before 06:00 (from 05:00).
 * Overnight and evening (start ≥ 12:00) use the default 06:00 floor.
 */
export function isMorningStyleShift(shift: ShiftWindow | null | undefined): boolean {
  if (!shift) return false;
  if (isOvernightShift(shift)) return false;
  if (shift.flexible) return true;
  return timeToMinutes(shift.startTime) < 12 * 60;
}

/**
 * Assign each device punch to exactly one work day.
 *
 * Default: ≥ 06:00 → that calendar date; &lt; 06:00 → previous date.
 * Exceptions:
 * - Morning-style shift on the punch calendar date: 05:00–05:59 stays on that date
 * - Overnight shift on the previous date: 06:00–08:59 counts as that night's OUT
 */
export function workDayForPunch(
  punch: CalendarPunch,
  shiftOnDate: (isoDate: string) => ShiftWindow | null | undefined,
): string {
  const mins = timeToMinutes(punch.time);
  const calendar = punch.calendarDate;
  const prev = addCalendarDays(calendar, -1);

  let workDay = mins < WORK_DAY_START_MINUTES ? prev : calendar;

  if (
    mins >= MORNING_EARLY_IN_MINUTES &&
    mins < WORK_DAY_START_MINUTES &&
    isMorningStyleShift(shiftOnDate(calendar))
  ) {
    workDay = calendar;
  }

  if (
    mins >= WORK_DAY_START_MINUTES &&
    mins < NIGHT_OUT_END_MINUTES &&
    isOvernightShift(shiftOnDate(prev))
  ) {
    workDay = prev;
  }

  return workDay;
}

/** @deprecated Prefer workDayForPunch — kept for narrow unit checks. */
export function punchBelongsToWorkDay(
  punch: CalendarPunch,
  workDay: string,
  shiftOnDate: (isoDate: string) => ShiftWindow | null | undefined,
): boolean {
  return workDayForPunch(punch, shiftOnDate) === workDay;
}

export function collectWorkDayPunches(
  workDay: string,
  allPunches: CalendarPunch[],
  shiftOnDate: (isoDate: string) => ShiftWindow | null | undefined,
): WorkDayPunch[] {
  const matched: WorkDayPunch[] = [];
  for (const punch of allPunches) {
    if (workDayForPunch(punch, shiftOnDate) !== workDay) continue;
    matched.push({ physicalDate: punch.calendarDate, time: punch.time });
  }
  matched.sort((a, b) => {
    if (a.physicalDate !== b.physicalDate) return a.physicalDate < b.physicalDate ? -1 : 1;
    return timeToMinutes(a.time) - timeToMinutes(b.time);
  });
  return matched;
}

export function pairWorkDayPunches(
  workDay: string,
  allPunches: CalendarPunch[],
  shiftOnDate: (isoDate: string) => ShiftWindow | null | undefined,
): { inTime: string | null; outTime: string | null; inPhysicalDate: string | null; outPhysicalDate: string | null } {
  const punches = collectWorkDayPunches(workDay, allPunches, shiftOnDate);
  if (punches.length === 0) {
    return { inTime: null, outTime: null, inPhysicalDate: null, outPhysicalDate: null };
  }
  if (punches.length === 1) {
    return {
      inTime: punches[0].time,
      outTime: null,
      inPhysicalDate: punches[0].physicalDate,
      outPhysicalDate: null,
    };
  }
  const first = punches[0];
  const last = punches[punches.length - 1];
  return {
    inTime: first.time,
    outTime: last.time,
    inPhysicalDate: first.physicalDate,
    outPhysicalDate: last.physicalDate,
  };
}

/**
 * Build IN/OUT timestamps for a work day from stored HH:mm pairs.
 * When OUT clock is earlier than IN (13:30→01:00 or 22:00→07:00), OUT is next civil day.
 */
export function resolvePunchTimestamps(
  workDay: string,
  inTime: string | null,
  outTime: string | null,
): { actualIn: Date | null; actualOut: Date | null } {
  if (!inTime) return { actualIn: null, actualOut: null };
  const actualIn = combineDateAndTime(workDay, inTime);
  if (!outTime) return { actualIn, actualOut: null };
  const outDate =
    timeToMinutes(outTime) < timeToMinutes(inTime) ? addCalendarDays(workDay, 1) : workDay;
  return {
    actualIn,
    actualOut: combineDateAndTime(outDate, outTime),
  };
}

/** Scheduled in/out; overnight shifts roll scheduledOut to the next civil day. */
export function scheduledBoundsForWorkDay(
  workDay: string,
  shift: ShiftDefinition,
): { scheduledIn: Date; scheduledOut: Date } {
  const scheduledIn = combineDateAndTime(workDay, shift.startTime);
  const outDate = isOvernightShift(shift) ? addCalendarDays(workDay, 1) : workDay;
  const scheduledOut = combineDateAndTime(outDate, shift.endTime);
  return { scheduledIn, scheduledOut };
}
