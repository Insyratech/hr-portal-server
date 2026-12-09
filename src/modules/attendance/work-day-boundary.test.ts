import { describe, expect, it } from 'vitest';
import {
  collectWorkDayPunches,
  isMorningStyleShift,
  isOvernightShift,
  pairWorkDayPunches,
  punchBelongsToWorkDay,
  resolvePunchTimestamps,
  scheduledBoundsForWorkDay,
  timeToMinutes,
} from './work-day-boundary';

const evening = { startTime: '13:30', endTime: '22:00' };
const night = { startTime: '22:00', endTime: '06:00' };
const morning = { startTime: '09:00', endTime: '18:00' };

function shiftMap(map: Record<string, typeof evening | typeof night | typeof morning | null>) {
  return (iso: string) => map[iso] ?? null;
}

describe('work-day-boundary', () => {
  it('classifies overnight vs morning-style shifts', () => {
    expect(isOvernightShift(night)).toBe(true);
    expect(isOvernightShift(evening)).toBe(false);
    expect(isMorningStyleShift(morning)).toBe(true);
    expect(isMorningStyleShift(evening)).toBe(false);
    expect(isMorningStyleShift(night)).toBe(false);
  });

  it('keeps evening late stay (~01:00) on the prior work day', () => {
    const punches = [
      { calendarDate: '2026-12-08', time: '13:30' },
      { calendarDate: '2026-12-09', time: '01:00' },
      { calendarDate: '2026-12-09', time: '13:30' },
      { calendarDate: '2026-12-09', time: '22:00' },
    ];
    const shifts = shiftMap({
      '2026-12-08': evening,
      '2026-12-09': evening,
    });
    expect(punchBelongsToWorkDay(punches[0], '2026-12-08', shifts)).toBe(true);
    expect(punchBelongsToWorkDay(punches[1], '2026-12-08', shifts)).toBe(true);
    expect(punchBelongsToWorkDay(punches[1], '2026-12-09', shifts)).toBe(false);

    const pair = pairWorkDayPunches('2026-12-08', punches, shifts);
    expect(pair).toEqual({
      inTime: '13:30',
      outTime: '01:00',
      inPhysicalDate: '2026-12-08',
      outPhysicalDate: '2026-12-09',
    });

    const next = pairWorkDayPunches('2026-12-09', punches, shifts);
    expect(next.inTime).toBe('13:30');
    expect(next.outTime).toBe('22:00');
  });

  it('attaches night OUT at 06/07/08 to the night work day', () => {
    const punches = [
      { calendarDate: '2026-12-08', time: '22:05' },
      { calendarDate: '2026-12-09', time: '06:10' },
      { calendarDate: '2026-12-09', time: '22:00' },
    ];
    const shifts = shiftMap({
      '2026-12-08': night,
      '2026-12-09': night,
    });
    const pair = pairWorkDayPunches('2026-12-08', punches, shifts);
    expect(pair.inTime).toBe('22:05');
    expect(pair.outTime).toBe('06:10');
    expect(pair.outPhysicalDate).toBe('2026-12-09');

    const nextMorning = collectWorkDayPunches('2026-12-09', punches, shifts);
    expect(nextMorning.map((p) => p.time)).toEqual(['22:00']);
  });

  it('keeps morning IN after 05:00 on the same calendar work day', () => {
    const punches = [
      { calendarDate: '2026-12-08', time: '05:15' },
      { calendarDate: '2026-12-08', time: '17:00' },
    ];
    const shifts = shiftMap({
      '2026-12-07': morning,
      '2026-12-08': morning,
    });
    expect(punchBelongsToWorkDay(punches[0], '2026-12-08', shifts)).toBe(true);
    expect(punchBelongsToWorkDay(punches[0], '2026-12-07', shifts)).toBe(false);

    const pair = pairWorkDayPunches('2026-12-08', punches, shifts);
    expect(pair).toMatchObject({ inTime: '05:15', outTime: '17:00' });
  });

  it('does not put 04:00 morning punch on that work day (before 05:00)', () => {
    const shifts = shiftMap({
      '2026-12-07': morning,
      '2026-12-08': morning,
    });
    expect(
      punchBelongsToWorkDay({ calendarDate: '2026-12-08', time: '04:30' }, '2026-12-08', shifts),
    ).toBe(false);
    expect(
      punchBelongsToWorkDay({ calendarDate: '2026-12-08', time: '04:30' }, '2026-12-07', shifts),
    ).toBe(true);
  });

  it('resolves OUT on next civil day when clock wraps', () => {
    const eveningPair = resolvePunchTimestamps('2026-12-08', '13:30', '01:00');
    expect(eveningPair.actualIn?.toISOString()).toBe('2026-12-08T13:30:00.000Z');
    expect(eveningPair.actualOut?.toISOString()).toBe('2026-12-09T01:00:00.000Z');
    expect(
      Math.floor(
        ((eveningPair.actualOut!.getTime() - eveningPair.actualIn!.getTime()) / 60_000),
      ),
    ).toBe(11 * 60 + 30);

    const nightPair = resolvePunchTimestamps('2026-12-08', '22:00', '07:00');
    expect(nightPair.actualOut?.toISOString()).toBe('2026-12-09T07:00:00.000Z');
  });

  it('rolls overnight scheduledOut to the next day', () => {
    const bounds = scheduledBoundsForWorkDay('2026-12-08', {
      startTime: '22:00',
      endTime: '06:00',
      minimumDurationMinutes: 480,
      gracePeriodMinutes: 15,
      lateThresholdMinutes: 30,
      earlyExitThresholdMinutes: 30,
      flexible: false,
    });
    expect(bounds.scheduledIn.toISOString()).toBe('2026-12-08T22:00:00.000Z');
    expect(bounds.scheduledOut.toISOString()).toBe('2026-12-09T06:00:00.000Z');
  });

  it('parses HH:mm to minutes', () => {
    expect(timeToMinutes('06:00')).toBe(360);
    expect(timeToMinutes('13:30')).toBe(810);
  });
});
