import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const DAILY_SAMPLE_PROCESSING_CODE = 'DAILY_SAMPLE_PROCESSING_REPORT';
export const DAILY_SAMPLE_PROCESSING_EFFECTIVE_DATE = '01st January 2027';
export const DAILY_SAMPLE_PROCESSING_MAX_BATCH_ROWS = 40;
export const DAILY_SAMPLE_PROCESSING_MAX_SAMPLE_ROWS = 40;
export const DAILY_SAMPLE_PROCESSING_MAX_FAILURE_ROWS = 20;
export const DAILY_SAMPLE_PROCESSING_ASSAYS = [
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  'A8',
  'A9',
] as const;
export const DAILY_SAMPLE_PROCESSING_STATUSES = [
  'Pass',
  'Fail',
  'Repeat',
  'Pending',
  'On Hold',
] as const;
export const DAILY_SAMPLE_PROCESSING_SUMMARY = [
  { key: 'samplesReceived', label: 'Total Samples Received' },
  { key: 'samplesAccepted', label: 'Samples Accepted' },
  { key: 'samplesRejected', label: 'Samples Rejected at Receipt' },
  { key: 'processedDnaExtraction', label: 'Total Samples Processed for DNA Extraction' },
  { key: 'passedExtractionQc', label: 'No. of Samples Passed Extraction QC' },
  { key: 'processedA1A6', label: 'Total Samples Processed for A1 - A6' },
  { key: 'processedA7', label: 'Total Samples Processed for A7 (Clopidogrel)' },
  { key: 'processedA8', label: 'Total Samples Processed for A8 (TPMT)' },
  { key: 'processedA9', label: 'Total Samples Processed for A9 (DPYD)' },
  { key: 'samplesFailed', label: 'Samples Failed' },
  { key: 'samplesRepeated', label: 'Samples Repeated' },
  { key: 'samplesPending', label: 'Samples Pending / On Hold' },
] as const;

export type DailySampleProcessingAssay = (typeof DAILY_SAMPLE_PROCESSING_ASSAYS)[number];
export type DailySampleProcessingStatus = (typeof DAILY_SAMPLE_PROCESSING_STATUSES)[number] | '';
export type DailySampleProcessingSummaryKey = (typeof DAILY_SAMPLE_PROCESSING_SUMMARY)[number]['key'];

export type DailySampleProcessingBatchRow = {
  dnaExtractionBatch: string;
  genotypingBatch: string;
  sampleId: string;
  testRequested: string;
  assay: string;
};

export type DailySampleProcessingSampleRow = {
  sampleId: string;
  assayProcessed: string;
  status: DailySampleProcessingStatus;
};

export type DailySampleProcessingAssayRow = {
  assay: DailySampleProcessingAssay;
  processed: string;
  successful: string;
  failed: string;
  repeated: string;
};

export type DailySampleProcessingFailureRow = {
  sampleId: string;
  assay: string;
  reason: string;
  actionTaken: string;
};

export type DailySampleProcessingSummaryRow = {
  key: DailySampleProcessingSummaryKey;
  count: string;
  remarks: string;
};

export type DailySampleProcessingPayload = {
  refId: string;
  reportDate: string;
  processedOn: string;
  batchRows: DailySampleProcessingBatchRow[];
  summaryRows: DailySampleProcessingSummaryRow[];
  sampleRows: DailySampleProcessingSampleRow[];
  assayRows: DailySampleProcessingAssayRow[];
  failureRows: DailySampleProcessingFailureRow[];
  remarks: string;
  preparedName: string;
  preparedDesignation: string;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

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

function count(value: unknown, label: string, required: boolean): string {
  const result =
    typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value, label, 8, required);
  if (!result) return '';
  if (!/^\d+$/.test(result)) return fail(`${label} must be a whole number.`);
  return result;
}

function list(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return fail(`${label} must be a list.`);
  if (value.length > max) return fail(`${label} can contain at most ${max} entries.`);
  return value;
}

function status(value: unknown, label: string, required: boolean): DailySampleProcessingStatus {
  const result = text(value, label, 16, required);
  if (!result) return '';
  if (!DAILY_SAMPLE_PROCESSING_STATUSES.includes(result as (typeof DAILY_SAMPLE_PROCESSING_STATUSES)[number])) {
    return fail(`${label} must be Pass, Fail, Repeat, Pending, or On Hold.`);
  }
  return result as DailySampleProcessingStatus;
}

export function processedOnLabel(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [year, month, day] = isoDate.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay()] ?? '';
  const display = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
  return weekday ? `${display} (${weekday})` : display;
}

