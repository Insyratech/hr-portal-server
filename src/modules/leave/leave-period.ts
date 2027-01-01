import { istCalendar } from '../../shared/ist-format';

/** First leave date that uses the 2027 policy, four-month CL/SL/UL periods, and sandwich counting. */
export const NEW_LEAVE_POLICY_START = '2027-01-01';

/** CL and SL credits for Jan–Apr, May–Aug, and Sep–Dec. */
export const CL_SL_PERIOD_AMOUNTS = [2, 2, 3] as const;

/** UL credits for Jan–Apr, May–Aug, and Sep–Dec. */
export const UL_PERIOD_AMOUNTS = [4, 4, 4] as const;

export type AllocationCadence = 'annual' | 'quarterly' | 'monthly';
export type FourMonthPeriod = 1 | 2 | 3;

export function usesNewLeavePolicy(isoDate: string): boolean {
  return isoDate.slice(0, 10) >= NEW_LEAVE_POLICY_START;
}

export function yearPeriod(isoDate: string): string {
  return isoDate.slice(0, 4);
}

export function fourMonthPeriod(isoDate: string): FourMonthPeriod {
  const month = Number(isoDate.slice(5, 7));
  if (month <= 4) return 1;
  if (month <= 8) return 2;
  return 3;
}

export function quarterPeriod(isoDate: string): string {
  return `${yearPeriod(isoDate)}-Q${fourMonthPeriod(isoDate)}`;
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

export function periodCredit(code: string, period: FourMonthPeriod): number {
  const normalized = code.trim().toUpperCase();
  if (normalized === 'UL') return UL_PERIOD_AMOUNTS[period - 1];
  return CL_SL_PERIOD_AMOUNTS[period - 1];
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
  const match = /^(\d{4})-Q([1-3])$/.exec(period);
  if (!match) {
    throw new Error(`Invalid quarter period: ${period}`);
  }
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  if (quarter === 1) {
    return `${year - 1}-Q3`;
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
  return isoDate.slice(5) === '01-01' || isoDate.slice(5) === '05-01' || isoDate.slice(5) === '09-01';
}

export function isMonthStart(isoDate: string): boolean {
  return isoDate.slice(8) === '01';
}

export function isYearStart(isoDate: string): boolean {
  return isoDate.slice(5) === '01-01';
}
