import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { canManageLots } from './access';
import { convertLabQty, normalizeManualUnit } from './lab-units';
import {
  allocateLabIds,
  displayLabId,
  displayManufacturerLot,
  storedManufacturerLot,
} from './lot-identity';
import { bottleIsActive, volumeIsRecorded } from './volume-recorded';
import type {
  InventoryItemLotBatch,
  InventoryItemLotBatchDetail,
  InventoryItemLotBottle,
  InventoryItemLotDetail,
  InventoryItemLotSummary,
} from './types';

type CatalogEmbed = {
  id: string;
  name: string;
  brand_name: string | null;
  catalog_number: string | null;
  cas_number: string | null;
  unit: string | null;
  category_id: string;
  inventory_categories?:
    | { id: string; code: string; name: string }
    | { id: string; code: string; name: string }[]
    | null;
};

type ItemLotRow = {
  id: string;
  lab_id: string | null;
  lot_code: string;
  manufacturer_lot: string | null;
  lot_seq: number | null;
  catalog_item_id: string;
  remaining_qty: number | string;
  received_qty: number | string;
  unit: string;
  status: string;
  expiry_date: string | null;
  location_id: string;
  master_mix_lot_id?: string | null;
  internal_code?: string | null;
  notes?: string | null;
  volume_recorded?: boolean | null;
  inventory_catalog_items?: CatalogEmbed | CatalogEmbed[] | null;
  inventory_locations?: { name: string } | { name: string }[] | null;
};

const ITEM_LOT_SELECT =
  'id, lab_id, lot_code, manufacturer_lot, lot_seq, catalog_item_id, remaining_qty, received_qty, unit, status, expiry_date, location_id, master_mix_lot_id, internal_code, notes, volume_recorded, inventory_catalog_items(id, name, brand_name, catalog_number, cas_number, unit, category_id, inventory_categories(id, code, name)), inventory_locations(name)';

const ITEM_LOT_SELECT_WITHOUT_VOLUME =
  'id, lab_id, lot_code, manufacturer_lot, lot_seq, catalog_item_id, remaining_qty, received_qty, unit, status, expiry_date, location_id, master_mix_lot_id, internal_code, notes, inventory_catalog_items(id, name, brand_name, catalog_number, cas_number, unit, category_id, inventory_categories(id, code, name)), inventory_locations(name)';

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function asNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function migrationMissing(message: string | undefined): boolean {
  return Boolean(message?.includes('inventory_item_lab_ids'));
}

function migrationError(message: string | undefined): AppError {
  return new AppError(
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    migrationMissing(message)
      ? 'Apply migration 153_inventory_item_lab_ids.sql before using item lots.'
      : message || 'Failed to load item lots.',
    migrationMissing(message) ? 503 : 500,
  );
}

function requireLotsAccess(actor: RequestUser): void {
  if (!canManageLots(actor)) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view lots.', 403);
  }
}

function lotKey(manufacturerLot: string | null | undefined): string {
  return displayManufacturerLot(manufacturerLot).toLowerCase();
}

