import { randomBytes } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { todayInIst } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canManageLots, type RequestMeta } from './access';
import { ensureItemLabId } from './item-lots';
import {
  allocateLabIds,
  displayLabId,
  nextLotSeq,
  normalizeInternalCode,
  storedManufacturerLot,
} from './lot-identity';

export const DNA_SAMPLES_CATALOG_NAME = 'DNA samples';
export const DNA_SAMPLES_LOCATION_NAME = '-20° Freezer-1';
const REAGENTS_CATEGORY_ID = '00000000-0000-4000-8000-000000000074';

export type DnaSampleEntryInput = {
  sampleId: string;
  batch: string;
  concentration?: string | null;
  a260a280?: string | null;
  a260a230?: string | null;
  volumeUl?: string | null;
  locationId?: string | null;
};

export type DnaSampleRecord = {
  id: string;
  labId: string;
  catalogItemId: string;
  sampleId: string;
  batch: string;
  lotSeq: number;
  locationId: string;
  locationName: string;
  volumeRecorded: boolean;
  remainingQty: number;
  unit: string;
  notes: string;
  createdAt: string;
};

export type DnaSampleLookups = {
  catalogItemId: string | null;
  defaultLocationId: string | null;
  locations: Array<{ id: string; name: string }>;
};

function requireLotsAccess(actor: RequestUser): void {
  if (!canManageLots(actor)) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot enter DNA samples.', 403);
  }
}

