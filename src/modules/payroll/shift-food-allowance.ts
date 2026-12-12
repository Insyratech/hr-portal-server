import { roundMoney } from './calc';

/** Food / night allowance rates applied only to Morning, Evening, and Night shifts. */
export const SHIFT_FOOD_RATES = {
  morningPerDay: 50,
  eveningPerDay: 100,
  /** Night: 2.5% of the employee's basic per night day worked. */
  nightBasicFraction: 0.025,
} as const;

export type ShiftFoodKind = 'morning' | 'evening' | 'night';

export type ShiftFoodDayCounts = {
  morningDays: number;
  eveningDays: number;
  nightDays: number;
};

export type ShiftFoodAllowanceResult = ShiftFoodDayCounts & {
  morningAmount: number;
  eveningAmount: number;
  nightAmount: number;
  /** Total food/night allowance to add into Other for this run. */
  amount: number;
};

/** Attendance statuses that count as present / worked for food–night allowance. */
const WORKED_STATUSES = new Set(['PRESENT', 'LATE', 'HALF_DAY']);

/**
 * Map attendance shift_name → Morning / Evening / Night.
 * General, Flexible, and unknown names are ignored (no allowance).
 */
export function classifyShiftFoodKind(shiftName: string | null | undefined): ShiftFoodKind | null {
  const raw = (shiftName ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('morning')) return 'morning';
  if (raw.includes('evening')) return 'evening';
  if (raw.includes('night')) return 'night';
  return null;
}

export function isWorkedAttendanceStatus(status: string | null | undefined): boolean {
  return WORKED_STATUSES.has(String(status ?? '').trim().toUpperCase());
}

export function countShiftFoodDays(
  days: ReadonlyArray<{ status?: unknown; shift_name?: unknown }>,
): ShiftFoodDayCounts {
  let morningDays = 0;
  let eveningDays = 0;
  let nightDays = 0;
  for (const day of days) {
    if (!isWorkedAttendanceStatus(day.status as string | null | undefined)) continue;
    const kind = classifyShiftFoodKind(day.shift_name as string | null | undefined);
    if (kind === 'morning') morningDays += 1;
    else if (kind === 'evening') eveningDays += 1;
    else if (kind === 'night') nightDays += 1;
  }
  return { morningDays, eveningDays, nightDays };
}

/**
 * Auto Other (food / night) for the run from worked shift days.
 * Night rate uses the basic that will appear on the slip for this run.
 */
export function computeShiftFoodAllowance(input: {
  days: ReadonlyArray<{ status?: unknown; shift_name?: unknown }>;
  basic: number;
}): ShiftFoodAllowanceResult {
  const counts = countShiftFoodDays(input.days);
  const basic = Math.max(0, input.basic);
  const morningAmount = roundMoney(counts.morningDays * SHIFT_FOOD_RATES.morningPerDay);
  const eveningAmount = roundMoney(counts.eveningDays * SHIFT_FOOD_RATES.eveningPerDay);
  const nightPerDay = roundMoney(basic * SHIFT_FOOD_RATES.nightBasicFraction);
  const nightAmount = roundMoney(counts.nightDays * nightPerDay);
  return {
    ...counts,
    morningAmount,
    eveningAmount,
    nightAmount,
    amount: roundMoney(morningAmount + eveningAmount + nightAmount),
  };
}

/** Master Other + auto food/night allowance (shiftAllowance stays out of the payslip Other line). */
export function otherWithShiftFoodAllowance(masterOther: number, shiftFoodAmount: number): number {
  return roundMoney(Math.max(0, masterOther) + Math.max(0, shiftFoodAmount));
}
