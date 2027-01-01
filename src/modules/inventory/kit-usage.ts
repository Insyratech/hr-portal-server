import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { displayLabId, displayManufacturerLot } from './lot-identity';
import { isKitCategory, KIT_REACTION_UNIT } from './lot-receipt';
import { labIssueFailureMessage } from './lab-usage-stock';
import { loadUserAddedLotRoles } from './user-added-roles';
import type { InventoryLabUsageComponentLine, InventoryPublicKit } from './types';

type KitLotRow = {
  id: string;
  lab_id: string | null;
  lot_code: string;
  manufacturer_lot: string | null;
  batch_number: string | null;
  lot_seq: number | null;
  remaining_qty: number | string;
  unit: string;
  status: string;
  expiry_date: string | null;
  central_qr_id: string | null;
  catalog_item_id: string;
  inventory_catalog_items?:
    | {
        name: string;
        catalog_number: string | null;
        brand_name: string | null;
        inventory_categories?: { code: string; name: string } | { code: string; name: string }[] | null;
      }
    | {
        name: string;
        catalog_number: string | null;
        brand_name: string | null;
        inventory_categories?: { code: string; name: string } | { code: string; name: string }[] | null;
      }[]
    | null;
};

type ComponentRow = {
  lot_id: string;
  name: string;
  mku_id: string;
  ref_id: string;
  catalogue_id: string;
  lot_number: string;
  batch_number: string;
  sort_order: number;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function kitCategoryOf(row: KitLotRow): { code: string; name: string } {
  const catalog = one(row.inventory_catalog_items);
  const category = one(catalog?.inventory_categories ?? null);
  return { code: category?.code ?? '', name: category?.name ?? '' };
}

async function requireInsideLab(supabase: HrDataClient, token: string): Promise<string> {
  const { data, error } = await supabase
    .from('inventory_central_qrs')
    .select('id, kind, status')
    .eq('qr_token', token.trim())
    .single();
  if (error || !data) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Unknown usage area.', 404);
  }
  if (data.status !== 'active' || data.kind !== 'inside_lab') {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Kit use is only available on the Inside lab QR.',
      400,
    );
  }
  return data.id as string;
}

export function workTypeAllowsKit(activityName: string, usageMode: string): boolean {
  if (usageMode === 'pcr') return true;
  return activityName.trim().toLowerCase() === 'dna extraction';
}

export function kitMatchesWorkType(kitName: string, activityName: string, usageMode: string): boolean {
  if (!workTypeAllowsKit(activityName, usageMode)) return false;
  const name = kitName.trim().toLowerCase();
  if (usageMode === 'pcr') {
    return /\bpcr\b/.test(name) && !/(extraction|qubit|assay)/.test(name);
  }
  return /(extraction|qiaamp|powerfecal)/.test(name) || (/\bdna kit\b/.test(name) && !/\bpcr\b/.test(name));
}

export async function listPublicKits(
  supabase: HrDataClient,
  token: string,
  activityId: string,
): Promise<InventoryPublicKit[]> {
  const centralQrId = await requireInsideLab(supabase, token);
  const activityKey = activityId.trim();
  if (!activityKey) return [];
  const { data: activity, error: activityError } = await supabase
    .from('inventory_lab_activities')
    .select('id, name, usage_mode, status')
    .eq('id', activityKey)
    .maybeSingle();
  if (activityError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the work type.', 500);
  }
  if (!activity || activity.status !== 'active') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active work type.', 400);
  }
  const activityName = String(activity.name ?? '');
  const usageMode = String(activity.usage_mode ?? '');
  if (!workTypeAllowsKit(activityName, usageMode)) return [];
  const { data, error } = await supabase
    .from('inventory_lots')
    .select(
      'id, lab_id, lot_code, manufacturer_lot, batch_number, lot_seq, remaining_qty, unit, status, expiry_date, central_qr_id, catalog_item_id, inventory_catalog_items(name, catalog_number, brand_name, inventory_categories(code, name))',
    )
    .eq('central_qr_id', centralQrId)
    .eq('status', 'active')
    .gt('remaining_qty', 0)
    .order('created_at', { ascending: true });
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load Inside lab kits.', 500);
  }

  const lotRows = (data ?? []) as KitLotRow[];
  const userAddedRoles = await loadUserAddedLotRoles(
    supabase,
    lotRows.map((row) => row.id),
  );
  const kits = lotRows.filter((row) => {
    const category = kitCategoryOf(row);
    const catalogName = one(row.inventory_catalog_items)?.name ?? '';
    const addedKit = userAddedRoles.get(row.id) === 'kit';
    return (
      isKitCategory(category.code, category.name) &&
      row.unit.trim().toLowerCase() === KIT_REACTION_UNIT &&
      (kitMatchesWorkType(catalogName, activityName, usageMode) || addedKit)
    );
  });
  if (kits.length === 0) return [];

  const { data: componentRows, error: componentError } = await supabase
    .from('inventory_kit_components')
    .select('lot_id, name, mku_id, ref_id, catalogue_id, lot_number, batch_number, sort_order')
    .in(
      'lot_id',
      kits.map((kit) => kit.id),
    )
    .order('sort_order', { ascending: true });
  if (componentError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load kit components.', 500);
  }
  const componentsByLot = new Map<string, ComponentRow[]>();
  for (const row of (componentRows ?? []) as ComponentRow[]) {
    const list = componentsByLot.get(row.lot_id) ?? [];
    list.push(row);
    componentsByLot.set(row.lot_id, list);
  }

  return kits.map((kit) => {
    const catalog = one(kit.inventory_catalog_items);
    return {
      lotId: kit.id,
      labId: displayLabId(kit.lab_id, kit.lot_code),
      name: catalog?.name ?? 'Kit',
      catalogNumber: (catalog?.catalog_number ?? '').trim(),
      brandName: (catalog?.brand_name ?? '').trim(),
      manufacturerLot: displayManufacturerLot(kit.manufacturer_lot),
      batchNumber: (kit.batch_number ?? '').trim(),
      lotSeq: Number(kit.lot_seq) || 0,
      reactionsRemaining: Number(kit.remaining_qty) || 0,
      expiryDate: kit.expiry_date,
      components: (componentsByLot.get(kit.id) ?? []).map((component) => ({
        name: component.name,
        mkuId: component.mku_id,
        refId: component.ref_id,
        catalogueId: component.catalogue_id,
        lotNumber: component.lot_number,
        batchNumber: component.batch_number,
      })),
    };
  });
}