function volumeLabel(totals: Map<string, { remaining: number; received: number }>): string {
  return [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([unit, qty]) => `${qty.remaining} / ${qty.received} ${unit}`)
    .join(', ');
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function addVolume(
  totals: Map<string, { remaining: number; received: number }>,
  unit: string,
  remaining: number,
  received: number,
): void {
  const current = totals.get(unit) ?? { remaining: 0, received: 0 };
  current.remaining = roundQty(current.remaining + remaining);
  current.received = roundQty(current.received + received);
  totals.set(unit, current);
}

export type ItemLotVolumePart = {
  unit: string;
  remainingQty: number;
  receivedQty: number;
};

/** Sum bottle quantities, converting compatible units into the catalog unit. */
export function combineLotVolumes(
  parts: ItemLotVolumePart[],
  catalogUnit: string,
): {
  volumeLabel: string;
  unit: string;
  remainingQty: number;
  receivedQty: number;
} {
  const totals = new Map<string, { remaining: number; received: number }>();
  const targetUnit = normalizeManualUnit(catalogUnit);
  for (const part of parts) {
    const remainingInTarget = targetUnit
      ? convertLabQty(part.remainingQty, part.unit, targetUnit)
      : null;
    const receivedInTarget = targetUnit
      ? convertLabQty(part.receivedQty, part.unit, targetUnit)
      : null;
    if (remainingInTarget != null && receivedInTarget != null) {
      addVolume(totals, targetUnit, remainingInTarget, receivedInTarget);
      continue;
    }
    addVolume(
      totals,
      normalizeManualUnit(part.unit) || part.unit,
      part.remainingQty,
      part.receivedQty,
    );
  }
  const units = [...totals.keys()];
  return {
    volumeLabel: volumeLabel(totals),
    unit: units.length === 1 ? units[0]! : '',
    remainingQty: units.length === 1 ? totals.get(units[0]!)!.remaining : 0,
    receivedQty: units.length === 1 ? totals.get(units[0]!)!.received : 0,
  };
}

function catalogUnitOf(rows: ItemLotRow[]): string {
  return one(rows[0]?.inventory_catalog_items)?.unit?.trim() ?? '';
}

function volumeParts(rows: ItemLotRow[]): ItemLotVolumePart[] {
  return rows
    .filter((row) => volumeIsRecorded(row.volume_recorded))
    .map((row) => ({
      unit: row.unit,
      remainingQty: asNumber(row.remaining_qty),
      receivedQty: asNumber(row.received_qty),
    }));
}

function volumeSummary(rows: ItemLotRow[]): {
  volumeLabel: string;
  unit: string;
  remainingQty: number;
  receivedQty: number;
} {
  const recorded = rows.filter((row) => volumeIsRecorded(row.volume_recorded));
  const unrecorded = rows.length - recorded.length;
  if (recorded.length === 0) {
    return {
      volumeLabel: unrecorded > 0 ? 'Volume not recorded' : '',
      unit: rows[0]?.unit ?? '',
      remainingQty: 0,
      receivedQty: 0,
    };
  }
  const volume = combineLotVolumes(volumeParts(rows), catalogUnitOf(rows));
  if (unrecorded === 0) return volume;
  return {
    ...volume,
    volumeLabel: `${volume.volumeLabel}; ${unrecorded} volume not recorded`,
  };
}

function sampleIdOf(row: ItemLotRow): string {
  return (row.internal_code ?? '').trim();
}

/** Assign the catalog item Lab ID, creating it on first stock for that item. */
export async function ensureItemLabId(
  supabase: HrDataClient,
  catalogItemId: string,
): Promise<string | null> {
  const existing = await supabase
    .from('inventory_item_lab_ids')
    .select('lab_id')
    .eq('catalog_item_id', catalogItemId)
    .maybeSingle();
  if (existing.error) {
    if (migrationMissing(existing.error.message)) return null;
    throw migrationError(existing.error.message);
  }
  const current = (existing.data as { lab_id: string } | null)?.lab_id?.trim();
  if (current) return current;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const [labId] = await allocateLabIds(supabase, 1);
    const inserted = await supabase
      .from('inventory_item_lab_ids')
      .insert({ catalog_item_id: catalogItemId, lab_id: labId })
      .select('lab_id')
      .maybeSingle();
    if (!inserted.error) {
      return (inserted.data as { lab_id: string } | null)?.lab_id ?? labId ?? null;
    }
    if (migrationMissing(inserted.error.message)) return null;
    if (inserted.error.code !== '23505') throw migrationError(inserted.error.message);
    const raced = await supabase
      .from('inventory_item_lab_ids')
      .select('lab_id')
      .eq('catalog_item_id', catalogItemId)
      .maybeSingle();
    const racedLabId = (raced.data as { lab_id: string } | null)?.lab_id?.trim();
    if (racedLabId) return racedLabId;
  }
  throw new AppError(API_ERROR_CODES.CONFLICT, 'Could not assign an item Lab ID. Try again.', 409);
}

