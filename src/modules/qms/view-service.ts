import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { assertCanAccessQmsDepartment, assertCanUseQmsForms } from './access';
import { ASSAY_QC_CODE } from './assay-qc';
import { createQmsAssayQcService } from './assay-qc-service';
import { BMR_CODE, isBmrCode, PRODUCTION_BMR_CODE, TESTING_BMR_CODE } from './bmr';
import { EXPERIMENT_PLANNING_CODE } from './experiment-planning';
import { createQmsExperimentPlanningService } from './experiment-planning-service';
import { BATCH_COVER_LETTER_CODE } from './batch-cover-letter';
import { createQmsBatchCoverLetterService } from './batch-cover-letter-service';
import { BATCH_ID_GENERATION_CODE } from './batch-id-generation';
import { createQmsBatchIdGenerationService } from './batch-id-generation-service';
import { FILE_CLOSURE_CERTIFICATE_CODE } from './file-closure-certificate';
import { createQmsFileClosureCertificateService } from './file-closure-certificate-service';
import { TESTING_CONSUMABLES_CODE } from './testing-consumables';
import { createQmsTestingConsumablesService } from './testing-consumables-service';
import { PGX_EXTRACTION_CODE } from './pgx-extraction';
import { createQmsPgxExtractionService } from './pgx-extraction-service';
import { PGX_MANUAL_EXTRACTION_CODE } from './pgx-manual-extraction';
import { createQmsPgxManualExtractionService } from './pgx-manual-extraction-service';
import { DAILY_SAMPLE_PROCESSING_CODE } from './daily-sample-processing';
import { createQmsDailySampleProcessingService } from './daily-sample-processing-service';
import { CHANGE_CONTROL_CODE } from './change-control';
import { createQmsChangeControlService } from './change-control-service';
import {
  previewFileName,
  renderIssuedFormPdf,
  type PreviewPdf,
} from './form-preview';
import { financialYearLabel, findFormTemplate } from './form-templates';
import { findPolicyDocument, policyDocumentId, PURCHASE_POLICY_CODE } from './policy-documents';
import { renderPolicyPdf } from './policy-pdf';
import { loadQmsPortalAccess } from './portal-access';
import { createQmsStorageDriver } from './storage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FILE_KEY_TEMPLATES: Record<string, { kind: 'form' | 'policy'; code: string }[]> = {
  'TYPE:REPORT': [
    { kind: 'form', code: 'IT_DAILY_AUDIT_ROSTER' },
    { kind: 'form', code: 'IT_WEEKLY_AUDIT_REPORT' },
    { kind: 'form', code: 'IT_MONTHLY_AUDIT_REPORT' },
  ],
  'TYPE:PLAN': [],
  'NAME:lab daily audit roster': [{ kind: 'form', code: 'FACILITY_DAILY_AUDIT_ROSTER' }],
  'NAME:qc weekly audit plan': [{ kind: 'form', code: 'FACILITY_WEEKLY_AUDIT_ROSTER' }],
  'NAME:qa qc weekly audit roster': [{ kind: 'form', code: 'QA_QC_WEEKLY_AUDIT_ROSTER' }],
  'NAME:reagent preparation sheet': [{ kind: 'form', code: BMR_CODE }],
  'NAME:testing batch manufacturing record': [{ kind: 'form', code: TESTING_BMR_CODE }],
  'NAME:production batch manufacturing record': [{ kind: 'form', code: PRODUCTION_BMR_CODE }],
  'NAME:assay specific qc worksheet': [{ kind: 'form', code: ASSAY_QC_CODE }],
  'NAME:experiment planning sheet': [{ kind: 'form', code: EXPERIMENT_PLANNING_CODE }],
  'NAME:cover letter for batch processed': [{ kind: 'form', code: BATCH_COVER_LETTER_CODE }],
  'NAME:batch id generation': [{ kind: 'form', code: BATCH_ID_GENERATION_CODE }],
  'NAME:file closure certificate': [{ kind: 'form', code: FILE_CLOSURE_CERTIFICATE_CODE }],
  'NAME:testing consumables': [{ kind: 'form', code: TESTING_CONSUMABLES_CODE }],
  'NAME:pgx automated extraction': [{ kind: 'form', code: PGX_EXTRACTION_CODE }],
  'NAME:pgx manual extraction': [{ kind: 'form', code: PGX_MANUAL_EXTRACTION_CODE }],
  'NAME:daily sample processing report': [{ kind: 'form', code: DAILY_SAMPLE_PROCESSING_CODE }],
  'NAME:change control form': [{ kind: 'form', code: CHANGE_CONTROL_CODE }],
  'NAME:employee memorandum': [{ kind: 'form', code: 'HR_MEMORANDUM_30M' }],
  'NAME:employee memorandum insyra': [{ kind: 'form', code: 'HR_MEMORANDUM_INSYRA' }],
  'NAME:employee leave policy': [{ kind: 'policy', code: 'EMPLOYEE_LEAVE_POLICY' }],
  'NAME:salary policy': [{ kind: 'policy', code: 'SALARY_POLICY' }],
  'NAME:finance policy': [{ kind: 'policy', code: 'FINANCE_POLICY' }],
  'NAME:purchase policy': [{ kind: 'policy', code: 'PURCHASE_POLICY' }],
};