export async function deductKitUsage(
  supabase: HrDataClient,
  input: {
    centralQrId: string;
    employeeId: string;
    activityName: string;
    usageMode: string;
    kitLotId: string;
    reactionsUsed: number;
  },
): Promise<{ runLabel: string; line: InventoryLabUsageComponentLine }> {
  const reactionsUsed = Math.round(input.reactionsUsed * 10000) / 10000;
  if (!Number.isFinite(reactionsUsed) || reactionsUsed <= 0) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Number of reactions must be a positive number.', 400);
  }
  const lotId = input.kitLotId.trim();
  if (!lotId) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the kit.', 400);
  }

  const { data, error } = await supabase
    .from('inventory_lots')
    .select(
      'id, lab_id, lot_code, manufacturer_lot, batch_number, lot_seq, remaining_qty, unit, status, expiry_date, central_qr_id, catalog_item_id, inventory_catalog_items(name, catalog_number, brand_name, inventory_categories(code, name))',
    )
    .eq('id', lotId)
    .maybeSingle();
  if (error || !data) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the kit.', 400);
  }
  const lot = data as KitLotRow;
  const category = kitCategoryOf(lot);
  if (!isKitCategory(category.code, category.name)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Selected stock is not a kit.', 400);
  }
  if (lot.central_qr_id !== input.centralQrId) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Kit must be Inside lab stock.', 400);
  }
  if (lot.status !== 'active' || Number(lot.remaining_qty) <= 0) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Selected kit has no reactions left.', 400);
  }
  if (lot.unit.trim().toLowerCase() !== KIT_REACTION_UNIT) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Record the reactions on this kit before using it.',
      400,
    );
  }
  const catalogForMatch = one(lot.inventory_catalog_items);
  const addedRoles = await loadUserAddedLotRoles(supabase, [lot.id]);
  if (
    !kitMatchesWorkType(catalogForMatch?.name ?? '', input.activityName, input.usageMode) &&
    addedRoles.get(lot.id) !== 'kit'
  ) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Selected kit does not match this work type.',
      400,
    );
  }
  if (Number(lot.remaining_qty) + 0.0001 < reactionsUsed) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `${displayLabId(lot.lab_id, lot.lot_code)} does not have enough reactions. Need ${reactionsUsed}, kit has ${lot.remaining_qty}.`,
      400,
    );
  }

  const { data: componentRows, error: componentError } = await supabase
    .from('inventory_kit_components')
    .select('name, mku_id, ref_id, catalogue_id, lot_number, batch_number, sort_order')
    .eq('lot_id', lot.id)
    .order('sort_order', { ascending: true });
  if (componentError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load kit components.', 500);
  }

  const catalog = one(lot.inventory_catalog_items);
  const labId = displayLabId(lot.lab_id, lot.lot_code);
  const componentNote = ((componentRows ?? []) as ComponentRow[])
    .map((component) => {
      const ids = [
        component.mku_id ? `MKU ${component.mku_id}` : '',
        component.ref_id ? `REF ${component.ref_id}` : '',
        component.catalogue_id ? `Cat ${component.catalogue_id}` : '',
        component.lot_number ? `Lot ${component.lot_number}` : '',
        component.batch_number ? `Batch ${component.batch_number}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      return ids ? `${component.name} (${ids})` : component.name;
    })
    .join('; ');

  const { error: rpcError } = await supabase.rpc('inventory_issue_lot', {
    p_lot_id: lot.id,
    p_qty: reactionsUsed,
    p_employee_id: input.employeeId,
    p_notes: `Lab usage · ${input.activityName} · ${catalog?.name ?? 'Kit'} · ${reactionsUsed} reactions`,
    p_created_by: null,
    p_prep_session_id: null,
  });
  if (rpcError) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      labIssueFailureMessage(rpcError.message, `Could not deduct reactions from ${labId}.`),
      400,
    );
  }

  const identity = [
    labId,
    lot.manufacturer_lot?.trim() ? `Lot ${lot.manufacturer_lot.trim()}` : '',
    lot.batch_number?.trim() ? `Batch ${lot.batch_number.trim()}` : '',
    lot.lot_seq ? `Kit ${lot.lot_seq}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    runLabel: catalog?.name ?? 'Kit',
    line: {
      name: catalog?.name ?? 'Kit',
      quantityValue: reactionsUsed,
      quantityUnit: KIT_REACTION_UNIT,
      notes: [identity, componentNote].filter(Boolean).join(' · '),
      catalogItemId: lot.catalog_item_id,
      lotId: lot.id,
      labId,
      manufacturerLot: displayManufacturerLot(lot.manufacturer_lot),
      lotSeq: Number(lot.lot_seq) || null,
      qtyDeducted: reactionsUsed,
    },
  };
}
