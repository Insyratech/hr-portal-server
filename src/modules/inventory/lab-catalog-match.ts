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
  etbr: 'ethidium bromide 10 mg ml',
  'ethidium bromide powder': 'ethidium bromide',
  '1x tae buffer': '1x tae',
  'wash buffer 2': 'wash buffer ii',
  nfw: 'nuclease free water',
  'nfw nuclease free water': 'nuclease free water',
  'autoclaved milli q water': 'milli q water',
  'sonicated milli q water': 'milli q water',
  '10x tbe buffer': '10x tbe',
  '2m tris hcl ph 8': '2m tris hcl buffer ph 8',
  'disodium edta dihydrate': 'edta disodium salt dihydrate',
  'glacial acetic acid': 'acetic acid glacial',
  bisacrylamide: 'n n methylene bisacrylamide',
  sds: 'sodium lauryl sulphate',
  'sds powder': 'sodium lauryl sulphate',
  'tris hcl': 'tris hydrochloride',
  'potassium dihydrogen phosphate': 'potassium dihydrogen orthophosphate',
  'guanidine thiocyanate': 'guanidine thiocyanate',
  'guanidine isothiocyanate': 'guanidine thiocyanate',
  'sodium acetate anhydrous': 'sodium acetate',
  'sodium carbonate anhydrous': 'sodium carbonate anhydrous',
  'sodium hydroxide naoh': 'sodium hydroxide pellets',
  'concentrated depc': 'depc',
  'tween 20': 'polysorbate 20',
  'disodium hydrogen phosphate': 'sodium phosphate dibasic anhydrous',
  'bis tris free base': 'bis tris buffer',
  'potassium chloride kcl': 'potassium chloride',
};

const TRAILING_QUALIFIERS = /\s+(buffer|solution|powder|pellets)$/;

export function normalizeLabComponentName(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[µμ]/g, 'u')
    .replace(/sulfate/g, 'sulphate')
    .replace(/persulfate/g, 'persulphate')
    .replace(/[^a-z0-9%+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(\d)\s+(m|mm|um|ul|ml|l|x)\b/g, '$1$2')
    .trim();
}

function uniqueNames(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function componentKeys(componentName: string): string[] {
  const full = normalizeLabComponentName(componentName);
  const withoutParens = normalizeLabComponentName(componentName.replace(/\([^)]*\)/g, ' '));
  const parenTexts = [...componentName.matchAll(/\(([^)]*)\)/g)]
    .map((match) => normalizeLabComponentName(match[1] ?? ''))
    .filter((value) => value.includes(' ') && /[a-z]/.test(value));
  const base = uniqueNames([full, withoutParens, ...parenTexts]);
  const aliased = base.map((key) => COMPONENT_ALIASES[key] ?? key);
  const stripped = aliased
    .map((key) => key.replace(TRAILING_QUALIFIERS, '').trim())
    .filter((key, index) => key && key !== aliased[index]);
  const strippedAliased = stripped.map((key) => COMPONENT_ALIASES[key] ?? key);
  return uniqueNames([...base, ...aliased, ...stripped, ...strippedAliased]);
}

function unitConverts(requestUnit: string, lotUnits: string[]): boolean {
  const from = normalizeManualUnit(requestUnit);
  if (!from) return false;
  return lotUnits.some((unit) => convertLabQty(1, from, unit) !== null);
}

function uniqueConvertibleId(
  candidates: LabCatalogMatchCandidate[],
  requestUnit: string,
): string | null {
  const convertible = candidates.filter((candidate) => unitConverts(requestUnit, candidate.lotUnits));
  const ids = [...new Set(convertible.map((candidate) => candidate.id))];
  if (ids.length !== 1) return null;
  return ids[0] ?? null;
}

function catalogMatchesKey(catalogName: string, key: string): 'exact' | 'prefix' | null {
  const catalog = normalizeLabComponentName(catalogName);
  if (!catalog || !key) return null;
  if (catalog === key) return 'exact';
  if (catalog.startsWith(`${key} `)) return 'prefix';
  return null;
}

/** Pick one Inside lab catalog item for an unlinked recipe line. Null when none or several fit. */
export function matchLabCatalogItem(
  componentName: string,
  requestUnit: string,
  candidates: LabCatalogMatchCandidate[],
): string | null {
  const keys = componentKeys(componentName);
  if (!keys.length) return null;

  const exact: LabCatalogMatchCandidate[] = [];
  const prefix: LabCatalogMatchCandidate[] = [];
  for (const candidate of candidates) {
    let kind: 'exact' | 'prefix' | null = null;
    for (const key of keys) {
      const matched = catalogMatchesKey(candidate.name, key);
      if (matched === 'exact') {
        kind = 'exact';
        break;
      }
      if (matched === 'prefix') kind = 'prefix';
    }
    if (kind === 'exact') exact.push(candidate);
    else if (kind === 'prefix') prefix.push(candidate);
  }

  const exactId = uniqueConvertibleId(exact, requestUnit);
  if (exactId) return exactId;
  if (exact.some((candidate) => unitConverts(requestUnit, candidate.lotUnits))) return null;
  return uniqueConvertibleId(prefix, requestUnit);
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
