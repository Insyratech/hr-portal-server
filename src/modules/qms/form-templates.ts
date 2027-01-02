import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { istCalendar } from '../../shared/ist-format';
import { ASSAY_QC_CODE } from './assay-qc';
import { BMR_CODE, PRODUCTION_BMR_CODE, TESTING_BMR_CODE } from './bmr';
import { EXPERIMENT_PLANNING_CODE } from './experiment-planning';
import { BATCH_COVER_LETTER_CODE } from './batch-cover-letter';
import { BATCH_ID_GENERATION_CODE } from './batch-id-generation';
import { FILE_CLOSURE_CERTIFICATE_CODE } from './file-closure-certificate';
import { TESTING_CONSUMABLES_CODE } from './testing-consumables';
import { PGX_EXTRACTION_CODE } from './pgx-extraction';
import { PGX_MANUAL_EXTRACTION_CODE } from './pgx-manual-extraction';
import { DAILY_SAMPLE_PROCESSING_CODE } from './daily-sample-processing';
import { CHANGE_CONTROL_CODE } from './change-control';
import {
  isMemorandum,
  MEMORANDUM_30M_CODE,
  MEMORANDUM_INSYRA_CODE,
  parseMemorandumPayload,
  type MemorandumPayload,
} from './memorandum';
import {
  FACILITY_DAILY_CODE,
  FACILITY_WEEKLY_CODE,
  QA_QC_WEEKLY_CODE,
  isFacilityRoster,
  parseFacilityRoster,
  type FacilityRosterPayload,
} from './facility-rosters';

export const AUDIT_STATUSES = ['C', 'NC', 'N/A', 'U'] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const IT_WEEKLY_AUDIT_AREAS = [
  'Supabase database health & configuration',
  'ABM & Jamf device management',
  'Brevo - email services',
  'Cloud services & infrastructure',
  'Google Drive & other storage',
  'GitHub repository & code review',
  'Cursor & AI development tools',
  'APIs & third-party integrations',
  'Automation workflows',
  'Project documentation & SOPs',
] as const;

export const IT_MONTHLY_AUDIT_AREAS = [
  'Website & Application Pages',
  'Security & Access Management',
] as const;

export const IT_MONTHLY_AUDIT_CODE = 'IT_MONTHLY_AUDIT_REPORT';

export type QmsFormFieldKind =
  | 'date'
  | 'text'
  | 'daily-rows'
  | 'weekly-checkpoints'
  | 'monthly-checkpoints'
  | 'month'
  | 'roster-rows';

export type QmsFormField = {
  name: string;
  label: string;
  kind: QmsFormFieldKind;
  required: boolean;
};

export type QmsFormTemplate = {
  code: string;
  departmentCode: string;
  departmentLabel: string;
  name: string;
  documentType: string;
  version: string;
  idSegment: string;
  formReference: string | null;
  isoStandard: string;
  requiresReferenceDocument: boolean;
  approvedBy: string;
  verifiedBy: string | null;
  fields: QmsFormField[];
  /** First sequence to issue when a financial year has no counter yet. */
  sequenceStartByYear: Record<string, number>;
};

const MEMORANDUM_FIELDS: QmsFormField[] = [
  { name: 'memoDate', label: 'Date', kind: 'date', required: true },
  { name: 'employeeName', label: 'Employee name', kind: 'text', required: true },
  { name: 'employeeId', label: 'Employee ID', kind: 'text', required: true },
  { name: 'designation', label: 'Designation', kind: 'text', required: true },
  { name: 'department', label: 'Department', kind: 'text', required: true },
  { name: 'concernDate', label: 'Concern date', kind: 'date', required: true },
  { name: 'subject', label: 'Subject', kind: 'text', required: true },
  { name: 'introduction', label: 'Introduction', kind: 'text', required: true },
  {
    name: 'nonComplianceDetails',
    label: 'Details of non-compliance',
    kind: 'text',
    required: true,
  },
  { name: 'correctiveAction', label: 'Corrective action', kind: 'text', required: true },
  { name: 'disciplinaryAction', label: 'Disciplinary action', kind: 'text', required: false },
];

