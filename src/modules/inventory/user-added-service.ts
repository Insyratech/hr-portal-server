import { randomBytes } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { todayInIst } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canManageLots, type RequestMeta } from './access';
import { createInventoryCentralQrsService } from './central-qrs-service';
import {
  isDepcName,
  isDnaTemplateName,
  isMasterMixStockName,
  isNfwName,
  isPrimerName,
  type PcrStockRole,
} from './pcr-usage';
import { kitMatchesWorkType } from './kit-usage';
import {
  allocateLabIds,
  displayLabId,
  labIdTaken,
  nextLotSeq,
  requireLotOrLabId,
} from './lot-identity';
import { ensureItemLabId } from './item-lots';
import { isKitCategory, KIT_REACTION_UNIT } from './lot-receipt';
import {
  assignMasterMixVial,
  isMasterMixLotName,
  linkMasterMixVials,
  MASTER_MIX_FRIDGE_LOCATION,
} from './master-mix-lots';
import { MANUAL_PROTOCOL_UNITS, normalizeManualUnit } from './lab-units';
import { isMissingUserAddedTable, isUserAddedRole } from './user-added-roles';
import type {
  InventoryCentralQrKind,
  InventoryEmployeeOption,
  InventoryUserAddedItem,
  InventoryUserAddedRole,
} from './types';

const MIGRATION_MESSAGE =
  'Apply migration 141_inventory_user_added_items.sql before adding items from the QR form.';

type CategoryRow = {
  id: string;
  code: string;
  name: string;
  deduction_mode: 'measured' | 'box';
  default_alert_mode: 'reorder' | 'velocity' | 'both';
  default_reorder_qty: number | string | null;
  default_velocity_days: number;
  default_expiry_lead_days: number;
};

type CatalogRow = {
  id: string;
  name: string;
  catalog_number: string | null;
  cas_number: string | null;
  unit: string;
  status: string;
  category_id: string;
  inventory_categories?:
    | { id: string; code: string; name: string; deduction_mode: string }
    | { id: string; code: string; name: string; deduction_mode: string }[]
    | null;
};

type LocationRow = {
  id: string;
  name: string;
  code: string;
  location_type: string;
  status: string;
};

export type UserAddedLookupMatch = {
  catalogItemId: string;
  name: string;
  catalogNumber: string;
  casNumber: string;
  unit: string;
  categoryId: string;
  categoryName: string;
  deductionMode: 'measured' | 'box';
};

export type UserAddedLookup = {
  found: boolean;
  catalogItemId: string | null;
  name: string;
  catalogNumber: string;
  casNumber: string;
  unit: string;
  categoryId: string | null;
  categoryName: string;
  deductionMode: 'measured' | 'box' | null;
  matches: UserAddedLookupMatch[];
};

export type UserAddedCreateInput = {
  employeeId: string;
  role: string;
  catalogItemId?: string;
  catalogNumber?: string;
  name?: string;
  casNumber?: string;
  categoryId?: string;
  lotNumber?: string;
  labId?: string;
  remainingQty: number;
  unit?: string;
  locationId: string;
  sizeLabel?: string;
  activityName?: string;
  usageMode?: string;
};