export type QmsViewTarget =
  | { kind: 'form-template'; code: string }
  | { kind: 'policy-template'; code: string }
  | { kind: 'issue'; issueId: string }
  | { kind: 'version'; versionId: string }
  | { kind: 'uploaded'; uploadedDocumentId: string }
  | { kind: 'unavailable'; message: string };

type IssuePreviewRow = {
  id: string;
  template_code: string;
  department_id: string;
  file_number: string;
  document_id: string;
  document_title: string;
  version: string;
  downloaded_by_name: string;
  downloaded_at: string;
  form_payload: unknown;
};

type FileViewRow = {
  id: string;
  department_id: string;
  file_number: string;
  file_key: string | null;
};

function uniqueTemplate(fileKey: string | null): { kind: 'form' | 'policy'; code: string } | null {
  if (!fileKey) return null;
  const matches = FILE_KEY_TEMPLATES[fileKey] ?? [];
  return matches.length === 1 ? matches[0]! : null;
}

export function createQmsViewService(supabase: HrDataClient, env: Env) {
  async function purchasePolicyDocumentId(): Promise<string | undefined> {
    const purchase = findPolicyDocument(PURCHASE_POLICY_CODE);
    if (!purchase) return undefined;
    const pool = await getPool(env);
    const finance = await pool.query<{ id: string }>(
      `select id from public.qms_departments where code = 'FINANCE' and is_active = true`,
    );
    const financeId = finance.rows[0]?.id;
    if (!financeId) return undefined;
    const year = financialYearLabel(new Date());
    await pool.query('select public.qms_seed_department_files($1::uuid, $2::text)', [financeId, year]);
    const file = await pool.query<{ file_number: string }>(
      `select file_number
         from public.qms_files
        where department_id = $1::uuid
          and financial_year = $2::text
          and file_key = $3::text`,
      [financeId, year, purchase.fileKey],
    );
    const fileNumber = file.rows[0]?.file_number;
    return fileNumber ? policyDocumentId(fileNumber, purchase.version) : undefined;
  }

  return {
    async previewIssue(actor: RequestUser, id: string): Promise<PreviewPdf> {
      if (!UUID.test(id)) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Issued document not found.', 404);
      }
      const pool = await getPool(env);
      const result = await pool.query<IssuePreviewRow>(
        `select id, template_code, department_id, file_number, document_id, document_title,
                version, downloaded_by_name, downloaded_at, form_payload
           from public.qms_form_issues
          where id = $1::uuid`,
        [id],
      );
      const issue = result.rows[0];
      if (!issue) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Issued document not found.', 404);
      }
      const policy = findPolicyDocument(issue.template_code);
      if (policy) {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertCanAccessQmsDepartment(access, issue.department_id);
      } else {
        assertCanUseQmsForms(actor);
      }
      if (policy) {
        const pdf = renderPolicyPdf(policy, {
          fileNumber: issue.file_number,
          documentId: issue.document_id,
          purchasePolicyDocumentId:
            policy.code === 'FINANCE_POLICY' ? await purchasePolicyDocumentId() : undefined,
        });
        return {
          pdf,
          fileName: previewFileName(issue.document_id, policy.code),
          documentId: issue.document_id,
          fileNumber: issue.file_number,
          documentTitle: issue.document_title,
        };
      }

      const template = findFormTemplate(issue.template_code);
      if (!template) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Form template not found.', 404);
      }

      let preparedByName = issue.downloaded_by_name;
      let preparedByDesignation = '';
      let completedAt = issue.downloaded_at;
      if (template.code === FILE_CLOSURE_CERTIFICATE_CODE) {
        const closure = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_file_closure_certificate_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = closure.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === PGX_MANUAL_EXTRACTION_CODE) {
        const extraction = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_pgx_manual_extraction_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = extraction.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === CHANGE_CONTROL_CODE) {
        const report = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_change_control_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = report.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === DAILY_SAMPLE_PROCESSING_CODE) {
        const report = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_daily_sample_processing_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = report.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === PGX_EXTRACTION_CODE) {
        const extraction = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_pgx_extraction_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = extraction.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === TESTING_CONSUMABLES_CODE) {
        const consumables = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_testing_consumables_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = consumables.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === BATCH_ID_GENERATION_CODE) {
        const generation = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_batch_id_generation_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = generation.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === BATCH_COVER_LETTER_CODE) {
        const cover = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_batch_cover_letter_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = cover.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === EXPERIMENT_PLANNING_CODE) {
        const planning = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_experiment_planning_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = planning.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (template.code === ASSAY_QC_CODE) {
        const assayQc = await pool.query<{
          created_by_name: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, completed_at
             from public.qms_assay_qc_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = assayQc.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      if (isBmrCode(template.code)) {
        const bmr = await pool.query<{
          created_by_name: string;
          created_by_designation: string;
          completed_at: string | Date | null;
        }>(
          `select created_by_name, created_by_designation, completed_at
             from public.qms_bmr_records
            where form_issue_id = $1::uuid`,
          [issue.id],
        );
        const record = bmr.rows[0];
        if (record) {
          preparedByName = record.created_by_name;
          preparedByDesignation = record.created_by_designation;
          completedAt = record.completed_at
            ? new Date(record.completed_at).toISOString()
            : issue.downloaded_at;
        }
      }

      const pdf =
        template.code === ASSAY_QC_CODE
          ? await createQmsAssayQcService(
              supabase,
              env,
              createQmsStorageDriver(env, supabase),
            ).renderIssued(
              issue.form_payload,
              { fileNumber: issue.file_number, documentId: issue.document_id },
              {
                version: issue.version,
                completedAt,
                preparedByName,
              },
            )
          : template.code === EXPERIMENT_PLANNING_CODE
            ? createQmsExperimentPlanningService(supabase, env).renderIssued(
                issue.form_payload,
                { fileNumber: issue.file_number, documentId: issue.document_id },
                issue.version,
              )
            : template.code === BATCH_COVER_LETTER_CODE
              ? createQmsBatchCoverLetterService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === BATCH_ID_GENERATION_CODE
              ? createQmsBatchIdGenerationService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === FILE_CLOSURE_CERTIFICATE_CODE
              ? createQmsFileClosureCertificateService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === TESTING_CONSUMABLES_CODE
              ? createQmsTestingConsumablesService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === PGX_EXTRACTION_CODE
              ? createQmsPgxExtractionService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === PGX_MANUAL_EXTRACTION_CODE
              ? await createQmsPgxManualExtractionService(
                  supabase,
                  env,
                  createQmsStorageDriver(env, supabase),
                ).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === DAILY_SAMPLE_PROCESSING_CODE
              ? createQmsDailySampleProcessingService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
            : template.code === CHANGE_CONTROL_CODE
              ? createQmsChangeControlService(supabase, env).renderIssued(
                  issue.form_payload,
                  { fileNumber: issue.file_number, documentId: issue.document_id },
                  issue.version,
                )
              : await renderIssuedFormPdf(
              supabase,
              template,
              { fileNumber: issue.file_number, documentId: issue.document_id },
              issue.form_payload,
              {
                version: issue.version,
                completedAt,
                preparedByName,
                preparedByDesignation,
              },
            );
      return {
        pdf,
        fileName: previewFileName(issue.document_id, template.code),
        documentId: issue.document_id,
        fileNumber: issue.file_number,
        documentTitle: issue.document_title,
      };
    },

    async resolveFileView(actor: RequestUser, fileId: string): Promise<QmsViewTarget> {
      if (!UUID.test(fileId)) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS file not found.', 404);
      }
      const access = await loadQmsPortalAccess(supabase, actor);
      const pool = await getPool(env);
      const files = await pool.query<FileViewRow>(
        `select id, department_id, file_number, file_key
           from public.qms_files
          where id = $1::uuid`,
        [fileId],
      );
      const file = files.rows[0];
      if (!file) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS file not found.', 404);
      }
      assertCanAccessQmsDepartment(access, file.department_id);

      const template = uniqueTemplate(file.file_key);
      if (template?.kind === 'form') return { kind: 'form-template', code: template.code };
      if (template?.kind === 'policy') return { kind: 'policy-template', code: template.code };

      const registered = await pool.query<{ current_version_id: string | null }>(
        `select current_version_id
           from public.qms_documents
          where qms_file_id = $1::uuid
            and current_version_id is not null
          order by updated_at desc
          limit 1`,
        [file.id],
      );
      if (registered.rows[0]?.current_version_id) {
        return { kind: 'version', versionId: registered.rows[0].current_version_id };
      }

      const issue = await pool.query<{ id: string }>(
        `select id
           from public.qms_form_issues
          where qms_file_id = $1::uuid
          order by downloaded_at desc
          limit 1`,
        [file.id],
      );
      if (issue.rows[0]?.id) return { kind: 'issue', issueId: issue.rows[0].id };

      const uploaded = await pool.query<{ id: string }>(
        `select id
           from public.qms_uploaded_documents
          where department_id = $1::uuid
            and file_number = $2::text
          order by uploaded_at desc
          limit 1`,
        [file.department_id, file.file_number],
      );
      if (uploaded.rows[0]?.id) {
        return { kind: 'uploaded', uploadedDocumentId: uploaded.rows[0].id };
      }

      if ((FILE_KEY_TEMPLATES[file.file_key ?? ''] ?? []).length > 1) {
        return {
          kind: 'unavailable',
          message: 'This file is used by more than one form. Open the Forms table to view each template.',
        };
      }
      return {
        kind: 'unavailable',
        message: 'No template or uploaded document is available for this file yet.',
      };
    },
  };
}
