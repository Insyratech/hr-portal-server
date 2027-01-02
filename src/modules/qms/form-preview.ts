import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { ASSAY_QC_CODE } from './assay-qc';
import { emptyAssayQcPdfData, renderAssayQcPdf } from './assay-qc-pdf';
import { isBmrCode, type BmrInitialData, type BmrQcData } from './bmr';
import { EXPERIMENT_PLANNING_CODE } from './experiment-planning';
import {
  emptyExperimentPlanningPdfData,
  renderExperimentPlanningPdf,
} from './experiment-planning-pdf';
import { BATCH_COVER_LETTER_CODE } from './batch-cover-letter';
import {
  emptyBatchCoverLetterPdfData,
  renderBatchCoverLetterPdf,
} from './batch-cover-letter-pdf';
import { BATCH_ID_GENERATION_CODE } from './batch-id-generation';
import {
  emptyBatchIdGenerationPdfData,
  renderBatchIdGenerationPdf,
} from './batch-id-generation-pdf';
import { FILE_CLOSURE_CERTIFICATE_CODE } from './file-closure-certificate';
import {
  emptyFileClosureCertificatePdfData,
  renderFileClosureCertificatePdf,
} from './file-closure-certificate-pdf';
import { TESTING_CONSUMABLES_CODE } from './testing-consumables';
import {
  emptyTestingConsumablesPdfData,
  renderTestingConsumablesPdf,
} from './testing-consumables-pdf';
import { PGX_EXTRACTION_CODE } from './pgx-extraction';
import { emptyPgxExtractionPdfData, renderPgxExtractionPdf } from './pgx-extraction-pdf';
import { PGX_MANUAL_EXTRACTION_CODE } from './pgx-manual-extraction';
import {
  emptyPgxManualExtractionPdfData,
  renderPgxManualExtractionPdf,
} from './pgx-manual-extraction-pdf';
import { DAILY_SAMPLE_PROCESSING_CODE } from './daily-sample-processing';
import {
  emptyDailySampleProcessingPdfData,
  renderDailySampleProcessingPdf,
} from './daily-sample-processing-pdf';
import { CHANGE_CONTROL_CODE } from './change-control';
import { emptyChangeControlPdfData, renderChangeControlPdf } from './change-control-pdf';
import { renderBmrPdf } from './bmr-pdf';
import {
  FACILITY_DAILY_CODE,
  isFacilityRoster,
  rosterColumnsFor,
  type FacilityRosterPayload,
} from './facility-rosters';
import { renderFormPdf, type IssuedFormIdentity } from './form-pdf';
import {
  IT_MONTHLY_AUDIT_AREAS,
  IT_MONTHLY_AUDIT_CODE,
  IT_WEEKLY_AUDIT_AREAS,
  type DailyAuditPayload,
  type MonthlyAuditPayload,
  type QmsFormPayload,
  type QmsFormTemplate,
  type WeeklyAuditPayload,
} from './form-templates';
import {
  isMemorandum,
  loadMemorandumLogo,
  memorandumCompanyKey,
  type MemorandumPayload,
} from './memorandum';
import { renderMemorandumPdf } from './memorandum-pdf';

export type PreviewPdf = {
  pdf: Buffer;
  fileName: string;
  documentId: string;
  fileNumber: string;
  documentTitle: string;
};

const EMPTY_PERSON = { name: '', employeeNumber: '', role: '', date: '' };

function emptyDailyPayload(): DailyAuditPayload {
  return {
    kind: 'daily',
    dateFrom: '',
    dateTo: '',
    auditorName: '',
    rows: Array.from({ length: 7 }, () => ({
      auditDate: '',
      supabaseLogs: '',
      renderLogs: '',
      vercelLogs: '',
      checkedBy: '',
      verifiedBy: '',
    })),
  };
}

function emptyWeeklyPayload(): WeeklyAuditPayload {
  return {
    kind: 'weekly',
    auditDate: '',
    weekLabel: '',
    preparedByName: '',
    preparedByDesignation: '',
    checkpoints: IT_WEEKLY_AUDIT_AREAS.map((area) => ({
      area,
      status: '' as WeeklyAuditPayload['checkpoints'][number]['status'],
      actionTaken: '',
    })),
  };
}

function emptyMonthlyPayload(): MonthlyAuditPayload {
  return {
    kind: 'monthly',
    auditDate: '',
    monthLabel: '',
    refId: '',
    preparedByName: '',
    preparedByDesignation: '',
    checkpoints: IT_MONTHLY_AUDIT_AREAS.map((area) => ({
      area,
      status: '' as MonthlyAuditPayload['checkpoints'][number]['status'],
      actionTaken: '',
    })),
  };
}