export type UserAddedCreateResult = {
  catalogItemId: string;
  catalogItemName: string;
  catalogCreated: boolean;
  lotId: string | null;
  plasticStockId: string | null;
  labId: string;
  remainingQty: number;
  unit: string;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function normalizeCatalogNumber(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

export function normalizeCatalogName(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

function requireRole(value: string): InventoryUserAddedRole {
  const role = value.trim();
  if (!isUserAddedRole(role)) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Choose where this item should be added.',
      400,
    );
  }
  return role;
}

function pcrRoleNameOk(role: PcrStockRole, name: string): boolean {
  if (role === 'master_mix') return isMasterMixStockName(name);
  if (role === 'nfw') return isNfwName(name);
  if (role === 'depc') return isDepcName(name);
  if (role === 'primer') return isPrimerName(name);
  return isDnaTemplateName(name);
}

function pcrRoleHint(role: PcrStockRole): string {
  if (role === 'master_mix') return 'Use a master mix or polymerase name.';
  if (role === 'nfw') return 'Use a nuclease-free water name.';
  if (role === 'depc') return 'Use a DEPC water name.';
  if (role === 'primer') return 'Use a name that includes primer.';
  return 'Use a DNA or template name.';
}

function newQrToken(): string {
  return randomBytes(24).toString('base64url');
}

function newPlasticStockCode(now = new Date()): string {
  const stamp = todayInIst(now).replaceAll('-', '');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `PLS-${stamp}-${suffix}`;
}

async function requirePublicCentral(
  supabase: HrDataClient,
  token: string,
): Promise<{ id: string; kind: InventoryCentralQrKind; status: string }> {
  const qrToken = token.trim();
  if (!qrToken) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Unknown usage area.', 404);
  }
  const { data, error } = await supabase
    .from('inventory_central_qrs')
    .select('id, kind, status')
    .eq('qr_token', qrToken)
    .maybeSingle();
  if (!error && data) {
    if (data.status !== 'active') {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This usage area is inactive.', 400);
    }
    if (data.kind === 'distilled_water') {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'The Distilled water QR records prepared water only.',
        400,
      );
    }
    return data as { id: string; kind: InventoryCentralQrKind; status: string };
  }

  const { data: station, error: stationError } = await supabase
    .from('inventory_stations')
    .select('id, status, name, inventory_locations(name, code)')
    .eq('qr_token', qrToken)
    .maybeSingle();
  if (stationError || !station) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Unknown usage area.', 404);
  }
  if (station.status !== 'active') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This station QR is inactive.', 400);
  }
  const location = one(
    station.inventory_locations as
      { name: string; code: string } | { name: string; code: string }[] | null,
  );
  const stationery = `${station.name ?? ''} ${location?.name ?? ''} ${location?.code ?? ''}`
    .toLowerCase()
    .includes('stationery');
  const kind: InventoryCentralQrKind = stationery ? 'stationery' : 'stock_room';
  const { data: central, error: centralError } = await supabase
    .from('inventory_central_qrs')
    .select('id, kind, status')
    .eq('kind', kind)
    .eq('status', 'active')
    .maybeSingle();
  if (centralError || !central) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'No usage area is available for this item.',
      400,
    );
  }
  return central as { id: string; kind: InventoryCentralQrKind; status: string };
}

async function requireActiveEmployee(supabase: HrDataClient, employeeId: string): Promise<void> {
  const id = employeeId.trim();
  if (!id) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select your name.', 400);
  }
  const { data, error } = await supabase
    .from('employees')
    .select('id, status, deleted_at')
    .eq('id', id)
    .maybeSingle();
  if (error || !data || data.status !== 'active' || data.deleted_at) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active employee.', 400);
  }
}

const CATALOG_LOOKUP_SELECT =
  'id, name, catalog_number, cas_number, unit, status, category_id, inventory_categories(id, code, name, deduction_mode)';

async function loadActiveCatalogRows(supabase: HrDataClient): Promise<CatalogRow[]> {
  const { data, error } = await supabase
    .from('inventory_catalog_items')
    .select(CATALOG_LOOKUP_SELECT)
    .eq('status', 'active');
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to look up the catalog item.', 500);
  }
  return (data ?? []) as CatalogRow[];
}

async function findCatalogByNumber(
  supabase: HrDataClient,
  catalogNumber: string,
): Promise<CatalogRow | null> {
  const key = normalizeCatalogNumber(catalogNumber).toLowerCase();
  if (!key) return null;
  const rows = await loadActiveCatalogRows(supabase);
  return (
    rows.find((row) => normalizeCatalogNumber(row.catalog_number).toLowerCase() === key) ?? null
  );
}

async function findCatalogsByName(supabase: HrDataClient, name: string): Promise<CatalogRow[]> {
  const key = normalizeCatalogName(name).toLowerCase();
  if (!key) return [];
  const rows = await loadActiveCatalogRows(supabase);
  return rows.filter((row) => normalizeCatalogName(row.name).toLowerCase() === key);
}

async function findCatalogById(
  supabase: HrDataClient,
  catalogItemId: string,
): Promise<CatalogRow | null> {
  const { data, error } = await supabase
    .from('inventory_catalog_items')
    .select(CATALOG_LOOKUP_SELECT)
    .eq('id', catalogItemId)
    .maybeSingle();
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the catalog item.', 500);
  }
  const catalog = data as CatalogRow | null;
  if (!catalog || catalog.status !== 'active') return null;
  return catalog;
}

