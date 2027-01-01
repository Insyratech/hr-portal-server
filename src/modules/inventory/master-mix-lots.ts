import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canManageLots, type RequestMeta } from './access';
import { allocateLabIds, displayManufacturerLot, storedManufacturerLot } from './lot-identity';
import type {
  InventoryEmployeeOption,
  InventoryMasterMixLot,
  InventoryMasterMixLotDetail,
  InventoryMasterMixVial,
} from './types';

export const MASTER_MIX_FRIDGE_LOCATION = '4°C Refrigerator';

type MasterMixLotRow = {
  id: string;
  catalog_item_id: string;
  manufacturer_lot: string;
  lab_id: string;
  created_at: string;
  inventory_catalog_items?:
    | {
        name: string;
        brand_name: string | null;
        catalog_number: string | null;
        unit: string;
      }
    | {
        name: string;
        brand_name: string | null;
        catalog_number: string | null;
        unit: string;
      }[]
    | null;
};

type MasterMixVialRow = {
  id: string;
  lab_id: string | null;
  lot_code: string;
  lot_seq: number | null;
  remaining_qty: number | string;
  received_qty: number | string;
  unit: string;
  status: string;
  expiry_date: string | null;
  location_id: string;
  assigned_employee_id: string | null;
  assigned_at: string | null;
  master_mix_lot_id: string | null;
  inventory_locations?: { name: string } | { name: string }[] | null;
  employees?:
    | { full_name: string; employee_code: string }
    | { full_name: string; employee_code: string }[]
    | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function asNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isMasterMixLotName(name: string): boolean {
  const value = name.trim();
  if (!value || /\bbuffer\b/i.test(value)) return false;
  return /master\s*mix/i.test(value);
}

function migrationMissing(message: string | undefined): boolean {
  return Boolean(
    message?.includes('inventory_master_mix_lots') ||
    message?.includes('master_mix_lot_id') ||
    message?.includes('assigned_employee_id'),
  );
}

function migrationError(message: string | undefined): AppError {
  return new AppError(
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    migrationMissing(message)
      ? 'Apply migration 152_inventory_master_mix_lots.sql before using master mix lots.'
      : message || 'Failed to load master mix lots.',
    migrationMissing(message) ? 503 : 500,
  );
}

async function requireFridgeLocationId(supabase: HrDataClient): Promise<string> {
  const { data, error } = await supabase
    .from('inventory_locations')
    .select('id, name')
    .eq('name', MASTER_MIX_FRIDGE_LOCATION)
    .maybeSingle();
  if (error) {
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      'Failed to load the refrigerator location.',
      500,
    );
  }
  const location = data as { id: string; name: string } | null;
  if (!location) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `Create the ${MASTER_MIX_FRIDGE_LOCATION} location before allotting a master mix vial.`,
      400,
    );
  }
  return location.id;
}

export async function ensureMasterMixLot(
  supabase: HrDataClient,
  catalogItemId: string,
  manufacturerLot: string,
): Promise<{ id: string; labId: string }> {
  const storedLot = storedManufacturerLot(manufacturerLot);
  const { data: existingRows, error: existingError } = await supabase
    .from('inventory_master_mix_lots')
    .select('id, lab_id, manufacturer_lot')
    .eq('catalog_item_id', catalogItemId);
  if (existingError) throw migrationError(existingError.message);
  const found = (
    (existingRows ?? []) as Array<{ id: string; lab_id: string; manufacturer_lot: string }>
  ).find((row) => row.manufacturer_lot.trim().toLowerCase() === storedLot.toLowerCase());
  if (found) return { id: found.id, labId: found.lab_id };

  const labIds = await allocateLabIds(supabase, 1);
  const labId = labIds[0]!;
  const { data: inserted, error: insertError } = await supabase
    .from('inventory_master_mix_lots')
    .insert({
      catalog_item_id: catalogItemId,
      manufacturer_lot: storedLot,
      lab_id: labId,
    })
    .select('id, lab_id')
    .single();
  if (insertError?.code === '23505') {
    const { data: racedRows, error: raceError } = await supabase
      .from('inventory_master_mix_lots')
      .select('id, lab_id, manufacturer_lot')
      .eq('catalog_item_id', catalogItemId);
    if (raceError) throw migrationError(raceError.message);
    const racedLot = (
      (racedRows ?? []) as Array<{ id: string; lab_id: string; manufacturer_lot: string }>
    ).find((row) => row.manufacturer_lot.trim().toLowerCase() === storedLot.toLowerCase());
    if (racedLot) return { id: racedLot.id, labId: racedLot.lab_id };
  }
  if (insertError || !inserted) throw migrationError(insertError?.message);
  const created = inserted as { id: string; lab_id: string };
  return { id: created.id, labId: created.lab_id };
}

