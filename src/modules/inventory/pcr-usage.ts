import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { convertLabQty, MANUAL_PROTOCOL_UNITS, normalizeManualUnit } from './lab-units';
import { abortUnrecordedUsage, labIssueFailureMessage, type IssuedLotQty } from './lab-usage-stock';
import { displayLabId, displayManufacturerLot } from './lot-identity';
import { isMasterMixLotName } from './master-mix-lots';
import { loadUserAddedLotRoles } from './user-added-roles';
import type {
  InventoryLabUsageComponentLine,
  InventoryPcrStockItem,
  InventoryPcrStockVial,
  InventoryPublicPcrStock,
  InventoryUserAddedRole,
} from './types';

export type PcrStockRole = 'master_mix' | 'nfw' | 'depc' | 'primer' | 'dna';

export type PcrPrimerInput = {
  lotId: string;
  volumePerReaction: number;
  unit?: string | null;
  target?: string | null;
};

export type PcrPrimerAssay = 'singleplex' | 'multiplex';

export const PCR_MULTIPLEX_MIN_TARGETS = 2;
export const PCR_MULTIPLEX_MAX_TARGETS = 20;
export const PCR_MULTIPLEX_TARGETS = [
  ...Array.from({ length: PCR_MULTIPLEX_MAX_TARGETS }, (_, index) => `Target ${index + 1}`),
  'IC 225bp',
  'IC 100bp',
] as const;

const PCR_MULTIPLEX_TARGET_SET = new Set<string>(PCR_MULTIPLEX_TARGETS);

export function pcrMultiplexTargetOrder(target: string): number {
  return PCR_MULTIPLEX_TARGETS.indexOf(target as (typeof PCR_MULTIPLEX_TARGETS)[number]);
}

export type PcrUsageInput = {
  recipeCatalogItemId: string | null;
  masterMixCatalogItemId?: string | null;
  masterMixLotId?: string | null;
  masterMixVolumePerReaction: number;
  masterMixUnit: string;
  quantityMultiplier: number;
  nfwUsed?: boolean | null;
  nfwKind?: 'nfw' | 'depc' | null;
  nfwLotId?: string | null;
  nfwVolumePerReaction?: number | null;
  nfwUnit?: string | null;
  primerUsed?: boolean | null;
  primerAssay?: PcrPrimerAssay | null;
  primerTargetCount?: number | null;
  primers?: PcrPrimerInput[] | null;
  dnaSource?: 'inventory' | 'manual' | null;
  dnaLotId?: string | null;
  dnaSampleName?: string | null;
  dnaVolumePerReaction?: number | null;
  dnaUnit?: string | null;
};

type CatalogRow = {
  id: string;
  name: string;
  unit: string;
  status: string;
};