function emptyFacilityPayload(code: string): FacilityRosterPayload {
  const columns = rosterColumnsFor(code);
  const rowCount = code === FACILITY_DAILY_CODE ? 6 : 4;
  return {
    kind: 'facility-roster',
    schedule: code === FACILITY_DAILY_CODE ? 'daily' : 'weekly',
    dateFrom: '',
    dateTo: '',
    auditorName: '',
    rows: Array.from({ length: rowCount }, () => ({
      auditDate: '',
      values: Object.fromEntries(columns.map((column) => [column.key, ''])),
    })),
  };
}

function emptyMemorandumPayload(code: string): MemorandumPayload {
  return {
    kind: 'memorandum',
    companyKey: memorandumCompanyKey(code),
    memoDate: '',
    employeeName: '',
    employeeId: '',
    designation: '',
    department: '',
    concernDate: '',
    subject: '',
    introduction: '',
    nonComplianceDetails: '',
    correctiveAction: '',
    disciplinaryAction: '',
  };
}

function emptyBmrInitial(): BmrInitialData {
  return {
    reagentName: '',
    documentReference: '',
    batchId: '',
    preparationDate: '',
    startTime: '',
    materials: [
      { material: '', reagent: '', lotNumber: '', manufacturer: '', expiryDate: '' },
    ],
    calculations: [
      {
        calculation: '',
        reagent: '',
        theoreticalAmount: '',
        actualAmount: '',
        units: '',
      },
    ],
  };
}

function emptyBmrQc(): BmrQcData {
  return {
    endTime: '',
    measurementTemperature: '',
    appearance: '' as BmrQcData['appearance'],
    sterilized: '' as BmrQcData['sterilized'],
    autoclaveId: '',
    postAutoclavePh: '',
    preparedVolume: '',
    storage: '',
    labelApplied: '' as BmrQcData['labelApplied'],
    labelVerifiedBy: '',
    operator: EMPTY_PERSON,
    secondPerson: EMPTY_PERSON,
    reviewer: EMPTY_PERSON,
    deviation: '' as BmrQcData['deviation'],
    ncrNumber: '',
  };
}

export function blankFormPayload(template: QmsFormTemplate): QmsFormPayload | null {
  if (template.code === 'IT_DAILY_AUDIT_ROSTER') return emptyDailyPayload();
  if (template.code === 'IT_WEEKLY_AUDIT_REPORT') return emptyWeeklyPayload();
  if (template.code === IT_MONTHLY_AUDIT_CODE) return emptyMonthlyPayload();
  if (isFacilityRoster(template.code)) return emptyFacilityPayload(template.code);
  if (isMemorandum(template.code)) return emptyMemorandumPayload(template.code);
  return null;
}

