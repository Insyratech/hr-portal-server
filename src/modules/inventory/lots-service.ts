import { randomBytes } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canAdjustLots, canManageLots, type RequestMeta } from './access';
import { createInventoryCentralQrsService } from './central-qrs-service';
import {
  allocateLabIds,
  displayLabId,
  nextLotSeq,
  normalizeInternalCode,
  displayManufacturerLot,
  storedManufacturerLot,
} from './lot-identity';
import {
  isKitCategory,
  KIT_REACTION_UNIT,
  normalizeKitComponents,
  normalizeLotReceiptDetails,
  type InventoryKitComponentInput,
  type LotReceiptDetailsInput,
} from './lot-receipt';
import { createInventoryLotDocumentsService } from './lot-documents-service';
import { ensureItemLabId } from './item-lots';
import { volumeIsRecorded } from './volume-recorded';
import { canRelabelLotUnit, normalizeManualUnit } from './lab-units';
import { linkMasterMixVials } from './master-mix-lots';
import type {
  InventoryCentralQrKind,
  InventoryEmployeeOption,
  InventoryKitComponent,
  InventoryLot,
  InventoryLotExpense,
  InventoryLotOrigin,
  InventoryLotPrint,
  InventoryLotStatus,
  InventoryLotTransferResult,
  InventoryMovement,
  InventoryPublicIssueResult,
  InventoryPublicScanCard,
  InventoryPublicTransferResult,
  InventorySupplierType,
} from './types';

const MAX_QTY_CHIPS = 15;
export const MAX_RECEIVE_QUANTITY = 100;
/** Phase 2 measured lots. Prep-origin lots are created from prep-service. */

type LotRow = {
  id: string;
  lot_code: string;
  lab_id?: string | null;
  manufacturer_lot?: string | null;
  internal_code?: string | null;
  lot_seq?: number | null;
  qr_token: string;
  catalog_item_id: string;
  location_id: string;
  central_qr_id?: string | null;
  supplier_name: string;
  supplier_type: InventorySupplierType;
  purchase_date: string;
  received_qty: number | string;
  remaining_qty: number | string;
  volume_recorded?: boolean | null;
  unit: string;
  total_cost: number | string;
  component_cost_total?: number | string | null;
  origin?: InventoryLotOrigin | null;
  counts_toward_purchase_expense?: boolean | null;
  prep_session_id?: string | null;
  expiry_date: string | null;
  opened_on?: string | null;
  master_mix_lot_id?: string | null;
  assigned_employee_id?: string | null;
  batch_number?: string | null;
  manufactured_on?: string | null;
  packed_on?: string | null;
  molecular_formula?: string | null;
  molecular_weight?: string | null;
  purity?: string | null;
  physical_state?: string | null;
  packing_box?: string | null;
  storage_condition?: string | null;
  storage_location?: string | null;
  storage_guideline?: string | null;
  sds_url?: string | null;
  coa_url?: string | null;
  tds_url?: string | null;
  qty_chips: unknown;
  status: InventoryLotStatus;
  notes: string;
  received_by: string | null;
  created_at: string;
  updated_at: string;
  inventory_catalog_items?:
    | {
        id: string;
        name: string;
        brand_name?: string | null;
        catalog_number?: string | null;
        cas_number?: string | null;
        category_id: string;
        inventory_categories?:
          | { id: string; code: string; name: string }
          | { id: string; code: string; name: string }[]
          | null;
      }
    | {
        id: string;
        name: string;
        brand_name?: string | null;
        catalog_number?: string | null;
        cas_number?: string | null;
        category_id: string;
        inventory_categories?:
          | { id: string; code: string; name: string }
          | { id: string; code: string; name: string }[]
          | null;
      }[]
    | null;
  inventory_locations?: { code: string; name: string } | { code: string; name: string }[] | null;
  inventory_central_qrs?:
    | { id: string; kind: InventoryCentralQrKind; name: string }
    | { id: string; kind: InventoryCentralQrKind; name: string }[]
    | null;
};

type MovementRow = {
  id: string;
  lot_id: string;
  movement_type: 'receive' | 'issue' | 'adjust' | 'transfer';
  qty: number | string;
  qty_before: number | string;
  qty_after: number | string;
  unit: string;
  employee_id: string | null;
  notes: string;
  created_by: string | null;
  prep_session_id?: string | null;
  created_at: string;
  employees?:
    | { employee_code: string; full_name: string }
    | { employee_code: string; full_name: string }[]
    | null;
};

function asNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

function parseQtyChips(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'number' ? item : Number(item)))
    .filter((item) => Number.isFinite(item) && item > 0);
}

