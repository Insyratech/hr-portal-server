import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type {
  AssayQcInstrumentSelection,
  AssayQcLotSelection,
  AssayQcPlasticSelection,
} from './assay-qc';

export const EXPERIMENT_PLANNING_CODE = 'EXPERIMENT_PLANNING_SHEET';
export const EXPERIMENT_PLANNING_EFFECTIVE_DATE = '01st January 2027';
export const EXPERIMENT_PLANNING_MAX_MATERIALS = 12;
export const EXPERIMENT_PLANNING_MAX_SAMPLES = 20;

export type ExperimentPlanningSample = {
  variation: string;
  samplePrimerId: string;
  sampleType: string;
  date: string;
  remarks: string;
};

export type ExperimentPlanningPayload = {
  name: string;
  designation: string;
  employeeId: string;
  project: string;
  expNo: string;
  date: string;
  objective: string;
  reagents: AssayQcLotSelection[];
  instruments: AssayQcInstrumentSelection[];
  plastics: AssayQcPlasticSelection[];
  samples: ExperimentPlanningSample[];
  protocol: string;
  result: string;
  evidence: string;
  observation: string;
  performedBy: string;
  verifiedBy: string;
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

function uuid(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 36, required);
  if (!result) return '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)) {
    return fail(`${label} is invalid.`);
  }
  return result;
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return fail(`${label} must be a list.`);
  if (value.length > max) return fail(`${label} can contain at most ${max} entries.`);
  return value;
}

function parseLot(value: unknown, label: string, required: boolean): AssayQcLotSelection | null {
  if (value === undefined || value === null || value === '') {
    if (required) return fail(`${label} is required.`);
    return null;
  }
  const raw = object(value, label);
  const lotId = uuid(raw.lotId, `${label} lot`, required);
  if (!lotId) return null;
  return {
    lotId,
    name: text(raw.name, `${label} name`, 160, required),
    brandName: text(raw.brandName, `${label} brand`, 120, false),
    catalogNumber: text(raw.catalogNumber, `${label} catalogue number`, 80, false),
    labId: text(raw.labId, `${label} Lab ID`, 80, required),
    manufacturerLot: text(raw.manufacturerLot, `${label} lot number`, 80, false),
    batchNo: text(raw.batchNo, `${label} batch`, 80, false),
    expiryDate: date(raw.expiryDate, `${label} expiry`, false),
  };
}

function parseInstrument(
  value: unknown,
  label: string,
  required: boolean,
): AssayQcInstrumentSelection | null {
  if (value === undefined || value === null || value === '') {
    if (required) return fail(`${label} is required.`);
    return null;
  }
  const raw = object(value, label);
  const instrumentId = uuid(raw.instrumentId, `${label} instrument`, required);
  if (!instrumentId) return null;
  return {
    instrumentId,
    description: text(raw.description, `${label} description`, 160, required),
    make: text(raw.make, `${label} make`, 120, false),
    idNo: text(raw.idNo, `${label} ID No.`, 120, required),
    calibrationDue: date(raw.calibrationDue, `${label} calibration due`, false),
  };
}

function parsePlastic(
  value: unknown,
  label: string,
  required: boolean,
): AssayQcPlasticSelection | null {
  if (value === undefined || value === null || value === '') {
    if (required) return fail(`${label} is required.`);
    return null;
  }
  const raw = object(value, label);
  const stockId = uuid(raw.stockId, `${label} plastic stock`, required);
  if (!stockId) return null;
  return {
    stockId,
    name: text(raw.name, `${label} name`, 160, required),
    brandName: text(raw.brandName, `${label} brand`, 120, false),
    catalogNumber: text(raw.catalogNumber, `${label} catalogue number`, 80, false),
    stockCode: text(raw.stockCode, `${label} stock code`, 80, required),
    manufacturer: text(raw.manufacturer, `${label} manufacturer`, 120, false),
    sizeLabel: text(raw.sizeLabel, `${label} size`, 80, false),
  };
}

function parseSample(value: unknown, index: number, required: boolean): ExperimentPlanningSample {
  const raw = object(value, `Sample ${index + 1}`);
  return {
    variation: text(raw.variation, `Sample ${index + 1} variation`, 160, false),
    samplePrimerId: text(raw.samplePrimerId, `Sample ${index + 1} sample/primer ID`, 120, required),
    sampleType: text(raw.sampleType, `Sample ${index + 1} sample type`, 80, required),
    date: date(raw.date, `Sample ${index + 1} date`, false),
    remarks: text(raw.remarks, `Sample ${index + 1} remarks`, 240, false),
  };
}

