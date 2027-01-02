import { randomBytes } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { todayInIst } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canManageLots, type RequestMeta } from './access';
import { createInventoryCentralQrsService } from './central-qrs-service';
import { convertLabQty } from './lab-units';
import { ensureItemLabId } from './item-lots';
import { MISSING_MANUFACTURER_LOT, nextLotSeq } from './lot-identity';
import type {
  InventoryDistilledWaterBatch,
  InventoryDistilledWaterBottle,
  InventoryDistilledWaterOverview,
  InventoryDistilledWaterStock,
  InventoryDistilledWaterSubmitResult,
  InventoryEmployeeOption,
  InventoryPublicDistilledWaterCard,
} from './types';

const MIGRATION_MESSAGE =
  'Apply migration 142_inventory_distilled_water_qr.sql before recording distilled water.';

const LAB_CODE_MAX = 64;
const AMOUNT_ML_MAX = 100_000;
const TDS_MAX = 100_000;

export type DistilledWaterAmountUnit = 'mL' | 'L';

export type DistilledWaterSubmitInput = {
  employeeId: string;
  labCode: string;
  amount: number;
  unit: string;
  ph: number;
  tds: number;
  preparedAt: string;
};

type BatchRow = {
  id: string;
  lab_code: string;
  amount_entered: number | string;
  amount_unit: DistilledWaterAmountUnit;
  amount_ml: number | string;
  ph: number | string;
  tds: number | string;
  prepared_at: string;
  created_at: string;
  lot_id: string;
  employee_id: string;
  employees?:
    | { full_name: string; employee_code: string }
    | { full_name: string; employee_code: string }[]
    | null;
  inventory_lots?:
    | { lab_id: string | null; remaining_qty: number | string; unit: string; status: string }
    | { lab_id: string | null; remaining_qty: number | string; unit: string; status: string }[]
    | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function asNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42P01') return true;
  const message = error.message ?? '';
  return message.includes('inventory_distilled_water_batches') && message.includes('does not exist');
}

function newQrToken(): string {
  return randomBytes(24).toString('base64url');
}

export function normalizeLabCode(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function parseDistilledWaterUnit(value: string): DistilledWaterAmountUnit {
  const unit = value.trim().toLowerCase();
  if (unit === 'ml') return 'mL';
  if (unit === 'l') return 'L';
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose mL or L.', 400);
}

export function amountToMl(amount: number, unit: DistilledWaterAmountUnit): number {
  const ml = unit === 'L' ? amount * 1000 : amount;
  return Math.round(ml * 10000) / 10000;
}

export function parsePreparedAt(value: string, now = new Date()): string {
  const raw = value.trim();
  if (!raw) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Enter the preparation date and time.', 400);
  }
  const withZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(raw)
    ? raw
    : raw.length === 16
      ? `${raw}:00+05:30`
      : `${raw}+05:30`;
  const date = new Date(withZone);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Preparation date and time is not valid.', 400);
  }
  if (date.getTime() > now.getTime() + 60 * 60 * 1000) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Preparation time cannot be more than one hour ahead.',
      400,
    );
  }
  return date.toISOString();
}

function requirePositive(value: number, label: string, max: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} must be greater than zero.`, 400);
  }
  if (value > max) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is too large.`, 400);
  }
  return Math.round(value * 10000) / 10000;
}

function requirePh(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 14) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'pH must be between 0 and 14.', 400);
  }
  return Math.round(value * 1000) / 1000;
}

function requireTds(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'TDS must be zero or greater.', 400);
  }
  if (value > TDS_MAX) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'TDS is too large.', 400);
  }
  return Math.round(value * 1000) / 1000;
}

function mapBatch(row: BatchRow): InventoryDistilledWaterBatch {
  const employee = one(row.employees);
  const lot = one(row.inventory_lots);
  return {
    id: row.id,
    labCode: row.lab_code,
    amountEntered: asNumber(row.amount_entered),
    amountUnit: row.amount_unit,
    amountMl: asNumber(row.amount_ml),
    ph: asNumber(row.ph),
    tds: asNumber(row.tds),
    preparedAt: row.prepared_at,
    createdAt: row.created_at,
    lotId: row.lot_id,
    lotLabId: (lot?.lab_id ?? row.lab_code).trim(),
    remainingQty: asNumber(lot?.remaining_qty),
    unit: lot?.unit ?? 'mL',
    lotStatus: lot?.status ?? '',
    employeeId: row.employee_id,
    employeeName: employee?.full_name ?? '',
    employeeCode: employee?.employee_code ?? '',
  };
}