export async function renderFormTemplatePreview(
  supabase: HrDataClient,
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
): Promise<Buffer> {
  if (isBmrCode(template.code)) {
    return renderBmrPdf(template, {
      documentId: identity.documentId,
      fileNumber: identity.fileNumber,
      version: template.version,
      completedAt: '',
      preparedByName: '',
      preparedByDesignation: '',
      initial: emptyBmrInitial(),
      qc: emptyBmrQc(),
    });
  }
  if (template.code === ASSAY_QC_CODE) {
    return renderAssayQcPdf(template, emptyAssayQcPdfData(identity, template.version));
  }
  if (template.code === EXPERIMENT_PLANNING_CODE) {
    return renderExperimentPlanningPdf(
      template,
      emptyExperimentPlanningPdfData(identity, template.version),
    );
  }
  if (template.code === BATCH_COVER_LETTER_CODE) {
    return renderBatchCoverLetterPdf(
      template,
      emptyBatchCoverLetterPdfData(identity, template.version),
    );
  }
  if (template.code === BATCH_ID_GENERATION_CODE) {
    return renderBatchIdGenerationPdf(
      template,
      emptyBatchIdGenerationPdfData(identity, template.version),
    );
  }
  if (template.code === FILE_CLOSURE_CERTIFICATE_CODE) {
    return renderFileClosureCertificatePdf(
      template,
      emptyFileClosureCertificatePdfData(identity, template.version),
    );
  }
  if (template.code === TESTING_CONSUMABLES_CODE) {
    return renderTestingConsumablesPdf(
      template,
      emptyTestingConsumablesPdfData(identity, template.version),
    );
  }
  if (template.code === PGX_EXTRACTION_CODE) {
    return renderPgxExtractionPdf(
      template,
      emptyPgxExtractionPdfData(identity, template.version),
    );
  }
  if (template.code === PGX_MANUAL_EXTRACTION_CODE) {
    return renderPgxManualExtractionPdf(
      template,
      emptyPgxManualExtractionPdfData(identity, template.version),
    );
  }
  if (template.code === DAILY_SAMPLE_PROCESSING_CODE) {
    return renderDailySampleProcessingPdf(
      template,
      emptyDailySampleProcessingPdfData(identity, template.version),
    );
  }
  if (template.code === CHANGE_CONTROL_CODE) {
    return renderChangeControlPdf(
      template,
      emptyChangeControlPdfData(identity, template.version),
    );
  }

  const payload = blankFormPayload(template);
  if (!payload) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This form template is not available.', 400);
  }
  if (payload.kind === 'memorandum') {
    const logo = await loadMemorandumLogo(supabase, payload.companyKey);
    return renderMemorandumPdf(identity, payload, logo);
  }
  return renderFormPdf(template, identity, payload);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function restoreIssuedFormPayload(
  template: QmsFormTemplate,
  raw: unknown,
): {
  payload: QmsFormPayload;
  referenceDocument?: IssuedFormIdentity['referenceDocument'];
  manualReference?: string;
} {
  if (!isRecord(raw) || typeof raw.kind !== 'string') {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'This issued copy cannot be previewed because the saved form data is missing.',
      409,
    );
  }

  const referenceDocument = isRecord(raw.referenceDocument)
    ? {
        documentId: asString(raw.referenceDocument.documentId),
        revisionNumber:
          typeof raw.referenceDocument.revisionNumber === 'number'
            ? raw.referenceDocument.revisionNumber
            : null,
      }
    : undefined;
  const manualReference =
    typeof raw.manualReference === 'string' ? raw.manualReference : undefined;
  const extras = {
    ...(referenceDocument?.documentId ? { referenceDocument } : {}),
    ...(manualReference !== undefined ? { manualReference } : {}),
  };

  if (raw.kind === 'daily' && template.code === 'IT_DAILY_AUDIT_ROSTER') {
    return {
      payload: {
        kind: 'daily',
        dateFrom: asString(raw.dateFrom),
        dateTo: asString(raw.dateTo),
        auditorName: asString(raw.auditorName),
        rows: Array.isArray(raw.rows)
          ? raw.rows.filter(isRecord).map((row) => ({
              auditDate: asString(row.auditDate),
              supabaseLogs: asString(row.supabaseLogs),
              renderLogs: asString(row.renderLogs),
              vercelLogs: asString(row.vercelLogs),
              checkedBy: asString(row.checkedBy),
              verifiedBy: asString(row.verifiedBy),
            }))
          : emptyDailyPayload().rows,
      },
      ...extras,
    };
  }

  if (raw.kind === 'weekly' && template.code === 'IT_WEEKLY_AUDIT_REPORT') {
    const checkpoints = Array.isArray(raw.checkpoints)
      ? raw.checkpoints.filter(isRecord).map((checkpoint, index) => ({
          area: asString(checkpoint.area) || IT_WEEKLY_AUDIT_AREAS[index] || '',
          status: (asString(checkpoint.status) || '') as WeeklyAuditPayload['checkpoints'][number]['status'],
          actionTaken: asString(checkpoint.actionTaken),
        }))
      : emptyWeeklyPayload().checkpoints;
    return {
      payload: {
        kind: 'weekly',
        auditDate: asString(raw.auditDate),
        weekLabel: asString(raw.weekLabel),
        preparedByName: asString(raw.preparedByName),
        preparedByDesignation: asString(raw.preparedByDesignation),
        checkpoints,
      },
      ...extras,
    };
  }

  if (raw.kind === 'monthly' && template.code === IT_MONTHLY_AUDIT_CODE) {
    const checkpoints = Array.isArray(raw.checkpoints)
      ? raw.checkpoints.filter(isRecord).map((checkpoint, index) => ({
          area: asString(checkpoint.area) || IT_MONTHLY_AUDIT_AREAS[index] || '',
          status: (asString(checkpoint.status) || '') as MonthlyAuditPayload['checkpoints'][number]['status'],
          actionTaken: asString(checkpoint.actionTaken),
        }))
      : emptyMonthlyPayload().checkpoints;
    return {
      payload: {
        kind: 'monthly',
        auditDate: asString(raw.auditDate),
        monthLabel: asString(raw.monthLabel),
        refId: asString(raw.refId),
        preparedByName: asString(raw.preparedByName),
        preparedByDesignation: asString(raw.preparedByDesignation),
        checkpoints,
      },
      ...extras,
    };
  }

  if (raw.kind === 'facility-roster' && isFacilityRoster(template.code)) {
    return {
      payload: {
        kind: 'facility-roster',
        schedule: raw.schedule === 'daily' ? 'daily' : 'weekly',
        dateFrom: asString(raw.dateFrom),
        dateTo: asString(raw.dateTo),
        auditorName: asString(raw.auditorName),
        rows: Array.isArray(raw.rows)
          ? raw.rows.filter(isRecord).map((row) => ({
              auditDate: asString(row.auditDate),
              values: isRecord(row.values)
                ? Object.fromEntries(
                    Object.entries(row.values).map(([key, value]) => [key, asString(value)]),
                  )
                : {},
            }))
          : [],
      },
      ...extras,
    };
  }

  if (raw.kind === 'memorandum' && isMemorandum(template.code)) {
    return {
      payload: {
        kind: 'memorandum',
        companyKey: memorandumCompanyKey(template.code),
        memoDate: asString(raw.memoDate),
        employeeName: asString(raw.employeeName),
        employeeId: asString(raw.employeeId),
        designation: asString(raw.designation),
        department: asString(raw.department),
        concernDate: asString(raw.concernDate),
        subject: asString(raw.subject),
        introduction: asString(raw.introduction),
        nonComplianceDetails: asString(raw.nonComplianceDetails),
        correctiveAction: asString(raw.correctiveAction),
        disciplinaryAction:
          raw.disciplinaryAction === 'WITH_LOP' || raw.disciplinaryAction === 'WITHOUT_LOP'
            ? raw.disciplinaryAction
            : '',
      },
      ...extras,
    };
  }

  throw new AppError(
    API_ERROR_CODES.CONFLICT,
    'This issued copy cannot be previewed because the saved form data is incomplete.',
    409,
  );
}

