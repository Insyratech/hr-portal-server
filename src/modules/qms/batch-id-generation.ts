import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const BATCH_ID_GENERATION_CODE = 'BATCH_ID_GENERATION';
export const BATCH_ID_GENERATION_EFFECTIVE_DATE = '01st January 2027';
export const BATCH_ID_GENERATION_MAX_SAMPLES = 20;
export const BATCH_ID_GENERATION_START_SAMPLES = 4;
export const BATCH_ID_GENERATION_PGX_TESTS = ['PGx Cardio', 'Comprehensive panel'] as const;
export const BATCH_ID_GENERATION_REMARKS = ['Passed', 'Failed'] as const;

export type BatchIdGenerationRemark = '' | (typeof BATCH_ID_GENERATION_REMARKS)[number];

export type BatchIdGenerationSampleRow = {
  date: string;
  sampleId: string;
  labId: string;
  pgxTest: string;
  receivedOn: string;
  isolatedOn: string;
  remarks: BatchIdGenerationRemark;
  testResult: string;
};

export type BatchIdGenerationPayload = {
  refId: string;
  letterDate: string;
  batchId: string;
  samples: BatchIdGenerationSampleRow[];
  signatureName: string;
  signatureDesignation: string;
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

function list(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return fail(`${label} must be a list.`);
  if (value.length > max) return fail(`${label} can contain at most ${max} entries.`);
  return value;
}

function remark(value: unknown, label: string, required: boolean): BatchIdGenerationRemark {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result) {
    if (required) return fail(`${label} is required.`);
    return '';
  }
  if (result !== 'Passed' && result !== 'Failed') return fail(`${label} must be Passed or Failed.`);
  return result;
}

export function emptyBatchIdGenerationSampleRow(): BatchIdGenerationSampleRow {
  return {
    date: '',
    sampleId: '',
    labId: '',
    pgxTest: '',
    receivedOn: '',
    isolatedOn: '',
    remarks: '',
    testResult: '',
  };
}

export function emptyBatchIdGenerationPayload(
  personName = '',
  personDesignation = '',
): BatchIdGenerationPayload {
  return {
    refId: '',
    letterDate: '',
    batchId: '',
    samples: Array.from({ length: BATCH_ID_GENERATION_START_SAMPLES }, () =>
      emptyBatchIdGenerationSampleRow(),
    ),
    signatureName: personName,
    signatureDesignation: personDesignation,
  };
}

function parseSample(
  value: unknown,
  index: number,
  required: boolean,
): BatchIdGenerationSampleRow {
  const raw = object(value, `Sample ${index + 1}`);
  return {
    date: date(raw.date, `Sample ${index + 1} date`, required),
    sampleId: text(raw.sampleId, `Sample ${index + 1} sample ID`, 80, required),
    labId: text(raw.labId, `Sample ${index + 1} lab ID`, 80, required),
    pgxTest: text(raw.pgxTest, `Sample ${index + 1} PGx test`, 80, required),
    receivedOn: date(raw.receivedOn, `Sample ${index + 1} received on`, required),
    isolatedOn: date(raw.isolatedOn, `Sample ${index + 1} isolated on`, required),
    remarks: remark(raw.remarks, `Sample ${index + 1} remarks`, required),
    testResult: text(raw.testResult, `Sample ${index + 1} test result`, 80, required),
  };
}

function sampleFilled(row: BatchIdGenerationSampleRow): boolean {
  return Boolean(
    row.date ||
      row.sampleId ||
      row.labId ||
      row.pgxTest ||
      row.receivedOn ||
      row.isolatedOn ||
      row.remarks ||
      row.testResult,
  );
}

function padSamples(samples: BatchIdGenerationSampleRow[]): BatchIdGenerationSampleRow[] {
  if (samples.length >= BATCH_ID_GENERATION_START_SAMPLES) return samples;
  return [
    ...samples,
    ...Array.from({ length: BATCH_ID_GENERATION_START_SAMPLES - samples.length }, () =>
      emptyBatchIdGenerationSampleRow(),
    ),
  ];
}

export function parseBatchIdGenerationPayload(
  raw: unknown,
  required: boolean,
): BatchIdGenerationPayload {
  const data = object(raw, 'Batch ID generation letter');
  const refId = text(data.refId, 'Ref ID', 80, required);
  const letterDate = date(data.letterDate, 'Date', required);
  const batchId = text(data.batchId, 'Batch ID', 80, required);
  const signatureName = text(data.signatureName, 'Signature name', 160, required);
  const signatureDesignation = text(
    data.signatureDesignation,
    'Signature designation',
    160,
    required,
  );
  const samples = list(data.samples, 'Sample rows', BATCH_ID_GENERATION_MAX_SAMPLES).map(
    (item, index) => parseSample(item, index, false),
  );
  const filledSamples = samples.filter(sampleFilled);
  if (required && filledSamples.length === 0) fail('Enter at least one sample row.');
  if (required) {
    filledSamples.forEach((_, index) => {
      parseSample(filledSamples[index], index, true);
    });
  }
  return {
    refId,
    letterDate,
    batchId,
    samples: required ? filledSamples : padSamples(filledSamples.length ? filledSamples : samples),
    signatureName,
    signatureDesignation,
  };
}

export function restoreBatchIdGenerationPayload(
  raw: unknown,
  personName: string,
  personDesignation = '',
): BatchIdGenerationPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyBatchIdGenerationPayload(personName, personDesignation);
  }
  try {
    const parsed = parseBatchIdGenerationPayload(raw, false);
    return { ...parsed, samples: padSamples(parsed.samples) };
  } catch {
    return emptyBatchIdGenerationPayload(personName, personDesignation);
  }
}
