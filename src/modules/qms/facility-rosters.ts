import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const FACILITY_DAILY_CODE = 'FACILITY_DAILY_AUDIT_ROSTER';
export const FACILITY_WEEKLY_CODE = 'FACILITY_WEEKLY_AUDIT_ROSTER';
export const QA_QC_WEEKLY_CODE = 'QA_QC_WEEKLY_AUDIT_ROSTER';

export type FacilityRosterColumn = {
  key: string;
  label: string;
  pdfHeader: string;
  kind: 'status' | 'text' | 'date';
};

const status = (key: string, label: string, pdfHeader: string): FacilityRosterColumn => ({
  key,
  label,
  pdfHeader,
  kind: 'status',
});

export const FACILITY_DAILY_COLUMNS: FacilityRosterColumn[] = [
  status(
    'cleanliness',
    'Lab cleanliness / housekeeping / staff discipline',
    'Lab\nCleanliness /\nHousekeeping /\nStaff Discipline',
  ),
  status('glassware', 'Glassware / lab consumables', 'Glassware /\nLab\nConsumables'),
  status('equipment', 'Equipment status', 'Equipment\nStatus'),
  status(
    'reagents',
    'Reagent / sample labelling / traceability',
    'Reagent /\nSample\nLabelling /\nTraceability',
  ),
  status('temperature', 'Temperature monitoring records', 'Temperature\nMonitoring\nRecords'),
  status('logBook', 'Log book', 'Log Book'),
  status('safety', 'Safety precaution', 'Safety\nprecaution'),
  status('waste', 'Chemical / biological waste', 'Chemical /\nBiological\nWaste'),
  { key: 'checkedBy', label: 'Checked by', pdfHeader: 'Checked By', kind: 'text' },
  { key: 'verifiedBy', label: 'Verified by', pdfHeader: 'Verified By', kind: 'text' },
];

export const FACILITY_WEEKLY_COLUMNS: FacilityRosterColumn[] = [
  status('reagents', 'Reagents / materials QC', 'Reagents /\nMaterials QC'),
  status('equipment', 'Equipment / conditions', 'Equipment /\nConditions'),
  status('testing', 'Testing / controls QC', 'Testing /\nControls QC'),
  status('records', 'Records / CAPA', 'Records /\nCAPA'),
  {
    key: 'observations',
    label: 'Findings / action / evidence ref.',
    pdfHeader: 'Findings / Action /\nEvidence Ref.',
    kind: 'text',
  },
  {
    key: 'checkedBy',
    label: 'Checked by (in-charge)',
    pdfHeader: 'Checked By\n(In-charge)',
    kind: 'text',
  },
  {
    key: 'verifiedBy',
    label: 'Verified by (auditor)',
    pdfHeader: 'Verified By\n(Auditor)',
    kind: 'text',
  },
  {
    key: 'verificationDate',
    label: 'Verification date',
    pdfHeader: 'Verification\nDate',
    kind: 'date',
  },
];

export const QA_QC_WEEKLY_COLUMNS: FacilityRosterColumn[] = [
  status('documentation', 'Documentation audit', 'Documentation\nAudit'),
  status('testing', 'Testing audit', 'Testing\nAudit'),
  status('laboratory', 'Laboratory audit', 'Laboratory\nAudit'),
  status('it', 'IT audit', 'IT\nAudit'),
  {
    key: 'observations',
    label: 'Issue / observation / evidence ref.',
    pdfHeader: 'Issue / Observation /\nEvidence Ref.',
    kind: 'text',
  },
  {
    key: 'checkedBy',
    label: 'Checked by (incharge)',
    pdfHeader: 'Checked By\n(Incharge)',
    kind: 'text',
  },
  {
    key: 'verifiedBy',
    label: 'Verified by (auditor)',
    pdfHeader: 'Verified By\n(Auditor)',
    kind: 'text',
  },
  {
    key: 'verificationDate',
    label: 'Verification date',
    pdfHeader: 'Verification\nDate',
    kind: 'date',
  },
];

