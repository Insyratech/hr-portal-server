import { describe, expect, it } from 'vitest';
import { formatIstDateTime, istCalendar, monthInIst, todayInIst } from './ist-format';

describe('IST portal clock', () => {
  it('keeps the Kolkata calendar date after UTC midnight', () => {
    const instant = new Date('2026-12-28T20:00:00.000Z');
    expect(todayInIst(instant)).toBe('2026-12-29');
    expect(monthInIst(instant)).toBe('2026-12');
    expect(istCalendar(instant)).toEqual({ year: 2026, month: 12, day: 29 });
  });

  it('formats a stored UTC timestamp in IST', () => {
    expect(formatIstDateTime('2026-12-28T07:30:55.898Z')).toBe('28 Dec 2026, 1:00 pm IST');
  });
});
