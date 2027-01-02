export const MANUAL_PROTOCOL_UNITS = new Set(['mg', 'g', 'ul', 'ml', 'l']);
export const MANUAL_PROTOCOL_UNIT_LIST = ['mg', 'g', 'ul', 'ml', 'l'] as const;

export function normalizeManualUnit(value: string): string {
  const unit = value.trim().toLowerCase().replace('µ', 'u').replace('μ', 'u');
  if (unit === 'gram' || unit === 'grams') return 'g';
  if (unit === 'liter' || unit === 'litre' || unit === 'liters' || unit === 'litres') return 'l';
  return unit;
}

const VOLUME_TO_UL: Record<string, number> = { ul: 1, ml: 1000, l: 1_000_000 };
const MASS_TO_MG: Record<string, number> = { mg: 1, g: 1000 };

/** Convert qty between compatible lab units. Null when units cannot be compared. */
export function convertLabQty(qty: number, fromUnit: string, toUnit: string): number | null {
  const from = normalizeManualUnit(fromUnit);
  const to = normalizeManualUnit(toUnit);
  if (!from || !to) return null;
  if (from === to) return qty;
  if (VOLUME_TO_UL[from] && VOLUME_TO_UL[to]) {
    return (qty * VOLUME_TO_UL[from]) / VOLUME_TO_UL[to];
  }
  if (MASS_TO_MG[from] && MASS_TO_MG[to]) {
    return (qty * MASS_TO_MG[from]) / MASS_TO_MG[to];
  }
  return null;
}

/** Units an inventory manager can choose when correcting a lot unit. */
export function lotAdjustUnitChoices(currentUnit: string): string[] {
  const current = normalizeManualUnit(currentUnit);
  if (MANUAL_PROTOCOL_UNITS.has(current)) return [...MANUAL_PROTOCOL_UNIT_LIST];
  const trimmed = currentUnit.trim();
  return trimmed ? [trimmed] : [];
}

/** True when a lot unit can be corrected to the requested unit without changing the stored numbers. */
export function canRelabelLotUnit(fromUnit: string, toUnit: string): boolean {
  const from = normalizeManualUnit(fromUnit);
  const to = normalizeManualUnit(toUnit);
  if (!from || !to) return false;
  if (from === to) return true;
  return MANUAL_PROTOCOL_UNITS.has(from) && MANUAL_PROTOCOL_UNITS.has(to);
}
