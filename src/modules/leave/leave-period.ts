import { istCalendar } from '../../shared/ist-format';

/** First leave date that uses the 2027 policy, quarterly CL/SL/UL, and sandwich counting. */
export const NEW_LEAVE_POLICY_START = '2027-01-01';

/** CL and SL credits for Jan–Mar, Apr–Jun, Jul–Sep, and Oct–Dec. */
export const CL_SL_QUARTER_AMOUNTS = [2, 2, 2, 1] as const;

/** UL credits for Jan–Mar, Apr–Jun, Jul–Sep, and Oct–Dec. */
export const UL_QUARTER_AMOUNTS = [3, 3, 3, 3] as const;

export type AllocationCadence = 'annual' | 'quarterly' | 'monthly';
export type CalendarQuarter = 1 | 2 | 3 | 4;

export function usesNewLeavePolicy(isoDate: string): boolean {
  return isoDate.slice(0, 10) >= NEW_LEAVE_POLICY_START;
}

export function yearPeriod(isoDate: string): string {
  return isoDate.slice(0, 4);
}

export function calendarQuarter(isoDate: string): CalendarQuarter {
  const month = Number(isoDate.slice(5, 7));
  if (month <= 3) return 1;
  if (month <= 6) return 2;
  if (month <= 9) return 3;
  return 4;
}

export function quarterPeriod(isoDate: string): string {
  return `${yearPeriod(isoDate)}-Q${calendarQuarter(isoDate)}`;
}

export function monthPeriod(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function currentYearPeriod(now = new Date()): string {
  return String(istCalendar(now).year);
}

export function currentQuarterPeriod(now = new Date()): string {
  const { year, month } = istCalendar(now);
  const iso = `${year}-${String(month).padStart(2, '0')}-01`;
  return quarterPeriod(iso);
}

export function currentMonthPeriod(now = new Date()): string {
  const { year, month } = istCalendar(now);
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function periodCredit(code: string, quarter: CalendarQuarter): number {
  const normalized = code.trim().toUpperCase();
  if (normalized === 'UL') return UL_QUARTER_AMOUNTS[quarter - 1];
  return CL_SL_QUARTER_AMOUNTS[quarter - 1];
}

export function allocationPeriodForType(code: string, isoDate: string): string {
  const normalized = code.trim().toUpperCase();
  if (!usesNewLeavePolicy(isoDate)) {
    return yearPeriod(isoDate);
  }
  if (normalized === 'CL' || normalized === 'SL' || normalized === 'UL') {
    return quarterPeriod(isoDate);
  }
  if (normalized === 'ML') {
    return monthPeriod(isoDate);
  }
  return yearPeriod(isoDate);
}

export function currentBalancePeriodForType(code: string, now = new Date()): string {
  const { year, month, day } = istCalendar(now);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return allocationPeriodForType(code, iso);
}

export function previousQuarterPeriod(period: string): string {
  const match = /^(\d{4})-Q([1-4])$/.exec(period);
  if (!match) {
    throw new Error(`Invalid quarter period: ${period}`);
  }
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  if (quarter === 1) {
    return `${year - 1}-Q4`;
  }
  return `${year}-Q${quarter - 1}`;
}

export function previousMonthPeriod(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) {
    throw new Error(`Invalid month period: ${period}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month === 1) {
    return `${year - 1}-12`;
  }
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

export function datesCrossQuarters(startDate: string, endDate: string): boolean {
  return quarterPeriod(startDate) !== quarterPeriod(endDate);
}

export function datesCrossMonths(startDate: string, endDate: string): boolean {
  return monthPeriod(startDate) !== monthPeriod(endDate);
}

export function isQuarterStart(isoDate: string): boolean {
  return (
    isoDate.slice(5) === '01-01' ||
    isoDate.slice(5) === '04-01' ||
    isoDate.slice(5) === '07-01' ||
    isoDate.slice(5) === '10-01'
  );
}

export function isMonthStart(isoDate: string): boolean {
  return isoDate.slice(8) === '01';
}

export function isYearStart(isoDate: string): boolean {
  return isoDate.slice(5) === '01-01';
}

/** CL and SL unused days carry into the next quarter of the same year only. */
export function carriesQuarterBalance(code: string, asOf: string): boolean {
  const normalized = code.trim().toUpperCase();
  if (normalized !== 'CL' && normalized !== 'SL') return false;
  return !isYearStart(asOf);
}
