import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import {
  canManageAuthorizations,
  canManageCatalog,
  canManageCategories,
  canManageLocations,
  canViewInventoryAdminOverview,
  canViewInventoryOverview,
  type RequestMeta,
} from './access';
import type {
  InventoryAdminOverview,
  InventoryAlertMode,
  InventoryAuthorization,
  InventoryCatalogItem,
  InventoryCategory,
  InventoryEmployeeOption,
  InventoryLocation,
  InventoryLocationType,
  InventoryOverview,
  InventoryStatus,
} from './types';

const MAX_QTY_CHIPS = 15;

const PRESET_LOCATION_TYPES = new Set([
  'stock_room',
  'store',
  'bench',
  'freezer',
  'other',
]);

/** Normalize location type to a stable slug (presets kept; custom labels slugified). */
export function normalizeLocationType(raw: string | undefined, fallback = 'store'): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  if (PRESET_LOCATION_TYPES.has(trimmed)) return trimmed;
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (slug.length < 2 || !/^[a-z][a-z0-9_]*$/.test(slug)) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Location type must be 2–40 characters (letters, numbers, underscores).',
      400,
    );
  }
  return slug;
}

type LocationRow = {
  id: string;
  code: string;
  name: string;
  description: string;
  location_type: InventoryLocationType;
  status: InventoryStatus;
  created_at: string;
  updated_at: string;
};

type CategoryRow = {
  id: string;
  code: string;
  name: string;
  sort_order: number;
  deduction_mode: 'measured' | 'box';
  default_alert_mode: InventoryAlertMode;
  default_reorder_qty: number | string | null;
  default_velocity_days: number;
  default_expiry_lead_days: number;
  is_system: boolean;
  created_at: string;
  updated_at: string;
};

type CatalogRow = {
  id: string;
  category_id: string;
  name: string;
  brand_name?: string | null;
  catalog_number?: string | null;
  cas_number?: string | null;
  unit: string;
  default_qty_chips: unknown;
  alert_mode: InventoryAlertMode;
  reorder_qty: number | string | null;
  velocity_days: number | null;
  expiry_lead_days: number | null;
  notes: string;
  status: InventoryStatus;
  created_at: string;
  updated_at: string;
  inventory_categories?: { code: string; name: string } | { code: string; name: string }[] | null;
};

type AuthRow = {
  id: string;
  employee_id: string;
  can_usage: boolean;
  can_receipt: boolean;
  can_prep: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
  employees?:
    | {
        employee_code: string;
        full_name: string;
        email: string;
        status: string;
        deleted_at: string | null;
      }
    | {
        employee_code: string;
        full_name: string;
        email: string;
        status: string;
        deleted_at: string | null;
      }[]
    | null;
};

function asNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function mapLocation(row: LocationRow): InventoryLocation {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    locationType: row.location_type,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCategory(row: CategoryRow): InventoryCategory {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    sortOrder: row.sort_order,
    deductionMode: row.deduction_mode,
    defaultAlertMode: row.default_alert_mode,
    defaultReorderQty: asNumber(row.default_reorder_qty),
    defaultVelocityDays: row.default_velocity_days,
    defaultExpiryLeadDays: row.default_expiry_lead_days,
    isSystem: row.is_system,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseQtyChips(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'number' ? item : Number(item)))
    .filter((item) => Number.isFinite(item) && item > 0);
}

function normalizeQtyChips(input: unknown): number[] {
  if (!Array.isArray(input)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Default qty chips must be a list.', 400);
  }
  if (input.length > MAX_QTY_CHIPS) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `At most ${MAX_QTY_CHIPS} default qty chips are allowed.`,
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

function categoryJoin(row: CatalogRow): { code: string; name: string } {
  const rel = row.inventory_categories;
  if (Array.isArray(rel)) return rel[0] ?? { code: '', name: '' };
  return rel ?? { code: '', name: '' };
}

function mapCatalog(row: CatalogRow): InventoryCatalogItem {
  const category = categoryJoin(row);
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryCode: category.code,
    categoryName: category.name,
    name: row.name,
    brandName: (row.brand_name ?? '').trim(),
    catalogNumber: (row.catalog_number ?? '').trim(),
    casNumber: (row.cas_number ?? '').trim(),
    unit: row.unit,
    defaultQtyChips: parseQtyChips(row.default_qty_chips),
    alertMode: row.alert_mode,
    reorderQty: asNumber(row.reorder_qty),
    velocityDays: row.velocity_days,
    expiryLeadDays: row.expiry_lead_days,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
  };
}

