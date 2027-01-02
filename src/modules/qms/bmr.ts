import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const BMR_CODE = 'REAGENT_BMR';
export const TESTING_BMR_CODE = 'TESTING_BMR';
export const PRODUCTION_BMR_CODE = 'PRODUCTION_BMR';
export const BMR_CODES = [BMR_CODE, TESTING_BMR_CODE, PRODUCTION_BMR_CODE] as const;
export type BmrCode = (typeof BMR_CODES)[number];

export function isBmrCode(code: string): code is BmrCode {
  return (BMR_CODES as readonly string[]).includes(code);
}

export const BMR_MAX_MATERIALS = 5;
export const BMR_MAX_CALCULATIONS = 6;

export type BmrMaterial = {
  material: string;
  reagent: string;
  lotNumber: string;
  manufacturer: string;
  expiryDate: string;
};

export type BmrCalculation = {
  calculation: string;
  reagent: string;
  theoreticalAmount: string;
  actualAmount: string;
  units: string;
};

export type BmrInitialData = {
  reagentName: string;
  documentReference: string;
  batchId: string;
  preparationDate: string;
  startTime: string;
  materials: BmrMaterial[];
  calculations: BmrCalculation[];
};

export type BmrPerson = {
  name: string;
  employeeNumber: string;
  role: string;
  date: string;
};

export type BmrQcData = {
  endTime: string;
  measurementTemperature: string;
  appearance: 'Pass' | 'Fail';
  sterilized: 'Yes' | 'No';
  autoclaveId: string;
  postAutoclavePh: string;
  preparedVolume: string;
  storage: string;
  labelApplied: 'Yes' | 'No';
  labelVerifiedBy: string;
  operator: BmrPerson;
  secondPerson: BmrPerson;
  reviewer: BmrPerson;
  deviation: 'none' | 'recorded';
  ncrNumber: string;
};

type Data = Record<string, unknown>;

function fail(message: string): never {
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, message, 400);
}

function object(value: unknown, label: string): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fail(`${label} is required.`);
  }
  return value as Data;
}

function text(value: unknown, label: string, max: number, required = true): string {
  if (value === undefined || value === null) {
    if (!required) return '';
    return fail(`${label} is required.`);
  }
  if (typeof value !== 'string') return fail(`${label} must be text.`);
  const result = value.trim().replace(/\s+/g, ' ');
  if (required && !result) return fail(`${label} is required.`);
  if (result.length > max) return fail(`${label} must be ${max} characters or fewer.`);
  if (/[\u0000-\u001f\u007f]/.test(result)) return fail(`${label} contains invalid characters.`);
  return result;
}