function normalizeQtyChips(input: unknown): number[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Qty chips must be a list.', 400);
  }
  if (input.length > MAX_QTY_CHIPS) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `At most ${MAX_QTY_CHIPS} qty chips are allowed.`,
      400,
    );
  }
  const chips: number[] = [];
  const seen = new Set<number>();
  for (const item of input) {
    const num = typeof item === 'number' ? item : Number(item);
    if (!Number.isFinite(num) || num <= 0) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Each qty chip must be a positive number.',
        400,
      );
    }
    const rounded = Math.round(num * 10000) / 10000;
    if (seen.has(rounded)) continue;
    seen.add(rounded);
    chips.push(rounded);
  }
  return chips;
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function mapLot(row: LotRow): InventoryLot {
  const catalog = one(row.inventory_catalog_items);
  const category = one(catalog?.inventory_categories ?? null);
  const location = one(row.inventory_locations);
  const central = one(row.inventory_central_qrs ?? null);
  const origin: InventoryLotOrigin = row.origin === 'prep' ? 'prep' : 'purchase';
  const countsTowardPurchaseExpense =
    row.counts_toward_purchase_expense === undefined || row.counts_toward_purchase_expense === null
      ? origin === 'purchase'
      : Boolean(row.counts_toward_purchase_expense);
  return {
    id: row.id,
    lotCode: displayLabId(row.lab_id, row.lot_code),
    labId: displayLabId(row.lab_id, row.lot_code),
    manufacturerLot: displayManufacturerLot(row.manufacturer_lot),
    internalCode: (row.internal_code ?? '').trim(),
    lotSeq: Number(row.lot_seq) || 0,
    legacyLotCode: row.lot_code,
    qrToken: row.qr_token,
    catalogItemId: row.catalog_item_id,
    catalogItemName: catalog?.name ?? '',
    categoryId: category?.id ?? catalog?.category_id ?? '',
    categoryCode: category?.code ?? '',
    categoryName: category?.name ?? '',
    locationId: row.location_id,
    locationCode: location?.code ?? '',
    locationName: location?.name ?? '',
    centralQrId: row.central_qr_id ?? central?.id ?? null,
    centralQrKind: central?.kind ?? null,
    centralQrName: central?.name ?? '',
    supplierName: row.supplier_name,
    supplierType: row.supplier_type,
    purchaseDate: row.purchase_date,
    receivedQty: asNumber(row.received_qty),
    remainingQty: asNumber(row.remaining_qty),
    volumeRecorded: volumeIsRecorded(row.volume_recorded),
    unit: row.unit,
    totalCost: asNumber(row.total_cost),
    componentCostTotal: asNumber(row.component_cost_total),
    origin,
    countsTowardPurchaseExpense,
    prepSessionId: row.prep_session_id ?? null,
    brandName: (catalog?.brand_name ?? '').trim(),
    catalogNumber: (catalog?.catalog_number ?? '').trim(),
    casNumber: (catalog?.cas_number ?? '').trim(),
    openedOn: row.opened_on ?? null,
    expiryDate: row.expiry_date,
    qtyChips: parseQtyChips(row.qty_chips),
    status: row.status,
    notes: row.notes,
    receivedBy: row.received_by,
    scanPath: `/scan/${row.qr_token}`,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    batchNumber: (row.batch_number ?? '').trim(),
    manufacturedOn: row.manufactured_on ?? null,
    packedOn: row.packed_on ?? null,
    molecularFormula: (row.molecular_formula ?? '').trim(),
    molecularWeight: (row.molecular_weight ?? '').trim(),
    purity: (row.purity ?? '').trim(),
    physicalState: (row.physical_state ?? '').trim(),
    packingBox: (row.packing_box ?? '').trim(),
    storageCondition: (row.storage_condition ?? '').trim(),
    storageLocation: (row.storage_location ?? '').trim(),
    storageGuideline: (row.storage_guideline ?? '').trim(),
    sdsUrl: (row.sds_url ?? '').trim(),
    coaUrl: (row.coa_url ?? '').trim(),
    tdsUrl: (row.tds_url ?? '').trim(),
    masterMixLotId: row.master_mix_lot_id ?? null,
    assignedEmployeeId: row.assigned_employee_id ?? null,
  };
}

function mapKitComponent(row: {
  id: string;
  name: string;
  mku_id: string;
  ref_id: string;
  catalogue_id: string;
  lot_number: string;
  batch_number: string;
}): InventoryKitComponent {
  return {
    id: row.id,
    name: row.name,
    mkuId: row.mku_id,
    refId: row.ref_id,
    catalogueId: row.catalogue_id,
    lotNumber: row.lot_number,
    batchNumber: row.batch_number,
  };
}

function lotExpenseOf(lot: InventoryLot): InventoryLotExpense {
  const purchaseExpense = lot.totalCost;
  const componentExpense = lot.componentCostTotal;
  if (lot.origin === 'prep' || !lot.countsTowardPurchaseExpense) {
    return {
      lotId: lot.id,
      lotCode: lot.lotCode,
      origin: lot.origin,
      purchaseExpense,
      componentExpense,
      reportableExpense: componentExpense,
      note: 'Lab-made reagent: reportable spend is component (chemical/solvent) cost only — purchase cost excluded.',
    };
  }
  return {
    lotId: lot.id,
    lotCode: lot.lotCode,
    origin: lot.origin,
    purchaseExpense,
    componentExpense,
    reportableExpense: purchaseExpense,
    note: 'Purchased lot: reportable spend is the entered purchase cost.',
  };
}