export function emptyDailySampleProcessingBatchRow(): DailySampleProcessingBatchRow {
  return {
    dnaExtractionBatch: '',
    genotypingBatch: '',
    sampleId: '',
    testRequested: '',
    assay: '',
  };
}

export function emptyDailySampleProcessingSampleRow(): DailySampleProcessingSampleRow {
  return { sampleId: '', assayProcessed: '', status: '' };
}

export function emptyDailySampleProcessingFailureRow(): DailySampleProcessingFailureRow {
  return { sampleId: '', assay: '', reason: '', actionTaken: '' };
}

export function emptyDailySampleProcessingAssayRows(): DailySampleProcessingAssayRow[] {
  return DAILY_SAMPLE_PROCESSING_ASSAYS.map((assay) => ({
    assay,
    processed: '',
    successful: '',
    failed: '',
    repeated: '',
  }));
}

export function emptyDailySampleProcessingSummaryRows(): DailySampleProcessingSummaryRow[] {
  return DAILY_SAMPLE_PROCESSING_SUMMARY.map((row) => ({
    key: row.key,
    count: '',
    remarks: '',
  }));
}

export function emptyDailySampleProcessingPayload(
  personName = '',
  personDesignation = '',
): DailySampleProcessingPayload {
  return {
    refId: '',
    reportDate: '',
    processedOn: '',
    batchRows: [emptyDailySampleProcessingBatchRow(), emptyDailySampleProcessingBatchRow()],
    summaryRows: emptyDailySampleProcessingSummaryRows(),
    sampleRows: [emptyDailySampleProcessingSampleRow(), emptyDailySampleProcessingSampleRow()],
    assayRows: emptyDailySampleProcessingAssayRows(),
    failureRows: [emptyDailySampleProcessingFailureRow()],
    remarks: '',
    preparedName: personName,
    preparedDesignation: personDesignation,
  };
}

function batchFilled(row: DailySampleProcessingBatchRow): boolean {
  return Boolean(
    row.dnaExtractionBatch || row.genotypingBatch || row.sampleId || row.testRequested || row.assay,
  );
}

function sampleFilled(row: DailySampleProcessingSampleRow): boolean {
  return Boolean(row.sampleId || row.assayProcessed || row.status);
}

function failureFilled(row: DailySampleProcessingFailureRow): boolean {
  return Boolean(row.sampleId || row.assay || row.reason || row.actionTaken);
}

function parseBatchRow(
  value: unknown,
  index: number,
  required: boolean,
): DailySampleProcessingBatchRow {
  const raw = object(value, `Batch row ${index + 1}`);
  return {
    dnaExtractionBatch: text(
      raw.dnaExtractionBatch,
      `Batch row ${index + 1} DNA extraction batch`,
      80,
      required,
    ),
    genotypingBatch: text(raw.genotypingBatch, `Batch row ${index + 1} genotyping batch`, 80, required),
    sampleId: text(raw.sampleId, `Batch row ${index + 1} sample ID`, 80, required),
    testRequested: text(raw.testRequested, `Batch row ${index + 1} test requested`, 120, required),
    assay: text(raw.assay, `Batch row ${index + 1} assay`, 80, required),
  };
}

function parseSampleRow(
  value: unknown,
  index: number,
  required: boolean,
): DailySampleProcessingSampleRow {
  const raw = object(value, `Sample row ${index + 1}`);
  return {
    sampleId: text(raw.sampleId, `Sample row ${index + 1} sample ID`, 80, required),
    assayProcessed: text(raw.assayProcessed, `Sample row ${index + 1} assay processed`, 80, required),
    status: status(raw.status, `Sample row ${index + 1} status`, required),
  };
}

function parseFailureRow(
  value: unknown,
  index: number,
  required: boolean,
): DailySampleProcessingFailureRow {
  const raw = object(value, `Failure row ${index + 1}`);
  return {
    sampleId: text(raw.sampleId, `Failure row ${index + 1} sample ID`, 80, required),
    assay: text(raw.assay, `Failure row ${index + 1} assay`, 40, required),
    reason: text(raw.reason, `Failure row ${index + 1} reason`, 240, required),
    actionTaken: text(raw.actionTaken, `Failure row ${index + 1} action taken`, 240, required),
  };
}