function catalogDeductionMode(catalog: CatalogRow): 'measured' | 'box' {
  return one(catalog.inventory_categories)?.deduction_mode === 'box' ? 'box' : 'measured';
}

function mapLookupMatch(catalog: CatalogRow): UserAddedLookupMatch {
  const category = one(catalog.inventory_categories);
  return {
    catalogItemId: catalog.id,
    name: catalog.name,
    catalogNumber: normalizeCatalogNumber(catalog.catalog_number),
    casNumber: (catalog.cas_number ?? '').trim(),
    unit: catalog.unit,
    categoryId: catalog.category_id,
    categoryName: category?.name ?? '',
    deductionMode: catalogDeductionMode(catalog),
  };
}

function emptyLookup(name = '', catalogNumber = ''): UserAddedLookup {
  return {
    found: false,
    catalogItemId: null,
    name,
    catalogNumber,
    casNumber: '',
    unit: '',
    categoryId: null,
    categoryName: '',
    deductionMode: null,
    matches: [],
  };
}

function lookupFromCatalog(catalog: CatalogRow): UserAddedLookup {
  const match = mapLookupMatch(catalog);
  return {
    found: true,
    catalogItemId: match.catalogItemId,
    name: match.name,
    catalogNumber: match.catalogNumber,
    casNumber: match.casNumber,
    unit: match.unit,
    categoryId: match.categoryId,
    categoryName: match.categoryName,
    deductionMode: match.deductionMode,
    matches: [match],
  };
}

async function loadCategory(supabase: HrDataClient, categoryId: string): Promise<CategoryRow> {
  const { data, error } = await supabase
    .from('inventory_categories')
    .select(
      'id, code, name, deduction_mode, default_alert_mode, default_reorder_qty, default_velocity_days, default_expiry_lead_days',
    )
    .eq('id', categoryId)
    .maybeSingle();
  if (error || !data) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the type of material.', 400);
  }
  return data as CategoryRow;
}

async function resolveStockCentral(
  supabase: HrDataClient,
  scanned: { id: string; kind: InventoryCentralQrKind },
  location: LocationRow,
  deductionMode: 'measured' | 'box',
): Promise<string> {
  if (scanned.kind !== 'storage_guide') return scanned.id;

  const { data, error } = await supabase
    .from('inventory_central_qrs')
    .select('id, kind, status')
    .eq('status', 'active');
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load usage areas.', 500);
  }
  const areas = (data ?? []) as Array<{ id: string; kind: InventoryCentralQrKind }>;
  const byKind = (kind: InventoryCentralQrKind) => areas.find((row) => row.kind === kind)?.id ?? '';
  const locationKey = `${location.name} ${location.code} ${location.location_type}`.toLowerCase();
  if (deductionMode === 'box') {
    if (locationKey.includes('stationery')) return byKind('stationery') || byKind('stock_room');
    return byKind('stock_room') || byKind('stationery');
  }
  if (location.location_type === 'stock_room' || locationKey.includes('stock')) {
    return byKind('stock_room') || byKind('inside_lab');
  }
  return byKind('inside_lab') || byKind('stock_room');
}

function assertRoleMatchesCatalog(
  role: InventoryUserAddedRole,
  catalogName: string,
  category: { code: string; name: string; deductionMode: string },
  activityName: string,
  usageMode: string,
): void {
  if (role === 'plastic' || (role === 'storage_guide' && category.deductionMode === 'box')) {
    if (category.deductionMode !== 'box') {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'This item is not a pack item. Choose a plastic or stationery type.',
        400,
      );
    }
    return;
  }
  if (category.deductionMode !== 'measured') {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'This item is a pack item. Add it from a plastic or stationery list.',
      400,
    );
  }
  if (role === 'kit') {
    if (!isKitCategory(category.code, category.name)) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose the Kits type for a kit.', 400);
    }
    if (activityName && !kitMatchesWorkType(catalogName, activityName, usageMode)) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'This kit name does not match the selected work type.',
        400,
      );
    }
    return;
  }
  if (
    role === 'master_mix' ||
    role === 'nfw' ||
    role === 'depc' ||
    role === 'primer' ||
    role === 'dna'
  ) {
    if (!pcrRoleNameOk(role, catalogName)) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, pcrRoleHint(role), 400);
    }
  }
}

