import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const MANUFACTURER_LOT_MAX = 64;
export const INTERNAL_CODE_MAX = 64;
export const MISSING_MANUFACTURER_LOT = 'NA';

export function normalizeManufacturerLot(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

export function isMissingManufacturerLot(value: string | null | undefined): boolean {
  const lot = normalizeManufacturerLot(value);
  if (!lot) return true;
  const key = lot.toUpperCase();
  return key === 'NA' || key === 'N/A' || key === 'INTERNAL' || /^INTERNAL-\d+$/.test(key);
}

export function displayManufacturerLot(value: string | null | undefined): string {
  if (isMissingManufacturerLot(value)) return MISSING_MANUFACTURER_LOT;
  return normalizeManufacturerLot(value);
}

export function storedManufacturerLot(value: string | null | undefined): string {
  const lot = displayManufacturerLot(value);
  if (lot.length > MANUFACTURER_LOT_MAX) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `Lot or batch number must be at most ${MANUFACTURER_LOT_MAX} characters.`,
      400,
    );
  }
  return lot;
}

export function normalizeInternalCode(value: string | null | undefined): string {
  const code = (value ?? '').trim().replace(/\s+/g, ' ');
  if (code.length > INTERNAL_CODE_MAX) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `Internal code must be at most ${INTERNAL_CODE_MAX} characters.`,
      400,
    );
  }
  return code;
}

export function displayLabId(labId: string | null | undefined, lotCode: string | null | undefined): string {
  const primary = (labId ?? '').trim();
  if (primary) return primary;
  return (lotCode ?? '').trim();
}

export async function allocateLabIds(supabase: HrDataClient, count: number): Promise<string[]> {
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Lab ID count must be between 1 and 100.', 400);
  }
  const { data, error } = await supabase.rpc('inventory_allocate_lab_ids', { p_count: count });
  if (error || !Array.isArray(data) || data.length !== count) {
    throw new AppError(
      API_ERROR_CODES.SERVICE_UNAVAILABLE,
      error?.message?.includes('inventory_allocate_lab_ids')
        ? 'Apply migration 133_inventory_lab_id_pcr_vials.sql before receiving stock.'
        : error?.message || 'Failed to assign Lab IDs.',
      503,
    );
  }
  return data.map((id) => String(id));
}

export async function nextLotSeq(
  supabase: HrDataClient,
  catalogItemId: string,
  manufacturerLot: string,
): Promise<number> {
  const { data, error } = await supabase.rpc('inventory_next_lot_seq', {
    p_catalog_item_id: catalogItemId,
    p_manufacturer_lot: manufacturerLot,
  });
  const seq = typeof data === 'number' ? data : Number(data);
  if (error || !Number.isInteger(seq) || seq < 1) {
    throw new AppError(
      API_ERROR_CODES.SERVICE_UNAVAILABLE,
      error?.message?.includes('inventory_next_lot_seq')
        ? 'Apply migration 133_inventory_lab_id_pcr_vials.sql before receiving stock.'
        : error?.message || 'Failed to assign the vial number.',
      503,
    );
  }
  return seq;
}