function date(value: unknown, label: string): string {
  const result = text(value, label, 10);
  const parsed = new Date(`${result}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(result) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== result
  ) {
    return fail(`${label} must be a valid date.`);
  }
  return result;
}

function time(value: unknown, label: string): string {
  const result = text(value, label, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(result)) return fail(`${label} must be a valid time.`);
  return result;
}

function number(
  value: unknown,
  label: string,
  options: { min?: number; max?: number; positive?: boolean } = {},
): string {
  const result = text(value, label, 12);
  if (!/^-?\d+(\.\d+)?$/.test(result)) return fail(`${label} must be a number.`);
  const numeric = Number(result);
  if (options.min !== undefined && numeric < options.min) {
    return fail(`${label} must be at least ${options.min}.`);
  }
  if (options.max !== undefined && numeric > options.max) {
    return fail(`${label} must be at most ${options.max}.`);
  }
  if (options.positive && numeric <= 0) return fail(`${label} must be greater than zero.`);
  return result;
}

function choice<T extends string>(value: unknown, label: string, choices: readonly T[]): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) {
    return fail(`Select ${label}.`);
  }
  return value as T;
}

function rows<T>(
  value: unknown,
  label: string,
  max: number,
  parse: (row: Data, prefix: string) => T,
): T[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > max) {
    return fail(`${label} must contain between 1 and ${max} rows.`);
  }
  return value.map((row, index) => {
    const prefix = `${label} row ${index + 1}`;
    return parse(object(row, prefix), prefix);
  });
}

export function parseBmrInitial(raw: unknown): BmrInitialData {
  const data = object(raw, 'Initial information');
  const preparationDate = date(data.preparationDate, 'Date of preparation');
  return {
    reagentName: text(data.reagentName, 'Reagent name', 100),
    documentReference: text(data.documentReference, 'Document reference', 250),
    batchId: text(data.batchId, 'Batch ID', 60),
    preparationDate,
    startTime: time(data.startTime, 'Start time'),
    materials: rows(data.materials, 'Materials used', BMR_MAX_MATERIALS, (row, prefix) => {
      const expiryDate = date(row.expiryDate, `${prefix} expiry date`);
      if (expiryDate < preparationDate) {
        fail(`${prefix}: the material expired before the preparation date.`);
      }
      return {
        material: text(row.material, `${prefix} material`, 60),
        reagent: text(row.reagent, `${prefix} reagent`, 80),
        lotNumber: text(row.lotNumber, `${prefix} lot number`, 40),
        manufacturer: text(row.manufacturer, `${prefix} manufacturer`, 60),
        expiryDate,
      };
    }),
    calculations: rows(data.calculations, 'Calculations', BMR_MAX_CALCULATIONS, (row, prefix) => ({
      calculation: text(row.calculation, `${prefix} calculation`, 60),
      reagent: text(row.reagent, `${prefix} reagent`, 80),
      theoreticalAmount: number(row.theoreticalAmount, `${prefix} theoretical amount`, { min: 0 }),
      actualAmount: number(row.actualAmount, `${prefix} actual amount`, { min: 0 }),
      units: text(row.units, `${prefix} units`, 20),
    })),
  };
}

function person(value: unknown, label: string, required: boolean): BmrPerson {
  const data = object(value, label);
  const fields = ['name', 'employeeNumber', 'role', 'date'] as const;
  const empty = fields.every(
    (field) =>
      data[field] === undefined ||
      data[field] === null ||
      (typeof data[field] === 'string' && !(data[field] as string).trim()),
  );
  if (!required && empty) return { name: '', employeeNumber: '', role: '', date: '' };
  return {
    name: text(data.name, `${label} name`, 60),
    employeeNumber: text(data.employeeNumber, `${label} employee number`, 30),
    role: text(data.role, `${label} role`, 60),
    date: date(data.date, `${label} date`),
  };
}

export function parseBmrQc(raw: unknown): BmrQcData {
  const data = object(raw, 'QC results');
  const sterilized = choice(data.sterilized, 'sterilization status', ['Yes', 'No'] as const);
  const labelApplied = choice(data.labelApplied, 'label status', ['Yes', 'No'] as const);
  const deviation = choice(data.deviation, 'deviation status', ['none', 'recorded'] as const);
  return {
    endTime: time(data.endTime, 'End time'),
    measurementTemperature: number(data.measurementTemperature, 'Measurement temperature', {
      min: -273.15,
    }),
    appearance: choice(data.appearance, 'appearance result', ['Pass', 'Fail'] as const),
    sterilized,
    autoclaveId: text(data.autoclaveId, 'Autoclave ID', 60, sterilized === 'Yes'),
    postAutoclavePh: number(data.postAutoclavePh, 'Post-autoclave pH', { min: 0, max: 14 }),
    preparedVolume: number(data.preparedVolume, 'Prepared volume', { positive: true }),
    storage: text(data.storage, 'Storage', 180),
    labelApplied,
    labelVerifiedBy: text(data.labelVerifiedBy, 'Label verified by', 100, labelApplied === 'Yes'),
    operator: person(data.operator, 'Operator', true),
    secondPerson: person(data.secondPerson, '2nd-person verification', false),
    reviewer: person(data.reviewer, 'Reviewer', false),
    deviation,
    ncrNumber: deviation === 'recorded' ? text(data.ncrNumber, 'NCR number', 60) : '',
  };
}