export function restoreBmrPayload(raw: unknown): { initial: BmrInitialData; qc: BmrQcData } {
  if (!isRecord(raw) || raw.kind !== 'bmr' || !isRecord(raw.initial) || !isRecord(raw.qc)) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'This BMR copy cannot be previewed because the saved record is missing.',
      409,
    );
  }
  return {
    initial: raw.initial as BmrInitialData,
    qc: raw.qc as BmrQcData,
  };
}

export async function renderIssuedFormPdf(
  supabase: HrDataClient,
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  rawPayload: unknown,
  meta: {
    version: string;
    completedAt: string;
    preparedByName: string;
    preparedByDesignation: string;
  },
): Promise<Buffer> {
  if (isBmrCode(template.code)) {
    const stored = restoreBmrPayload(rawPayload);
    return renderBmrPdf(template, {
      documentId: identity.documentId,
      fileNumber: identity.fileNumber,
      version: meta.version,
      completedAt: meta.completedAt,
      preparedByName: meta.preparedByName,
      preparedByDesignation: meta.preparedByDesignation,
      initial: stored.initial,
      qc: stored.qc,
    });
  }
  if (template.code === ASSAY_QC_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued Assay Specific QC record to preview the completed copy.',
      409,
    );
  }
  if (template.code === EXPERIMENT_PLANNING_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued Experiment Planning Sheet to preview the completed copy.',
      409,
    );
  }
  if (template.code === BATCH_COVER_LETTER_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued cover letter to preview the completed copy.',
      409,
    );
  }
  if (template.code === BATCH_ID_GENERATION_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued Batch ID generation letter to preview the completed copy.',
      409,
    );
  }
  if (template.code === FILE_CLOSURE_CERTIFICATE_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued file closure certificate to preview the completed copy.',
      409,
    );
  }
  if (template.code === TESTING_CONSUMABLES_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued testing consumables form to preview the completed copy.',
      409,
    );
  }
  if (template.code === PGX_EXTRACTION_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued PGx extraction form to preview the completed copy.',
      409,
    );
  }
  if (template.code === PGX_MANUAL_EXTRACTION_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued PGx manual extraction form to preview the completed copy.',
      409,
    );
  }
  if (template.code === DAILY_SAMPLE_PROCESSING_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued daily sample processing report to preview the completed copy.',
      409,
    );
  }
  if (template.code === CHANGE_CONTROL_CODE) {
    throw new AppError(
      API_ERROR_CODES.CONFLICT,
      'Open the issued change control form to preview the completed copy.',
      409,
    );
  }

  const restored = restoreIssuedFormPayload(template, rawPayload);
  const issuedIdentity: IssuedFormIdentity = {
    ...identity,
    ...(restored.referenceDocument ? { referenceDocument: restored.referenceDocument } : {}),
    ...(restored.manualReference !== undefined ? { manualReference: restored.manualReference } : {}),
  };
  if (restored.payload.kind === 'memorandum') {
    const logo = await loadMemorandumLogo(supabase, restored.payload.companyKey);
    return renderMemorandumPdf(issuedIdentity, restored.payload, logo);
  }
  return renderFormPdf(template, issuedIdentity, restored.payload);
}

export function previewFileName(documentId: string, fallback: string): string {
  return `${(documentId || fallback).replaceAll('/', '-')}.pdf`;
}
