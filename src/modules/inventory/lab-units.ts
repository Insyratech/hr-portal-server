export const MANUAL_PROTOCOL_UNITS = new Set(['mg', 'g', 'ul', 'ml', 'l']);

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