async function loadItemLabIds(supabase: HrDataClient): Promise<Map<string, string>> {
  const { data, error } = await supabase.from('inventory_item_lab_ids').select('catalog_item_id, lab_id');
  if (error) throw migrationError(error.message);
  return new Map(
    ((data ?? []) as Array<{ catalog_item_id: string; lab_id: string }>).map((row) => [
      row.catalog_item_id,
      row.lab_id,
    ]),
  );
}

async function loadStockRows(
  supabase: HrDataClient,
  catalogItemId?: string,
): Promise<ItemLotRow[]> {
  const load = (select: string) => {
    let query = supabase.from('inventory_lots').select(select).neq('status', 'void');
    if (catalogItemId) query = query.eq('catalog_item_id', catalogItemId);
    return query.order('created_at', { ascending: false });
  };
  let { data, error } = await load(ITEM_LOT_SELECT);
  if (error?.message?.includes('volume_recorded')) {
    ({ data, error } = await load(ITEM_LOT_SELECT_WITHOUT_VOLUME));
  }
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load lots.', 500);
  }
  return (data ?? []) as ItemLotRow[];
}

function bottleFromRow(row: ItemLotRow): InventoryItemLotBottle {
  const location = one(row.inventory_locations);
  return {
    id: row.id,
    labId: displayLabId(row.lab_id, row.lot_code),
    lotSeq: Number(row.lot_seq) || 0,
    remainingQty: asNumber(row.remaining_qty),
    receivedQty: asNumber(row.received_qty),
    unit: row.unit,
    status: row.status,
    expiryDate: row.expiry_date,
    locationName: location?.name ?? '',
    masterMixLotId: row.master_mix_lot_id ?? null,
    sampleId: sampleIdOf(row),
    notes: (row.notes ?? '').trim(),
    volumeRecorded: volumeIsRecorded(row.volume_recorded),
  };
}