function catalogConflictMessage(error: { code?: string; message?: string; details?: string } | null): string | null {
  if (error?.code !== '23505') return null;
  const haystack = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase();
  if (haystack.includes('catalog_number')) {
    return 'A catalog item with this catalogue number already exists.';
  }
  if (
    haystack.includes('name_unique') ||
    haystack.includes('category_name_ci_unique') ||
    haystack.includes('(category_id, name)')
  ) {
    return 'A catalog item with this name already exists in the category.';
  }
  return 'This catalog item already exists.';
}

async function assertNoDuplicateCatalog(
  supabase: HrDataClient,
  input: { categoryId: string; name: string; catalogNumber: string; excludeId?: string },
): Promise<void> {
  const name = input.name.trim();
  const nameKey = name.toLowerCase();
  const catalogNumber = input.catalogNumber.trim();
  const catalogNumberKey = catalogNumber.toLowerCase();

  const { data: nameRows, error: nameError } = await supabase
    .from('inventory_catalog_items')
    .select('id, name')
    .eq('category_id', input.categoryId)
    .limit(5000);
  if (nameError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check catalog duplicates.', 500);
  }
  const nameClash = ((nameRows ?? []) as { id: string; name: string }[]).find(
    (row) => row.id !== input.excludeId && row.name.trim().toLowerCase() === nameKey,
  );
  if (nameClash) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'A catalog item with this name already exists in the category.',
      409,
    );
  }

  if (!catalogNumberKey) return;

  const { data: numberRows, error: numberError } = await supabase
    .from('inventory_catalog_items')
    .select('id, catalog_number')
    .neq('catalog_number', '')
    .limit(5000);
  if (numberError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check catalogue numbers.', 500);
  }
  const numberClash = ((numberRows ?? []) as { id: string; catalog_number: string | null }[]).find(
    (row) =>
      row.id !== input.excludeId &&
      (row.catalog_number ?? '').trim().toLowerCase() === catalogNumberKey,
  );
  if (numberClash) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'A catalog item with this catalogue number already exists.',
      409,
    );
  }
}

function employeeJoin(row: AuthRow) {
  const rel = row.employees;
  if (Array.isArray(rel)) return rel[0] ?? null;
  return rel ?? null;
}

function mapAuthorization(row: AuthRow): InventoryAuthorization {
  const employee = employeeJoin(row);
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeCode: employee?.employee_code ?? '',
    employeeName: employee?.full_name ?? '',
    employeeEmail: employee?.email ?? '',
    canUsage: row.can_usage,
    canReceipt: row.can_receipt,
    canPrep: row.can_prep,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function countTable(supabase: HrDataClient, table: string): Promise<number> {
  const { count, error } = await supabase.from(table).select('id', { count: 'exact', head: true });
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, `Failed to count ${table}.`, 500);
  }
  return count ?? 0;
}