function parseAssayRows(value: unknown, required: boolean): DailySampleProcessingAssayRow[] {
  const rows = list(value, 'Assay rows', DAILY_SAMPLE_PROCESSING_ASSAYS.length);
  const byAssay = new Map<string, Record<string, unknown>>();
  rows.forEach((row, index) => {
    const raw = object(row, `Assay row ${index + 1}`);
    const assay = text(raw.assay, `Assay row ${index + 1} name`, 8, true);
    byAssay.set(assay, raw);
  });
  return DAILY_SAMPLE_PROCESSING_ASSAYS.map((assay) => {
    const raw = byAssay.get(assay) ?? {};
    return {
      assay,
      processed: count(raw.processed, `${assay} samples processed`, required),
      successful: count(raw.successful, `${assay} samples successful`, required),
      failed: count(raw.failed, `${assay} samples failed`, required),
      repeated: count(raw.repeated, `${assay} samples repeated`, required),
    };
  });
}

function parseSummaryRows(value: unknown, required: boolean): DailySampleProcessingSummaryRow[] {
  const rows = list(value, 'Summary rows', DAILY_SAMPLE_PROCESSING_SUMMARY.length);
  const byKey = new Map<string, Record<string, unknown>>();
  rows.forEach((row, index) => {
    const raw = object(row, `Summary row ${index + 1}`);
    const key = text(raw.key, `Summary row ${index + 1} key`, 40, true);
    byKey.set(key, raw);
  });
  return DAILY_SAMPLE_PROCESSING_SUMMARY.map((item) => {
    const raw = byKey.get(item.key) ?? {};
    return {
      key: item.key,
      count: count(raw.count, item.label, required),
      remarks: text(raw.remarks, `${item.label} remarks`, 160, false),
    };
  });
}

export function parseDailySampleProcessingPayload(
  raw: unknown,
  required: boolean,
): DailySampleProcessingPayload {
  const data = object(raw, 'Daily sample processing report');
  const batchRows = list(data.batchRows, 'Batch rows', DAILY_SAMPLE_PROCESSING_MAX_BATCH_ROWS)
    .map((row, index) => parseBatchRow(row, index, false))
    .filter((row, index) => required || index < 2 || batchFilled(row));
  const sampleRows = list(data.sampleRows, 'Sample rows', DAILY_SAMPLE_PROCESSING_MAX_SAMPLE_ROWS)
    .map((row, index) => parseSampleRow(row, index, false))
    .filter((row, index) => required || index < 2 || sampleFilled(row));
  const failureRows = list(data.failureRows, 'Failure rows', DAILY_SAMPLE_PROCESSING_MAX_FAILURE_ROWS)
    .map((row, index) => parseFailureRow(row, index, false))
    .filter((row) => !required || failureFilled(row));

  if (required) {
    const filledBatches = batchRows.filter(batchFilled);
    const filledSamples = sampleRows.filter(sampleFilled);
    if (filledBatches.length === 0) fail('Add at least one batch-wise sample row.');
    if (filledSamples.length === 0) fail('Add at least one sample-wise detail row.');
    filledBatches.forEach((row, index) => parseBatchRow(row, index, true));
    filledSamples.forEach((row, index) => parseSampleRow(row, index, true));
    failureRows.forEach((row, index) => parseFailureRow(row, index, true));
  }

  return {
    refId: text(data.refId, 'Ref ID', 80, required),
    reportDate: date(data.reportDate, 'Date', required),
    processedOn: date(data.processedOn, 'Samples processed on', required),
    batchRows: required
      ? batchRows.filter(batchFilled)
      : batchRows.length
        ? batchRows
        : [emptyDailySampleProcessingBatchRow(), emptyDailySampleProcessingBatchRow()],
    summaryRows: parseSummaryRows(data.summaryRows, required),
    sampleRows: required
      ? sampleRows.filter(sampleFilled)
      : sampleRows.length
        ? sampleRows
        : [emptyDailySampleProcessingSampleRow(), emptyDailySampleProcessingSampleRow()],
    assayRows: parseAssayRows(data.assayRows, required),
    failureRows: required
      ? failureRows
      : failureRows.length
        ? failureRows
        : [emptyDailySampleProcessingFailureRow()],
    remarks: text(data.remarks, 'Remarks', 1000, false),
    preparedName: text(data.preparedName, 'Prepared and verified by name', 160, required),
    preparedDesignation: text(
      data.preparedDesignation,
      'Prepared and verified by designation',
      160,
      required,
    ),
  };
}

export function restoreDailySampleProcessingPayload(
  raw: unknown,
  personName: string,
  personDesignation = '',
): DailySampleProcessingPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyDailySampleProcessingPayload(personName, personDesignation);
  }
  try {
    return parseDailySampleProcessingPayload(raw, false);
  } catch {
    return emptyDailySampleProcessingPayload(personName, personDesignation);
  }
}
