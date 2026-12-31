import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const KIT_REACTION_UNIT = 'reactions';
export const MAX_KIT_COMPONENTS = 40;

export type InventoryKitComponentInput = {
  name: string;
  mkuId?: string;
  refId?: string;
  catalogueId?: string;
  lotNumber?: string;
  batchNumber?: string;
};

export type LotReceiptDetailsInput = {
  batchNumber?: string | null;
  manufacturedOn?: string | null;
  packedOn?: string | null;
  molecularFormula?: string | null;
  molecularWeight?: string | null;
  purity?: string | null;
  physicalState?: string | null;
  packingBox?: string | null;
  storageCondition?: string | null;
  storageLocation?: string | null;
  storageGuideline?: string | null;
  sdsUrl?: string | null;
  coaUrl?: string | null;
  tdsUrl?: string | null;
};

export type NormalizedLotReceiptDetails = {
  batch_number: string;
  manufactured_on: string | null;
  packed_on: string | null;
  molecular_formula: string;
  molecular_weight: string;
  purity: string;
  physical_state: string;
  packing_box: string;
  storage_condition: string;
  storage_location: string;
  storage_guideline: string;
  sds_url: string;
  coa_url: string;
  tds_url: string;
};

export type NormalizedKitComponent = {
  sort_order: number;
  name: string;
  mku_id: string;
  ref_id: string;
  catalogue_id: string;
  lot_number: string;
  batch_number: string;
};

function trimmed(value: string | null | undefined, max: number, label: string): string {
  const text = (value ?? '').trim();
  if (text.length > max) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is too long.`, 400);
  }
  return text;
}

function optionalHttpUrl(value: string | null | undefined, label: string): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  if (text.length > 1000) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is too long.`, 400);
  }
  if (!/^https?:\/\//i.test(text)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} must start with http:// or https://.`, 400);
  }
  return text;
}

function optionalDate(value: string | null | undefined, label: string): string | null {
  const text = (value ?? '').trim();
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} must be a date.`, 400);
  }
  return text;
}

export function isKitCategory(code: string, name: string): boolean {
  const normalizedCode = code.trim().toUpperCase();
  const normalizedName = name.trim().toLowerCase();
  return normalizedCode === 'KITS' || normalizedCode === 'KIT' || normalizedName === 'kits' || normalizedName === 'kit';
}

export function isGlasswareCategory(code: string, name: string): boolean {
  return code.trim().toUpperCase() === 'GLASSWARE' || name.trim().toLowerCase() === 'glassware';
}

export function normalizeLotReceiptDetails(input: LotReceiptDetailsInput): NormalizedLotReceiptDetails {
  return {
    batch_number: trimmed(input.batchNumber, 64, 'Batch number'),
    manufactured_on: optionalDate(input.manufacturedOn, 'Manufacturing date'),
    packed_on: optionalDate(input.packedOn, 'Packing date'),
    molecular_formula: trimmed(input.molecularFormula, 120, 'Molecular formula'),
    molecular_weight: trimmed(input.molecularWeight, 40, 'Molecular weight'),
    purity: trimmed(input.purity, 40, 'Purity'),
    physical_state: trimmed(input.physicalState, 40, 'Physical state'),
    packing_box: trimmed(input.packingBox, 80, 'Packing box'),
    storage_condition: trimmed(input.storageCondition, 160, 'Storage condition'),
    storage_location: trimmed(input.storageLocation, 160, 'Storage location'),
    storage_guideline: trimmed(input.storageGuideline, 500, 'Storage guideline'),
    sds_url: optionalHttpUrl(input.sdsUrl, 'SDS link'),
    coa_url: optionalHttpUrl(input.coaUrl, 'COA link'),
    tds_url: optionalHttpUrl(input.tdsUrl, 'TDS link'),
  };
}

export function normalizeKitComponents(input: InventoryKitComponentInput[] | null | undefined): NormalizedKitComponent[] {
  const rows = input ?? [];
  if (rows.length === 0) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Add at least one kit component.', 400);
  }
  if (rows.length > MAX_KIT_COMPONENTS) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      `A kit can have at most ${MAX_KIT_COMPONENTS} components.`,
      400,
    );
  }
  return rows.map((row, index) => {
    const name = trimmed(row.name, 160, `Component ${index + 1} name`);
    if (!name) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `Enter the name of kit component ${index + 1}.`,
        400,
      );
    }
    return {
      sort_order: index + 1,
      name,
      mku_id: trimmed(row.mkuId, 64, `Component ${index + 1} MKU ID`),
      ref_id: trimmed(row.refId, 64, `Component ${index + 1} REF ID`),
      catalogue_id: trimmed(row.catalogueId, 64, `Component ${index + 1} catalogue ID`),
      lot_number: trimmed(row.lotNumber, 64, `Component ${index + 1} lot number`),
      batch_number: trimmed(row.batchNumber, 64, `Component ${index + 1} batch number`),
    };
  });
}
