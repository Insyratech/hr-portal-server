/** Company clocks use Asia/Kolkata (IST). */
export const PORTAL_TIMEZONE = 'Asia/Kolkata';

function parseInstant(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Date and time in IST, e.g. 28 Dec 2026, 1:00 pm IST. */
export function formatIstDateTime(value: string | Date | null | undefined, fallback = '—'): string {
  const date = parseInstant(value);
  if (!date) return typeof value === 'string' && value.trim() ? value : fallback;
  const formatted = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: PORTAL_TIMEZONE,
  }).format(date);
  return `${formatted} IST`;
}

/** Calendar parts of an instant in IST. */
export function istCalendar(date: Date = new Date()): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: PORTAL_TIMEZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? NaN);
  return { year: read('year'), month: read('month'), day: read('day') };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Calendar date in IST as YYYY-MM-DD. */
export function todayInIst(date: Date = new Date()): string {
  const { year, month, day } = istCalendar(date);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Calendar month in IST as YYYY-MM. */
export function monthInIst(date: Date = new Date()): string {
  return todayInIst(date).slice(0, 7);
}

/** UTC midnight for the IST calendar date of an instant, for date arithmetic. */
export function istTodayUtcDate(date: Date = new Date()): Date {
  const { year, month, day } = istCalendar(date);
  return new Date(Date.UTC(year, month - 1, day));
}