export async function linkMasterMixVials(
  supabase: HrDataClient,
  input: {
    catalogItemId: string;
    catalogItemName: string;
    manufacturerLot: string;
    vialIds: string[];
  },
): Promise<{ id: string; labId: string } | null> {
  if (!isMasterMixLotName(input.catalogItemName) || input.vialIds.length === 0) return null;
  const masterLot = await ensureMasterMixLot(supabase, input.catalogItemId, input.manufacturerLot);
  const { error } = await supabase
    .from('inventory_lots')
    .update({ master_mix_lot_id: masterLot.id })
    .in('id', input.vialIds);
  if (error) throw migrationError(error.message);
  return masterLot;
}

export async function assignMasterMixVial(
  supabase: HrDataClient,
  input: {
    vialId: string;
    employeeId: string;
    actorId: string;
    notes: string;
  },
): Promise<void> {
  const fridgeId = await requireFridgeLocationId(supabase);
  const { data, error } = await supabase
    .from('inventory_lots')
    .select('id, remaining_qty, unit, status, assigned_employee_id, master_mix_lot_id')
    .eq('id', input.vialId)
    .maybeSingle();
  if (error) throw migrationError(error.message);
  const vial = data as {
    id: string;
    remaining_qty: number | string;
    unit: string;
    status: string;
    assigned_employee_id: string | null;
    master_mix_lot_id: string | null;
  } | null;
  if (!vial?.master_mix_lot_id) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select a master mix vial.', 400);
  }
  if (vial.assigned_employee_id) {
    throw new AppError(API_ERROR_CODES.CONFLICT, 'This vial is already allotted.', 409);
  }
  if (vial.status !== 'active' || asNumber(vial.remaining_qty) <= 0) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Only a vial with stock left can be allotted.',
      400,
    );
  }

  const remaining = asNumber(vial.remaining_qty);
  const { data: updated, error: updateError } = await supabase
    .from('inventory_lots')
    .update({
      assigned_employee_id: input.employeeId,
      assigned_at: new Date().toISOString(),
      location_id: fridgeId,
    })
    .eq('id', vial.id)
    .is('assigned_employee_id', null)
    .select('id')
    .maybeSingle();
  if (updateError) throw migrationError(updateError.message);
  if (!updated) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'This vial was allotted by someone else. Refresh and try again.',
      409,
    );
  }

  const { error: movementError } = await supabase.from('inventory_movements').insert({
    lot_id: vial.id,
    movement_type: 'transfer',
    qty: remaining,
    qty_before: remaining,
    qty_after: remaining,
    unit: vial.unit,
    employee_id: input.employeeId,
    notes: input.notes,
    created_by: input.actorId,
  });
  if (movementError) {
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      'Vial allotted but the ledger write failed.',
      500,
    );
  }
}

function mapVial(row: MasterMixVialRow): InventoryMasterMixVial {
  const location = one(row.inventory_locations);
  const employee = one(row.employees);
  const remainingQty = asNumber(row.remaining_qty);
  const assigned = Boolean(row.assigned_employee_id);
  return {
    id: row.id,
    vialLabId: (row.lab_id || row.lot_code || '').trim(),
    lotSeq: Number(row.lot_seq) || 0,
    remainingQty,
    receivedQty: asNumber(row.received_qty),
    unit: row.unit,
    status: row.status,
    expiryDate: row.expiry_date,
    locationName: location?.name ?? '',
    assignedEmployeeId: row.assigned_employee_id,
    assignedEmployeeName: employee?.full_name ?? '',
    assignedEmployeeCode: employee?.employee_code ?? '',
    assignedAt: row.assigned_at,
    inFreezer: !assigned && row.status === 'active' && remainingQty > 0,
  };
}

function summarizeLot(
  row: MasterMixLotRow,
  vials: InventoryMasterMixVial[],
): InventoryMasterMixLot {
  const catalog = one(row.inventory_catalog_items);
  const freezerVialCount = vials.filter((vial) => vial.inFreezer).length;
  const allottedVialCount = vials.filter(
    (vial) => vial.assignedEmployeeId && vial.remainingQty > 0,
  ).length;
  return {
    id: row.id,
    labId: row.lab_id,
    manufacturerLot: displayManufacturerLot(row.manufacturer_lot),
    catalogItemId: row.catalog_item_id,
    catalogItemName: catalog?.name ?? '',
    brandName: (catalog?.brand_name ?? '').trim(),
    catalogNumber: (catalog?.catalog_number ?? '').trim(),
    unit: catalog?.unit ?? vials[0]?.unit ?? '',
    freezerVialCount,
    allottedVialCount,
    vialCount: vials.length,
    vialLabIds: vials.map((vial) => vial.vialLabId).filter(Boolean),
    createdAt: row.created_at,
  };
}

