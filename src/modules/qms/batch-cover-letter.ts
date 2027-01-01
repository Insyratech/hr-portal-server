import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const BATCH_COVER_LETTER_CODE = 'BATCH_COVER_LETTER';
export const BATCH_COVER_LETTER_EFFECTIVE_DATE = '01st January 2027';
export const BATCH_COVER_LETTER_MAX_RESULTS = 20;
export const BATCH_COVER_LETTER_ASSAYS = [
  'A0',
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
export const BATCH_COVER_LETTER_TESTS = [
  'Magnetic bead DNA extraction/ Automated DNA Extraction',
  'A1 – A6 End-point PCR/ HRM qPCR',
  'Clopidogrel- End-point PCR/ HRM qPCR',
  'TPMT- End-point PCR/ HRM qPCR',
  'DPYD- End-point PCR/ HRM qPCR',
] as const;

export type BatchCoverLetterAssay = (typeof BATCH_COVER_LETTER_ASSAYS)[number];
export type BatchCoverLetterResultValue = '' | 'Pass' | 'Fail';

export type BatchCoverLetterBatchRow = {
  date: string;
  batchId: string;
  employeeName: string;
  testPerformed: string;
};

export type BatchCoverLetterResultRow = {
  sampleId: string;
  results: Record<BatchCoverLetterAssay, BatchCoverLetterResultValue>;
};

export type BatchCoverLetterPayload = {
  refId: string;
  letterDate: string;
  batches: BatchCoverLetterBatchRow[];
  results: BatchCoverLetterResultRow[];
  signatureName: string;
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

function resultValue(value: unknown, label: string): BatchCoverLetterResultValue {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result) return '';
  if (result !== 'Pass' && result !== 'Fail') return fail(`${label} must be Pass or Fail.`);
  return result;
}

export function emptyBatchCoverLetterResults(): Record<
  BatchCoverLetterAssay,
  BatchCoverLetterResultValue
> {
  return Object.fromEntries(BATCH_COVER_LETTER_ASSAYS.map((assay) => [assay, ''])) as Record<
    BatchCoverLetterAssay,
    BatchCoverLetterResultValue
  >;
}

export function emptyBatchCoverLetterResultRow(): BatchCoverLetterResultRow {
  return { sampleId: '', results: emptyBatchCoverLetterResults() };
}

export function emptyBatchCoverLetterPayload(personName = ''): BatchCoverLetterPayload {
  return {
    refId: '',
    letterDate: '',
    batches: BATCH_COVER_LETTER_TESTS.map((testPerformed) => ({
      date: '',
      batchId: '',
      employeeName: personName,
      testPerformed,
    })),
    results: [emptyBatchCoverLetterResultRow(), emptyBatchCoverLetterResultRow()],
    signatureName: personName,
  };
}

function parseBatch(value: unknown, index: number, required: boolean): BatchCoverLetterBatchRow {
  const raw = object(value, `Batch row ${index + 1}`);
  const expected = BATCH_COVER_LETTER_TESTS[index];
  if (!expected) return fail(`Batch row ${index + 1} is not part of this cover letter.`);
  const testPerformed = text(raw.testPerformed ?? expected, `Batch row ${index + 1} test`, 160, required);
  if (testPerformed && testPerformed !== expected) {
    return fail(`Batch row ${index + 1} must record ${expected}.`);
  }
  return {
    date: date(raw.date, `Batch row ${index + 1} date`, required),
    batchId: text(raw.batchId, `Batch row ${index + 1} batch ID`, 80, required),
    employeeName: text(raw.employeeName, `Batch row ${index + 1} employee`, 160, required),
    testPerformed: expected,
  };
}

function parseResult(value: unknown, index: number, required: boolean): BatchCoverLetterResultRow {
  const raw = object(value, `Sample result ${index + 1}`);
  const source =
    raw.results && typeof raw.results === 'object' && !Array.isArray(raw.results)
      ? (raw.results as Record<string, unknown>)
      : {};
  const results = emptyBatchCoverLetterResults();
  for (const assay of BATCH_COVER_LETTER_ASSAYS) {
    results[assay] = resultValue(source[assay], `Sample ${index + 1} ${assay}`);
  }
  return {
    sampleId: text(raw.sampleId, `Sample ${index + 1} sample/test`, 80, required),
    results,
  };
}

function resultFilled(row: BatchCoverLetterResultRow): boolean {
  return Boolean(row.sampleId || BATCH_COVER_LETTER_ASSAYS.some((assay) => row.results[assay]));
}

export function parseBatchCoverLetterPayload(raw: unknown, required: boolean): BatchCoverLetterPayload {
  const data = object(raw, 'Cover letter');
  const refId = text(data.refId, 'Ref ID', 80, required);
  const letterDate = date(data.letterDate, 'Date', required);
  const signatureName = text(data.signatureName, 'Signature name', 160, required);
  const batches = list(data.batches, 'Batch rows', BATCH_COVER_LETTER_TESTS.length);
  if (batches.length !== BATCH_COVER_LETTER_TESTS.length) {
    fail('Enter all five batch rows.');
  }
  const results = list(data.results, 'Sample results', BATCH_COVER_LETTER_MAX_RESULTS).map(
    (item, index) => parseResult(item, index, false),
  );
  const filledResults = results.filter(resultFilled);
  if (required && filledResults.length === 0) fail('Enter at least one processed sample result.');
  if (required) {
    filledResults.forEach((row, index) => {
      if (!row.sampleId) fail(`Sample ${index + 1} sample/test is required.`);
    });
  }
  return {
    refId,
    letterDate,
    batches: BATCH_COVER_LETTER_TESTS.map((_, index) => parseBatch(batches[index], index, required)),
    results: filledResults.length ? filledResults : [emptyBatchCoverLetterResultRow()],
    signatureName,
  };
}

export function restoreBatchCoverLetterPayload(
  raw: unknown,
  personName: string,
): BatchCoverLetterPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyBatchCoverLetterPayload(personName);
  }
  try {
    const parsed = parseBatchCoverLetterPayload(raw, false);
    if (parsed.results.length < 2) {
      return {
        ...parsed,
        results: [...parsed.results, emptyBatchCoverLetterResultRow()].slice(0, 2),
      };
    }
    return parsed;
  } catch {
    return emptyBatchCoverLetterPayload(personName);
  }
}