/** Default measured unit when a QR add form omits the unit. Primers and DNA are stored in ul. */
export function defaultUserAddedMeasuredUnit(role: string): string {
  return role === 'primer' || role === 'dna' ? 'ul' : 'ml';
}

export function createInventoryUserAddedService(supabase: HrDataClient) {
  return {
    async listOptions(token: string): Promise<{
      employees: InventoryEmployeeOption[];
      categories: Array<{
        id: string;
        code: string;
        name: string;
        deductionMode: 'measured' | 'box';
      }>;
      locations: Array<{ id: string; name: string; code: string }>;
    }> {
      await requirePublicCentral(supabase, token);
      const [employeeResult, categoryResult, locationResult] = await Promise.all([
        supabase
          .from('employees')
          .select('id, employee_code, full_name, email')
          .eq('status', 'active')
          .is('deleted_at', null)
          .order('full_name'),
        supabase
          .from('inventory_categories')
          .select('id, code, name, deduction_mode')
          .order('sort_order')
          .order('name'),
        supabase
          .from('inventory_locations')
          .select('id, name, code')
          .eq('status', 'active')
          .order('name'),
      ]);
      if (employeeResult.error || categoryResult.error || locationResult.error) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          'Failed to load the add-item form.',
          500,
        );
      }
      return {
        employees: (
          (employeeResult.data ?? []) as Array<{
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
        })),
        categories: (
          (categoryResult.data ?? []) as Array<{
            id: string;
            code: string;
            name: string;
            deduction_mode: 'measured' | 'box';
          }>
        ).map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          deductionMode: row.deduction_mode,
        })),
        locations: (
          (locationResult.data ?? []) as Array<{ id: string; name: string; code: string }>
        ).map((row) => ({
          id: row.id,
          name: row.name,
          code: row.code,
        })),
      };
    },

    async lookup(
      token: string,
      input: { catalogNumber?: string; name?: string },
    ): Promise<UserAddedLookup> {
      await requirePublicCentral(supabase, token);
      const number = normalizeCatalogNumber(input.catalogNumber);
      const name = normalizeCatalogName(input.name);
      if (number) {
        if (number.length > 128) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Catalogue number must be at most 128 characters.',
            400,
          );
        }
        const catalog = await findCatalogByNumber(supabase, number);
        return catalog ? lookupFromCatalog(catalog) : emptyLookup('', number);
      }
      if (!name) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Enter the catalogue number or the item name.',
          400,
        );
      }
      if (name.length > 200) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Item name must be at most 200 characters.',
          400,
        );
      }
      const matches = (await findCatalogsByName(supabase, name)).map(mapLookupMatch);
      if (matches.length === 1) {
        const catalog = await findCatalogById(supabase, matches[0]!.catalogItemId);
        return catalog ? lookupFromCatalog(catalog) : emptyLookup(name);
      }
      return {
        ...emptyLookup(name),
        matches,
      };
    },

    async create(
      token: string,
      input: UserAddedCreateInput,
      meta: RequestMeta = {},
    ): Promise<UserAddedCreateResult> {
      const scanned = await requirePublicCentral(supabase, token);
      const role = requireRole(input.role);
      await requireActiveEmployee(supabase, input.employeeId);

      const catalogNumber = normalizeCatalogNumber(input.catalogNumber);
      if (catalogNumber.length > 128) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Catalogue number must be at most 128 characters.',
          400,
        );
      }
      const requestedCatalogItemId = (input.catalogItemId ?? '').trim();
      const requestedName = normalizeCatalogName(input.name);

      const locationId = input.locationId.trim();
      if (!locationId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the storage location.', 400);
      }
      const { data: location, error: locationError } = await supabase
        .from('inventory_locations')
        .select('id, name, code, location_type, status')
        .eq('id', locationId)
        .maybeSingle();
      if (locationError || !location || (location as LocationRow).status !== 'active') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Select an active storage location.',
          400,
        );
      }
      const locationRow = location as LocationRow;

      const remainingQty = Number(input.remainingQty);
      if (!Number.isFinite(remainingQty) || remainingQty <= 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Remaining amount must be a positive number.',
          400,
        );
      }

      let catalog: CatalogRow | null = null;
      if (requestedCatalogItemId) {
        catalog = await findCatalogById(supabase, requestedCatalogItemId);
        if (!catalog) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Select an active catalog item.',
            400,
          );
        }
      } else if (catalogNumber) {
        catalog = await findCatalogByNumber(supabase, catalogNumber);
      } else if (requestedName) {
        const nameMatches = await findCatalogsByName(supabase, requestedName);
        const categoryId = (input.categoryId ?? '').trim();
        const scoped = categoryId
          ? nameMatches.filter((row) => row.category_id === categoryId)
          : nameMatches;
        if (scoped.length === 1) catalog = scoped[0]!;
        else if (scoped.length > 1) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'More than one catalog item has this name. Choose the matching item.',
            400,
          );
        }
      } else {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Enter the catalogue number or the item name.',
          400,
        );
      }

      let catalogCreated = false;
      let category: CategoryRow;

      if (catalog) {
        const catalogCategory = one(catalog.inventory_categories);
        if (!catalogCategory) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'This catalogue item has no type of material.',
            400,
          );
        }
        category = await loadCategory(supabase, catalog.category_id);
        assertRoleMatchesCatalog(
          role,
          catalog.name,
          {
            code: catalogCategory.code,
            name: catalogCategory.name,
            deductionMode: catalogCategory.deduction_mode,
          },
          (input.activityName ?? '').trim(),
          (input.usageMode ?? '').trim(),
        );
      } else {
        const name = requestedName;
        const casNumber = (input.casNumber ?? '').trim();
        const categoryId = (input.categoryId ?? '').trim();
        if (!name) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            catalogNumber
              ? 'This catalogue number is not in the catalog. Enter the item name.'
              : 'Enter the item name.',
            400,
          );
        }
        if (name.length > 200) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Item name must be at most 200 characters.',
            400,
          );
        }
        if (casNumber.length > 64) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'CAS number must be at most 64 characters.',
            400,
          );
        }
        if (!categoryId) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the type of material.', 400);
        }
        category = await loadCategory(supabase, categoryId);
        assertRoleMatchesCatalog(
          role,
          name,
          { code: category.code, name: category.name, deductionMode: category.deduction_mode },
          (input.activityName ?? '').trim(),
          (input.usageMode ?? '').trim(),
        );

        const unitForCatalog =
          role === 'kit'
            ? KIT_REACTION_UNIT
            : role === 'plastic' || category.deduction_mode === 'box'
              ? 'pack'
              : normalizeManualUnit((input.unit ?? '').trim() || defaultUserAddedMeasuredUnit(role));
        if (
          category.deduction_mode === 'measured' &&
          role !== 'kit' &&
          !MANUAL_PROTOCOL_UNITS.has(unitForCatalog)
        ) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Unit must be one of mg, g, ul, ml, l.',
            400,
          );
        }

        const { data: nameRows, error: nameError } = await supabase
          .from('inventory_catalog_items')
          .select('id, name')
          .eq('category_id', category.id);
        if (nameError) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check catalog names.', 500);
        }
        const nameClash = ((nameRows ?? []) as Array<{ id: string; name: string }>).find(
          (row) => row.name.trim().toLowerCase() === name.toLowerCase(),
        );
        if (nameClash) {
          throw new AppError(
            API_ERROR_CODES.CONFLICT,
            'A catalog item with this name already exists. Search by that item name.',
            409,
          );
        }

        const { data: created, error: createError } = await supabase
          .from('inventory_catalog_items')
          .insert({
            category_id: category.id,
            name,
            brand_name: '',
            catalog_number: catalogNumber,
            cas_number: casNumber,
            unit: unitForCatalog,
            default_qty_chips: [],
            alert_mode: category.default_alert_mode,
            reorder_qty: category.default_reorder_qty,
            velocity_days: category.default_velocity_days,
            expiry_lead_days: category.default_expiry_lead_days,
            notes: 'Added from QR because it was not listed.',
            status: 'active',
          })
          .select(
            'id, name, catalog_number, cas_number, unit, status, category_id, inventory_categories(id, code, name, deduction_mode)',
          )
          .single();
        if (createError || !created) {
          if (createError?.code === '23505') {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'A catalog item with this catalogue number or name already exists.',
              409,
            );
          }
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            createError?.message ?? 'Failed to create the catalog item.',
            500,
          );
        }
        catalog = created as CatalogRow;
        catalogCreated = true;
      }

      const deductionMode = category.deduction_mode;
      const centralQrId = await resolveStockCentral(supabase, scanned, locationRow, deductionMode);
      if (!centralQrId) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'No usage area is available for this item.',
          400,
        );
      }
      await createInventoryCentralQrsService(supabase).requireActiveId(centralQrId);

      let lotId: string | null = null;
      let plasticStockId: string | null = null;
      let labId = '';
      let unit = catalog.unit;
      let storedQty = remainingQty;

      try {
        if (deductionMode === 'box') {
          const boxes = Math.trunc(remainingQty);
          if (boxes !== remainingQty || boxes <= 0) {
            throw new AppError(
              API_ERROR_CODES.VALIDATION_ERROR,
              'Remaining packs must be a positive whole number.',
              400,
            );
          }
          const sizeLabel = (input.sizeLabel ?? '').trim();
          if (!sizeLabel) {
            throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Enter the size.', 400);
          }
          storedQty = boxes;
          unit = 'pack';
          const { data: inserted, error: insertError } = await supabase
            .from('inventory_plastic_stock')
            .insert({
              stock_code: newPlasticStockCode(),
              catalog_item_id: catalog.id,
              location_id: locationRow.id,
              central_qr_id: centralQrId,
              manufacturer: '',
              size_label: sizeLabel,
              attributes: {},
              boxes_on_hand: boxes,
              boxes_received: boxes,
              unit: 'pack',
              total_cost: 0,
              supplier_name: '',
              supplier_type: 'external',
              purchase_date: todayInIst(),
              qty_chips: [1, 2, 5],
              notes: 'Added from QR because it was not listed.',
              received_by: input.employeeId,
              status: 'active',
            })
            .select('id, stock_code')
            .single();
          if (insertError || !inserted) {
            throw new AppError(
              API_ERROR_CODES.INTERNAL_ERROR,
              insertError?.message ?? 'Failed to add the pack item.',
              500,
            );
          }
          plasticStockId = (inserted as { id: string; stock_code: string }).id;
          labId = (inserted as { id: string; stock_code: string }).stock_code;
          const { error: movementError } = await supabase
            .from('inventory_plastic_movements')
            .insert({
              plastic_stock_id: plasticStockId,
              movement_type: 'receive',
              boxes,
              boxes_before: 0,
              boxes_after: boxes,
              unit: 'pack',
              employee_id: input.employeeId,
              notes: 'Added from QR because it was not listed.',
              created_by: input.employeeId,
            });
          if (movementError) {
            throw new AppError(
              API_ERROR_CODES.INTERNAL_ERROR,
              'Pack item created but ledger write failed.',
              500,
            );
          }
        } else {
          const identity = requireLotOrLabId(input.lotNumber, input.labId);
          const lotNumber = identity.lotNumber;
          unit =
            role === 'kit'
              ? KIT_REACTION_UNIT
              : normalizeManualUnit((input.unit ?? catalog.unit).trim() || catalog.unit);
          if (
            role !== 'kit' &&
            !MANUAL_PROTOCOL_UNITS.has(unit) &&
            unit !== catalog.unit.trim().toLowerCase()
          ) {
            throw new AppError(
              API_ERROR_CODES.VALIDATION_ERROR,
              'Unit must be one of mg, g, ul, ml, l.',
              400,
            );
          }
          if (identity.labId) {
            if (await labIdTaken(supabase, identity.labId)) {
              throw new AppError(
                API_ERROR_CODES.CONFLICT,
                'This Lab ID is already used. Enter a different Lab ID.',
                409,
              );
            }
            labId = identity.labId;
          } else {
            const labIds = await allocateLabIds(supabase, 1);
            labId = labIds[0]!;
          }
          const lotSeq = await nextLotSeq(supabase, catalog.id, lotNumber);
          const { data: inserted, error: insertError } = await supabase
            .from('inventory_lots')
            .insert({
              lot_code: labId,
              lab_id: labId,
              lot_seq: lotSeq,
              manufacturer_lot: lotNumber,
              internal_code: '',
              qr_token: newQrToken(),
              catalog_item_id: catalog.id,
              location_id: locationRow.id,
              central_qr_id: centralQrId,
              supplier_name: '',
              supplier_type: 'external',
              purchase_date: todayInIst(),
              received_qty: remainingQty,
              remaining_qty: remainingQty,
              unit,
              total_cost: 0,
              component_cost_total: 0,
              origin: 'purchase',
              counts_toward_purchase_expense: false,
              prep_session_id: null,
              expiry_date: null,
              qty_chips: [],
              notes: 'Added from QR because it was not listed.',
              received_by: input.employeeId,
              status: 'active',
            })
            .select('id, lab_id, lot_code')
            .single();
          if (insertError || !inserted) {
            if (insertError?.code === '23505') {
              throw new AppError(
                API_ERROR_CODES.CONFLICT,
                'This Lab ID is already used. Enter a different Lab ID.',
                409,
              );
            }
            throw new AppError(
              API_ERROR_CODES.INTERNAL_ERROR,
              insertError?.message ?? 'Failed to add the lot.',
              500,
            );
          }
          lotId = (inserted as { id: string }).id;
          labId = displayLabId(
            (inserted as { lab_id?: string | null }).lab_id,
            (inserted as { lot_code: string }).lot_code,
          );
          const { error: movementError } = await supabase.from('inventory_movements').insert({
            lot_id: lotId,
            movement_type: 'receive',
            qty: remainingQty,
            qty_before: 0,
            qty_after: remainingQty,
            unit,
            employee_id: input.employeeId,
            notes: 'Added from QR because it was not listed.',
            created_by: input.employeeId,
          });
          if (movementError) {
            throw new AppError(
              API_ERROR_CODES.INTERNAL_ERROR,
              'Lot created but ledger write failed.',
              500,
            );
          }
          await ensureItemLabId(supabase, catalog.id);
          if (lotId && isMasterMixLotName(catalog.name)) {
            await linkMasterMixVials(supabase, {
              catalogItemId: catalog.id,
              catalogItemName: catalog.name,
              manufacturerLot: lotNumber,
              vialIds: [lotId],
            });
            await assignMasterMixVial(supabase, {
              vialId: lotId,
              employeeId: input.employeeId,
              actorId: input.employeeId,
              notes: `Added from QR and allotted to the employee. Moved to ${MASTER_MIX_FRIDGE_LOCATION}.`,
            });
          }
        }

        const { error: trackError } = await supabase.from('inventory_user_added_items').insert({
          catalog_item_id: catalog.id,
          lot_id: lotId,
          plastic_stock_id: plasticStockId,
          catalog_created: catalogCreated,
          added_for_role: role,
          employee_id: input.employeeId,
          central_qr_id: scanned.id,
        });
        if (trackError) {
          if (isMissingUserAddedTable(trackError)) {
            throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, MIGRATION_MESSAGE, 503);
          }
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            trackError.message ?? 'Item added but tracking failed.',
            500,
          );
        }
      } catch (error) {
        if (lotId) {
          await supabase.from('inventory_movements').delete().eq('lot_id', lotId);
          await supabase.from('inventory_lots').delete().eq('id', lotId);
        }
        if (plasticStockId) {
          await supabase
            .from('inventory_plastic_movements')
            .delete()
            .eq('plastic_stock_id', plasticStockId);
          await supabase.from('inventory_plastic_stock').delete().eq('id', plasticStockId);
        }
        if (catalogCreated) {
          await supabase.from('inventory_catalog_items').delete().eq('id', catalog.id);
        }
        throw error;
      }

      await writeAuditLog(supabase, {
        actorId: input.employeeId,
        action: 'inventory_user_added.create',
        entityType: lotId ? 'inventory_lot' : 'inventory_plastic_stock',
        entityId: lotId ?? plasticStockId,
        newValues: {
          role,
          catalogItemId: catalog.id,
          catalogNumber,
          catalogCreated,
          labId,
          remainingQty: storedQty,
          unit,
          locationId: locationRow.id,
        },
        ...meta,
      });

      return {
        catalogItemId: catalog.id,
        catalogItemName: catalog.name,
        catalogCreated,
        lotId,
        plasticStockId,
        labId,
        remainingQty: storedQty,
        unit,
      };
    },

    async list(actor: RequestUser): Promise<InventoryUserAddedItem[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view user-added items.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_user_added_items')
        .select(
          'id, catalog_item_id, lot_id, plastic_stock_id, catalog_created, added_for_role, employee_id, created_at, inventory_catalog_items(name, catalog_number, cas_number, unit, inventory_categories(name)), employees(full_name, employee_code), inventory_lots(lab_id, lot_code, manufacturer_lot, remaining_qty, unit, status, inventory_locations(name)), inventory_plastic_stock(stock_code, size_label, boxes_on_hand, unit, status, inventory_locations(name))',
        )
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingUserAddedTable(error)) {
          throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, MIGRATION_MESSAGE, 503);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list user-added items.', 500);
      }

      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
        const catalog = one(
          row.inventory_catalog_items as
            | {
                name: string;
                catalog_number: string | null;
                cas_number: string | null;
                unit: string;
                inventory_categories?: { name: string } | { name: string }[] | null;
              }
            | Array<{
                name: string;
                catalog_number: string | null;
                cas_number: string | null;
                unit: string;
                inventory_categories?: { name: string } | { name: string }[] | null;
              }>
            | null,
        );
        const employee = one(
          row.employees as
            | { full_name: string; employee_code: string }
            | { full_name: string; employee_code: string }[]
            | null,
        );
        const lot = one(
          row.inventory_lots as
            | {
                lab_id: string | null;
                lot_code: string;
                manufacturer_lot: string | null;
                remaining_qty: number | string;
                unit: string;
                status: string;
                inventory_locations?: { name: string } | { name: string }[] | null;
              }
            | Array<{
                lab_id: string | null;
                lot_code: string;
                manufacturer_lot: string | null;
                remaining_qty: number | string;
                unit: string;
                status: string;
                inventory_locations?: { name: string } | { name: string }[] | null;
              }>
            | null,
        );
        const plastic = one(
          row.inventory_plastic_stock as
            | {
                stock_code: string;
                size_label: string;
                boxes_on_hand: number | string;
                unit: string;
                status: string;
                inventory_locations?: { name: string } | { name: string }[] | null;
              }
            | Array<{
                stock_code: string;
                size_label: string;
                boxes_on_hand: number | string;
                unit: string;
                status: string;
                inventory_locations?: { name: string } | { name: string }[] | null;
              }>
            | null,
        );
        const locationName =
          one(lot?.inventory_locations)?.name ?? one(plastic?.inventory_locations)?.name ?? '';
        return {
          id: String(row.id),
          catalogItemId: String(row.catalog_item_id),
          catalogItemName: catalog?.name ?? '',
          catalogNumber: (catalog?.catalog_number ?? '').trim(),
          casNumber: (catalog?.cas_number ?? '').trim(),
          categoryName: one(catalog?.inventory_categories)?.name ?? '',
          catalogCreated: Boolean(row.catalog_created),
          addedForRole: String(row.added_for_role) as InventoryUserAddedRole,
          lotId: row.lot_id ? String(row.lot_id) : null,
          plasticStockId: row.plastic_stock_id ? String(row.plastic_stock_id) : null,
          labId: lot ? displayLabId(lot.lab_id, lot.lot_code) : (plastic?.stock_code ?? ''),
          manufacturerLot: (lot?.manufacturer_lot ?? '').trim(),
          sizeLabel: (plastic?.size_label ?? '').trim(),
          remainingQty: lot ? Number(lot.remaining_qty) || 0 : Number(plastic?.boxes_on_hand) || 0,
          unit: lot?.unit ?? plastic?.unit ?? catalog?.unit ?? '',
          status: lot?.status ?? plastic?.status ?? '',
          locationName,
          employeeId: String(row.employee_id),
          employeeName: employee?.full_name ?? '',
          employeeCode: employee?.employee_code ?? '',
          createdAt: String(row.created_at),
        };
      });
    },
  };
}
