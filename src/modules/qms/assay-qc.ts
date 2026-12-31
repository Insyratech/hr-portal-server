import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const ASSAY_QC_CODE = 'ASSAY_SPECIFIC_QC';
export const ASSAY_QC_TYPE = 'Weekly QC';
export const ASSAY_QC_MONITORING_PERIOD = 'Once a week';
export const ASSAY_QC_MAX_TARGETS = 20;
export const ASSAY_QC_MAX_SAMPLES = 10;
export const ASSAY_QC_MAX_MATERIALS = 8;
export const ASSAY_QC_MAX_IMAGES = 20;
export const ASSAY_QC_EFFECTIVE_DATE = '1st December 2026';

export const ASSAY_QC_CHECKLIST = [
  { key: 'sopAvailable', label: 'Current approved SOP and assay version available' },
  { key: 'sampleIdentity', label: 'Sample identity and required material verified' },
  { key: 'reagentsExpiry', label: 'Reagents within expiry and acceptable condition' },
  { key: 'instrumentCalibration', label: 'Instrument status / calibration verified' },
  { key: 'controlsIncluded', label: 'Required positive / negative / NTC controls included as applicable' },
  { key: 'testingPerSop', label: 'Testing performed according to the approved assay SOP' },
  { key: 'rawDataSaved', label: 'Raw data saved and linked to this QC record' },
] as const;

export const ASSAY_QC_RUN_CONTROLS = [
  { key: 'positive', label: 'Positive control' },
  { key: 'negative', label: 'Negative control / NTC' },
  { key: 'assaySpecific', label: 'Assay-specific performance' },
  { key: 'other', label: 'Other acceptance criterion' },
] as const;

export type AssayQcChecklistKey = (typeof ASSAY_QC_CHECKLIST)[number]['key'];
export type AssayQcRunControlKey = (typeof ASSAY_QC_RUN_CONTROLS)[number]['key'];
export type AssayQcYesNo = 'Yes' | 'No';
export type AssayQcYesNoNa = 'Yes' | 'No' | 'N/A';
export type AssayQcSampleType = 'Retained DNA' | 'Extracted DNA' | 'Other';

export type AssayQcLotSelection = {
  lotId: string;
  name: string;
  brandName: string;
  catalogNumber: string;
  labId: string;
  manufacturerLot: string;
  batchNo: string;
  expiryDate: string;
};

export type AssayQcPlasticSelection = {
  stockId: string;
  name: string;
  brandName: string;
  catalogNumber: string;
  stockCode: string;
  manufacturer: string;
  sizeLabel: string;
};

export type AssayQcInstrumentSelection = {
  instrumentId: string;
  description: string;
  make: string;
  idNo: string;
  calibrationDue: string;
};

export type AssayQcChecklistItem = {
  answer: AssayQcYesNoNa | '';
  remarks: string;
};

export type AssayQcRunControl = {
  expected: string;
  observed: string;
  acceptable: AssayQcYesNoNa | '';
};

export type AssayQcPhase1 = {
  assay: string;
  qcType: typeof ASSAY_QC_TYPE;
  targetCount: number;
  applicableSop: string;
  technician: string;
  qcDate: string;
  qcTime: string;
  monitoringPeriod: string;
  reviewer: string;
  patientLabId: string;
  originalTestDate: string;
  genotypingBatch: string;
  originalResults: string;
  sampleType: AssayQcSampleType | '';
  sampleTypeOther: string;
  storageCondition: string;
  eligibilityVerified: AssayQcYesNo | '';
  eligibilityReason: string;
  instruments: AssayQcInstrumentSelection[];
  masterMix: AssayQcLotSelection | null;
  primers: AssayQcLotSelection | null;
  otherReagent: AssayQcLotSelection | null;
  checklist: Record<AssayQcChecklistKey, AssayQcChecklistItem>;
  runControls: Record<AssayQcRunControlKey, AssayQcRunControl>;
};

export type AssayQcResultRow = {
  target: string;
  originalResult: string;
  qcResult: string;
  concordant: AssayQcYesNo | '';
  rawDataReference: string;
};

export type AssayQcPhase2 = {
  rows: AssayQcResultRow[];
  deviation: string;
};

export type AssayQcSampleRow = {
  sampleNo: string;
  sample: string;
  sampleType: string;
  date: string;
  remarks: string;
};