export function rosterColumnsFor(code: string): FacilityRosterColumn[] {
  if (code === FACILITY_DAILY_CODE) return FACILITY_DAILY_COLUMNS;
  if (code === QA_QC_WEEKLY_CODE) return QA_QC_WEEKLY_COLUMNS;
  return FACILITY_WEEKLY_COLUMNS;
}

export type FacilityRosterRow = {
  auditDate: string;
  values: Record<string, string>;
};

export type FacilityRosterPayload = {
  kind: 'facility-roster';
  schedule: 'daily' | 'weekly';
  dateFrom: string;
  dateTo: string;
  auditorName: string;
  rows: FacilityRosterRow[];
};

function invalid(message: string): never {
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, message, 400);
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDate(value: unknown, label: string): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return invalid(`${label} must be a valid date.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || iso(date) !== value) {
    return invalid(`${label} must be a valid date.`);
  }
  return date;
}

export function isFacilityRoster(code: string): boolean {
  return code === FACILITY_DAILY_CODE || code === FACILITY_WEEKLY_CODE || code === QA_QC_WEEKLY_CODE;
}

export function parseFacilityRoster(
  code: string,
  raw: Record<string, unknown>,
): FacilityRosterPayload {
  const daily = code === FACILITY_DAILY_CODE;
  let dates: string[];
  let dateFrom: string;
  let dateTo: string;

  if (daily) {
    const monday = parseDate(raw.dateFrom, 'Week starting Monday');
    if (monday.getUTCDay() !== 1) invalid('The daily audit roster must start on a Monday.');
    dates = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(monday);
      date.setUTCDate(date.getUTCDate() + index);
      return iso(date);
    });
    dateFrom = dates[0]!;
    dateTo = dates[dates.length - 1]!;
  } else {
    const month = raw.month;
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return invalid('Audit month must be a valid month.');
    }
    const [year, monthNumber] = month.split('-').map(Number) as [number, number];
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    dates = [];
    for (let day = 1; day <= lastDay; day += 1) {
      const date = new Date(Date.UTC(year, monthNumber - 1, day));
      if (date.getUTCDay() === 6) dates.push(iso(date));
    }
    dateFrom = `${month}-01`;
    dateTo = `${month}-${String(lastDay).padStart(2, '0')}`;
  }

  const auditorName = typeof raw.auditorName === 'string' ? raw.auditorName.trim() : '';
  if (!auditorName) invalid('Auditor is required.');
  if (auditorName.length > 120) invalid('Auditor must be 120 characters or fewer.');

  const inputRows = raw.rows === undefined ? [] : raw.rows;
  if (!Array.isArray(inputRows)) return invalid('Audit rows must be a list.');
  const byDate = new Map<string, Record<string, unknown>>();
  for (const input of inputRows) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return invalid('Each audit row must be an object.');
    }
    const row = input as Record<string, unknown>;
    if (typeof row.auditDate !== 'string' || !dates.includes(row.auditDate)) {
      return invalid('Each audit date must belong to the selected audit period.');
    }
    if (byDate.has(row.auditDate)) invalid('Each audit date can appear only once.');
    const values = row.values ?? {};
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      return invalid('Audit row values must be an object.');
    }
    byDate.set(row.auditDate, values as Record<string, unknown>);
  }

  const columns = rosterColumnsFor(code);
  const rows = dates.map((auditDate) => {
    const input = byDate.get(auditDate) ?? {};
    const values: Record<string, string> = {};
    for (const column of columns) {
      const value = input[column.key] ?? '';
      if (typeof value !== 'string') return invalid(`${column.label} must be text.`);
      const text = value.trim();
      if (column.kind === 'status' && text && !['C', 'NC', 'N/A', 'U'].includes(text)) {
        invalid(`${column.label} must be C, NC, N/A, or U.`);
      }
      if (column.kind === 'date' && text) parseDate(text, column.label);
      const limit = column.key === 'observations' ? 300 : 60;
      if (text.length > limit) invalid(`${column.label} must be ${limit} characters or fewer.`);
      values[column.key] = text;
    }
    return { auditDate, values };
  });

  return {
    kind: 'facility-roster',
    schedule: daily ? 'daily' : 'weekly',
    dateFrom,
    dateTo,
    auditorName,
    rows,
  };
}