type LotRow = {
  id: string;
  lab_id: string | null;
  lot_code: string;
  manufacturer_lot: string | null;
  lot_seq: number | null;
  catalog_item_id: string;
  remaining_qty: number | string;
  volume_recorded?: boolean | null;
  unit: string;
  status: string;
  expiry_date: string | null;
  central_qr_id: string | null;
  assigned_employee_id?: string | null;
  master_mix_lot_id?: string | null;
  inventory_catalog_items?: { name: string } | { name: string }[] | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function catalogName(row: LotRow): string {
  return one(row.inventory_catalog_items)?.name ?? '';
}

export function isDepcName(name: string): boolean {
  return /\bdepc\b/i.test(name);
}

export function isNfwName(name: string): boolean {
  const value = name.trim().toLowerCase();
  if (isDepcName(value)) return false;
  return value === 'nfw' || /nuclease[-\s]?free/.test(value);
}

export function isPrimerName(name: string): boolean {
  return /\bprimers?\b/i.test(name);
}

export function resolvePcrPrimerAssay(input: {
  primerUsed?: boolean | null;
  primerAssay?: string | null;
  primerTargetCount?: number | null;
  primers?: PcrPrimerInput[] | null;
}): {
  assay: PcrPrimerAssay | null;
  targetCount: number;
  primers: PcrPrimerInput[];
  targets: string[];
} {
  if (!input.primerUsed) {
    return { assay: null, targetCount: 0, primers: [], targets: [] };
  }
  const assay = input.primerAssay === 'multiplex' || input.primerAssay === 'singleplex'
    ? input.primerAssay
    : null;
  if (!assay) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Choose singleplex or multiplex.',
      400,
    );
  }
  const primers = input.primers ?? [];
  if (assay === 'singleplex') {
    if (primers.length !== 1) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Singleplex uses one primer.',
        400,
      );
    }
    return { assay, targetCount: 1, primers, targets: [] };
  }
  const targetCount = Number(input.primerTargetCount);
  if (
    !Number.isInteger(targetCount) ||
    targetCount < PCR_MULTIPLEX_MIN_TARGETS ||
    targetCount > PCR_MULTIPLEX_MAX_TARGETS
  ) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `Multiplex needs ${PCR_MULTIPLEX_MIN_TARGETS} to ${PCR_MULTIPLEX_MAX_TARGETS} targets.`,
      400,
    );
  }
  if (primers.length !== targetCount) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `Select ${targetCount} targets and one primer for each selected target.`,
      400,
    );
  }
  const seen = new Set<string>();
  const resolved = primers.map((primer) => {
    const target = (primer.target ?? '').trim();
    if (!PCR_MULTIPLEX_TARGET_SET.has(target)) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Choose each multiplex target from Target 1 to Target 20, IC 225bp, or IC 100bp.',
        400,
      );
    }
    if (seen.has(target)) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${target} is selected more than once.`,
        400,
      );
    }
    seen.add(target);
    return { ...primer, target };
  });
  resolved.sort(
    (left, right) => pcrMultiplexTargetOrder(left.target) - pcrMultiplexTargetOrder(right.target),
  );
  return {
    assay,
    targetCount,
    primers: resolved,
    targets: resolved.map((primer) => primer.target),
  };
}

export function pcrPrimerAssayNote(
  assay: PcrPrimerAssay | null,
  targetCount: number,
  targets: string[] = [],
): string {
  if (!assay) return '';
  if (assay === 'singleplex') return 'Singleplex · 1 target';
  const selected = targets.length ? ` · ${targets.join(', ')}` : '';
  return `Multiplex · ${targetCount} targets${selected}`;
}

export function isDnaTemplateName(name: string): boolean {
  const value = name.trim().toLowerCase();
  if (
    /(polymerase|ladder|marker|ligase|glycosylase|\bkit\b|primer|master\s*mix|binding buffer|elution|lysis|wash buffer|loading dye|\bstain\b|\bdye\b|\bbuffer\b|\bgel\b)/.test(
      value,
    )
  ) {
    return false;
  }
  return /\bdna\b/.test(value) || /\btemplate\b/.test(value) || /extracted/.test(value);
}

export function isMasterMixStockName(name: string): boolean {
  if (/\bbuffer\b/i.test(name) || /\bkit\b/i.test(name) || /\bligase\b/i.test(name)) return false;
  return /(master\s*mix|polymerase|\btaq\b|phusion|klen)/i.test(name);
}

function roleForCatalogName(
  name: string,
  linkedMasterMixIds: Set<string>,
  catalogItemId: string,
): PcrStockRole | null {
  if (linkedMasterMixIds.has(catalogItemId) || isMasterMixStockName(name)) return 'master_mix';
  if (isDepcName(name)) return 'depc';
  if (isNfwName(name)) return 'nfw';
  if (isPrimerName(name)) return 'primer';
  if (isDnaTemplateName(name)) return 'dna';
  return null;
}

function mapVial(row: LotRow, userAdded = false): InventoryPcrStockVial {
  return {
    lotId: row.id,
    labId: displayLabId(row.lab_id, row.lot_code),
    manufacturerLot: displayManufacturerLot(row.manufacturer_lot),
    lotSeq: Number(row.lot_seq) || 0,
    catalogItemId: row.catalog_item_id,
    catalogItemName: catalogName(row),
    remainingQty: Number(row.remaining_qty) || 0,
    unit: row.unit,
    expiryDate: row.expiry_date,
    userAdded,
  };
}

function isPcrRole(role: InventoryUserAddedRole | undefined): role is PcrStockRole {
  return (
    role === 'master_mix' ||
    role === 'nfw' ||
    role === 'depc' ||
    role === 'primer' ||
    role === 'dna'
  );
}

function requirePositiveVolume(value: number | null | undefined, label: string): number {
  const qty = Number(value);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `${label} must be a positive number.`,
      400,
    );
  }
  return Math.round(qty * 10000) / 10000;
}

function requireUnit(value: string | null | undefined, label: string): string {
  const unit = normalizeManualUnit((value ?? 'ul').trim() || 'ul');
  if (!MANUAL_PROTOCOL_UNITS.has(unit)) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `${label} unit must be one of mg, g, ul, ml, l.`,
      400,
    );
  }
  return unit;
}

function masterMixVialVisible(row: LotRow, employeeId: string): boolean {
  if (!isMasterMixLotName(catalogName(row))) return true;
  return Boolean(employeeId) && row.assigned_employee_id === employeeId;
}

export async function listPublicPcrStock(
  supabase: HrDataClient,
  centralQrId: string,
  employeeId = '',
): Promise<InventoryPublicPcrStock> {
  const { data: activityRows, error: activityError } = await supabase
    .from('inventory_lab_activities')
    .select('id')
    .eq('usage_mode', 'pcr')
    .eq('status', 'active');
  if (activityError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load PCR master mixes.', 500);
  }
  const activityIds = ((activityRows ?? []) as Array<{ id: string }>).map((row) => row.id);
  const { data: recipeRows, error: recipeError } = activityIds.length
    ? await supabase
        .from('inventory_lab_recipes')
        .select('id, name, activity_id')
        .eq('status', 'active')
        .in('activity_id', activityIds)
        .order('sort_order')
        .order('name')
    : { data: [], error: null };
  if (recipeError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load PCR master mixes.', 500);
  }
  const recipeIds = ((recipeRows ?? []) as Array<{ id: string; name: string }>).map(
    (row) => row.id,
  );
  const { data: componentRows, error: componentError } = recipeIds.length
    ? await supabase
        .from('inventory_lab_recipe_components')
        .select('recipe_id, catalog_item_id, inventory_catalog_items(name)')
        .in('recipe_id', recipeIds)
    : { data: [], error: null };
  if (componentError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load PCR master mixes.', 500);
  }
  const catalogByRecipe = new Map<string, { catalogItemId: string; catalogItemName: string }>();
  for (const row of (componentRows ?? []) as Array<{
    recipe_id: string;
    catalog_item_id: string | null;
    inventory_catalog_items?: { name: string } | { name: string }[] | null;
  }>) {
    if (!row.catalog_item_id || catalogByRecipe.has(row.recipe_id)) continue;
    catalogByRecipe.set(row.recipe_id, {
      catalogItemId: row.catalog_item_id,
      catalogItemName: one(row.inventory_catalog_items)?.name ?? '',
    });
  }
  const recipes = ((recipeRows ?? []) as Array<{ id: string; name: string }>).map((row) => {
    const linked = catalogByRecipe.get(row.id);
    return {
      id: row.id,
      name: row.name,
      catalogItemId: linked?.catalogItemId ?? null,
      catalogItemName: linked?.catalogItemName ?? '',
    };
  });
  const linkedMasterMixIds = new Set(
    recipes.map((recipe) => recipe.catalogItemId).filter((id): id is string => Boolean(id)),
  );

  const { data: catalogRows, error: catalogError } = await supabase
    .from('inventory_catalog_items')
    .select('id, name, unit, status')
    .eq('status', 'active')
    .order('name');
  if (catalogError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load PCR catalog items.', 500);
  }

  const pcrLotSelect = (withVolume: boolean) =>
    `id, lab_id, lot_code, manufacturer_lot, lot_seq, catalog_item_id, remaining_qty, ${withVolume ? 'volume_recorded, ' : ''}unit, status, expiry_date, central_qr_id, assigned_employee_id, master_mix_lot_id, inventory_catalog_items(name)`;
  let { data: lotRows, error: lotError } = await supabase
    .from('inventory_lots')
    .select(pcrLotSelect(true))
    .eq('central_qr_id', centralQrId)
    .eq('status', 'active')
    .gt('remaining_qty', 0)
    .order('lot_seq', { ascending: true });
  if (lotError?.message?.includes('volume_recorded')) {
    ({ data: lotRows, error: lotError } = await supabase
      .from('inventory_lots')
      .select(pcrLotSelect(false))
      .eq('central_qr_id', centralQrId)
      .eq('status', 'active')
      .gt('remaining_qty', 0)
      .order('lot_seq', { ascending: true }));
  }
  if (lotError) {
    throw new AppError(
      API_ERROR_CODES.SERVICE_UNAVAILABLE,
      lotError.message?.includes('lab_id')
        ? 'Apply migration 133_inventory_lab_id_pcr_vials.sql before recording PCR vials.'
        : lotError.message?.includes('assigned_employee_id')
          ? 'Apply migration 152_inventory_master_mix_lots.sql before recording PCR vials.'
          : 'Failed to load Inside lab vials.',
      lotError.message?.includes('lab_id') || lotError.message?.includes('assigned_employee_id')
        ? 503
        : 500,
    );
  }

  const lotList = ((lotRows ?? []) as LotRow[]).filter(
    (row) => row.volume_recorded !== false && masterMixVialVisible(row, employeeId.trim()),
  );
  const userAddedRoles = await loadUserAddedLotRoles(
    supabase,
    lotList.map((row) => row.id),
  );

  const vialsByItem = new Map<string, InventoryPcrStockVial[]>();
  for (const row of lotList) {
    const list = vialsByItem.get(row.catalog_item_id) ?? [];
    list.push(mapVial(row, userAddedRoles.has(row.id)));
    vialsByItem.set(row.catalog_item_id, list);
  }

  const items: Record<PcrStockRole, InventoryPcrStockItem[]> = {
    master_mix: [],
    nfw: [],
    depc: [],
    primer: [],
    dna: [],
  };

  const placedLots = new Set<string>();
  for (const catalog of (catalogRows ?? []) as CatalogRow[]) {
    const role = roleForCatalogName(catalog.name, linkedMasterMixIds, catalog.id);
    if (!role) continue;
    const vials = vialsByItem.get(catalog.id) ?? [];
    if (!vials.length) continue;
    items[role].push({
      id: catalog.id,
      name: catalog.name,
      unit: catalog.unit,
      vials,
    });
    for (const vial of vials) placedLots.add(vial.lotId);
  }

  const catalogById = new Map(((catalogRows ?? []) as CatalogRow[]).map((row) => [row.id, row]));
  for (const row of lotList) {
    const addedRole = userAddedRoles.get(row.id);
    if (!isPcrRole(addedRole) || placedLots.has(row.id)) continue;
    const catalog = catalogById.get(row.catalog_item_id);
    const existing = items[addedRole].find((item) => item.id === row.catalog_item_id);
    const vial = mapVial(row, true);
    if (existing) {
      existing.vials.push(vial);
    } else {
      items[addedRole].push({
        id: row.catalog_item_id,
        name: catalog?.name || catalogName(row),
        unit: catalog?.unit || row.unit,
        vials: [vial],
      });
    }
    placedLots.add(row.id);
  }

  return {
    recipes,
    masterMixItems: items.master_mix,
    nfwItems: items.nfw,
    depcItems: items.depc,
    primerItems: items.primer,
    dnaItems: items.dna,
  };
}

async function loadInsideLabLot(
  supabase: HrDataClient,
  centralQrId: string,
  lotId: string,
  label: string,
  employeeId = '',
): Promise<LotRow> {
  const lotSelect = (withVolume: boolean) =>
    `id, lab_id, lot_code, manufacturer_lot, lot_seq, catalog_item_id, remaining_qty, ${withVolume ? 'volume_recorded, ' : ''}unit, status, expiry_date, central_qr_id, assigned_employee_id, master_mix_lot_id, inventory_catalog_items(name)`;
  let { data, error } = await supabase
    .from('inventory_lots')
    .select(lotSelect(true))
    .eq('id', lotId)
    .maybeSingle();
  if (error?.message?.includes('volume_recorded')) {
    ({ data, error } = await supabase
      .from('inventory_lots')
      .select(lotSelect(false))
      .eq('id', lotId)
      .maybeSingle());
  }
  if (error || !data) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `Select the ${label} vial.`, 400);
  }
  const lot = data as LotRow;
  if (lot.central_qr_id !== centralQrId) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `${label} vial must be Inside lab stock.`,
      400,
    );
  }
  if (lot.volume_recorded === false) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `${label} vial volume has not been recorded.`,
      400,
    );
  }
  if (lot.status !== 'active' || Number(lot.remaining_qty) <= 0) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} vial has no stock left.`, 400);
  }
  if (label === 'Master mix' && isMasterMixLotName(catalogName(lot))) {
    if (!employeeId || lot.assigned_employee_id !== employeeId) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Select a master mix vial allotted to this employee.',
        400,
      );
    }
  }
  return lot;
}