const LOT_SELECT =
  'id, catalog_item_id, manufacturer_lot, lab_id, created_at, inventory_catalog_items(name, brand_name, catalog_number, unit)';
const VIAL_SELECT =
  'id, lab_id, lot_code, lot_seq, remaining_qty, received_qty, unit, status, expiry_date, location_id, assigned_employee_id, assigned_at, master_mix_lot_id, inventory_locations(name), employees!assigned_employee_id(full_name, employee_code)';

export function createInventoryMasterMixService(supabase: HrDataClient) {
  return {
    async listLots(actor: RequestUser): Promise<InventoryMasterMixLot[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view master mix lots.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_master_mix_lots')
        .select(LOT_SELECT)
        .order('created_at', { ascending: false });
      if (error) throw migrationError(error.message);
      const lots = (data ?? []) as MasterMixLotRow[];
      if (lots.length === 0) return [];
      const { data: vialRows, error: vialError } = await supabase
        .from('inventory_lots')
        .select(VIAL_SELECT)
        .in(
          'master_mix_lot_id',
          lots.map((lot) => lot.id),
        );
      if (vialError) throw migrationError(vialError.message);
      const vialsByLot = new Map<string, InventoryMasterMixVial[]>();
      for (const row of (vialRows ?? []) as MasterMixVialRow[]) {
        if (!row.master_mix_lot_id) continue;
        const list = vialsByLot.get(row.master_mix_lot_id) ?? [];
        list.push(mapVial(row));
        vialsByLot.set(row.master_mix_lot_id, list);
      }
      return lots.map((lot) => summarizeLot(lot, vialsByLot.get(lot.id) ?? []));
    },

    async getLot(actor: RequestUser, id: string): Promise<InventoryMasterMixLotDetail> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view master mix lots.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_master_mix_lots')
        .select(LOT_SELECT)
        .eq('id', id)
        .maybeSingle();
      if (error) throw migrationError(error.message);
      const lot = data as MasterMixLotRow | null;
      if (!lot) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Master mix lot not found.', 404);
      const { data: vialRows, error: vialError } = await supabase
        .from('inventory_lots')
        .select(VIAL_SELECT)
        .eq('master_mix_lot_id', lot.id)
        .order('lot_seq', { ascending: true });
      if (vialError) throw migrationError(vialError.message);
      const vials = ((vialRows ?? []) as MasterMixVialRow[]).map(mapVial);
      return { ...summarizeLot(lot, vials), vials };
    },

    async listEmployeeOptions(actor: RequestUser): Promise<InventoryEmployeeOption[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot allot master mix vials.', 403);
      }
      const { data, error } = await supabase
        .from('employees')
        .select('id, employee_code, full_name, email')
        .eq('status', 'active')
        .is('deleted_at', null)
        .order('full_name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list employees.', 500);
      }
      return (
        (data ?? []) as Array<{
          id: string;
          employee_code: string;
          full_name: string;
          email: string;
        }>
      ).map((row) => ({
        id: row.id,
        employeeCode: row.employee_code,
        fullName: row.full_name,
        email: row.email,
      }));
    },

    async allotVial(
      actor: RequestUser,
      masterMixLotId: string,
      input: { vialId: string; employeeId: string },
      meta: RequestMeta,
    ): Promise<InventoryMasterMixLotDetail> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot allot master mix vials.', 403);
      }
      const vialId = input.vialId.trim();
      const employeeId = input.employeeId.trim();
      if (!vialId || !employeeId) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Choose the vial and the employee.',
          400,
        );
      }
      const detail = await this.getLot(actor, masterMixLotId);
      const vial = detail.vials.find((row) => row.id === vialId);
      if (!vial) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'That vial does not belong to this master mix lot.',
          400,
        );
      }
      const { data: employee, error: employeeError } = await supabase
        .from('employees')
        .select('id, full_name, status')
        .eq('id', employeeId)
        .is('deleted_at', null)
        .maybeSingle();
      if (employeeError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the employee.', 500);
      }
      const employeeRow = employee as { id: string; full_name: string; status: string } | null;
      if (!employeeRow || employeeRow.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose an active employee.', 400);
      }
      await assignMasterMixVial(supabase, {
        vialId,
        employeeId,
        actorId: actor.employeeId,
        notes: `Allotted to ${employeeRow.full_name} and moved to ${MASTER_MIX_FRIDGE_LOCATION}.`,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory.master_mix.allot',
        entityType: 'inventory_lot',
        entityId: vialId,
        newValues: {
          masterMixLotId,
          employeeId,
          vial: vial.lotSeq,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      return this.getLot(actor, masterMixLotId);
    },
  };
}