async function loadActiveEmployees(supabase: HrDataClient): Promise<InventoryEmployeeOption[]> {
  const { data, error } = await supabase
    .from('employees')
    .select('id, employee_code, full_name, email')
    .eq('status', 'active')
    .is('deleted_at', null)
    .order('full_name');
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load employee list.', 500);
  }
  return ((data ?? []) as Array<{
    id: string;
    employee_code: string;
    full_name: string;
    email: string;
  }>).map((row) => ({
    id: row.id,
    employeeCode: row.employee_code,
    fullName: row.full_name,
    email: row.email,
  }));
}

async function requireDistilledWaterQr(supabase: HrDataClient, token: string) {
  const central = await createInventoryCentralQrsService(supabase).getByToken(token);
  if (!central) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Unknown usage area.', 404);
  }
  if (central.status !== 'active' || central.kind !== 'distilled_water') {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Scan the Distilled water QR to record autoclaved water.',
      400,
    );
  }
  return central;
}

async function requireActiveEmployee(supabase: HrDataClient, employeeId: string) {
  const id = employeeId.trim();
  if (!id) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an employee.', 400);
  }
  const { data, error } = await supabase
    .from('employees')
    .select('id, full_name, status, deleted_at')
    .eq('id', id)
    .maybeSingle();
  if (error || !data || data.deleted_at || data.status !== 'active') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active employee.', 400);
  }
  return data as { id: string; full_name: string };
}

async function loadDistilledWaterCatalog(supabase: HrDataClient) {
  const { data, error } = await supabase
    .from('inventory_catalog_items')
    .select('id, name, unit, status')
    .eq('status', 'active');
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the Distilled water catalog item.', 500);
  }
  const matches = ((data ?? []) as Array<{ id: string; name: string; unit: string; status: string }>).filter(
    (row) => row.name.trim().toLowerCase() === 'distilled water',
  );
  const catalog =
    matches.find((row) => convertLabQty(1, 'ml', row.unit) != null && row.unit.trim().toLowerCase() === 'ml') ??
    matches.find((row) => convertLabQty(1, 'ml', row.unit) != null) ??
    null;
  if (!catalog) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Distilled water is not in the catalog with a volume unit. Add it before recording a batch.',
      400,
    );
  }
  return catalog;
}

async function loadDistilledWaterLocation(supabase: HrDataClient, catalogItemId: string): Promise<string> {
  const { data: lotRows, error: lotError } = await supabase
    .from('inventory_lots')
    .select('location_id')
    .eq('catalog_item_id', catalogItemId)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1);
  if (lotError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the Distilled water location.', 500);
  }
  const existing = ((lotRows ?? []) as Array<{ location_id: string | null }>)[0]?.location_id?.trim();
  if (existing) return existing;

  const { data: locations, error: locationError } = await supabase
    .from('inventory_locations')
    .select('id, name, code, location_type, status')
    .eq('status', 'active');
  if (locationError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load storage locations.', 500);
  }
  const rows = (locations ?? []) as Array<{
    id: string;
    name: string;
    code: string;
    location_type: string;
  }>;
  const reagent = rows.find((row) => {
    const key = `${row.name} ${row.code} ${row.location_type}`.toLowerCase();
    return key.includes('reagent');
  });
  if (!reagent) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'No reagent storage location is available for distilled water.',
      400,
    );
  }
  return reagent.id;
}

async function releaseFailedLot(supabase: HrDataClient, lotId: string, labCode: string): Promise<void> {
  const freed = `${labCode}-void-${lotId.slice(0, 8)}`.slice(0, 80);
  await supabase
    .from('inventory_lots')
    .update({
      status: 'void',
      remaining_qty: 0,
      lab_id: freed,
      lot_code: freed,
    })
    .eq('id', lotId);
}

export function isDistilledWaterName(name: string): boolean {
  return name.trim().toLowerCase() === 'distilled water';
}