function optionalNumber(value: string | null | undefined, label: string): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} must be a number.`, 400);
  }
  return text;
}

export function parseDnaSampleEntry(input: DnaSampleEntryInput): {
  sampleId: string;
  batch: string;
  concentration: string;
  a260a280: string;
  a260a230: string;
  volumeUl: number | null;
  locationId: string;
} {
  const sampleId = normalizeInternalCode(input.sampleId);
  if (!sampleId) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Sample ID is required.', 400);
  }
  const batch = storedManufacturerLot(input.batch);
  if (!batch || batch === 'NA') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Batch is required.', 400);
  }
  const volumeText = (input.volumeUl ?? '').trim();
  let volumeUl: number | null = null;
  if (volumeText) {
    const parsed = Number(volumeText);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Volume must be a positive number, or left blank.',
        400,
      );
    }
    volumeUl = Math.round(parsed * 10000) / 10000;
  }
  return {
    sampleId,
    batch,
    concentration: optionalNumber(input.concentration, 'Concentration'),
    a260a280: optionalNumber(input.a260a280, 'A260/A280'),
    a260a230: optionalNumber(input.a260a230, 'A260/A230'),
    volumeUl,
    locationId: (input.locationId ?? '').trim(),
  };
}

export function dnaSampleNotes(input: {
  sampleId: string;
  batch: string;
  concentration: string;
  a260a280: string;
  a260a230: string;
  volumeUl: number | null;
}): string {
  const parts = [
    'DNA sample entry.',
    `Sample: ${input.sampleId}.`,
    `Batch: ${input.batch}.`,
    input.volumeUl == null ? 'Volume not recorded.' : `Volume: ${input.volumeUl} ul.`,
  ];
  parts.push(
    input.concentration ? `Concentration: ${input.concentration}.` : 'Concentration not recorded.',
  );
  if (input.a260a280) parts.push(`A260/A280: ${input.a260a280}.`);
  if (input.a260a230) parts.push(`A260/A230: ${input.a260a230}.`);
  return parts.join(' ');
}

function volumeMissing(message: string | undefined): boolean {
  return Boolean(message?.includes('volume_recorded'));
}

function ilikeExact(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function createInventoryDnaSamplesService(supabase: HrDataClient) {
  async function loadCatalogId(): Promise<string | null> {
    const { data, error } = await supabase
      .from('inventory_catalog_items')
      .select('id')
      .eq('category_id', REAGENTS_CATEGORY_ID)
      .eq('name', DNA_SAMPLES_CATALOG_NAME)
      .maybeSingle();
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the DNA samples item.', 500);
    }
    return (data as { id: string } | null)?.id ?? null;
  }

  async function ensureCatalogId(): Promise<string> {
    const existing = await loadCatalogId();
    if (existing) return existing;
    const inserted = await supabase
      .from('inventory_catalog_items')
      .insert({
        category_id: REAGENTS_CATEGORY_ID,
        name: DNA_SAMPLES_CATALOG_NAME,
        unit: 'ul',
        notes: 'Extracted DNA samples. Volume is recorded per tube when measured.',
        status: 'active',
        alert_mode: 'reorder',
      })
      .select('id')
      .single();
    if (inserted.error || !inserted.data) {
      const raced = await loadCatalogId();
      if (raced) return raced;
      throw new AppError(
        API_ERROR_CODES.INTERNAL_ERROR,
        inserted.error?.message || 'Failed to create the DNA samples item.',
        500,
      );
    }
    return (inserted.data as { id: string }).id;
  }

  async function loadDefaultLocation(): Promise<{ id: string; name: string } | null> {
    const { data, error } = await supabase
      .from('inventory_locations')
      .select('id, name, status')
      .eq('name', DNA_SAMPLES_LOCATION_NAME)
      .maybeSingle();
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load DNA sample locations.', 500);
    }
    const row = data as { id: string; name: string; status: string } | null;
    if (!row || row.status !== 'active') return null;
    return { id: row.id, name: row.name };
  }

  return {
    async lookups(actor: RequestUser): Promise<DnaSampleLookups> {
      requireLotsAccess(actor);
      const catalogItemId = await loadCatalogId();
      const defaultLocation = await loadDefaultLocation();
      const { data, error } = await supabase
        .from('inventory_locations')
        .select('id, name')
        .eq('status', 'active')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load locations.', 500);
      }
      return {
        catalogItemId,
        defaultLocationId: defaultLocation?.id ?? null,
        locations: ((data ?? []) as Array<{ id: string; name: string }>).map((row) => ({
          id: row.id,
          name: row.name,
        })),
      };
    },

    async list(actor: RequestUser): Promise<DnaSampleRecord[]> {
      requireLotsAccess(actor);
      const catalogItemId = await loadCatalogId();
      if (!catalogItemId) return [];
      const { data, error } = await supabase
        .from('inventory_lots')
        .select(
          'id, lab_id, lot_code, catalog_item_id, manufacturer_lot, internal_code, lot_seq, location_id, remaining_qty, unit, notes, created_at, volume_recorded, inventory_locations(name)',
        )
        .eq('catalog_item_id', catalogItemId)
        .neq('status', 'void')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) {
        throw new AppError(
          API_ERROR_CODES.SERVICE_UNAVAILABLE,
          volumeMissing(error.message)
            ? 'Apply migration 159_inventory_lot_volume_recorded.sql before entering DNA samples.'
            : 'Failed to load DNA samples.',
          volumeMissing(error.message) ? 503 : 500,
        );
      }
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
        const location = row.inventory_locations as { name: string } | { name: string }[] | null;
        const locationName = Array.isArray(location)
          ? (location[0]?.name ?? '')
          : (location?.name ?? '');
        return {
          id: String(row.id),
          labId: displayLabId(row.lab_id as string | null, String(row.lot_code ?? '')),
          catalogItemId: String(row.catalog_item_id),
          sampleId: String(row.internal_code ?? '').trim(),
          batch: String(row.manufacturer_lot ?? ''),
          lotSeq: Number(row.lot_seq) || 0,
          locationId: String(row.location_id),
          locationName,
          volumeRecorded: row.volume_recorded !== false,
          remainingQty: Number(row.remaining_qty) || 0,
          unit: String(row.unit ?? 'ul'),
          notes: String(row.notes ?? ''),
          createdAt: String(row.created_at ?? ''),
        };
      });
    },

    async create(
      actor: RequestUser,
      input: DnaSampleEntryInput,
      meta: RequestMeta,
    ): Promise<DnaSampleRecord> {
      requireLotsAccess(actor);
      const parsed = parseDnaSampleEntry(input);
      const catalogItemId = await ensureCatalogId();
      const labReady = await ensureItemLabId(supabase, catalogItemId);
      if (!labReady) {
        throw new AppError(
          API_ERROR_CODES.SERVICE_UNAVAILABLE,
          'Apply migration 153_inventory_item_lab_ids.sql before entering DNA samples.',
          503,
        );
      }

      let locationId = parsed.locationId;
      if (!locationId) {
        const fallback = await loadDefaultLocation();
        if (!fallback) {
          throw new AppError(
            API_ERROR_CODES.SERVICE_UNAVAILABLE,
            'Apply migration 159_inventory_lot_volume_recorded.sql before entering DNA samples.',
            503,
          );
        }
        locationId = fallback.id;
      }
      const { data: location, error: locationError } = await supabase
        .from('inventory_locations')
        .select('id, name, status')
        .eq('id', locationId)
        .maybeSingle();
      if (locationError || !location || (location as { status: string }).status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active location.', 400);
      }

      const { data: central, error: centralError } = await supabase
        .from('inventory_central_qrs')
        .select('id')
        .eq('kind', 'stock_room')
        .eq('status', 'active')
        .order('name')
        .limit(1)
        .maybeSingle();
      if (centralError || !central) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Stock room usage area was not found.', 400);
      }

      const duplicate = await supabase
        .from('inventory_lots')
        .select('id, manufacturer_lot, internal_code')
        .eq('catalog_item_id', catalogItemId)
        .ilike('internal_code', ilikeExact(parsed.sampleId))
        .neq('status', 'void');
      if (duplicate.error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check existing DNA samples.', 500);
      }
      const batchKey = parsed.batch.toLowerCase();
      const sampleKey = parsed.sampleId.toLowerCase();
      const alreadyRecorded = ((duplicate.data ?? []) as Array<{
        manufacturer_lot: string | null;
        internal_code: string | null;
      }>).some(
        (row) =>
          (row.manufacturer_lot ?? '').trim().toLowerCase() === batchKey &&
          (row.internal_code ?? '').trim().toLowerCase() === sampleKey,
      );
      if (alreadyRecorded) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'That sample ID is already recorded in this batch.',
          409,
        );
      }

      const [labId] = await allocateLabIds(supabase, 1);
      const lotSeq = await nextLotSeq(supabase, catalogItemId, parsed.batch);
      const volumeRecorded = parsed.volumeUl != null;
      const qty = parsed.volumeUl ?? 0;
      const notes = dnaSampleNotes(parsed);
      const inserted = await supabase
        .from('inventory_lots')
        .insert({
          lot_code: labId,
          lab_id: labId,
          qr_token: randomBytes(24).toString('base64url'),
          catalog_item_id: catalogItemId,
          location_id: locationId,
          central_qr_id: (central as { id: string }).id,
          supplier_name: 'Internal',
          supplier_type: 'internal',
          purchase_date: todayInIst(),
          received_qty: qty,
          remaining_qty: qty,
          volume_recorded: volumeRecorded,
          unit: 'ul',
          total_cost: 0,
          component_cost_total: 0,
          origin: 'purchase',
          counts_toward_purchase_expense: false,
          qty_chips: [],
          status: 'active',
          notes,
          manufacturer_lot: parsed.batch,
          internal_code: parsed.sampleId,
          lot_seq: lotSeq,
          storage_condition: (location as { name: string }).name === DNA_SAMPLES_LOCATION_NAME ? '-20°C' : '',
          storage_location: (location as { name: string }).name,
          received_by: actor.employeeId,
        })
        .select(
          'id, lab_id, lot_code, catalog_item_id, manufacturer_lot, internal_code, lot_seq, location_id, remaining_qty, unit, notes, created_at, volume_recorded',
        )
        .single();
      if (inserted.error || !inserted.data) {
        throw new AppError(
          API_ERROR_CODES.SERVICE_UNAVAILABLE,
          volumeMissing(inserted.error?.message)
            ? 'Apply migration 159_inventory_lot_volume_recorded.sql before entering DNA samples.'
            : inserted.error?.message || 'Failed to save the DNA sample.',
          volumeMissing(inserted.error?.message) ? 503 : 500,
        );
      }

      const row = inserted.data as Record<string, unknown>;
      if (volumeRecorded) {
        const { error: movementError } = await supabase.from('inventory_movements').insert({
          lot_id: row.id,
          movement_type: 'receive',
          qty,
          qty_before: 0,
          qty_after: qty,
          unit: 'ul',
          employee_id: actor.employeeId,
          notes: 'DNA sample entry',
          created_by: actor.employeeId,
        });
        if (movementError) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'DNA sample was saved, but the ledger entry could not be written.',
            500,
          );
        }
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_dna_sample.create',
        entityType: 'inventory_lot',
        entityId: String(row.id),
        newValues: {
          sampleId: parsed.sampleId,
          batch: parsed.batch,
          volumeUl: parsed.volumeUl,
          locationId,
        },
        ...meta,
      });

      return {
        id: String(row.id),
        labId: displayLabId(row.lab_id as string | null, String(row.lot_code ?? '')),
        catalogItemId,
        sampleId: parsed.sampleId,
        batch: parsed.batch,
        lotSeq,
        locationId,
        locationName: (location as { name: string }).name,
        volumeRecorded,
        remainingQty: qty,
        unit: 'ul',
        notes,
        createdAt: String(row.created_at ?? ''),
      };
    },
  };
}