function summarizeItem(
  catalogItemId: string,
  labId: string,
  rows: ItemLotRow[],
): InventoryItemLotSummary {
  const first = rows[0]!;
  const catalog = one(first.inventory_catalog_items);
  const category = one(catalog?.inventory_categories ?? null);
  const volume = volumeSummary(rows);
  const locations = new Map<string, string>();
  const manufacturerLots = new Set<string>();
  const bottleLabIds: string[] = [];
  const sampleIds: string[] = [];
  let activeBottleCount = 0;

  for (const row of rows) {
    const location = one(row.inventory_locations);
    if (row.location_id) locations.set(row.location_id, location?.name ?? '');
    manufacturerLots.add(displayManufacturerLot(row.manufacturer_lot));
    bottleLabIds.push(displayLabId(row.lab_id, row.lot_code));
    const sampleId = sampleIdOf(row);
    if (sampleId) sampleIds.push(sampleId);
    if (bottleIsActive(row.status, asNumber(row.remaining_qty), row.volume_recorded)) {
      activeBottleCount += 1;
    }
  }

  const locationList = [...locations.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return {
    catalogItemId,
    labId,
    catalogItemName: catalog?.name ?? '',
    brandName: catalog?.brand_name?.trim() ?? '',
    catalogNumber: catalog?.catalog_number?.trim() ?? '',
    casNumber: catalog?.cas_number?.trim() ?? '',
    categoryId: category?.id ?? catalog?.category_id ?? '',
    categoryName: category?.name ?? '',
    bottleCount: rows.length,
    activeBottleCount,
    lotCount: manufacturerLots.size,
    volumeLabel: volume.volumeLabel,
    unit: volume.unit,
    remainingQty: volume.remainingQty,
    receivedQty: volume.receivedQty,
    locations: locationList,
    locationName: locationList.length === 1 ? locationList[0]!.name || '—' : 'Multiple locations',
    status: activeBottleCount > 0 ? 'active' : 'depleted',
    bottleLabIds,
    sampleIds,
    manufacturerLots: [...manufacturerLots].sort((left, right) => left.localeCompare(right)),
  };
}

function summarizeBatch(rows: ItemLotRow[]): InventoryItemLotBatch {
  const volume = volumeSummary(rows);
  let activeBottleCount = 0;
  for (const row of rows) {
    if (bottleIsActive(row.status, asNumber(row.remaining_qty), row.volume_recorded)) {
      activeBottleCount += 1;
    }
  }
  return {
    manufacturerLot: displayManufacturerLot(rows[0]?.manufacturer_lot),
    bottleCount: rows.length,
    activeBottleCount,
    volumeLabel: volume.volumeLabel,
    unit: volume.unit,
    remainingQty: volume.remainingQty,
    receivedQty: volume.receivedQty,
    status: activeBottleCount > 0 ? 'active' : 'depleted',
    masterMixLotId: rows.find((row) => row.master_mix_lot_id)?.master_mix_lot_id ?? null,
  };
}

export function createInventoryItemLotsService(supabase: HrDataClient) {
  return {
    async listItems(actor: RequestUser): Promise<InventoryItemLotSummary[]> {
      requireLotsAccess(actor);
      const rows = await loadStockRows(supabase);
      const labIds = await loadItemLabIds(supabase);
      const byItem = new Map<string, ItemLotRow[]>();
      for (const row of rows) {
        const current = byItem.get(row.catalog_item_id) ?? [];
        current.push(row);
        byItem.set(row.catalog_item_id, current);
      }
      const summaries: InventoryItemLotSummary[] = [];
      for (const [catalogItemId, itemRows] of byItem) {
        let labId = labIds.get(catalogItemId) ?? '';
        if (!labId) {
          labId = (await ensureItemLabId(supabase, catalogItemId)) ?? '';
        }
        if (!labId) {
          throw new AppError(
            API_ERROR_CODES.SERVICE_UNAVAILABLE,
            'Apply migration 153_inventory_item_lab_ids.sql before using item lots.',
            503,
          );
        }
        summaries.push(summarizeItem(catalogItemId, labId, itemRows));
      }
      return summaries.sort(
        (left, right) =>
          left.catalogItemName.localeCompare(right.catalogItemName) ||
          left.labId.localeCompare(right.labId),
      );
    },

    async getItem(actor: RequestUser, catalogItemId: string): Promise<InventoryItemLotDetail> {
      requireLotsAccess(actor);
      const rows = await loadStockRows(supabase, catalogItemId);
      if (rows.length === 0) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Item stock not found.', 404);
      }
      const labId = await ensureItemLabId(supabase, catalogItemId);
      if (!labId) {
        throw new AppError(
          API_ERROR_CODES.SERVICE_UNAVAILABLE,
          'Apply migration 153_inventory_item_lab_ids.sql before using item lots.',
          503,
        );
      }
      const byLot = new Map<string, ItemLotRow[]>();
      for (const row of rows) {
        const key = lotKey(row.manufacturer_lot);
        const current = byLot.get(key) ?? [];
        current.push(row);
        byLot.set(key, current);
      }
      const batches = [...byLot.values()]
        .map((lotRows) => summarizeBatch(lotRows))
        .sort((left, right) => left.manufacturerLot.localeCompare(right.manufacturerLot));
      return { ...summarizeItem(catalogItemId, labId, rows), batches };
    },

    async getBatch(
      actor: RequestUser,
      catalogItemId: string,
      manufacturerLot: string,
    ): Promise<InventoryItemLotBatchDetail> {
      requireLotsAccess(actor);
      const storedLot = storedManufacturerLot(manufacturerLot);
      const itemRows = await loadStockRows(supabase, catalogItemId);
      const rows = itemRows.filter((row) => lotKey(row.manufacturer_lot) === lotKey(storedLot));
      if (rows.length === 0) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Lot stock not found.', 404);
      }
      const labId = await ensureItemLabId(supabase, catalogItemId);
      if (!labId) {
        throw new AppError(
          API_ERROR_CODES.SERVICE_UNAVAILABLE,
          'Apply migration 153_inventory_item_lab_ids.sql before using item lots.',
          503,
        );
      }
      const item = summarizeItem(catalogItemId, labId, itemRows);
      const bottles = rows
        .map(bottleFromRow)
        .sort((left, right) => left.lotSeq - right.lotSeq || left.labId.localeCompare(right.labId));
      return {
        ...item,
        ...summarizeBatch(rows),
        itemLabId: labId,
        bottles,
      };
    },
  };
}