export async function loadDistilledWaterStock(
  supabase: HrDataClient,
): Promise<InventoryDistilledWaterStock> {
  const catalog = await loadDistilledWaterCatalog(supabase);
  const { data: qrRows, error: qrError } = await supabase
    .from('inventory_central_qrs')
    .select('id')
    .eq('kind', 'inside_lab')
    .eq('status', 'active')
    .maybeSingle();
  if (qrError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load Inside lab.', 500);
  }
  const insideLabId = (qrRows as { id: string } | null)?.id ?? '';
  const { data: batchRows, error: batchError } = await supabase
    .from('inventory_distilled_water_batches')
    .select('lot_id');
  if (batchError) {
    if (isMissingTable(batchError)) {
      throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, MIGRATION_MESSAGE, 503);
    }
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load distilled water batches.', 500);
  }
  const qrLotIds = new Set(((batchRows ?? []) as Array<{ lot_id: string }>).map((row) => row.lot_id));

  let lotQuery = supabase
    .from('inventory_lots')
    .select('id, lab_id, lot_code, received_qty, remaining_qty, unit, status, central_qr_id')
    .eq('catalog_item_id', catalog.id)
    .neq('status', 'void')
    .order('created_at', { ascending: true });
  if (insideLabId) lotQuery = lotQuery.eq('central_qr_id', insideLabId);
  const { data: lotRows, error: lotError } = await lotQuery;
  if (lotError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load distilled water bottles.', 500);
  }

  const bottles: InventoryDistilledWaterBottle[] = [];
  let totalRemainingMl = 0;
  for (const row of (lotRows ?? []) as Array<{
    id: string;
    lab_id: string | null;
    lot_code: string;
    received_qty: number | string;
    remaining_qty: number | string;
    unit: string;
    status: string;
  }>) {
    const remainingMl = convertLabQty(asNumber(row.remaining_qty), row.unit, 'ml');
    const receivedMl = convertLabQty(asNumber(row.received_qty), row.unit, 'ml');
    if (remainingMl == null || receivedMl == null) continue;
    const bottle: InventoryDistilledWaterBottle = {
      lotId: row.id,
      labId: (row.lab_id ?? '').trim() || row.lot_code,
      remainingMl: Math.round(remainingMl * 10000) / 10000,
      receivedMl: Math.round(receivedMl * 10000) / 10000,
      unit: 'mL',
      status: row.status,
      source: qrLotIds.has(row.id) ? 'qr' : 'stock',
    };
    bottles.push(bottle);
    if (row.status === 'active' && bottle.remainingMl > 0) {
      totalRemainingMl = Math.round((totalRemainingMl + bottle.remainingMl) * 10000) / 10000;
    }
  }

  return {
    catalogItemId: catalog.id,
    totalRemainingMl,
    bottles,
  };
}

export async function getDistilledWaterPublicStock(
  supabase: HrDataClient,
  token: string,
): Promise<InventoryDistilledWaterStock> {
  const central = await createInventoryCentralQrsService(supabase).getByToken(token);
  if (!central || central.status !== 'active' || central.kind !== 'inside_lab') {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Distilled water bottles are listed on the Inside lab QR.',
      400,
    );
  }
  const stock = await loadDistilledWaterStock(supabase);
  return {
    ...stock,
    bottles: stock.bottles.filter((bottle) => bottle.status === 'active' && bottle.remainingMl > 0),
  };
}

export async function getDistilledWaterPublicCard(
  supabase: HrDataClient,
  token: string,
): Promise<InventoryPublicDistilledWaterCard> {
  const central = await requireDistilledWaterQr(supabase, token);
  return {
    kind: 'distilled_water',
    centralKind: 'distilled_water',
    name: central.name,
    message:
      'Record the autoclaved distilled water. Submit adds the amount to Inside lab stock only after the batch is saved.',
    preparedAtDefault: new Date().toISOString(),
    employees: await loadActiveEmployees(supabase),
  };
}