function lineFromLot(
  lot: LotRow,
  name: string,
  volumePerReaction: number,
  unit: string,
  quantityMultiplier: number,
): InventoryLabUsageComponentLine {
  const total = Math.round(volumePerReaction * quantityMultiplier * 10000) / 10000;
  const labId = displayLabId(lot.lab_id, lot.lot_code);
  const manufacturerLot = displayManufacturerLot(lot.manufacturer_lot);
  const lotSeq = Number(lot.lot_seq) || 0;
  const identity = [labId, `Lot ${manufacturerLot}`, lotSeq ? `Vial ${lotSeq}` : '']
    .filter(Boolean)
    .join(' · ');
  return {
    name,
    quantityValue: total,
    quantityUnit: unit,
    notes: `${volumePerReaction} ${unit} × ${quantityMultiplier} reactions · ${identity}`,
    catalogItemId: lot.catalog_item_id,
    catalogItemName: catalogName(lot),
    lotId: lot.id,
    labId,
    manufacturerLot,
    lotSeq,
    qtyDeducted: null,
  };
}

export async function buildPcrUsageLines(
  supabase: HrDataClient,
  centralQrId: string,
  input: PcrUsageInput,
  employeeId = '',
): Promise<InventoryLabUsageComponentLine[]> {
  const masterLotId = (input.masterMixLotId ?? '').trim();
  if (!masterLotId) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the master mix vial.', 400);
  }
  const masterLot = await loadInsideLabLot(
    supabase,
    centralQrId,
    masterLotId,
    'Master mix',
    employeeId,
  );
  const expectedCatalogId = (
    input.recipeCatalogItemId ??
    input.masterMixCatalogItemId ??
    ''
  ).trim();
  if (!expectedCatalogId) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Select the catalog item for this master mix.',
      400,
    );
  }
  const userAddedRoles = await loadUserAddedLotRoles(supabase, [
    masterLotId,
    input.nfwLotId ?? '',
    input.dnaLotId ?? '',
    ...(input.primers ?? []).map((primer) => primer.lotId),
  ]);
  const masterAdded = userAddedRoles.get(masterLot.id) === 'master_mix';
  if (
    input.recipeCatalogItemId &&
    masterLot.catalog_item_id !== input.recipeCatalogItemId &&
    !masterAdded
  ) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Selected vial does not belong to this master mix.',
      400,
    );
  }
  if (
    !input.recipeCatalogItemId &&
    masterLot.catalog_item_id !== expectedCatalogId &&
    !masterAdded
  ) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Selected vial does not belong to the chosen master mix item.',
      400,
    );
  }
  if (!input.recipeCatalogItemId && !masterAdded && !isMasterMixStockName(catalogName(masterLot))) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Selected vial is not a master mix.', 400);
  }

  const lines: InventoryLabUsageComponentLine[] = [
    lineFromLot(
      masterLot,
      catalogName(masterLot) || 'Master mix',
      input.masterMixVolumePerReaction,
      input.masterMixUnit,
      input.quantityMultiplier,
    ),
  ];

  if (input.nfwUsed) {
    const kind = input.nfwKind === 'depc' ? 'depc' : input.nfwKind === 'nfw' ? 'nfw' : null;
    if (!kind) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose NFW or DEPC.', 400);
    }
    const lotId = (input.nfwLotId ?? '').trim();
    if (!lotId) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        kind === 'depc' ? 'Select the DEPC vial.' : 'Select the NFW vial.',
        400,
      );
    }
    const lot = await loadInsideLabLot(
      supabase,
      centralQrId,
      lotId,
      kind === 'depc' ? 'DEPC' : 'NFW',
    );
    const name = catalogName(lot);
    const waterAdded = userAddedRoles.get(lot.id) === kind;
    if (kind === 'depc' && !isDepcName(name) && !waterAdded) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Selected vial is not DEPC.', 400);
    }
    if (kind === 'nfw' && !isNfwName(name) && !waterAdded) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Selected vial is not nuclease-free water.',
        400,
      );
    }
    const volume = requirePositiveVolume(
      input.nfwVolumePerReaction,
      kind === 'depc' ? 'DEPC volume' : 'NFW volume',
    );
    const unit = requireUnit(input.nfwUnit, kind === 'depc' ? 'DEPC' : 'NFW');
    lines.push(lineFromLot(lot, name, volume, unit, input.quantityMultiplier));
  }

  if (input.primerUsed) {
    const resolved = resolvePcrPrimerAssay(input);
    for (const [index, primer] of resolved.primers.entries()) {
      const lotId = (primer.lotId ?? '').trim();
      const target = resolved.assay === 'multiplex' ? (primer.target ?? '').trim() : '';
      const label =
        resolved.assay === 'multiplex' ? `${target} primer` : `Primer ${index + 1}`;
      if (!lotId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `Select ${label.toLowerCase()}.`, 400);
      }
      const lot = await loadInsideLabLot(supabase, centralQrId, lotId, label);
      const name = catalogName(lot);
      if (!isPrimerName(name) && userAddedRoles.get(lot.id) !== 'primer') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `Selected vial is not a primer.`, 400);
      }
      const volume = requirePositiveVolume(primer.volumePerReaction, `${label} volume`);
      const unit = requireUnit(primer.unit, label);
      const lineName = resolved.assay === 'multiplex' ? `${target} · ${name}` : name;
      const line = lineFromLot(lot, lineName, volume, unit, input.quantityMultiplier);
      if (resolved.assay === 'multiplex') {
        line.notes = `${target} · ${line.notes}`;
      }
      lines.push(line);
    }
  }

  const dnaSource =
    input.dnaSource === 'manual' ? 'manual' : input.dnaSource === 'inventory' ? 'inventory' : null;
  if (!dnaSource) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Choose inventory DNA or manually extracted DNA.',
      400,
    );
  }
  const dnaVolume = requirePositiveVolume(input.dnaVolumePerReaction, 'DNA template volume');
  const dnaUnit = requireUnit(input.dnaUnit, 'DNA template');
  const dnaTotal = Math.round(dnaVolume * input.quantityMultiplier * 10000) / 10000;
  if (dnaSource === 'manual') {
    const sampleName = (input.dnaSampleName ?? '').trim();
    if (!sampleName) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Enter the manually extracted DNA sample name.',
        400,
      );
    }
    lines.push({
      name: `Manual DNA · ${sampleName}`,
      quantityValue: dnaTotal,
      quantityUnit: dnaUnit,
      notes: `${dnaVolume} ${dnaUnit} × ${input.quantityMultiplier} reactions · manually extracted DNA`,
      catalogItemId: null,
      catalogItemName: '',
      lotId: null,
      labId: '',
      manufacturerLot: '',
      lotSeq: null,
      qtyDeducted: null,
    });
  } else {
    const lotId = (input.dnaLotId ?? '').trim();
    if (!lotId) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the DNA template vial.', 400);
    }
    const lot = await loadInsideLabLot(supabase, centralQrId, lotId, 'DNA template');
    const name = catalogName(lot);
    if (!isDnaTemplateName(name) && userAddedRoles.get(lot.id) !== 'dna') {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Selected vial is not a DNA template.',
        400,
      );
    }
    lines.push(lineFromLot(lot, name, dnaVolume, dnaUnit, input.quantityMultiplier));
  }

  return lines;
}