export type AssayQcPhase3 = {
  samples: AssayQcSampleRow[];
  protocolDuration: string;
  startTime: string;
  endTime: string;
  protocolNotes: string;
  materials: AssayQcLotSelection[];
  plastics: AssayQcPlasticSelection[];
  instruments: AssayQcInstrumentSelection[];
};

export type AssayQcImage = {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sortOrder: number;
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

function text(value: unknown, label: string, max: number, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) return fail(`${label} is required.`);
    return '';
  }
  if (typeof value !== 'string') return fail(`${label} must be text.`);
  const result = value.trim().replace(/\s+/g, ' ');
  if (required && !result) return fail(`${label} is required.`);
  if (result.length > max) return fail(`${label} must be ${max} characters or fewer.`);
  if (/[\u0000-\u001f\u007f]/.test(result)) return fail(`${label} contains invalid characters.`);
  return result;
}

function date(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 10, required);
  if (!result) return '';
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

function time(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 5, required);
  if (!result) return '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(result)) return fail(`${label} must be a valid time.`);
  return result;
}

function choice<T extends string>(
  value: unknown,
  label: string,
  options: readonly T[],
  required: boolean,
): T | '' {
  const result = text(value, label, 40, required);
  if (!result) return '';
  if (!options.includes(result as T)) return fail(`${label} is invalid.`);
  return result as T;
}

function uuid(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 36, required);
  if (!result) return '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)) {
    return fail(`${label} is invalid.`);
  }
  return result;
}