function memorandumTemplate(code: string, name: string): QmsFormTemplate {
  return {
    code,
    departmentCode: 'HR',
    departmentLabel: 'Human Resources (HR)',
    name,
    documentType: 'DOCUMENT',
    version: '01',
    idSegment: '',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: MEMORANDUM_FIELDS,
  };
}

export const QMS_FORM_TEMPLATES: readonly QmsFormTemplate[] = [
  {
    code: 'IT_DAILY_AUDIT_ROSTER',
    departmentCode: 'IT_LIS',
    departmentLabel: 'IT & LIS',
    name: 'IT & Automation – Daily / Alternate-day audit roster',
    documentType: 'REPORT',
    version: '1',
    idSegment: 'DAILY',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: true,
    approvedBy: 'PSKN Pavani (Director)',
    verifiedBy: null,
    sequenceStartByYear: { '26-27': 4 },
    fields: [
      { name: 'dateFrom', label: 'Date range from', kind: 'date', required: true },
      { name: 'dateTo', label: 'Date range to', kind: 'date', required: true },
      { name: 'auditorName', label: 'Auditor', kind: 'text', required: true },
      { name: 'rows', label: 'Audit rows', kind: 'daily-rows', required: false },
    ],
  },
  {
    code: 'IT_WEEKLY_AUDIT_REPORT',
    departmentCode: 'IT_LIS',
    departmentLabel: 'IT & LIS',
    name: 'Weekly IT & Automation audit report',
    documentType: 'REPORT',
    version: '01',
    idSegment: 'WEEKLY',
    formReference: '30M/AUDIT/REPORT/IT/001',
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: 'PSKN Pavani (Director)',
    verifiedBy: 'Vengalaraju Raghavaraju (QA & QC Incharge)',
    sequenceStartByYear: { '26-27': 4 },
    fields: [
      { name: 'auditDate', label: 'Audit date', kind: 'date', required: true },
      { name: 'weekLabel', label: 'Week label', kind: 'text', required: true },
      {
        name: 'checkpoints',
        label: 'Audit checkpoints',
        kind: 'weekly-checkpoints',
        required: true,
      },
    ],
  },
  {
    code: IT_MONTHLY_AUDIT_CODE,
    departmentCode: 'IT_LIS',
    departmentLabel: 'IT & LIS',
    name: 'Monthly IT & Automation audit report',
    documentType: 'REPORT',
    version: '01',
    idSegment: 'MONTHLY',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: 'PSKN Pavani (Director)',
    verifiedBy: 'Vengalaraju Raghavaraju (QA & QC Incharge)',
    sequenceStartByYear: {},
    fields: [
      { name: 'auditDate', label: 'Audit date', kind: 'date', required: true },
      { name: 'monthLabel', label: 'Month', kind: 'text', required: true },
      { name: 'refId', label: 'Ref ID', kind: 'text', required: true },
      {
        name: 'checkpoints',
        label: 'Audit checkpoints',
        kind: 'monthly-checkpoints',
        required: true,
      },
    ],
  },
  {
    code: FACILITY_DAILY_CODE,
    departmentCode: 'FACILITIES',
    departmentLabel: 'Facilities and Laboratory Safety',
    name: 'Lab – Daily audit roster',
    documentType: 'REPORT',
    version: '01',
    idSegment: 'DAILY',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: true,
    approvedBy: 'PSKN Pavani (Director)',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [
      { name: 'dateFrom', label: 'Week starting Monday', kind: 'date', required: true },
      { name: 'auditorName', label: 'Auditor', kind: 'text', required: true },
      { name: 'rows', label: 'Audit rows', kind: 'roster-rows', required: false },
    ],
  },
  {
    code: FACILITY_WEEKLY_CODE,
    departmentCode: 'FACILITIES',
    departmentLabel: 'Facilities and Laboratory Safety',
    name: 'QC – Weekly audit report',
    documentType: 'REPORT',
    version: '02',
    idSegment: 'WEEKLY',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: true,
    approvedBy: 'PSKN Pavani (Director)',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [
      { name: 'month', label: 'Month', kind: 'month', required: true },
      { name: 'auditorName', label: 'Auditor', kind: 'text', required: true },
      { name: 'rows', label: 'Audit rows', kind: 'roster-rows', required: false },
    ],
  },
  {
    code: BMR_CODE,
    departmentCode: 'QC_STORES',
    departmentLabel: 'Reagent and Consumable Management (QC/Stores)',
    name: 'Batch Manufacturing Record (BMR) for Reagents',
    documentType: 'FORM',
    version: '01',
    idSegment: 'BMR',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: TESTING_BMR_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'Batch Manufacturing Record (BMR) for Testing',
    documentType: 'FORM',
    version: '01',
    idSegment: 'BMR',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: PRODUCTION_BMR_CODE,
    departmentCode: 'PRODUCTION',
    departmentLabel: 'Production',
    name: 'Batch Manufacturing Record (BMR) for Production',
    documentType: 'FORM',
    version: '01',
    idSegment: 'BMR',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: ASSAY_QC_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'Assay Specific QC worksheet',
    documentType: 'FORM',
    version: '01',
    idSegment: 'AQC',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: EXPERIMENT_PLANNING_CODE,
    departmentCode: 'RD',
    departmentLabel: 'R&D and Molecular Diagnostics',
    name: 'Experiment Planning Sheet',
    documentType: 'FORM',
    version: '01',
    idSegment: 'EPS',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: BATCH_COVER_LETTER_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'Cover Letter for Batch Processed',
    documentType: 'FORM',
    version: '01',
    idSegment: 'CL',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: BATCH_ID_GENERATION_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'Batch ID Generation',
    documentType: 'FORM',
    version: '01',
    idSegment: 'BIG',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: FILE_CLOSURE_CERTIFICATE_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'File Closure Certificate',
    documentType: 'FORM',
    version: '01',
    idSegment: 'FCC',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: TESTING_CONSUMABLES_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'Testing Consumables',
    documentType: 'FORM',
    version: '01',
    idSegment: 'TC',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: PGX_EXTRACTION_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'PGx Automated Extraction Form',
    documentType: 'FORM',
    version: '01',
    idSegment: 'EXT',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: PGX_MANUAL_EXTRACTION_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'PGx Manual Extraction Form',
    documentType: 'FORM',
    version: '01',
    idSegment: 'MEXT',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: DAILY_SAMPLE_PROCESSING_CODE,
    departmentCode: 'TESTING',
    departmentLabel: 'Testing and Reporting',
    name: 'Daily Sample Processing Report',
    documentType: 'REPORT',
    version: '01',
    idSegment: 'DSP',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: CHANGE_CONTROL_CODE,
    departmentCode: 'QA',
    departmentLabel: 'QA & QC',
    name: 'Change Control Form',
    documentType: 'REPORT',
    version: '01',
    idSegment: 'CC',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: false,
    approvedBy: '',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [],
  },
  {
    code: QA_QC_WEEKLY_CODE,
    departmentCode: 'QA',
    departmentLabel: 'QA & QC',
    name: 'QA & QC – Weekly audit roster',
    documentType: 'REPORT',
    version: '01',
    idSegment: 'WEEKLY',
    formReference: null,
    isoStandard: 'ISO 15189:2022',
    requiresReferenceDocument: true,
    approvedBy: 'PSKN Pavani (Director)',
    verifiedBy: null,
    sequenceStartByYear: {},
    fields: [
      { name: 'month', label: 'Month', kind: 'month', required: true },
      { name: 'auditorName', label: 'Auditor', kind: 'text', required: true },
      { name: 'rows', label: 'Audit rows', kind: 'roster-rows', required: false },
    ],
  },
  memorandumTemplate(MEMORANDUM_30M_CODE, 'Employee Memorandum – 30M Genomics'),
  memorandumTemplate(MEMORANDUM_INSYRA_CODE, 'Employee Memorandum – Insyra'),
];

