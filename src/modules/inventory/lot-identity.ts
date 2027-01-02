import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const MANUFACTURER_LOT_MAX = 64;
export const INTERNAL_CODE_MAX = 64;
export const LAB_ID_MAX = 64;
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

export function normalizeLabId(value: string | null | undefined): string {
  const labId = (value ?? '').trim().replace(/\s+/g, ' ');
  if (labId.length > LAB_ID_MAX) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `Lab ID must be at most ${LAB_ID_MAX} characters.`,
      400,
    );
  }
  if (/[%_]/.test(labId)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Lab ID cannot contain % or _.', 400);
  }
  return labId;
}

export function requireLotOrLabId(
  lotNumber: string | null | undefined,
  labId: string | null | undefined,
): { lotNumber: string; labId: string } {
  const storedLot = storedManufacturerLot(lotNumber);
  const storedLabId = normalizeLabId(labId);
  if (isMissingManufacturerLot(lotNumber) && !storedLabId) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Enter the lot number or the Lab ID.',
      400,
    );
  }
  return { lotNumber: storedLot, labId: storedLabId };
}

export async function labIdTaken(supabase: HrDataClient, labId: string): Promise<boolean> {
  const [byLabId, byLotCode, byMasterMix, byItem] = await Promise.all([
    supabase.from('inventory_lots').select('id, lab_id').ilike('lab_id', labId).limit(5),
    supabase.from('inventory_lots').select('id, lot_code').ilike('lot_code', labId).limit(5),
    supabase.from('inventory_master_mix_lots').select('id, lab_id').ilike('lab_id', labId).limit(5),
    supabase.from('inventory_item_lab_ids').select('id, lab_id').ilike('lab_id', labId).limit(5),
  ]);
  if (byLabId.error || byLotCode.error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check the Lab ID.', 500);
  }
  if (byMasterMix.error && !byMasterMix.error.message?.includes('inventory_master_mix_lots')) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check the Lab ID.', 500);
  }
  if (byItem.error && !byItem.error.message?.includes('inventory_item_lab_ids')) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check the Lab ID.', 500);
  }
  const key = labId.toLowerCase();
  const labMatch = ((byLabId.data ?? []) as Array<{ lab_id: string | null }>).some(
    (row) => (row.lab_id ?? '').trim().toLowerCase() === key,
  );
  const codeMatch = ((byLotCode.data ?? []) as Array<{ lot_code: string | null }>).some(
    (row) => (row.lot_code ?? '').trim().toLowerCase() === key,
  );
  const masterMixMatch = ((byMasterMix.data ?? []) as Array<{ lab_id: string | null }>).some(
    (row) => (row.lab_id ?? '').trim().toLowerCase() === key,
  );
  const itemMatch = ((byItem.data ?? []) as Array<{ lab_id: string | null }>).some(
    (row) => (row.lab_id ?? '').trim().toLowerCase() === key,
  );
  return labMatch || codeMatch || masterMixMatch || itemMatch;
}

export function displayLabId(
  labId: string | null | undefined,
  lotCode: string | null | undefined,
): string {
  const primary = (labId ?? '').trim();
  if (primary) return primary;
  return (lotCode ?? '').trim();
}

export async function allocateLabIds(supabase: HrDataClient, count: number): Promise<string[]> {
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Lab ID count must be between 1 and 100.',
      400,
    );
  }
  const assigned: string[] = [];
  for (let attempt = 0; attempt < 20 && assigned.length < count; attempt += 1) {
    const needed = count - assigned.length;
    const { data, error } = await supabase.rpc('inventory_allocate_lab_ids', { p_count: needed });
    if (error || !Array.isArray(data) || data.length !== needed) {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        error?.message?.includes('inventory_allocate_lab_ids')
          ? 'Apply migration 133_inventory_lab_id_pcr_vials.sql before receiving stock.'
          : error?.message || 'Failed to assign Lab IDs.',
        503,
      );
    }
    for (const raw of data) {
      const labId = String(raw);
      if (assigned.includes(labId)) continue;
      if (await labIdTaken(supabase, labId)) continue;
      assigned.push(labId);
    }
  }
  if (assigned.length !== count) {
    throw new AppError(API_ERROR_CODES.CONFLICT, 'Could not assign a free Lab ID. Try again.', 409);
  }
  return assigned;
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