export function emptyExperimentPlanningSample(): ExperimentPlanningSample {
  return { variation: '', samplePrimerId: '', sampleType: '', date: '', remarks: '' };
}

export function emptyExperimentPlanningPayload(person: {
  name: string;
  designation: string;
  employeeId: string;
}): ExperimentPlanningPayload {
  return {
    name: person.name,
    designation: person.designation,
    employeeId: person.employeeId,
    project: '',
    expNo: '',
    date: '',
    objective: '',
    reagents: [],
    instruments: [],
    plastics: [],
    samples: [emptyExperimentPlanningSample()],
    protocol: '',
    result: '',
    evidence: '',
    observation: '',
    performedBy: person.name,
    verifiedBy: '',
  };
}

function sampleFilled(sample: ExperimentPlanningSample): boolean {
  return Boolean(
    sample.variation || sample.samplePrimerId || sample.sampleType || sample.date || sample.remarks,
  );
}

export function parseExperimentPlanningPayload(
  raw: unknown,
  required: boolean,
): ExperimentPlanningPayload {
  const data = object(raw, 'Experiment Planning Sheet');
  const name = text(data.name, 'Name', 160, required);
  const designation = text(data.designation, 'Designation', 160, required);
  const employeeId = text(data.employeeId, 'Employee ID', 80, required);
  const project = text(data.project, 'Project', 200, required);
  const expNo = text(data.expNo, 'Exp No.', 80, required);
  const sheetDate = date(data.date, 'Date', required);
  const objective = text(data.objective, 'Objective', 800, required);
  const reagents = list(data.reagents, 'Reagents', EXPERIMENT_PLANNING_MAX_MATERIALS)
    .map((item, index) => parseLot(item, `Reagent ${index + 1}`, required))
    .filter((item): item is AssayQcLotSelection => Boolean(item));
  const instruments = list(data.instruments, 'Instruments', EXPERIMENT_PLANNING_MAX_MATERIALS)
    .map((item, index) => parseInstrument(item, `Instrument ${index + 1}`, required))
    .filter((item): item is AssayQcInstrumentSelection => Boolean(item));
  const plastics = list(data.plastics, 'Plasticwares', EXPERIMENT_PLANNING_MAX_MATERIALS)
    .map((item, index) => parsePlastic(item, `Plasticware ${index + 1}`, required))
    .filter((item): item is AssayQcPlasticSelection => Boolean(item));
  const samples = list(data.samples, 'Samples', EXPERIMENT_PLANNING_MAX_SAMPLES).map((item, index) =>
    parseSample(item, index, false),
  );
  const filledSamples = samples.filter(sampleFilled);

  if (required && reagents.length === 0) fail('Select at least one reagent.');
  if (required && instruments.length === 0) fail('Select at least one instrument.');
  if (required && plastics.length === 0) fail('Select at least one plasticware item.');
  if (required && filledSamples.length === 0) fail('Enter at least one sample.');
  if (required) {
    filledSamples.forEach((sample, index) => {
      if (!sample.samplePrimerId) fail(`Sample ${index + 1} sample/primer ID is required.`);
      if (!sample.sampleType) fail(`Sample ${index + 1} sample type is required.`);
    });
  }

  return {
    name,
    designation,
    employeeId,
    project,
    expNo,
    date: sheetDate,
    objective,
    reagents,
    instruments,
    plastics,
    samples: filledSamples.length ? filledSamples : [emptyExperimentPlanningSample()],
    protocol: text(data.protocol, 'Protocol', 4000, required),
    result: text(data.result, 'Result', 2000, required),
    evidence: text(data.evidence, 'Evidence', 2000, false),
    observation: text(data.observation, 'Observation', 2000, false),
    performedBy: text(data.performedBy, 'Performed by', 160, required),
    verifiedBy: text(data.verifiedBy, 'Verified by', 160, false),
  };
}

export function restoreExperimentPlanningPayload(
  raw: unknown,
  person: { name: string; designation: string; employeeId: string },
): ExperimentPlanningPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyExperimentPlanningPayload(person);
  }
  try {
    return parseExperimentPlanningPayload(raw, false);
  } catch {
    return emptyExperimentPlanningPayload(person);
  }
}