function mapMovement(row: MovementRow): InventoryMovement {
  const employee = one(row.employees);
  return {
    id: row.id,
    lotId: row.lot_id,
    movementType: row.movement_type,
    qty: asNumber(row.qty),
    qtyBefore: asNumber(row.qty_before),
    qtyAfter: asNumber(row.qty_after),
    unit: row.unit,
    employeeId: row.employee_id,
    employeeCode: employee?.employee_code ?? null,
    employeeName: employee?.full_name ?? null,
    notes: row.notes,
    createdBy: row.created_by,
    prepSessionId: row.prep_session_id ?? null,
    createdAt: row.created_at,
  };
}

const LOT_SELECT =
  '*, inventory_catalog_items(id, name, brand_name, catalog_number, cas_number, category_id, inventory_categories(id, code, name)), inventory_locations(code, name), inventory_central_qrs(id, kind, name)';

const BOTTLE_QR_RETIRED_MESSAGE =
  'Bottle QRs no longer record usage. Scan the Stock room, Stationery, or Inside lab usage area instead.';

function newQrToken(): string {
  return randomBytes(24).toString('base64url');
}

export function createInventoryLotsService(supabase: HrDataClient) {
  return {
    async listLots(actor: RequestUser): Promise<InventoryLot[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view lots.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_lots')
        .select(LOT_SELECT)
        .order('created_at', { ascending: false });
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list lots.', 500);
      }
      return ((data ?? []) as LotRow[]).map(mapLot);
    },

    async getLot(actor: RequestUser, id: string): Promise<InventoryLot> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view lots.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_lots')
        .select(LOT_SELECT)
        .eq('id', id)
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Lot not found.', 404);
      }
      const lot = mapLot(data as LotRow);
      const { data: componentRows, error: componentError } = await supabase
        .from('inventory_kit_components')
        .select('id, name, mku_id, ref_id, catalogue_id, lot_number, batch_number, sort_order')
        .eq('lot_id', id)
        .order('sort_order', { ascending: true });
      if (componentError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load kit components.', 500);
      }
      const documents = await createInventoryLotDocumentsService(supabase).listDocuments(actor, id);
      return {
        ...lot,
        kitComponents: (
          (componentRows ?? []) as Array<{
            id: string;
            name: string;
            mku_id: string;
            ref_id: string;
            catalogue_id: string;
            lot_number: string;
            batch_number: string;
          }>
        ).map(mapKitComponent),
        documents,
      };
    },

    async receiveLot(
      actor: RequestUser,
      input: {
        catalogItemId: string;
        locationId: string;
        centralQrId: string;
        supplierName?: string;
        supplierType?: InventorySupplierType;
        purchaseDate: string;
        qty: number;
        quantity?: number;
        unit?: string;
        totalCost?: number;
        expiryDate?: string | null;
        openedOn?: string | null;
        qtyChips?: number[];
        notes?: string;
        manufacturerLot?: string;
        internalCode?: string;
        kitComponents?: InventoryKitComponentInput[];
      } & LotReceiptDetailsInput,
      meta: RequestMeta,
    ): Promise<InventoryLot> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot receive lots.', 403);
      }

      const qty = Number(input.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Received quantity must be positive.',
          400,
        );
      }
      const quantity = input.quantity === undefined ? 1 : input.quantity;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_RECEIVE_QUANTITY) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          `Quantity must be a whole number between 1 and ${MAX_RECEIVE_QUANTITY}.`,
          400,
        );
      }
      if (!input.purchaseDate) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Purchase date is required.', 400);
      }

      const central = await createInventoryCentralQrsService(supabase).requireActiveId(
        input.centralQrId,
      );

      const { data: catalog, error: catalogError } = await supabase
        .from('inventory_catalog_items')
        .select(
          'id, name, unit, default_qty_chips, status, inventory_categories(id, code, name, deduction_mode)',
        )
        .eq('id', input.catalogItemId)
        .single();
      if (catalogError || !catalog) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Unknown catalog item.', 400);
      }
      if (catalog.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Catalog item is inactive.', 400);
      }
      const category = one(
        catalog.inventory_categories as
          | { id: string; code: string; name: string; deduction_mode: string }
          | { id: string; code: string; name: string; deduction_mode: string }[]
          | null,
      );
      if (!category || category.deduction_mode !== 'measured') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Only measured categories can use this receipt form.',
          400,
        );
      }

      const { data: location, error: locationError } = await supabase
        .from('inventory_locations')
        .select('id, status')
        .eq('id', input.locationId)
        .single();
      if (locationError || !location || location.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active location.', 400);
      }

      const chips =
        input.qtyChips !== undefined
          ? normalizeQtyChips(input.qtyChips)
          : parseQtyChips(catalog.default_qty_chips);
      const kitReceive = isKitCategory(category.code, category.name);
      const kitComponents = kitReceive ? normalizeKitComponents(input.kitComponents) : [];
      const receipt = normalizeLotReceiptDetails(input);
      const unit = kitReceive ? KIT_REACTION_UNIT : (input.unit ?? catalog.unit).trim();
      if (!unit) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Unit is required.', 400);
      }
      if (kitReceive && (!Number.isFinite(qty) || qty <= 0)) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Reactions in each kit must be positive.',
          400,
        );
      }
      const totalCost = Number(input.totalCost ?? 0);
      if (!Number.isFinite(totalCost) || totalCost < 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Total cost must be zero or positive.',
          400,
        );
      }

      const isReagent = category.code === 'REAGENTS';
      const supplierType = input.supplierType ?? 'external';
      const manufacturerLot = storedManufacturerLot(input.manufacturerLot);
      const internalCode = normalizeInternalCode(input.internalCode);
      const labIds = await allocateLabIds(supabase, quantity);
      const firstSeq = await nextLotSeq(supabase, input.catalogItemId, manufacturerLot);
      const qrToken = newQrToken();
      const openedOn = (input.openedOn ?? '').trim();
      const insertRow: Record<string, unknown> = {
        manufacturer_lot: manufacturerLot,
        internal_code: internalCode,
        qr_token: qrToken,
        catalog_item_id: input.catalogItemId,
        location_id: input.locationId,
        central_qr_id: central.id,
        supplier_name:
          (input.supplierName ?? '').trim() ||
          (isReagent && supplierType === 'internal' ? 'Internal' : ''),
        supplier_type: supplierType,
        purchase_date: input.purchaseDate,
        received_qty: qty,
        remaining_qty: qty,
        unit,
        total_cost: totalCost,
        component_cost_total: 0,
        origin: 'purchase',
        counts_toward_purchase_expense: true,
        prep_session_id: null,
        expiry_date: input.expiryDate || null,
        qty_chips: chips,
        notes: (input.notes ?? '').trim(),
        received_by: actor.employeeId,
        status: 'active',
        ...receipt,
      };
      if (openedOn) insertRow.opened_on = openedOn;
      const costUnits = Math.round(totalCost * 10000);
      const baseCostUnits = Math.floor(costUnits / quantity);
      const remainderCostUnits = costUnits - baseCostUnits * quantity;
      const insertRows = Array.from({ length: quantity }, (_, index) => {
        const labId = labIds[index]!;
        return {
          ...insertRow,
          lot_code: labId,
          lab_id: labId,
          lot_seq: firstSeq + index,
          qr_token: index === 0 ? qrToken : newQrToken(),
          total_cost:
            quantity === 1
              ? totalCost
              : (baseCostUnits + (index < remainderCostUnits ? 1 : 0)) / 10000,
        };
      });
      const { data: inserted, error: insertError } = await supabase
        .from('inventory_lots')
        .insert(insertRows)
        .select(LOT_SELECT);
      const insertedRows = (inserted ?? []) as LotRow[];
      if (insertError || insertedRows.length === 0) {
        if (insertError?.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'Lot code collision — please retry.', 409);
        }
        if (
          openedOn &&
          (insertError?.code === '42703' || insertError?.message?.includes('opened_on'))
        ) {
          throw new AppError(
            API_ERROR_CODES.SERVICE_UNAVAILABLE,
            'Apply migration 093_inventory_lot_opened_on.sql before saving an opened date.',
            503,
          );
        }
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          insertError?.message ?? 'Failed to receive lot.',
          500,
        );
      }

      const receivedLots = insertedRows.map(mapLot);
      if (kitComponents.length > 0) {
        const componentRows = receivedLots.flatMap((lot) =>
          kitComponents.map((component) => ({
            lot_id: lot.id,
            ...component,
          })),
        );
        const { error: componentError } = await supabase
          .from('inventory_kit_components')
          .insert(componentRows);
        if (componentError) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            componentError.message || 'Kit received but component details were not saved.',
            500,
          );
        }
      }
      const movements = receivedLots.map((lot) => ({
        lot_id: lot.id,
        movement_type: 'receive',
        qty,
        qty_before: 0,
        qty_after: qty,
        unit,
        employee_id: actor.employeeId,
        notes: 'Receipt',
        created_by: actor.employeeId,
      }));
      const { error: movementError } = await supabase
        .from('inventory_movements')
        .insert(quantity === 1 ? movements[0]! : movements);
      if (movementError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          'Lot created but ledger write failed.',
          500,
        );
      }

      for (const lot of receivedLots) {
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'inventory_lot.receive',
          entityType: 'inventory_lot',
          entityId: lot.id,
          newValues: {
            lotCode: lot.lotCode,
            labId: lot.labId,
            manufacturerLot: lot.manufacturerLot,
            lotSeq: lot.lotSeq,
            catalogItemId: lot.catalogItemId,
            qty,
            unit,
            locationId: lot.locationId,
            ...(quantity > 1 ? { quantity } : {}),
          },
          ...meta,
        });
      }
      await ensureItemLabId(supabase, input.catalogItemId);
      const masterMixLot = await linkMasterMixVials(supabase, {
        catalogItemId: input.catalogItemId,
        catalogItemName: catalog.name,
        manufacturerLot,
        vialIds: receivedLots.map((lot) => lot.id),
      });
      const first = receivedLots.find((lot) => lot.labId === labIds[0]) ?? receivedLots[0]!;
      return {
        ...first,
        masterMixLotId: masterMixLot?.id ?? first.masterMixLotId ?? null,
        receivedLotIds: receivedLots.map((lot) => lot.id),
        kitComponents: kitComponents.map((component, index) => ({
          id: `${first.id}-${index + 1}`,
          name: component.name,
          mkuId: component.mku_id,
          refId: component.ref_id,
          catalogueId: component.catalogue_id,
          lotNumber: component.lot_number,
          batchNumber: component.batch_number,
        })),
      };
    },

    async recordKitReactions(
      actor: RequestUser,
      id: string,
      input: { reactions: number },
      meta: RequestMeta,
    ): Promise<InventoryLot> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot update kit reactions.', 403);
      }
      const reactions = Math.round(Number(input.reactions) * 10000) / 10000;
      if (!Number.isFinite(reactions) || reactions <= 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Reactions must be a positive number.',
          400,
        );
      }
      const lot = await this.getLot(actor, id);
      if (!isKitCategory(lot.categoryCode, lot.categoryName)) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This stock is not a kit.', 400);
      }
      if (lot.unit.trim().toLowerCase() === KIT_REACTION_UNIT) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'This kit already tracks reactions. Adjust stock to change the remaining reactions.',
          400,
        );
      }
      if (lot.status !== 'active') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Only an active kit can record reactions.',
          400,
        );
      }
      const { error } = await supabase
        .from('inventory_lots')
        .update({
          received_qty: reactions,
          remaining_qty: reactions,
          unit: KIT_REACTION_UNIT,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to record kit reactions.', 500);
      }
      await supabase.from('inventory_movements').insert({
        lot_id: id,
        movement_type: 'adjust',
        qty: reactions,
        qty_before: lot.remainingQty,
        qty_after: reactions,
        unit: KIT_REACTION_UNIT,
        employee_id: actor.employeeId,
        notes: `Recorded ${reactions} reactions on this kit`,
        created_by: actor.employeeId,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_lot.kit_reactions',
        entityType: 'inventory_lot',
        entityId: id,
        newValues: { reactions, previousQty: lot.remainingQty, previousUnit: lot.unit },
        ...meta,
      });
      return this.getLot(actor, id);
    },

    async getLotPrint(actor: RequestUser, id: string, siteUrl: string): Promise<InventoryLotPrint> {
      const lot = await this.getLot(actor, id);
      const base = siteUrl.replace(/\/$/, '');
      return {
        lot,
        scanUrl: `${base}${lot.scanPath}`,
        labelTitle: `${lot.catalogItemName} · ${lot.labId}`,
      };
    },

    async getLotExpense(actor: RequestUser, id: string): Promise<InventoryLotExpense> {
      const lot = await this.getLot(actor, id);
      return lotExpenseOf(lot);
    },

    async listMovements(actor: RequestUser, lotId: string): Promise<InventoryMovement[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view the movement ledger.', 403);
      }
      const { data: lot, error: lotError } = await supabase
        .from('inventory_lots')
        .select('id')
        .eq('id', lotId)
        .single();
      if (lotError || !lot) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Lot not found.', 404);
      }
      const { data, error } = await supabase
        .from('inventory_movements')
        .select('*, employees!employee_id(employee_code, full_name)')
        .eq('lot_id', lotId)
        .order('created_at', { ascending: false });
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list movements.', 500);
      }
      return ((data ?? []) as MovementRow[]).map(mapMovement);
    },

    async updateLotIdentity(
      actor: RequestUser,
      id: string,
      input: { manufacturerLot?: string; internalCode?: string },
      meta: RequestMeta,
    ): Promise<InventoryLot> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot update lot identity.', 403);
      }
      const manufacturerLot = storedManufacturerLot(input.manufacturerLot);
      const current = await this.getLot(actor, id);
      const internalCode = normalizeInternalCode(
        input.internalCode === undefined ? current.internalCode : input.internalCode,
      );
      let lotSeq = current.lotSeq > 0 ? current.lotSeq : 1;
      const { data: siblings, error: clashError } = await supabase
        .from('inventory_lots')
        .select('id, manufacturer_lot, lot_seq')
        .eq('catalog_item_id', current.catalogItemId)
        .neq('id', id);
      if (clashError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check vial numbers.', 500);
      }
      const clash = (
        (siblings ?? []) as Array<{ manufacturer_lot: string | null; lot_seq: number | null }>
      ).some(
        (row) =>
          displayManufacturerLot(row.manufacturer_lot).toLowerCase() ===
            manufacturerLot.toLowerCase() && Number(row.lot_seq) === lotSeq,
      );
      if (
        clash ||
        displayManufacturerLot(current.manufacturerLot).toLowerCase() !==
          manufacturerLot.toLowerCase()
      ) {
        lotSeq = await nextLotSeq(supabase, current.catalogItemId, manufacturerLot);
      }
      const { data, error } = await supabase
        .from('inventory_lots')
        .update({ manufacturer_lot: manufacturerLot, internal_code: internalCode, lot_seq: lotSeq })
        .eq('id', id)
        .select(LOT_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error?.message ?? 'Failed to save the manufacturer lot.',
          500,
        );
      }
      const lot = mapLot(data as LotRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_lot.identity_update',
        entityType: 'inventory_lot',
        entityId: lot.id,
        oldValues: {
          manufacturerLot: current.manufacturerLot,
          internalCode: current.internalCode,
          lotSeq: current.lotSeq,
        },
        newValues: {
          manufacturerLot: lot.manufacturerLot,
          internalCode: lot.internalCode,
          lotSeq: lot.lotSeq,
          labId: lot.labId,
        },
        ...meta,
      });
      return lot;
    },

    async adjustLot(
      actor: RequestUser,
      id: string,
      input: { remainingQty: number; notes: string; unit?: string },
      meta: RequestMeta,
    ): Promise<InventoryLot> {
      if (!canAdjustLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot adjust lot quantities.', 403);
      }
      const notes = input.notes.trim();
      if (notes.length < 3) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Adjustment reason is required.', 400);
      }
      const newQty = Number(input.remainingQty);
      if (!Number.isFinite(newQty) || newQty < 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Remaining quantity must be zero or positive.',
          400,
        );
      }

      const { data: current, error: currentError } = await supabase
        .from('inventory_lots')
        .select(LOT_SELECT)
        .eq('id', id)
        .single();
      if (currentError || !current) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Lot not found.', 404);
      }
      const lot = mapLot(current as LotRow);
      if (lot.status === 'void') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Void lots cannot be adjusted.', 400);
      }

      const requestedUnit = (input.unit ?? lot.unit).trim();
      const nextUnit = normalizeManualUnit(requestedUnit) || requestedUnit;
      const currentUnit = normalizeManualUnit(lot.unit) || lot.unit.trim();
      if (!nextUnit) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Unit is required.', 400);
      }
      if (!canRelabelLotUnit(lot.unit, nextUnit)) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Unit must be one of mg, g, ul, ml, l.',
          400,
        );
      }
      const unitChanged = nextUnit !== currentUnit;
      if (!lot.volumeRecorded) {
        if (newQty <= 0) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Enter the measured volume before this tube can be used.',
            400,
          );
        }
        const { data: recorded, error: recordError } = await supabase
          .from('inventory_lots')
          .update({
            received_qty: newQty,
            remaining_qty: newQty,
            volume_recorded: true,
            status: 'active',
            unit: nextUnit,
          })
          .eq('id', id)
          .eq('volume_recorded', false)
          .select(LOT_SELECT)
          .single();
        if (recordError || !recorded) {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'Lot changed — refresh and try again.', 409);
        }
        const { error: receiveError } = await supabase.from('inventory_movements').insert({
          lot_id: id,
          movement_type: 'receive',
          qty: newQty,
          qty_before: 0,
          qty_after: newQty,
          unit: nextUnit,
          employee_id: actor.employeeId,
          notes,
          created_by: actor.employeeId,
        });
        if (receiveError) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Volume was saved, but the ledger entry could not be written.',
            500,
          );
        }
        const mappedRecorded = mapLot(recorded as LotRow);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'inventory_lot.adjust',
          entityType: 'inventory_lot',
          entityId: id,
          oldValues: { remainingQty: 0, volumeRecorded: false, unit: lot.unit },
          newValues: { remainingQty: newQty, volumeRecorded: true, unit: nextUnit, notes },
          ...meta,
        });
        return mappedRecorded;
      }
      if (newQty > lot.receivedQty) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Remaining quantity cannot exceed original received quantity.',
          400,
        );
      }
      if (newQty === lot.remainingQty && !unitChanged) {
        return lot;
      }

      const delta = Math.abs(newQty - lot.remainingQty);
      const status: InventoryLotStatus = newQty === 0 ? 'depleted' : 'active';
      const { data: updated, error: updateError } = await supabase
        .from('inventory_lots')
        .update({ remaining_qty: newQty, status, unit: nextUnit })
        .eq('id', id)
        .eq('remaining_qty', lot.remainingQty)
        .eq('unit', lot.unit)
        .select(LOT_SELECT)
        .single();
      if (updateError || !updated) {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'Lot changed — refresh and try again.', 409);
      }

      if (unitChanged) {
        const { error: movementUnitError } = await supabase
          .from('inventory_movements')
          .update({ unit: nextUnit })
          .eq('lot_id', id);
        if (movementUnitError) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Lot unit was saved, but the ledger unit could not be updated.',
            500,
          );
        }

        const { data: siblingLots, error: siblingError } = await supabase
          .from('inventory_lots')
          .select('id, unit, status')
          .eq('catalog_item_id', lot.catalogItemId)
          .neq('status', 'void');
        if (siblingError) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Lot unit was saved, but the item unit could not be checked.',
            500,
          );
        }
        const siblingsShareUnit = ((siblingLots ?? []) as Array<{ unit: string }>).every(
          (row) => (normalizeManualUnit(row.unit) || row.unit.trim()) === nextUnit,
        );
        if (siblingsShareUnit) {
          const { error: catalogError } = await supabase
            .from('inventory_catalog_items')
            .update({ unit: nextUnit })
            .eq('id', lot.catalogItemId);
          if (catalogError) {
            throw new AppError(
              API_ERROR_CODES.INTERNAL_ERROR,
              'Lot unit was saved, but the item unit could not be updated.',
              500,
            );
          }
        }
      }

      const movementNotes = unitChanged
        ? `${notes} Unit corrected from ${lot.unit} to ${nextUnit}.`
        : notes;
      const movementQty = delta > 0 ? delta : newQty > 0 ? newQty : lot.receivedQty;
      const { error: movementError } = await supabase.from('inventory_movements').insert({
        lot_id: id,
        movement_type: 'adjust',
        qty: movementQty,
        qty_before: lot.remainingQty,
        qty_after: newQty,
        unit: nextUnit,
        employee_id: actor.employeeId,
        notes: movementNotes,
        created_by: actor.employeeId,
      });
      if (movementError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          'Lot stock was saved, but the ledger entry could not be written.',
          500,
        );
      }

      const mapped = mapLot(updated as LotRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_lot.adjust',
        entityType: 'inventory_lot',
        entityId: id,
        oldValues: { remainingQty: lot.remainingQty, unit: lot.unit },
        newValues: { remainingQty: newQty, unit: nextUnit, notes: movementNotes },
        ...meta,
      });
      return mapped;
    },

    async getPublicScanCard(token: string): Promise<InventoryPublicScanCard> {
      const qrToken = token.trim();
      if (!qrToken) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Scan token not found.', 404);
      }
      const { data, error } = await supabase
        .from('inventory_lots')
        .select(LOT_SELECT)
        .eq('qr_token', qrToken)
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Unknown or invalid QR code.', 404);
      }
      const lot = mapLot(data as LotRow);

      const { data: employees, error: employeesError } = await supabase
        .from('employees')
        .select('id, employee_code, full_name, email')
        .eq('status', 'active')
        .is('deleted_at', null)
        .order('full_name');
      if (employeesError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load employee list.', 500);
      }

      const options: InventoryEmployeeOption[] = (
        (employees ?? []) as Array<{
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

      return {
        kind: 'lot' as const,
        lotCode: lot.lotCode,
        labId: lot.labId,
        manufacturerLot: lot.manufacturerLot,
        internalCode: lot.internalCode,
        lotSeq: lot.lotSeq,
        itemName: lot.catalogItemName,
        categoryName: lot.categoryName,
        locationName: lot.locationName,
        unit: lot.unit,
        remainingQty: lot.remainingQty,
        volumeRecorded: lot.volumeRecorded,
        qtyChips: lot.qtyChips,
        expiryDate: lot.expiryDate,
        catalogNumber: lot.catalogNumber,
        openedOn: lot.openedOn,
        madeOn: lot.purchaseDate,
        madeLabel: lot.origin === 'prep' ? 'Prepared' : 'Mfg',
        status: lot.status,
        employees: options,
        issueDisabled: true,
        issueDisabledMessage: BOTTLE_QR_RETIRED_MESSAGE,
      };
    },

    /**
     * Move a measured lot from Stock room → Inside lab (whole bottle/packet).
     * Quantity is unchanged; only the storage area changes. Prevents unit consumption in Stock room.
     */
    async transferLotToInsideLab(
      actor: RequestUser,
      lotId: string,
      input: { notes?: string; employeeId?: string } = {},
      meta: RequestMeta = {},
    ): Promise<InventoryLotTransferResult> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot transfer lots.', 403);
      }
      return transferLotStockRoomToInsideLab(supabase, {
        lotId,
        employeeId: input.employeeId || actor.employeeId,
        createdBy: actor.employeeId,
        notes: input.notes,
        meta,
        actorId: actor.employeeId,
      });
    },

    async publicTransferToInsideLab(
      token: string,
      input: { employeeId: string; lotId: string; notes?: string },
      meta: RequestMeta = {},
    ): Promise<InventoryPublicTransferResult> {
      const qrToken = token.trim();
      if (!input.employeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an employee.', 400);
      }
      const lotId = (input.lotId ?? '').trim();
      if (!lotId) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Select a chemical or reagent lot to transfer.',
          400,
        );
      }

      const central = await createInventoryCentralQrsService(supabase).getByToken(qrToken);
      if (!central || central.status !== 'active') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Scan the Stock room usage area QR.',
          400,
        );
      }
      if (central.kind !== 'stock_room') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Chemical/reagent transfer to Inside lab is only available on the Stock room QR.',
          400,
        );
      }

      const result = await transferLotStockRoomToInsideLab(supabase, {
        lotId,
        employeeId: input.employeeId,
        createdBy: null,
        notes: input.notes,
        meta,
        actorId: null,
        requireFromCentralId: central.id,
      });

      const { data: employee } = await supabase
        .from('employees')
        .select('full_name')
        .eq('id', input.employeeId)
        .maybeSingle();

      return {
        lotCode: result.lot.lotCode,
        itemName: result.lot.catalogItemName,
        remainingQty: result.lot.remainingQty,
        unit: result.lot.unit,
        fromArea: result.fromArea,
        toArea: result.toArea,
        employeeName: (employee as { full_name?: string } | null)?.full_name ?? '',
      };
    },

    async publicIssue(
      token: string,
      input: { employeeId: string; qty: number; notes?: string; lotId?: string },
      _meta: RequestMeta = {},
    ): Promise<InventoryPublicIssueResult> {
      const qrToken = token.trim();
      const qty = Number(input.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Quantity must be positive.', 400);
      }
      if (!input.employeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an employee.', 400);
      }

      const central = await createInventoryCentralQrsService(supabase).getByToken(qrToken);
      if (central) {
        if (central.status !== 'active') {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This usage area is inactive.', 400);
        }
        if (central.kind === 'stationery') {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Use the box take-out form on the Stationery QR for stationery stock.',
            400,
          );
        }
        if (central.kind === 'inside_lab') {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Use the Inside lab work form for consumption. Measured take-out is not used here.',
            400,
          );
        }
        if (central.kind === 'stock_room' && (input.lotId ?? '').trim()) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Stock room does not consume chemicals/reagents. Use Transfer to Inside lab instead.',
            400,
          );
        }
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Use the box take-out form for plasticware, or Transfer to Inside lab for chemicals/reagents.',
          400,
        );
      }

      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, BOTTLE_QR_RETIRED_MESSAGE, 400);
    },
  };
}

