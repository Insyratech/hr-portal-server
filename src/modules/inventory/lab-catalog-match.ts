import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { convertLabQty, normalizeManualUnit } from './lab-units';

export type LabCatalogMatchCandidate = {
  id: string;
  name: string;
  lotUnits: string[];
};

const COMPONENT_ALIASES: Record<string, string> = {
  etbr: 'ethidium bromide',
  'wash buffer 2': 'wash buffer ii',
};

export function normalizeLabComponentName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function catalogNameMatches(catalogName: string, componentName: string): boolean {
  const catalog = normalizeLabComponentName(catalogName);
  const component = normalizeLabComponentName(componentName);
  const target = COMPONENT_ALIASES[component] ?? component;
  if (!catalog || !target) return false;
  return catalog === target || catalog.startsWith(`${target} `) || catalog.startsWith(`${target}-`);
}

function unitConverts(requestUnit: string, lotUnits: string[]): boolean {
  const from = normalizeManualUnit(requestUnit);
  if (!from) return false;
  return lotUnits.some((unit) => convertLabQty(1, from, unit) !== null);
}

/** Pick one Inside lab catalog item for an unlinked recipe line. Null when none or several fit. */
export function matchLabCatalogItem(
  componentName: string,
  requestUnit: string,
  candidates: LabCatalogMatchCandidate[],
): string | null {
  const named = candidates.filter((candidate) => catalogNameMatches(candidate.name, componentName));
  const convertible = named.filter((candidate) => unitConverts(requestUnit, candidate.lotUnits));
  if (convertible.length !== 1) return null;
  return convertible[0]?.id ?? null;
}

export async function loadInsideLabCatalogMatches(
  supabase: HrDataClient,
  centralQrId: string,
): Promise<LabCatalogMatchCandidate[]> {
  const { data: catalogRows, error: catalogError } = await supabase
    .from('inventory_catalog_items')
    .select('id, name')
    .eq('status', 'active');
  if (catalogError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to match catalog items for deduction.', 500);
  }

  const { data: lotRows, error: lotError } = await supabase
    .from('inventory_lots')
    .select('catalog_item_id, unit')
    .eq('central_qr_id', centralQrId)
    .eq('status', 'active')
    .gt('remaining_qty', 0);
  if (lotError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to match Inside lab stock for deduction.', 500);
  }

  const unitsByItem = new Map<string, string[]>();
  for (const row of (lotRows ?? []) as Array<{ catalog_item_id: string; unit: string }>) {
    const units = unitsByItem.get(row.catalog_item_id) ?? [];
    const unit = normalizeManualUnit(row.unit || '');
    if (unit && !units.includes(unit)) units.push(unit);
    unitsByItem.set(row.catalog_item_id, units);
  }

  return ((catalogRows ?? []) as Array<{ id: string; name: string }>)
    .filter((row) => (unitsByItem.get(row.id) ?? []).length > 0)
    .map((row) => ({
      id: row.id,
      name: row.name,
      lotUnits: unitsByItem.get(row.id) ?? [],
    }));
}