export function createInventoryService(supabase: HrDataClient) {
  return {
    async getOverview(actor: RequestUser): Promise<InventoryOverview> {
      if (!canViewInventoryOverview(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view inventory overview.', 403);
      }
      const [locations, categories, catalogItems, authorizations, activeLots, plasticStock, stations] =
        await Promise.all([
          countTable(supabase, 'inventory_locations'),
          countTable(supabase, 'inventory_categories'),
          countTable(supabase, 'inventory_catalog_items'),
          countTable(supabase, 'inventory_authorizations'),
          (async () => {
            const { count, error } = await supabase
              .from('inventory_lots')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'active');
            if (error) return 0;
            return count ?? 0;
          })(),
          (async () => {
            const { count, error } = await supabase
              .from('inventory_plastic_stock')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'active');
            if (error) return 0;
            return count ?? 0;
          })(),
          countTable(supabase, 'inventory_stations'),
        ]);
      return {
        phase: 7,
        title: 'Inventory',
        message:
          'Receive stock, run prep, watch alerts, open Reports for spend/usage, and use Scan on a lab phone to open labels without a separate QR app.',
        modules: {
          locations: 'ready',
          categories: 'ready',
          catalog: 'ready',
          authorizations: 'ready',
          lots: 'ready',
          plasticWares: 'ready',
          reagents: 'ready',
          alerts: 'ready',
          reports: 'ready',
          scan: 'ready',
        },
        counts: {
          locations,
          categories,
          catalogItems,
          authorizations,
          activeLots,
          plasticStock,
          stations,
        },
      };
    },

    async getAdminOverview(actor: RequestUser): Promise<InventoryAdminOverview> {
      if (!canViewInventoryAdminOverview(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Only Super Admin can open this overview.', 403);
      }
      const [locations, categories, catalogItems, authorizations, activeLots, plasticStock] =
        await Promise.all([
          countTable(supabase, 'inventory_locations'),
          countTable(supabase, 'inventory_categories'),
          countTable(supabase, 'inventory_catalog_items'),
          countTable(supabase, 'inventory_authorizations'),
          (async () => {
            const { count, error } = await supabase
              .from('inventory_lots')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'active');
            if (error) return 0;
            return count ?? 0;
          })(),
          (async () => {
            const { count, error } = await supabase
              .from('inventory_plastic_stock')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'active');
            if (error) return 0;
            return count ?? 0;
          })(),
        ]);
      return {
        phase: 7,
        title: 'Inventory',
        message:
          'Read-only inventory summary. Open the inventory dashboard for spend, usage, stock health, and the alert queue. Inventory Manager owns day-to-day operations.',
        counts: { locations, categories, catalogItems, authorizations, activeLots, plasticStock },
      };
    },

    async listLocations(actor: RequestUser): Promise<InventoryLocation[]> {
      if (!canManageLocations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view locations.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_locations')
        .select('*')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list locations.', 500);
      }
      return ((data ?? []) as LocationRow[]).map(mapLocation);
    },

    async createLocation(
      actor: RequestUser,
      input: {
        code: string;
        name: string;
        description?: string;
        locationType?: InventoryLocationType;
      },
      meta: RequestMeta,
    ): Promise<InventoryLocation> {
      if (!canManageLocations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage locations.', 403);
      }
      const code = input.code.trim().toUpperCase();
      const name = input.name.trim();
      if (!code || !name) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Location code and name are required.', 400);
      }
      const { data, error } = await supabase
        .from('inventory_locations')
        .insert({
          code,
          name,
          description: (input.description ?? '').trim(),
          location_type: normalizeLocationType(input.locationType),
        })
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'A location with this code already exists.', 409);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to create location.', 500);
      }
      const created = mapLocation(data as LocationRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_location.create',
        entityType: 'inventory_location',
        entityId: created.id,
        newValues: { code, name, locationType: created.locationType },
        ...meta,
      });
      return created;
    },

    async updateLocation(
      actor: RequestUser,
      id: string,
      input: Partial<{
        code: string;
        name: string;
        description: string;
        locationType: InventoryLocationType;
        status: InventoryStatus;
      }>,
      meta: RequestMeta,
    ): Promise<InventoryLocation> {
      if (!canManageLocations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage locations.', 403);
      }
      const patch: Record<string, unknown> = {};
      if (input.code !== undefined) {
        const code = input.code.trim().toUpperCase();
        if (!code) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Location code is required.', 400);
        }
        patch.code = code;
      }
      if (input.name !== undefined) patch.name = input.name.trim();
      if (input.description !== undefined) patch.description = input.description.trim();
      if (input.locationType !== undefined) {
        patch.location_type = normalizeLocationType(input.locationType);
      }
      if (input.status !== undefined) patch.status = input.status;
      if (Object.keys(patch).length === 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'No location fields to update.', 400);
      }
      const { data, error } = await supabase
        .from('inventory_locations')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'A location with this code already exists.', 409);
        }
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Location not found.', 404);
      }
      const updated = mapLocation(data as LocationRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_location.update',
        entityType: 'inventory_location',
        entityId: updated.id,
        newValues: patch,
        ...meta,
      });
      return updated;
    },

    async listCategories(actor: RequestUser): Promise<InventoryCategory[]> {
      if (!canManageCategories(actor) && !canManageCatalog(actor) && !canViewInventoryOverview(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view categories.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_categories')
        .select('*')
        .order('sort_order')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list categories.', 500);
      }
      return ((data ?? []) as CategoryRow[]).map(mapCategory);
    },

    async createCategory(
      actor: RequestUser,
      input: {
        name: string;
        deductionMode: 'measured' | 'box';
        defaultAlertMode?: InventoryAlertMode;
        defaultReorderQty?: number | null;
        defaultVelocityDays?: number;
        defaultExpiryLeadDays?: number;
      },
      meta: RequestMeta,
    ): Promise<InventoryCategory> {
      if (!canManageCategories(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage categories.', 403);
      }
      const name = input.name.trim();
      if (!name) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Category name is required.', 400);
      }
      if (input.deductionMode !== 'measured' && input.deductionMode !== 'box') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose measured or pack deduction.', 400);
      }
      const velocity = input.defaultVelocityDays ?? 15;
      const expiryLead = input.defaultExpiryLeadDays ?? (input.deductionMode === 'box' ? 0 : 15);
      if (velocity < 1 || velocity > 365) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Velocity days must be 1–365.', 400);
      }
      if (expiryLead < 0 || expiryLead > 365) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Expiry lead days must be 0–365.', 400);
      }
      const { data: existing } = await supabase.from('inventory_categories').select('code, sort_order');
      const codes = new Set(((existing ?? []) as { code: string }[]).map((row) => row.code));
      let code = name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 40);
      if (!code) code = 'CATEGORY';
      const base = code;
      let suffix = 2;
      while (codes.has(code)) {
        code = `${base.slice(0, 36)}_${suffix}`;
        suffix += 1;
      }
      const sortOrder =
        ((existing ?? []) as { sort_order?: number }[]).reduce((max, row) => Math.max(max, row.sort_order ?? 0), 0) +
        10;
      const { data, error } = await supabase
        .from('inventory_categories')
        .insert({
          code,
          name,
          sort_order: sortOrder,
          deduction_mode: input.deductionMode,
          default_alert_mode: input.defaultAlertMode ?? (input.deductionMode === 'box' ? 'reorder' : 'both'),
          default_reorder_qty: input.defaultReorderQty === undefined ? null : input.defaultReorderQty,
          default_velocity_days: velocity,
          default_expiry_lead_days: expiryLead,
          is_system: false,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to create category.', 500);
      }
      const created = mapCategory(data as CategoryRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_category.create',
        entityType: 'inventory_category',
        entityId: created.id,
        newValues: { code: created.code, name: created.name, deductionMode: created.deductionMode },
        ...meta,
      });
      return created;
    },

    async updateCategoryDefaults(
      actor: RequestUser,
      id: string,
      input: {
        name?: string;
        defaultAlertMode?: InventoryAlertMode;
        defaultReorderQty?: number | null;
        defaultVelocityDays?: number;
        defaultExpiryLeadDays?: number;
      },
      meta: RequestMeta,
    ): Promise<InventoryCategory> {
      if (!canManageCategories(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage category defaults.', 403);
      }
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Category name is required.', 400);
        }
        patch.name = name;
      }
      if (input.defaultAlertMode !== undefined) patch.default_alert_mode = input.defaultAlertMode;
      if (input.defaultReorderQty !== undefined) {
        patch.default_reorder_qty =
          input.defaultReorderQty === null ? null : Number(input.defaultReorderQty);
      }
      if (input.defaultVelocityDays !== undefined) {
        if (input.defaultVelocityDays < 1 || input.defaultVelocityDays > 365) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Velocity days must be 1–365.', 400);
        }
        patch.default_velocity_days = input.defaultVelocityDays;
      }
      if (input.defaultExpiryLeadDays !== undefined) {
        if (input.defaultExpiryLeadDays < 0 || input.defaultExpiryLeadDays > 365) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Expiry lead days must be 0–365.', 400);
        }
        patch.default_expiry_lead_days = input.defaultExpiryLeadDays;
      }
      if (Object.keys(patch).length === 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'No category defaults to update.', 400);
      }
      const { data, error } = await supabase
        .from('inventory_categories')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Category not found.', 404);
      }
      const updated = mapCategory(data as CategoryRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_category.update_defaults',
        entityType: 'inventory_category',
        entityId: updated.id,
        newValues: patch,
        ...meta,
      });
      return updated;
    },

    async listCatalogItems(actor: RequestUser): Promise<InventoryCatalogItem[]> {
      if (!canManageCatalog(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view catalog items.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_catalog_items')
        .select('*, inventory_categories(code, name)')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list catalog items.', 500);
      }
      return ((data ?? []) as CatalogRow[]).map(mapCatalog);
    },

    async createCatalogItem(
      actor: RequestUser,
      input: {
        categoryId: string;
        name: string;
        brandName?: string;
        catalogNumber?: string;
        casNumber?: string;
        unit: string;
        defaultQtyChips?: number[];
        alertMode?: InventoryAlertMode;
        reorderQty?: number | null;
        velocityDays?: number | null;
        expiryLeadDays?: number | null;
        notes?: string;
      },
      meta: RequestMeta,
    ): Promise<InventoryCatalogItem> {
      if (!canManageCatalog(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage catalog items.', 403);
      }
      const name = input.name.trim();
      const brandName = (input.brandName ?? '').trim();
      const catalogNumber = (input.catalogNumber ?? '').trim();
      const casNumber = (input.casNumber ?? '').trim();
      const unit = input.unit.trim();
      if (!input.categoryId || !name || !unit) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Category, name, and unit are required.',
          400,
        );
      }
      if (brandName.length > 128) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Brand name must be at most 128 characters.',
          400,
        );
      }
      if (catalogNumber.length > 128) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Catalogue number must be at most 128 characters.',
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
      await assertNoDuplicateCatalog(supabase, {
        categoryId: input.categoryId,
        name,
        catalogNumber,
      });
      const chips = normalizeQtyChips(input.defaultQtyChips ?? []);
      const { data: category, error: categoryError } = await supabase
        .from('inventory_categories')
        .select('*')
        .eq('id', input.categoryId)
        .single();
      if (categoryError || !category) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Unknown inventory category.', 400);
      }
      const categoryRow = category as CategoryRow;
      const alertMode = input.alertMode ?? categoryRow.default_alert_mode;
      const { data, error } = await supabase
        .from('inventory_catalog_items')
        .insert({
          category_id: input.categoryId,
          name,
          brand_name: brandName,
          catalog_number: catalogNumber,
          cas_number: casNumber,
          unit,
          default_qty_chips: chips,
          alert_mode: alertMode,
          reorder_qty: input.reorderQty ?? categoryRow.default_reorder_qty,
          velocity_days: input.velocityDays ?? categoryRow.default_velocity_days,
          expiry_lead_days: input.expiryLeadDays ?? categoryRow.default_expiry_lead_days,
          notes: (input.notes ?? '').trim(),
        })
        .select('*, inventory_categories(code, name)')
        .single();
      if (error || !data) {
        const conflict = catalogConflictMessage(error);
        if (conflict) {
          throw new AppError(API_ERROR_CODES.CONFLICT, conflict, 409);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to create catalog item.', 500);
      }
      const created = mapCatalog(data as CatalogRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_catalog_item.create',
        entityType: 'inventory_catalog_item',
        entityId: created.id,
        newValues: {
          name,
          brandName,
          catalogNumber,
          casNumber,
          unit,
          categoryId: input.categoryId,
          alertMode,
        },
        ...meta,
      });
      return created;
    },

    async updateCatalogItem(
      actor: RequestUser,
      id: string,
      input: Partial<{
        categoryId: string;
        name: string;
        brandName: string;
        catalogNumber: string;
        casNumber: string;
        unit: string;
        defaultQtyChips: number[];
        alertMode: InventoryAlertMode;
        reorderQty: number | null;
        velocityDays: number | null;
        expiryLeadDays: number | null;
        notes: string;
        status: InventoryStatus;
      }>,
      meta: RequestMeta,
    ): Promise<InventoryCatalogItem> {
      if (!canManageCatalog(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage catalog items.', 403);
      }

      const { data: existing, error: existingError } = await supabase
        .from('inventory_catalog_items')
        .select('id, category_id, name, catalog_number')
        .eq('id', id)
        .maybeSingle();
      if (existingError || !existing) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Catalog item not found.', 404);
      }

      const patch: Record<string, unknown> = {};
      const nextCategoryId = input.categoryId ?? (existing.category_id as string);
      if (input.categoryId !== undefined) {
        if (!input.categoryId) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Category is required.', 400);
        }
        if (input.categoryId !== existing.category_id) {
          const { data: category, error: categoryError } = await supabase
            .from('inventory_categories')
            .select('id')
            .eq('id', input.categoryId)
            .maybeSingle();
          if (categoryError || !category) {
            throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Unknown inventory category.', 400);
          }
        }
        patch.category_id = input.categoryId;
      }
      if (input.name !== undefined) patch.name = input.name.trim();
      if (input.brandName !== undefined) {
        const brandName = input.brandName.trim();
        if (brandName.length > 128) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Brand name must be at most 128 characters.',
            400,
          );
        }
        patch.brand_name = brandName;
      }
      if (input.catalogNumber !== undefined) {
        const catalogNumber = input.catalogNumber.trim();
        if (catalogNumber.length > 128) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Catalogue number must be at most 128 characters.',
            400,
          );
        }
        patch.catalog_number = catalogNumber;
      }
      if (input.casNumber !== undefined) {
        const casNumber = input.casNumber.trim();
        if (casNumber.length > 64) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'CAS number must be at most 64 characters.',
            400,
          );
        }
        patch.cas_number = casNumber;
      }
      if (input.unit !== undefined) patch.unit = input.unit.trim();
      if (input.defaultQtyChips !== undefined) patch.default_qty_chips = normalizeQtyChips(input.defaultQtyChips);
      if (input.alertMode !== undefined) patch.alert_mode = input.alertMode;
      if (input.reorderQty !== undefined) patch.reorder_qty = input.reorderQty;
      if (input.velocityDays !== undefined) patch.velocity_days = input.velocityDays;
      if (input.expiryLeadDays !== undefined) patch.expiry_lead_days = input.expiryLeadDays;
      if (input.notes !== undefined) patch.notes = input.notes.trim();
      if (input.status !== undefined) patch.status = input.status;
      if (Object.keys(patch).length === 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'No catalog fields to update.', 400);
      }

      const nextName = (patch.name as string | undefined) ?? (existing.name as string);
      const nextCatalogNumber =
        (patch.catalog_number as string | undefined) ??
        String(existing.catalog_number ?? '').trim();
      await assertNoDuplicateCatalog(supabase, {
        categoryId: nextCategoryId,
        name: nextName,
        catalogNumber: nextCatalogNumber,
        excludeId: id,
      });

      const { data, error } = await supabase
        .from('inventory_catalog_items')
        .update(patch)
        .eq('id', id)
        .select('*, inventory_categories(code, name)')
        .single();
      if (error || !data) {
        const conflict = catalogConflictMessage(error);
        if (conflict) {
          throw new AppError(API_ERROR_CODES.CONFLICT, conflict, 409);
        }
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Catalog item not found.', 404);
      }
      const updated = mapCatalog(data as CatalogRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_catalog_item.update',
        entityType: 'inventory_catalog_item',
        entityId: updated.id,
        ...(nextCategoryId !== existing.category_id
          ? { oldValues: { category_id: existing.category_id } }
          : {}),
        newValues: patch,
        ...meta,
      });
      return updated;
    },

    async listEmployeeOptions(actor: RequestUser): Promise<InventoryEmployeeOption[]> {
      if (!canManageAuthorizations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot list employees for authorizations.', 403);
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
    },

    async listAuthorizations(actor: RequestUser): Promise<InventoryAuthorization[]> {
      if (!canManageAuthorizations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view authorizations.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_authorizations')
        .select('*, employees(employee_code, full_name, email, status, deleted_at)')
        .order('created_at', { ascending: false });
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list authorizations.', 500);
      }
      return ((data ?? []) as AuthRow[]).map(mapAuthorization);
    },

    async upsertAuthorization(
      actor: RequestUser,
      input: {
        employeeId: string;
        canUsage: boolean;
        canReceipt: boolean;
        canPrep: boolean;
        notes?: string;
      },
      meta: RequestMeta,
    ): Promise<InventoryAuthorization> {
      if (!canManageAuthorizations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage authorizations.', 403);
      }
      if (!input.employeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Employee is required.', 400);
      }
      if (!input.canUsage && !input.canReceipt && !input.canPrep) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Grant at least one of usage, receipt, or prep.',
          400,
        );
      }
      const { data: employee, error: employeeError } = await supabase
        .from('employees')
        .select('id, status, deleted_at')
        .eq('id', input.employeeId)
        .single();
      if (employeeError || !employee || employee.deleted_at || employee.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active employee.', 400);
      }

      const payload = {
        employee_id: input.employeeId,
        can_usage: input.canUsage,
        can_receipt: input.canReceipt,
        can_prep: input.canPrep,
        notes: (input.notes ?? '').trim(),
      };

      const { data: existing } = await supabase
        .from('inventory_authorizations')
        .select('id')
        .eq('employee_id', input.employeeId)
        .maybeSingle();

      let row: AuthRow | null = null;
      if (existing?.id) {
        const { data, error } = await supabase
          .from('inventory_authorizations')
          .update(payload)
          .eq('id', existing.id)
          .select('*, employees(employee_code, full_name, email, status, deleted_at)')
          .single();
        if (error || !data) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to update authorization.', 500);
        }
        row = data as AuthRow;
      } else {
        const { data, error } = await supabase
          .from('inventory_authorizations')
          .insert(payload)
          .select('*, employees(employee_code, full_name, email, status, deleted_at)')
          .single();
        if (error || !data) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to create authorization.', 500);
        }
        row = data as AuthRow;
      }

      const mapped = mapAuthorization(row);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: existing?.id ? 'inventory_authorization.update' : 'inventory_authorization.create',
        entityType: 'inventory_authorization',
        entityId: mapped.id,
        newValues: {
          employeeId: mapped.employeeId,
          canUsage: mapped.canUsage,
          canReceipt: mapped.canReceipt,
          canPrep: mapped.canPrep,
        },
        ...meta,
      });
      return mapped;
    },

    async deleteAuthorization(
      actor: RequestUser,
      id: string,
      meta: RequestMeta,
    ): Promise<{ id: string }> {
      if (!canManageAuthorizations(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage authorizations.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_authorizations')
        .delete()
        .eq('id', id)
        .select('id, employee_id')
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Authorization not found.', 404);
      }
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_authorization.delete',
        entityType: 'inventory_authorization',
        entityId: id,
        oldValues: { employeeId: data.employee_id },
        ...meta,
      });
      return { id };
    },
  };
}