export type DailyAuditRow = {
  auditDate: string;
  supabaseLogs: string;
  renderLogs: string;
  vercelLogs: string;
  checkedBy: string;
  verifiedBy: string;
};

export type WeeklyCheckpoint = {
  area: string;
  status: AuditStatus;
  actionTaken: string;
};

export type DailyAuditPayload = {
  kind: 'daily';
  dateFrom: string;
  dateTo: string;
  auditorName: string;
  rows: DailyAuditRow[];
};

export type WeeklyAuditPayload = {
  kind: 'weekly';
  auditDate: string;
  weekLabel: string;
  preparedByName: string;
  preparedByDesignation: string;
  checkpoints: WeeklyCheckpoint[];
};

export type MonthlyAuditPayload = {
  kind: 'monthly';
  auditDate: string;
  monthLabel: string;
  refId: string;
  preparedByName: string;
  preparedByDesignation: string;
  checkpoints: WeeklyCheckpoint[];
};

export type QmsFormPayload =
  | DailyAuditPayload
  | WeeklyAuditPayload
  | MonthlyAuditPayload
  | FacilityRosterPayload
  | MemorandumPayload;

export type WeeklyAuditSummary = {
  totalCheckpoints: number;
  noIssue: number;
  findingsRecorded: number;
  correctiveActionsInitiated: number;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function findFormTemplate(code: string): QmsFormTemplate | null {
  return QMS_FORM_TEMPLATES.find((template) => template.code === code) ?? null;
}

/** Indian financial year label used in 30M document numbers, e.g. December 2026 → 26-27. */
export function financialYearLabel(date: Date): string {
  const { year, month } = istCalendar(date);
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}-${String(endYear).slice(-2)}`;
}

export function sequenceStartFor(template: QmsFormTemplate, financialYear: string): number {
  return template.sequenceStartByYear[financialYear] ?? 1;
}

export function formatDocumentId(
  template: QmsFormTemplate,
  fileNumber: string,
  sequenceNo: number,
): string {
  const sequence = String(sequenceNo).padStart(3, '0');
  if (!template.idSegment) return `${fileNumber}/${sequence}`;
  return `${fileNumber}/${template.idSegment}/${sequence}`;
}

export function formatDisplayDate(isoDate: string): string {
  if (!ISO_DATE.test(isoDate)) return '';
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

export function defaultWeekLabel(isoDate: string): string {
  const date = parseIsoDate(isoDate);
  const week = Math.ceil(date.getUTCDate() / 7);
  const month = date.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
  return `Week ${week}, ${month} ${date.getUTCFullYear()}`;
}

export function formatDisplayMonth(isoDate: string): string {
  if (!ISO_DATE.test(isoDate)) return '';
  return parseIsoDate(isoDate).toLocaleString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function documentTitleFor(template: QmsFormTemplate, payload: QmsFormPayload): string {
  if (payload.kind === 'memorandum') {
    return `${template.name} -- ${payload.employeeName} -- ${payload.subject}`;
  }
  if (payload.kind === 'facility-roster' && payload.schedule === 'weekly') {
    return `${template.name} -- ${formatDisplayMonth(payload.dateFrom)}`;
  }
  if (payload.kind === 'daily' || payload.kind === 'facility-roster') {
    return `${template.name} -- ${formatDisplayDate(payload.dateFrom)} to ${formatDisplayDate(payload.dateTo)}`;
  }
  if (payload.kind === 'monthly') {
    return `MONTHLY IT & AUTOMATION AUDIT REPORT -- ${payload.monthLabel}`;
  }
  return `WEEKLY IT & AUTOMATION AUDIT REPORT -- ${payload.weekLabel}`;
}

export function weeklyAuditSummary(checkpoints: WeeklyCheckpoint[]): WeeklyAuditSummary {
  return {
    totalCheckpoints: checkpoints.length,
    noIssue: checkpoints.filter((item) => item.status === 'C').length,
    findingsRecorded: checkpoints.filter((item) => item.status === 'NC').length,
    correctiveActionsInitiated: checkpoints.filter(
      (item) =>
        item.status === 'NC' &&
        item.actionTaken.trim().length > 0 &&
        item.actionTaken.trim() !== '-',
    ).length,
  };
}

export function parseFormPayload(
  template: QmsFormTemplate,
  raw: Record<string, unknown>,
  preparedBy: { name: string; designation: string },
): QmsFormPayload {
  if (isFacilityRoster(template.code)) {
    return parseFacilityRoster(template.code, raw);
  }

  if (isMemorandum(template.code)) {
    return parseMemorandumPayload(template.code, raw);
  }

  if (template.code === 'IT_DAILY_AUDIT_ROSTER') {
    const dateFrom = requiredDate(raw.dateFrom, 'Date range from');
    const dateTo = requiredDate(raw.dateTo, 'Date range to');
    if (dateTo < dateFrom) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Date range end must be on or after the start date.',
        400,
      );
    }
    return {
      kind: 'daily',
      dateFrom,
      dateTo,
      auditorName: requiredText(raw.auditorName, 'Auditor', 120),
      rows: parseDailyRows(raw.rows),
    };
  }

  if (template.code === 'IT_WEEKLY_AUDIT_REPORT') {
    const auditDate = requiredDate(raw.auditDate, 'Audit date');
    const weekLabel = optionalText(raw.weekLabel, 80) || defaultWeekLabel(auditDate);
    return {
      kind: 'weekly',
      auditDate,
      weekLabel,
      preparedByName: preparedBy.name,
      preparedByDesignation: preparedBy.designation,
      checkpoints: parseAuditCheckpoints(
        raw.checkpoints,
        IT_WEEKLY_AUDIT_AREAS,
        'Fill a status for every weekly audit checkpoint.',
      ),
    };
  }

  if (template.code === IT_MONTHLY_AUDIT_CODE) {
    const auditDate = requiredDate(raw.auditDate, 'Audit date');
    const monthLabel = optionalText(raw.monthLabel, 80) || formatDisplayMonth(auditDate);
    return {
      kind: 'monthly',
      auditDate,
      monthLabel,
      refId: requiredText(raw.refId, 'Ref ID', 200),
      preparedByName: preparedBy.name,
      preparedByDesignation: preparedBy.designation,
      checkpoints: parseAuditCheckpoints(
        raw.checkpoints,
        IT_MONTHLY_AUDIT_AREAS,
        'Fill a status for every monthly audit checkpoint.',
      ),
    };
  }

  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This form template is not available.', 400);
}

function parseDailyRows(value: unknown): DailyAuditRow[] {
  const source = Array.isArray(value) ? value : [];
  if (source.length > 7) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'The daily roster has 7 rows.', 400);
  }
  const rows: DailyAuditRow[] = [];
  for (let index = 0; index < 7; index += 1) {
    const item = source[index];
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    rows.push({
      auditDate: optionalDate(record.auditDate, `Row ${index + 1} audit date`),
      supabaseLogs: optionalStatus(record.supabaseLogs, `Row ${index + 1} Supabase DB logs`),
      renderLogs: optionalStatus(record.renderLogs, `Row ${index + 1} Render logs`),
      vercelLogs: optionalStatus(record.vercelLogs, `Row ${index + 1} Vercel logs`),
      checkedBy: optionalText(record.checkedBy, 80),
      verifiedBy: optionalText(record.verifiedBy, 80),
    });
  }
  return rows;
}

function parseAuditCheckpoints(
  value: unknown,
  areas: readonly string[],
  missingMessage: string,
): WeeklyCheckpoint[] {
  if (!Array.isArray(value) || value.length !== areas.length) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, missingMessage, 400);
  }
  return areas.map((area, index) => {
    const item = value[index];
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const status = requiredStatus(record.status, `${area} status`);
    const actionTaken = optionalText(record.actionTaken, 500);
    if (status === 'NC' && !actionTaken) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `Record the action taken for ${area}.`,
        400,
      );
    }
    return {
      area,
      status,
      actionTaken: actionTaken || '-',
    };
  });
}

function requiredDate(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!ISO_DATE.test(text) || Number.isNaN(parseIsoDate(text).getTime())) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
  }
  return text;
}

function optionalDate(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (!ISO_DATE.test(text) || Number.isNaN(parseIsoDate(text).getTime())) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is invalid.`, 400);
  }
  return text;
}

function requiredText(value: unknown, label: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
  }
  if (text.length > max) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is too long.`, 400);
  }
  return text;
}

function optionalText(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'One of the form fields is too long.',
      400,
    );
  }
  return text;
}

function requiredStatus(value: unknown, label: string): AuditStatus {
  const text = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const normalized = text === 'NA' ? 'N/A' : text;
  if (!AUDIT_STATUSES.includes(normalized as AuditStatus)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} must be C, NC, N/A, or U.`, 400);
  }
  return normalized as AuditStatus;
}

function optionalStatus(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  return requiredStatus(text, label);
}

function parseIsoDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}
