import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const TESTING_CONSUMABLES_CODE = 'TESTING_CONSUMABLES';
export const TESTING_CONSUMABLES_EFFECTIVE_DATE = '01st January 2027';
export const TESTING_CONSUMABLES_MAX_ITEMS = 30;
export const TESTING_CONSUMABLES_USAGE =
  'All the above-listed testing consumables pipette tips (10 µl, 200 µl, 1000 µl with and without filters), plasticware (1.5 ml tubes, 0.5 ml tubes, PCR tubes, Pasteur pipettes), and reagents (Master Mix, Nuclease Free Water, Agarose Powder, and 1X TAE Buffer), it has been used in this batch.';

export const TESTING_CONSUMABLES_STARTER_ITEMS = [
  { description: '10 µl Tips', make: 'Tarsons', catalogNumber: '521000' },
  { description: '200 µl Tips', make: 'Tarsons', catalogNumber: '521010' },
  { description: '200 µl Filter Tips', make: 'Tarsons', catalogNumber: '527104' },
  { description: '1000 µl Tips', make: 'Tarsons', catalogNumber: '521020' },
  { description: '1000 µl Filter Tips', make: 'Tarsons', catalogNumber: '527106' },
  { description: '1.5 ml Tubes', make: 'Tarsons', catalogNumber: '500010' },
  { description: 'Pasteur Pipette', make: 'Tarsons', catalogNumber: '940070' },
  { description: '0.2 ml PCR Tubes', make: 'Tarsons', catalogNumber: '510051' },
  { description: '0.5 ml Tubes', make: 'Tarsons', catalogNumber: '500000' },
  { description: 'Master Mix', make: 'dx/dt', catalogNumber: 'RB220' },
  { description: 'HRM Master Mix', make: 'Qiagen', catalogNumber: '206544' },
  { description: 'NFW (Nuclease Free Water)', make: '30MG', catalogNumber: 'PGx-T/NFW' },
  { description: 'Agarose Powder', make: 'SRL', catalogNumber: '36601' },
  { description: '1x TAE Buffer', make: '30MG', catalogNumber: 'PGx-T/TAE' },
] as const;

export type TestingConsumablesItem = {
  description: string;
  make: string;
  catalogNumber: string;
  quantity: string;
};

export type TestingConsumablesPayload = {
  refId: string;
  batchId: string;
  formDate: string;
  items: TestingConsumablesItem[];
  verifiedName: string;
  verifiedDesignation: string;
};

function fail(message: string): never {
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, message, 400);
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fail(`${label} is required.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, max: number, required: boolean): string {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) return fail(`${label} is required.`);
  if (result.length > max) return fail(`${label} must be at most ${max} characters.`);
  return result;
}

function date(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 10, required);
  if (!result) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) return fail(`${label} must be a date.`);
  return result;
}

function quantity(value: unknown, label: string, required: boolean): string {
  const result =
    typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value, label, 16, required);
  if (!result) return '';
  if (!/^\d+(\.\d+)?$/.test(result)) return fail(`${label} must be a number.`);
  return result;
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return fail(`${label} must be a list.`);
  if (value.length > max) return fail(`${label} can contain at most ${max} entries.`);
  return value;
}

export function starterTestingConsumablesItems(): TestingConsumablesItem[] {
  return TESTING_CONSUMABLES_STARTER_ITEMS.map((item) => ({ ...item, quantity: '' }));
}

export function emptyTestingConsumablesItem(): TestingConsumablesItem {
  return { description: '', make: '', catalogNumber: '', quantity: '' };
}

export function emptyTestingConsumablesPayload(
  personName = '',
  personDesignation = '',
): TestingConsumablesPayload {
  return {
    refId: '',
    batchId: '',
    formDate: '',
    items: starterTestingConsumablesItems(),
    verifiedName: personName,
    verifiedDesignation: personDesignation || 'Testing head',
  };
}

function parseItem(value: unknown, index: number, required: boolean): TestingConsumablesItem {
  const raw = object(value, `Consumable row ${index + 1}`);
  return {
    description: text(raw.description, `Consumable row ${index + 1} description`, 160, required),
    make: text(raw.make, `Consumable row ${index + 1} make`, 80, required),
    catalogNumber: text(raw.catalogNumber, `Consumable row ${index + 1} catalog number`, 80, required),
    quantity: quantity(raw.quantity, `Consumable row ${index + 1} quantity`, required),
  };
}

function itemFilled(row: TestingConsumablesItem): boolean {
  return Boolean(row.description || row.make || row.catalogNumber || row.quantity);
}

export function parseTestingConsumablesPayload(
  raw: unknown,
  required: boolean,
): TestingConsumablesPayload {
  const data = object(raw, 'Testing consumables form');
  const refId = text(data.refId, 'Ref ID', 80, required);
  const batchId = text(data.batchId, 'Batch ID', 80, required);
  const formDate = date(data.formDate, 'Date', required);
  const items = list(data.items, 'Consumable rows', TESTING_CONSUMABLES_MAX_ITEMS).map((item, index) =>
    parseItem(item, index, false),
  );
  const kept = required ? items : items.filter((item, index) => index < 14 || itemFilled(item));
  if (kept.length < TESTING_CONSUMABLES_STARTER_ITEMS.length) {
    fail('Keep the 14 testing consumable rows.');
  }
  if (required) {
    kept.forEach((item, index) => {
      parseItem(item, index, true);
    });
  }
  return {
    refId,
    batchId,
    formDate,
    items: kept.length ? kept : starterTestingConsumablesItems(),
    verifiedName: text(data.verifiedName, 'Verified by name', 160, required),
    verifiedDesignation: text(data.verifiedDesignation, 'Verified by designation', 160, required),
  };
}

export function restoreTestingConsumablesPayload(
  raw: unknown,
  personName: string,
  personDesignation = '',
): TestingConsumablesPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyTestingConsumablesPayload(personName, personDesignation);
  }
  try {
    const parsed = parseTestingConsumablesPayload(raw, false);
    if (parsed.items.length >= TESTING_CONSUMABLES_STARTER_ITEMS.length) return parsed;
    return {
      ...parsed,
      items: [
        ...parsed.items,
        ...starterTestingConsumablesItems().slice(parsed.items.length),
      ],
    };
  } catch {
    return emptyTestingConsumablesPayload(personName, personDesignation);
  }
}
