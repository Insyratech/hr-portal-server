/** Reorder when remaining stock is below 30% of the quantity received into that lot or pack. */
export const REORDER_FRACTION = 0.3;

export const DEFAULT_USAGE_WINDOW_DAYS = 15;

export type ReorderPriority = 'high' | 'low';

function scaledQty(value: number): number {
  return Math.round(value * 10000);
}

export function usageWindowDays(velocityDays: number | null | undefined): number {
  if (velocityDays != null && Number.isFinite(velocityDays) && velocityDays > 0) {
    return Math.max(7, Math.trunc(velocityDays));
  }
  return DEFAULT_USAGE_WINDOW_DAYS;
}

export function isBelowReorderLevel(remaining: number, received: number): boolean {
  if (!Number.isFinite(remaining) || !Number.isFinite(received)) return false;
  if (remaining < 0 || received <= 0) return false;
  if (remaining === 0) return true;
  return scaledQty(remaining) * 10 < scaledQty(received) * Math.round(REORDER_FRACTION * 10);
}

export function remainingPercent(remaining: number, received: number): number | null {
  if (!Number.isFinite(remaining) || !Number.isFinite(received) || received <= 0) return null;
  return Math.round((remaining / received) * 1000) / 10;
}

export function projectedDaysRemaining(
  onHand: number,
  issuedInWindow: number,
  windowDays: number,
): number | null {
  if (onHand <= 0 || windowDays <= 0) return null;
  const avgDaily = issuedInWindow / windowDays;
  if (avgDaily <= 0) return null;
  return onHand / avgDaily;
}

export function reorderPriority(input: {
  remaining: number;
  issuedInWindow: number;
  windowDays: number;
  velocityDays: number | null;
}): ReorderPriority {
  if (input.remaining <= 0) {
    return input.issuedInWindow > 0 ? 'high' : 'low';
  }
  const thresholdDays =
    input.velocityDays != null && input.velocityDays > 0
      ? input.velocityDays
      : DEFAULT_USAGE_WINDOW_DAYS;
  const projected = projectedDaysRemaining(
    input.remaining,
    input.issuedInWindow,
    input.windowDays,
  );
  if (projected != null && projected <= thresholdDays) return 'high';
  return 'low';
}

export function reorderUsageNote(input: {
  remaining: number;
  issuedInWindow: number;
  windowDays: number;
  projectedDays: number | null;
  priority: ReorderPriority;
}): string {
  if (input.remaining <= 0) {
    if (input.priority === 'high') {
      return 'Stock is empty after recent use — order priority is high.';
    }
    return `Stock is empty. No recent use in the last ${input.windowDays} days — less urgent.`;
  }
  if (input.issuedInWindow <= 0 || input.projectedDays == null) {
    return `No recent use in the last ${input.windowDays} days — less urgent.`;
  }
  const days = input.projectedDays.toFixed(1);
  if (input.priority === 'high') {
    return `Recent use is high (about ${days} days left) — order priority is high.`;
  }
  return `Recent use is low (about ${days} days left) — less urgent.`;
}

export function formatReorderDetail(input: {
  subjectCode: string;
  remaining: number;
  received: number;
  unit: string;
  locationName: string;
  usageNote: string;
}): string {
  const percent = remainingPercent(input.remaining, input.received);
  const percentText = percent == null ? '' : ` (${percent}%)`;
  const location = input.locationName.trim();
  return [
    `${input.subjectCode} has ${input.remaining} ${input.unit} left of ${input.received} ${input.unit} received${percentText}`,
    'reorder below 30%',
    input.usageNote,
    location,
  ]
    .filter(Boolean)
    .join(' · ');
}