function integer(value: unknown, label: string, min: number, max: number, required: boolean): number {
  if (value === undefined || value === null || value === '') {
    if (required) return fail(`${label} is required.`);
    return 0;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!required && parsed === 0) return 0;
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return fail(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return parsed;
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return fail(`${label} must be a list.`);
  if (value.length > max) return fail(`${label} can contain at most ${max} entries.`);
  return value;
}

export function emptyLot(): AssayQcLotSelection {
  return {
    lotId: '',
    name: '',
    brandName: '',
    catalogNumber: '',
    labId: '',
    manufacturerLot: '',
    batchNo: '',
    expiryDate: '',
  };
}

export function emptyInstrument(): AssayQcInstrumentSelection {
  return { instrumentId: '', description: '', make: '', idNo: '', calibrationDue: '' };
}

export function emptyPhase1(technician = ''): AssayQcPhase1 {
  return {
    assay: '',
    qcType: ASSAY_QC_TYPE,
    targetCount: 0,
    applicableSop: '',
    technician,
    qcDate: '',
    qcTime: '',
    monitoringPeriod: ASSAY_QC_MONITORING_PERIOD,
    reviewer: '',
    patientLabId: '',
    originalTestDate: '',
    genotypingBatch: '',
    originalResults: '',
    sampleType: '',
    sampleTypeOther: '',
    storageCondition: '',
    eligibilityVerified: '',
    eligibilityReason: '',
    instruments: [],
    masterMix: null,
    primers: null,
    otherReagent: null,
    checklist: Object.fromEntries(
      ASSAY_QC_CHECKLIST.map((item) => [item.key, { answer: '', remarks: '' }]),
    ) as Record<AssayQcChecklistKey, AssayQcChecklistItem>,
    runControls: Object.fromEntries(
      ASSAY_QC_RUN_CONTROLS.map((item) => [item.key, { expected: '', observed: '', acceptable: '' }]),
    ) as Record<AssayQcRunControlKey, AssayQcRunControl>,
  };
}

export function emptyPhase2(targetCount = 0): AssayQcPhase2 {
  return {
    rows: Array.from({ length: targetCount }, (_, index) => ({
      target: String(index + 1),
      originalResult: '',
      qcResult: '',
      concordant: '',
      rawDataReference: '',
    })),
    deviation: '',
  };
}

export function emptyPhase3(): AssayQcPhase3 {
  return {
    samples: Array.from({ length: ASSAY_QC_MAX_SAMPLES }, (_, index) => ({
      sampleNo: String(index + 1),
      sample: '',
      sampleType: '',
      date: '',
      remarks: '',
    })),
    protocolDuration: '',
    startTime: '',
    endTime: '',
    protocolNotes: '',
    materials: [],
    plastics: [],
    instruments: [],
  };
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
    manufacturerLot: text(raw.manufacturerLot, `${label} manufacturer lot`, 80, false),
    batchNo: text(raw.batchNo, `${label} batch number`, 80, false),
    expiryDate: date(raw.expiryDate, `${label} expiry date`, false),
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

function parsePlastic(value: unknown, label: string, required: boolean): AssayQcPlasticSelection | null {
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

export function parseAssayQcPhase1(raw: unknown, required: boolean): AssayQcPhase1 {
  const data = object(raw, 'Phase 1');
  const assay = text(data.assay, 'Assay', 2, required);
  if (assay && !/^[1-9]$/.test(assay)) fail('Assay must be 1 to 9.');
  const qcType = text(data.qcType ?? ASSAY_QC_TYPE, 'QC type', 40, required) || ASSAY_QC_TYPE;
  if (qcType !== ASSAY_QC_TYPE) fail('QC type must be Weekly QC.');
  const targetCount = integer(data.targetCount, 'No. of Targets', 1, ASSAY_QC_MAX_TARGETS, required);
  const sampleType = choice(data.sampleType, 'Sample type', ['Retained DNA', 'Extracted DNA', 'Other'] as const, required);
  const eligibilityVerified = choice(data.eligibilityVerified, 'Eligibility and sample integrity', ['Yes', 'No'] as const, required);
  const eligibilityReason = text(
    data.eligibilityReason,
    'Eligibility reason',
    240,
    required && eligibilityVerified === 'No',
  );
  const instruments = list(data.instruments, 'Instruments', ASSAY_QC_MAX_MATERIALS)
    .map((item, index) => parseInstrument(item, `Instrument ${index + 1}`, required))
    .filter((item): item is AssayQcInstrumentSelection => item !== null);
  if (required && instruments.length === 0) fail('Select at least one instrument.');

  const checklistRaw = data.checklist && typeof data.checklist === 'object' ? (data.checklist as Data) : {};
  const checklist = Object.fromEntries(
    ASSAY_QC_CHECKLIST.map((item) => {
      const row = checklistRaw[item.key] && typeof checklistRaw[item.key] === 'object'
        ? (checklistRaw[item.key] as Data)
        : {};
      return [
        item.key,
        {
          answer: choice(row.answer, item.label, ['Yes', 'No', 'N/A'] as const, required),
          remarks: text(row.remarks, `${item.label} remarks`, 200, false),
        },
      ];
    }),
  ) as Record<AssayQcChecklistKey, AssayQcChecklistItem>;

  const controlsRaw = data.runControls && typeof data.runControls === 'object' ? (data.runControls as Data) : {};
  const runControls = Object.fromEntries(
    ASSAY_QC_RUN_CONTROLS.map((item) => {
      const row = controlsRaw[item.key] && typeof controlsRaw[item.key] === 'object'
        ? (controlsRaw[item.key] as Data)
        : {};
      const otherRequired = item.key === 'other' ? false : required;
      return [
        item.key,
        {
          expected: text(row.expected, `${item.label} expected criterion`, 120, otherRequired),
          observed: text(row.observed, `${item.label} observed result`, 120, otherRequired),
          acceptable: choice(row.acceptable, `${item.label} acceptance`, ['Yes', 'No', 'N/A'] as const, otherRequired),
        },
      ];
    }),
  ) as Record<AssayQcRunControlKey, AssayQcRunControl>;

  return {
    assay,
    qcType: ASSAY_QC_TYPE,
    targetCount,
    applicableSop: text(data.applicableSop, 'Applicable SOP No. and version', 160, required),
    technician: text(data.technician, 'Technician', 120, required),
    qcDate: date(data.qcDate, 'QC Date', required),
    qcTime: time(data.qcTime, 'QC Time', required),
    monitoringPeriod:
      text(data.monitoringPeriod ?? ASSAY_QC_MONITORING_PERIOD, 'Monitoring period', 80, required) ||
      ASSAY_QC_MONITORING_PERIOD,
    reviewer: text(data.reviewer, 'Reviewer', 120, required),
    patientLabId: text(data.patientLabId, 'Patient Lab ID', 80, required),
    originalTestDate: date(data.originalTestDate, 'Original Test Date', required),
    genotypingBatch: text(data.genotypingBatch, 'Genotyping Batch', 80, required),
    originalResults: text(data.originalResults, 'Original reported result(s)', 200, required),
    sampleType,
    sampleTypeOther: text(data.sampleTypeOther, 'Other sample type', 80, required && sampleType === 'Other'),
    storageCondition: text(data.storageCondition, 'Sample storage condition', 80, required),
    eligibilityVerified,
    eligibilityReason,
    instruments,
    masterMix: parseLot(data.masterMix, 'Master mix', required),
    primers: parseLot(data.primers, 'Primers', required),
    otherReagent: parseLot(data.otherReagent, 'Other critical reagent', false),
    checklist,
    runControls,
  };
}

export function parseAssayQcPhase2(raw: unknown, targetCount: number, required: boolean): AssayQcPhase2 {
  const data = object(raw, 'Phase 2');
  const rawRows = list(data.rows, 'QC result rows', ASSAY_QC_MAX_TARGETS);
  if (required && rawRows.length !== targetCount) {
    fail(`Enter QC results for all ${targetCount} targets.`);
  }
  const rows = rawRows.map((item, index) => {
    const row = object(item, `Target ${index + 1}`);
    return {
      target: text(row.target, `Target ${index + 1}`, 40, required) || String(index + 1),
      originalResult: text(row.originalResult, `Target ${index + 1} original result`, 80, required),
      qcResult: text(row.qcResult, `Target ${index + 1} QC result`, 80, required),
      concordant: choice(row.concordant, `Target ${index + 1} concordance`, ['Yes', 'No'] as const, required),
      rawDataReference: text(row.rawDataReference, `Target ${index + 1} raw data / file reference`, 160, required),
    };
  });
  return {
    rows,
    deviation: text(data.deviation, 'Deviation record', 400, false),
  };
}

export function parseAssayQcPhase3(raw: unknown, required: boolean): AssayQcPhase3 {
  const data = object(raw, 'Phase 3');
  const samples = list(data.samples, 'Sample details', ASSAY_QC_MAX_SAMPLES).map((item, index) => {
    const row = object(item, `Sample ${index + 1}`);
    return {
      sampleNo: text(row.sampleNo, `Sample ${index + 1} number`, 10, false) || String(index + 1),
      sample: text(row.sample, `Sample ${index + 1}`, 80, false),
      sampleType: text(row.sampleType, `Sample ${index + 1} type`, 80, false),
      date: date(row.date, `Sample ${index + 1} date`, false),
      remarks: text(row.remarks, `Sample ${index + 1} remarks`, 160, false),
    };
  });
  const filledSamples = samples.filter((row) => row.sample);
  if (required && filledSamples.length === 0) fail('Enter at least one sample detail.');
  const materials = list(data.materials, 'Materials', ASSAY_QC_MAX_MATERIALS)
    .map((item, index) => parseLot(item, `Material ${index + 1}`, required))
    .filter((item): item is AssayQcLotSelection => item !== null);
  if (required && materials.length === 0) fail('Select at least one material lot.');
  const plastics = list(data.plastics, 'Plasticware', ASSAY_QC_MAX_MATERIALS)
    .map((item, index) => parsePlastic(item, `Plasticware ${index + 1}`, required))
    .filter((item): item is AssayQcPlasticSelection => item !== null);
  if (required && plastics.length === 0) fail('Select at least one plasticware item.');
  const instruments = list(data.instruments, 'QC form instruments', ASSAY_QC_MAX_MATERIALS)
    .map((item, index) => parseInstrument(item, `QC form instrument ${index + 1}`, required))
    .filter((item): item is AssayQcInstrumentSelection => item !== null);
  if (required && instruments.length === 0) fail('Select at least one instrument for the QC form.');
  return {
    samples: samples.length > 0 ? samples : emptyPhase3().samples,
    protocolDuration: text(data.protocolDuration, 'Protocol duration', 80, required),
    startTime: time(data.startTime, 'Start time', required),
    endTime: time(data.endTime, 'End time', required),
    protocolNotes: text(data.protocolNotes, 'Protocol', 800, required),
    materials,
    plastics,
    instruments,
  };
}

export function restoreAssayQcPhase1(raw: unknown, technician = ''): AssayQcPhase1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw as object).length === 0) {
    return emptyPhase1(technician);
  }
  return parseAssayQcPhase1(raw, false);
}

export function restoreAssayQcPhase2(raw: unknown, targetCount: number): AssayQcPhase2 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw as object).length === 0) {
    return emptyPhase2(targetCount);
  }
  const parsed = parseAssayQcPhase2(raw, targetCount, false);
  if (parsed.rows.length === targetCount) return parsed;
  const next = emptyPhase2(targetCount);
  next.deviation = parsed.deviation;
  next.rows = next.rows.map((row, index) => parsed.rows[index] ?? row);
  return next;
}

export function restoreAssayQcPhase3(raw: unknown): AssayQcPhase3 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw as object).length === 0) {
    return emptyPhase3();
  }
  return parseAssayQcPhase3(raw, false);
}