export function createInventoryDistilledWaterService(supabase: HrDataClient) {
  return {
    async list(actor: RequestUser): Promise<InventoryDistilledWaterOverview> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view distilled water records.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_distilled_water_batches')
        .select(
          'id, lab_code, amount_entered, amount_unit, amount_ml, ph, tds, prepared_at, created_at, lot_id, employee_id, employees(full_name, employee_code), inventory_lots(lab_id, remaining_qty, unit, status)',
        )
        .order('prepared_at', { ascending: false });
      if (error) {
        if (isMissingTable(error)) {
          throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, MIGRATION_MESSAGE, 503);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load distilled water records.', 500);
      }
      const stock = await loadDistilledWaterStock(supabase);
      return {
        ...stock,
        records: ((data ?? []) as BatchRow[]).map(mapBatch),
      };
    },

    async submit(
      token: string,
      input: DistilledWaterSubmitInput,
      meta: RequestMeta = {},
    ): Promise<InventoryDistilledWaterSubmitResult> {
      const central = await requireDistilledWaterQr(supabase, token);
      const employee = await requireActiveEmployee(supabase, input.employeeId);
      const labCode = normalizeLabCode(input.labCode);
      if (!labCode) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Enter the lab code.', 400);
      }
      if (labCode.length > LAB_CODE_MAX) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          `Lab code must be at most ${LAB_CODE_MAX} characters.`,
          400,
        );
      }

      const unit = parseDistilledWaterUnit(input.unit);
      const amountEntered = requirePositive(Number(input.amount), 'Amount', unit === 'L' ? 100 : AMOUNT_ML_MAX);
      const amountMl = amountToMl(amountEntered, unit);
      if (amountMl > AMOUNT_ML_MAX) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Amount is too large.', 400);
      }
      const ph = requirePh(Number(input.ph));
      const tds = requireTds(Number(input.tds));
      const preparedAt = parsePreparedAt(input.preparedAt);

      const labCodePattern = labCode.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      const { data: existingCode, error: codeError } = await supabase
        .from('inventory_lots')
        .select('id')
        .ilike('lab_id', labCodePattern)
        .limit(1);
      if (codeError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check the lab code.', 500);
      }
      if ((existingCode ?? []).length > 0) {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This lab code is already used.', 409);
      }

      const { data: existingBatch, error: batchLookupError } = await supabase
        .from('inventory_distilled_water_batches')
        .select('id')
        .ilike('lab_code', labCodePattern)
        .limit(1);
      if (batchLookupError) {
        if (isMissingTable(batchLookupError)) {
          throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, MIGRATION_MESSAGE, 503);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check the lab code.', 500);
      }
      if ((existingBatch ?? []).length > 0) {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This lab code is already recorded.', 409);
      }

      const catalog = await loadDistilledWaterCatalog(supabase);
      const locationId = await loadDistilledWaterLocation(supabase, catalog.id);
      const lotQty = convertLabQty(amountMl, 'ml', catalog.unit);
      if (lotQty == null || lotQty <= 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Distilled water catalog unit cannot store this amount.',
          400,
        );
      }

      const insideLab = await createInventoryCentralQrsService(supabase).getByKind('inside_lab');
      if (insideLab.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Inside lab is inactive.', 400);
      }

      const lotSeq = await nextLotSeq(supabase, catalog.id, MISSING_MANUFACTURER_LOT);
      const purchaseDate = todayInIst(new Date(preparedAt));
      const notes = `Distilled water · lab code ${labCode} · pH ${ph} · TDS ${tds}`;

      const { data: insertedLot, error: lotError } = await supabase
        .from('inventory_lots')
        .insert({
          lot_code: labCode,
          lab_id: labCode,
          manufacturer_lot: MISSING_MANUFACTURER_LOT,
          lot_seq: lotSeq,
          qr_token: newQrToken(),
          catalog_item_id: catalog.id,
          location_id: locationId,
          central_qr_id: insideLab.id,
          supplier_name: 'Distilled water',
          supplier_type: 'internal',
          purchase_date: purchaseDate,
          received_qty: lotQty,
          remaining_qty: lotQty,
          unit: catalog.unit,
          total_cost: 0,
          component_cost_total: 0,
          origin: 'prep',
          counts_toward_purchase_expense: false,
          expiry_date: null,
          qty_chips: [],
          notes,
          received_by: employee.id,
          status: 'active',
        })
        .select('id')
        .single();
      if (lotError || !insertedLot) {
        if (lotError?.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'This lab code is already used.', 409);
        }
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          lotError?.message ?? 'Distilled water was not recorded.',
          500,
        );
      }

      const lotId = (insertedLot as { id: string }).id;
      const { error: movementError } = await supabase.from('inventory_movements').insert({
        lot_id: lotId,
        movement_type: 'receive',
        qty: lotQty,
        qty_before: 0,
        qty_after: lotQty,
        unit: catalog.unit,
        employee_id: employee.id,
        notes: 'Distilled water recorded from QR',
        created_by: employee.id,
      });
      if (movementError) {
        await releaseFailedLot(supabase, lotId, labCode);
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Distilled water was not recorded.', 500);
      }
      await ensureItemLabId(supabase, catalog.id);

      const { data: batch, error: batchError } = await supabase
        .from('inventory_distilled_water_batches')
        .insert({
          central_qr_id: central.id,
          employee_id: employee.id,
          lot_id: lotId,
          lab_code: labCode,
          amount_entered: amountEntered,
          amount_unit: unit,
          amount_ml: amountMl,
          ph,
          tds,
          prepared_at: preparedAt,
        })
        .select('id')
        .single();
      if (batchError || !batch) {
        await releaseFailedLot(supabase, lotId, labCode);
        if (isMissingTable(batchError)) {
          throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, MIGRATION_MESSAGE, 503);
        }
        if (batchError?.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'This lab code is already recorded.', 409);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Distilled water was not recorded.', 500);
      }

      try {
        await writeAuditLog(supabase, {
          actorId: employee.id,
          action: 'inventory_distilled_water.submit',
          entityType: 'inventory_distilled_water_batch',
          entityId: (batch as { id: string }).id,
          newValues: {
            labCode,
            amountMl,
            ph,
            tds,
            preparedAt,
            lotId,
          },
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
        });
      } catch {
        // The batch and stock are already saved. A missing audit row must not undo that.
      }

      return {
        id: (batch as { id: string }).id,
        labCode,
        amountMl,
        unit: 'mL',
        ph,
        tds,
        preparedAt,
        employeeName: employee.full_name,
        lotId,
      };
    },
  };
}