export async function deductPcrUsageLines(
  supabase: HrDataClient,
  input: {
    employeeId: string;
    activityName: string;
    runLabel: string;
    quantityMultiplier: number;
    lines: InventoryLabUsageComponentLine[];
  },
): Promise<{ lines: InventoryLabUsageComponentLine[]; issued: IssuedLotQty[] }> {
  const neededByLot = new Map<string, { qty: number; unit: string; name: string }>();
  for (const line of input.lines) {
    if (!line.lotId || line.quantityValue === null || line.quantityValue <= 0) continue;
    const current = neededByLot.get(line.lotId);
    if (!current) {
      neededByLot.set(line.lotId, {
        qty: line.quantityValue,
        unit: line.quantityUnit,
        name: line.name,
      });
      continue;
    }
    const added = convertLabQty(line.quantityValue, line.quantityUnit, current.unit);
    if (added === null) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `Cannot combine ${line.name} with another use of the same vial.`,
        400,
      );
    }
    current.qty = Math.round((current.qty + added) * 10000) / 10000;
  }

  const planned: Array<{ lotId: string; take: number; name: string; labId: string }> = [];
  for (const [lotId, need] of neededByLot) {
    let { data, error } = await supabase
      .from('inventory_lots')
      .select('id, remaining_qty, volume_recorded, unit, lab_id, lot_code, status')
      .eq('id', lotId)
      .maybeSingle();
    if (error?.message?.includes('volume_recorded')) {
      ({ data, error } = await supabase
        .from('inventory_lots')
        .select('id, remaining_qty, unit, lab_id, lot_code, status')
        .eq('id', lotId)
        .maybeSingle());
    }
    if (error || !data) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `Stock is not available for ${need.name}.`,
        400,
      );
    }
    const lot = data as {
      remaining_qty: number | string;
      volume_recorded?: boolean | null;
      unit: string;
      lab_id: string | null;
      lot_code: string;
      status: string;
    };
    if (lot.volume_recorded === false) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${need.name} vial volume has not been recorded.`,
        400,
      );
    }
    const needInLotUnit = convertLabQty(need.qty, need.unit, lot.unit);
    if (needInLotUnit === null) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${need.name} vial unit ${lot.unit} does not match ${need.unit}.`,
        400,
      );
    }
    const take = Math.round(needInLotUnit * 10000) / 10000;
    if (lot.status !== 'active' || Number(lot.remaining_qty) + 0.0001 < take) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${displayLabId(lot.lab_id, lot.lot_code)} does not have enough ${need.name}. Need ${take} ${lot.unit}, vial has ${lot.remaining_qty} ${lot.unit}.`,
        400,
      );
    }
    planned.push({
      lotId,
      take,
      name: need.name,
      labId: displayLabId(lot.lab_id, lot.lot_code),
    });
  }

  const issued: IssuedLotQty[] = [];
  for (const plan of planned) {
    const { error: rpcError } = await supabase.rpc('inventory_issue_lot', {
      p_lot_id: plan.lotId,
      p_qty: plan.take,
      p_employee_id: input.employeeId,
      p_notes: `Lab usage · ${input.activityName} · ${input.runLabel} · ${input.quantityMultiplier}X`,
      p_created_by: null,
      p_prep_session_id: null,
    });
    if (rpcError) {
      return abortUnrecordedUsage(supabase, {
        message: labIssueFailureMessage(
          rpcError.message,
          `Could not deduct ${plan.name} from ${plan.labId}.`,
        ),
        issued,
        employeeId: input.employeeId,
      });
    }
    issued.push({ lotId: plan.lotId, qty: plan.take });
  }

  return {
    issued,
    lines: input.lines.map((line) => ({
      ...line,
      qtyDeducted:
        line.lotId && line.quantityValue !== null && line.quantityValue > 0
          ? line.quantityValue
          : null,
    })),
  };
}