async function transferLotStockRoomToInsideLab(
  supabase: HrDataClient,
  args: {
    lotId: string;
    employeeId: string;
    createdBy: string | null;
    notes?: string;
    meta: RequestMeta;
    actorId: string | null;
    requireFromCentralId?: string;
  },
): Promise<InventoryLotTransferResult> {
  const { lotId, employeeId, createdBy, notes, meta, actorId, requireFromCentralId } = args;

  const { data: employee, error: employeeError } = await supabase
    .from('employees')
    .select('id, full_name, status, deleted_at')
    .eq('id', employeeId)
    .single();
  if (employeeError || !employee || employee.deleted_at || employee.status !== 'active') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active employee.', 400);
  }

  const centralSvc = createInventoryCentralQrsService(supabase);
  const stockRoom = await centralSvc.getByKind('stock_room');
  const insideLab = await centralSvc.getByKind('inside_lab');
  if (stockRoom.status !== 'active' || insideLab.status !== 'active') {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Stock room or Inside lab area is inactive.',
      400,
    );
  }
  if (requireFromCentralId && requireFromCentralId !== stockRoom.id) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Scan the Stock room usage area QR.', 400);
  }

  const { data: current, error: currentError } = await supabase
    .from('inventory_lots')
    .select(LOT_SELECT)
    .eq('id', lotId)
    .single();
  if (currentError || !current) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Lot not found.', 404);
  }
  const lot = mapLot(current as LotRow);
  if (!lot.volumeRecorded) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Record the tube volume before transferring it.',
      400,
    );
  }
  if (lot.status !== 'active' || lot.remainingQty <= 0) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Only active lots with stock can be transferred.',
      400,
    );
  }
  if (lot.centralQrId !== stockRoom.id) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Only lots currently in the Stock room can be transferred to Inside lab.',
      400,
    );
  }

  const noteText = (notes ?? '').trim() || `Transfer ${stockRoom.name} → ${insideLab.name}`;

  const { data: updated, error: updateError } = await supabase
    .from('inventory_lots')
    .update({ central_qr_id: insideLab.id })
    .eq('id', lotId)
    .eq('central_qr_id', stockRoom.id)
    .eq('status', 'active')
    .select(LOT_SELECT)
    .single();
  if (updateError || !updated) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Lot already moved or changed — refresh and try again.',
      409,
    );
  }

  const { error: movementError } = await supabase.from('inventory_movements').insert({
    lot_id: lotId,
    movement_type: 'transfer',
    qty: lot.remainingQty,
    qty_before: lot.remainingQty,
    qty_after: lot.remainingQty,
    unit: lot.unit,
    employee_id: employeeId,
    notes: noteText,
    created_by: createdBy,
  });
  if (movementError) {
    // Best-effort rollback of the area move if ledger insert fails.
    await supabase
      .from('inventory_lots')
      .update({ central_qr_id: stockRoom.id })
      .eq('id', lotId)
      .eq('central_qr_id', insideLab.id);
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      movementError.message ?? 'Transfer recorded stock move but failed to write history.',
      500,
    );
  }

  const mapped = mapLot(updated as LotRow);
  await writeAuditLog(supabase, {
    actorId,
    action: 'inventory_lot.transfer_inside_lab',
    entityType: 'inventory_lot',
    entityId: lotId,
    newValues: {
      lotCode: mapped.lotCode,
      fromCentralQrId: stockRoom.id,
      toCentralQrId: insideLab.id,
      remainingQty: mapped.remainingQty,
      employeeId,
      notes: noteText,
    },
    ...meta,
  });

  return {
    lot: mapped,
    fromArea: stockRoom.name,
    toArea: insideLab.name,
  };
}
