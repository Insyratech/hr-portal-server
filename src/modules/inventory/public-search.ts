import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { InventoryPublicLabCatalogItem } from './types';

export type Relation<T> = T | T[] | null | undefined;

export type SearchCatalog = {
  name?: string | null;
  brand_name?: string | null;
  catalog_number?: string | null;
  cas_number?: string | null;
  notes?: string | null;
  unit?: string | null;
  inventory_categories?: Relation<{ name: string }>;
};

export type SearchLocation = {
  name?: string | null;
  code?: string | null;
};

export const SEARCH_CATALOG_SELECT =
  'id, name, brand_name, catalog_number, cas_number, notes, unit, inventory_categories(name)';
export const SEARCH_LOCATION_SELECT = 'inventory_locations(name, code)';

export function firstRelation<T>(value: Relation<T>): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function collectSearchTerms(...values: unknown[]): string[] {
  const terms = new Set<string>();
  const add = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(add);
    } else if (value !== null && typeof value === 'object') {
      Object.values(value as Record<string, unknown>).forEach(add);
    } else if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value).trim();
      if (text) terms.add(text);
    }
  };
  values.forEach(add);
  return [...terms];
}

export function catalogSearchTerms(catalog: Relation<SearchCatalog>): string[] {
  const item = firstRelation(catalog);
  if (!item) return [];
  return collectSearchTerms(
    item.name,
    item.brand_name,
    item.catalog_number,
    item.cas_number,
    item.notes,
    item.unit,
    firstRelation(item.inventory_categories)?.name,
  );
}

export function locationSearchTerms(location: Relation<SearchLocation>): string[] {
  const item = firstRelation(location);
  return item ? collectSearchTerms(item.name, item.code) : [];
}

export function packSearchTerms(row: {
  inventory_catalog_items?: Relation<SearchCatalog>;
  inventory_locations?: Relation<SearchLocation>;
  manufacturer?: string | null;
  size_label?: string | null;
  attributes?: unknown;
  supplier_name?: string | null;
  notes?: string | null;
}): string[] {
  return collectSearchTerms(
    catalogSearchTerms(row.inventory_catalog_items),
    locationSearchTerms(row.inventory_locations),
    row.manufacturer,
    row.size_label,
    row.attributes,
    row.supplier_name,
    row.notes,
  );
}

type CatalogStockRow = {
  catalog_item_id: string;
  lot_code?: string;
  lab_id?: string | null;
  manufacturer_lot?: string | null;
  lot_seq?: number | null;
  received_qty?: number | string;
  remaining_qty?: number | string;
  unit?: string;
  stock_code?: string;
  size_label?: string;
  manufacturer?: string;
  attributes?: unknown;
  inventory_locations?: Relation<SearchLocation>;
};

export async function loadPublicSearchCatalog(
  supabase: HrDataClient,
): Promise<InventoryPublicLabCatalogItem[]> {
  const [catalogResult, lotResult, packResult] = await Promise.all([
    supabase
      .from('inventory_catalog_items')
      .select(SEARCH_CATALOG_SELECT)
      .eq('status', 'active')
      .order('name'),
    supabase
      .from('inventory_lots')
      .select(`catalog_item_id, lot_code, lab_id, manufacturer_lot, lot_seq, received_qty, remaining_qty, unit, ${SEARCH_LOCATION_SELECT}`)
      .eq('status', 'active')
      .gt('remaining_qty', 0),
    supabase
      .from('inventory_plastic_stock')
      .select(`catalog_item_id, stock_code, size_label, manufacturer, attributes, ${SEARCH_LOCATION_SELECT}`)
      .eq('status', 'active')
      .gt('boxes_on_hand', 0),
  ]);
  if (catalogResult.error || lotResult.error || packResult.error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list catalog items.', 500);
  }

  const stockTerms = new Map<string, string[]>();
  for (const row of [
    ...((lotResult.data ?? []) as CatalogStockRow[]),
    ...((packResult.data ?? []) as CatalogStockRow[]),
  ]) {
    const id = String(row.catalog_item_id);
    const terms = collectSearchTerms(
      row.lab_id || row.lot_code,
      row.lot_code,
      row.manufacturer_lot,
      row.lot_seq != null ? `vial ${row.lot_seq}` : null,
      row.unit ? `${Number(row.received_qty)} ${row.unit}` : null,
      row.unit ? `${Number(row.remaining_qty)} ${row.unit}` : null,
      row.stock_code,
      row.size_label,
      row.manufacturer,
      row.attributes,
      locationSearchTerms(row.inventory_locations),
    );
    const existing = stockTerms.get(id);
    if (existing) existing.push(...terms);
    else stockTerms.set(id, terms);
  }

  return ((catalogResult.data ?? []) as Array<SearchCatalog & { id: string; name: string; unit: string }>).map(
    (row) => ({
      id: row.id,
      name: row.name,
      brandName: (row.brand_name ?? '').trim(),
      catalogNumber: (row.catalog_number ?? '').trim(),
      categoryName: firstRelation(row.inventory_categories)?.name ?? '',
      unit: row.unit,
      searchTerms: collectSearchTerms(catalogSearchTerms(row), stockTerms.get(String(row.id))),
    }),
  );
}
