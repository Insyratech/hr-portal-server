import type { PoolClient } from 'pg';
import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { assertCanUseQmsForms, type RequestMeta } from './access';
import { ASSAY_QC_CODE } from './assay-qc';
import { isBmrCode } from './bmr';
import { EXPERIMENT_PLANNING_CODE } from './experiment-planning';
import { BATCH_COVER_LETTER_CODE } from './batch-cover-letter';
import { BATCH_ID_GENERATION_CODE } from './batch-id-generation';
import { FILE_CLOSURE_CERTIFICATE_CODE } from './file-closure-certificate';
import { TESTING_CONSUMABLES_CODE } from './testing-consumables';
import { PGX_EXTRACTION_CODE } from './pgx-extraction';
import { PGX_MANUAL_EXTRACTION_CODE } from './pgx-manual-extraction';
import { DAILY_SAMPLE_PROCESSING_CODE } from './daily-sample-processing';
import { CHANGE_CONTROL_CODE } from './change-control';
import { isFacilityRoster, rosterColumnsFor } from './facility-rosters';
import { renderFormPdf } from './form-pdf';
import { previewFileName, renderFormTemplatePreview, type PreviewPdf } from './form-preview';
import { buildRegisterWorkbook, type RegisterExportScope } from './form-register-export';
import { loadMemorandumLogo, MEMORANDUM_30M_CODE, MEMORANDUM_INSYRA_CODE } from './memorandum';
import { renderMemorandumPdf } from './memorandum-pdf';
import {
  documentTitleFor,
  financialYearLabel,
  findFormTemplate,
  formatDocumentId,
  IT_MONTHLY_AUDIT_CODE,
  parseFormPayload,
  QMS_FORM_TEMPLATES,
  sequenceStartFor,
  type QmsFormTemplate,
} from './form-templates';

export type QmsFormTemplateView = {
  code: string;
  name: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  documentType: string;
  version: string;
  fileNumber: string;
  nextDocumentId: string;
  isoStandard: string;
  fields: QmsFormTemplate['fields'];
  referenceDocuments?: QmsReferenceDocument[];
  rosterColumns?: Array<{
    key: string;
    label: string;
    kind: 'status' | 'text' | 'date';
  }>;
};

export type QmsMemorandumEmployee = {
  id: string;
  employeeCode: string;
  fullName: string;
  designation: string;
};

export type QmsFormIssue = {
  id: string;
  templateCode: string;
  departmentId: string;
  fileNumber: string;
  documentId: string;
  documentTitle: string;
  departmentLabel: string;
  documentType: string;
  version: string;
  controlStatus: string;
  responsibleName: string;
  downloadedByName: string;
  downloadedAt: string;
};

export type QmsReferenceDocument = {
  id: string;
  documentId: string;
  documentName: string;
  revisionNumber: number | null;
};

type ReferenceDocumentRow = {
  id: string;
  document_code: string;
  document_name: string;
  revision_number: number | null;
};

const REFERENCE_DOCUMENTS_SELECT = `
  select d.id, d.document_code, d.document_name, v.revision_number
    from public.qms_documents d
    left join public.qms_document_versions v on v.id = d.current_version_id
   where d.department_id = $1
     and d.lifecycle_status = 'EFFECTIVE'`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapReferenceDocument(row: ReferenceDocumentRow): QmsReferenceDocument {
  return {
    id: row.id,
    documentId: row.document_code,
    documentName: row.document_name,
    revisionNumber: row.revision_number,
  };
}

type DepartmentRow = {
  id: string;
  code: string;
  name: string;
  gcs_folder_prefix: string;
  parent_code: string | null;
  parent_name: string | null;
};

type IssueRow = {
  id: string;
  template_code: string;
  department_id: string;
  file_number: string;
  document_id: string;
  document_title: string;
  department_label: string;
  document_type: string;
  version: string;
  control_status: string;
  responsible_name: string;
  downloaded_by_name: string;
  downloaded_at: string;
};

export function createQmsFormService(supabase: HrDataClient, env: Env) {
  async function departmentsByCode(): Promise<Map<string, DepartmentRow>> {
    const { data, error } = await supabase
      .from('qms_departments')
      .select('id, code, name, gcs_folder_prefix, parent_code, parent_name')
      .eq('is_active', true);
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load QMS departments.', 500);
    }
    return new Map(((data ?? []) as DepartmentRow[]).map((row) => [row.code, row]));
  }

  async function fileNumberFor(
    template: QmsFormTemplate,
    departmentId: string,
    financialYear: string,
    db?: PoolClient,
  ): Promise<string> {
    const connection = db ?? (await getPool(env));
    await connection.query('select public.qms_seed_department_files($1::uuid, $2::text)', [
      departmentId,
      financialYear,
    ]);
    const result = await connection.query<{ file_number: string }>(
      `select f.file_number
         from public.qms_files f
        where f.department_id = $1::uuid
          and f.financial_year = $2::text
          and f.file_key = public.qms_form_file_key($3::text)`,
      [departmentId, financialYear, template.code],
    );
    const fileNumber = result.rows[0]?.file_number;
    if (!fileNumber) {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'QMS File ID is not available. Apply the latest QMS database migrations.',
        503,
      );
    }
    return fileNumber;
  }

  async function nextSequence(template: QmsFormTemplate, financialYear: string): Promise<number> {
    const pool = await getPool(env);
    const result = await pool.query<{ next_sequence: number }>(
      `select next_sequence
         from public.qms_form_counters
        where template_code = $1 and financial_year = $2`,
      [template.code, financialYear],
    );
    return result.rows[0]?.next_sequence ?? sequenceStartFor(template, financialYear);
  }

  async function preparedBy(actor: RequestUser): Promise<{ name: string; designation: string }> {
    const { data } = await supabase
      .from('employees')
      .select('full_name, designations(name)')
      .eq('id', actor.employeeId)
      .maybeSingle();
    const row = data as {
      full_name?: string;
      designations?: { name: string } | { name: string }[] | null;
    } | null;
    const designation = Array.isArray(row?.designations)
      ? (row?.designations[0]?.name ?? '')
      : (row?.designations?.name ?? '');
    return {
      name: row?.full_name?.trim() || actor.fullName,
      designation,
    };
  }

  return {
    async listTemplates(actor: RequestUser): Promise<QmsFormTemplateView[]> {
      assertCanUseQmsForms(actor);
      const departments = await departmentsByCode();
      const financialYear = financialYearLabel(new Date());
      const views: QmsFormTemplateView[] = [];
      for (const template of QMS_FORM_TEMPLATES) {
        const department = departments.get(template.departmentCode);
        if (!department) continue;
        const sequenceNo = await nextSequence(template, financialYear);
        let fileNumber: string;
        try {
          fileNumber = await fileNumberFor(template, department.id, financialYear);
        } catch (error) {
          // Keep existing forms available until the matching File ID migration is applied.
          if (
            (isBmrCode(template.code) ||
              template.code === ASSAY_QC_CODE ||
              template.code === EXPERIMENT_PLANNING_CODE ||
              template.code === BATCH_COVER_LETTER_CODE ||
              template.code === BATCH_ID_GENERATION_CODE ||
              template.code === FILE_CLOSURE_CERTIFICATE_CODE ||
              template.code === TESTING_CONSUMABLES_CODE ||
              template.code === PGX_EXTRACTION_CODE ||
              template.code === PGX_MANUAL_EXTRACTION_CODE ||
              template.code === DAILY_SAMPLE_PROCESSING_CODE ||
              template.code === CHANGE_CONTROL_CODE ||
              template.code === IT_MONTHLY_AUDIT_CODE) &&
            error instanceof AppError &&
            error.statusCode === 503
          ) {
            continue;
          }
          throw error;
        }
        views.push({
          code: template.code,
          name: template.name,
          departmentId: department.id,
          departmentCode: department.code,
          departmentName: department.name,
          documentType: template.documentType,
          version: template.version,
          fileNumber,
          nextDocumentId: formatDocumentId(template, fileNumber, sequenceNo),
          isoStandard: template.isoStandard,
          fields: template.fields,
          ...(isFacilityRoster(template.code)
            ? {
                rosterColumns: rosterColumnsFor(template.code).map(({ key, label, kind }) => ({
                  key,
                  label,
                  kind,
                })),
              }
            : {}),
        });
      }
      return views;
    },

    async getTemplate(actor: RequestUser, code: string): Promise<QmsFormTemplateView> {
      const templates = await this.listTemplates(actor);
      const match = templates.find((template) => template.code === code);
      if (!match) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Form template not found.', 404);
      }
      if (
        findFormTemplate(code)?.requiresReferenceDocument ||
        isBmrCode(code) ||
        code === IT_MONTHLY_AUDIT_CODE
      ) {
        const pool = await getPool(env);
        const result = await pool.query<ReferenceDocumentRow>(
          `${REFERENCE_DOCUMENTS_SELECT} order by d.document_name, d.document_code`,
          [match.departmentId],
        );
        return { ...match, referenceDocuments: result.rows.map(mapReferenceDocument) };
      }
      return match;
    },

    async previewTemplate(actor: RequestUser, code: string): Promise<PreviewPdf> {
      const template = findFormTemplate(code);
      if (!template) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Form template not found.', 404);
      }
      const view = await this.getTemplate(actor, code);
      const identity = { fileNumber: view.fileNumber, documentId: view.nextDocumentId };
      const pdf = await renderFormTemplatePreview(supabase, template, identity);
      return {
        pdf,
        fileName: previewFileName(view.nextDocumentId, template.code),
        documentId: view.nextDocumentId,
        fileNumber: view.fileNumber,
        documentTitle: template.name,
      };
    },

    async listMemorandumEmployees(actor: RequestUser): Promise<QmsMemorandumEmployee[]> {
      const templates = await this.listTemplates(actor);
      const canIssue = templates.some(
        (template) =>
          template.code === MEMORANDUM_30M_CODE || template.code === MEMORANDUM_INSYRA_CODE,
      );
      if (!canIssue) {
        throw new AppError(
          API_ERROR_CODES.FORBIDDEN,
          'You cannot issue an employee memorandum.',
          403,
        );
      }

      const pool = await getPool(env);
      const result = await pool.query<{
        id: string;
        employee_code: string;
        full_name: string;
        designation: string;
      }>(
        `select e.id, e.employee_code, e.full_name, coalesce(d.name, '') as designation
           from public.employees e
           left join public.designations d on d.id = e.designation_id
          where e.status = 'active'
            and e.deleted_at is null
          order by e.full_name`,
      );
      return result.rows.map((row) => ({
        id: row.id,
        employeeCode: row.employee_code,
        fullName: row.full_name,
        designation: row.designation,
      }));
    },

    async listIssues(actor: RequestUser): Promise<QmsFormIssue[]> {
      assertCanUseQmsForms(actor);
      const pool = await getPool(env);
      const result = await pool.query<IssueRow>(
        `select id, template_code, department_id, file_number, document_id, document_title,
                department_label, document_type, version, control_status, responsible_name,
                downloaded_by_name, downloaded_at
           from public.qms_form_issues
          order by downloaded_at desc`,
      );
      return result.rows.map(mapIssue);
    },

    async exportRegister(actor: RequestUser, scope: RegisterExportScope = {}): Promise<Buffer> {
      const issues = await this.listIssues(actor);
      const departments = [...(await departmentsByCode()).values()].map((department) => ({
        id: department.id,
        code: department.code,
        name: department.name,
        gcsFolderPrefix: department.gcs_folder_prefix,
        parentCode: department.parent_code,
        parentName: department.parent_name,
      }));
      if (scope.departmentId && !departments.some((department) => department.id === scope.departmentId)) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Department not found.', 404);
      }
      if (
        scope.parentCode &&
        !departments.some(
          (department) =>
            department.code === scope.parentCode || department.parentCode === scope.parentCode,
        )
      ) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Department not found.', 404);
      }
      return buildRegisterWorkbook(issues, departments, scope);
    },

    async issueForm(
      actor: RequestUser,
      code: string,
      raw: Record<string, unknown>,
      meta: RequestMeta,
    ): Promise<{ pdf: Buffer; fileName: string; issue: QmsFormIssue }> {
      const template = findFormTemplate(code);
      if (!template) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Form template not found.', 404);
      }
      assertCanUseQmsForms(actor);
      const departments = await departmentsByCode();
      const department = departments.get(template.departmentCode);
      if (!department) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Form department is not configured.', 404);
      }
      if (isBmrCode(template.code)) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete both phases of the BMR before downloading the report.',
          400,
        );
      }
      if (template.code === ASSAY_QC_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete all four phases of the Assay Specific QC form before downloading the report.',
          400,
        );
      }
      if (template.code === EXPERIMENT_PLANNING_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the Experiment Planning Sheet before downloading the report.',
          400,
        );
      }
      if (template.code === BATCH_COVER_LETTER_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the cover letter before downloading the report.',
          400,
        );
      }
      if (template.code === BATCH_ID_GENERATION_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the Batch ID generation letter before downloading the report.',
          400,
        );
      }
      if (template.code === FILE_CLOSURE_CERTIFICATE_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the file closure certificate before downloading the report.',
          400,
        );
      }
      if (template.code === TESTING_CONSUMABLES_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the testing consumables form before downloading the report.',
          400,
        );
      }
      if (template.code === PGX_EXTRACTION_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the PGx extraction form before downloading the report.',
          400,
        );
      }
      if (template.code === PGX_MANUAL_EXTRACTION_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the PGx manual extraction form before downloading the report.',
          400,
        );
      }
      if (template.code === DAILY_SAMPLE_PROCESSING_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the daily sample processing report before downloading the report.',
          400,
        );
      }
      if (template.code === CHANGE_CONTROL_CODE) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Complete the change control form before downloading the report.',
          400,
        );
      }

      const referenceDocumentId = raw.referenceDocumentId;
      let manualReference: string | undefined;
      if (raw.manualReference !== undefined && raw.manualReference !== null) {
        if (!template.requiresReferenceDocument) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'This form does not use a reference document.',
            400,
          );
        }
        if (
          referenceDocumentId !== undefined &&
          referenceDocumentId !== null &&
          referenceDocumentId !== ''
        ) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Provide either a selected reference document or a manual reference.',
            400,
          );
        }
        if (typeof raw.manualReference !== 'string' || !raw.manualReference.trim()) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Enter a reference document or SOP.',
            400,
          );
        }
        if (/[\u0000-\u001f\u007f]/.test(raw.manualReference)) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'The reference must be a single line of text.',
            400,
          );
        }
        manualReference = raw.manualReference.trim();
        if (manualReference.length > 200) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'The reference must be 200 characters or fewer.',
            400,
          );
        }
      } else if (template.requiresReferenceDocument) {
        if (typeof referenceDocumentId !== 'string' || !UUID.test(referenceDocumentId)) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Select an approved reference document from this department.',
            400,
          );
        }
      } else if (
        referenceDocumentId !== undefined &&
        referenceDocumentId !== null &&
        referenceDocumentId !== ''
      ) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'This form does not use a reference document.',
          400,
        );
      }

      const person = await preparedBy(actor);
      const payload = parseFormPayload(template, raw, person);
      const memorandumLogo =
        payload.kind === 'memorandum'
          ? await loadMemorandumLogo(supabase, payload.companyKey)
          : null;
      const financialYear = financialYearLabel(new Date());
      const pool = await getPool(env);
      const client = await pool.connect();
      try {
        await client.query('begin');
        let referenceDocument: QmsReferenceDocument | undefined;
        if (manualReference !== undefined) {
          const available = await client.query(
            `${REFERENCE_DOCUMENTS_SELECT} limit 1 for share of d`,
            [department.id],
          );
          if (available.rows.length > 0) {
            throw new AppError(
              API_ERROR_CODES.VALIDATION_ERROR,
              'Approved reference documents are now available in this department. Reload the form and select one.',
              400,
            );
          }
        } else if (template.requiresReferenceDocument) {
          const result = await client.query<ReferenceDocumentRow>(
            `${REFERENCE_DOCUMENTS_SELECT} and d.id = $2 for share of d`,
            [department.id, referenceDocumentId],
          );
          if (!result.rows[0]) {
            throw new AppError(
              API_ERROR_CODES.VALIDATION_ERROR,
              'The selected reference document is not an approved document in this department.',
              400,
            );
          }
          referenceDocument = mapReferenceDocument(result.rows[0]);
        }
        const start = sequenceStartFor(template, financialYear);
        const allocated = await client.query<{ issued_sequence: number }>(
          `insert into public.qms_form_counters (template_code, financial_year, next_sequence)
           values ($1, $2, $3)
           on conflict (template_code, financial_year)
           do update set next_sequence = public.qms_form_counters.next_sequence + 1,
                         updated_at = now()
           returning next_sequence - 1 as issued_sequence`,
          [template.code, financialYear, start + 1],
        );
        const sequenceNo = allocated.rows[0]?.issued_sequence;
        if (!sequenceNo) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Failed to allocate a document number.',
            500,
          );
        }
        const fileNumber = await fileNumberFor(template, department.id, financialYear, client);
        const documentId = formatDocumentId(template, fileNumber, sequenceNo);
        const documentTitle = documentTitleFor(template, payload);
        const identity = { fileNumber, documentId, referenceDocument, manualReference };
        const pdf =
          payload.kind === 'memorandum' && memorandumLogo
            ? renderMemorandumPdf(identity, payload, memorandumLogo)
            : renderFormPdf(template, identity, payload);
        const inserted = await client.query<IssueRow>(
          `insert into public.qms_form_issues (
             template_code, department_id, financial_year, sequence_no, file_number, document_id,
             document_title, department_label, document_type, version, control_status,
             responsible_employee_id, responsible_name, downloaded_by_employee_id, downloaded_by_name,
             form_payload
           ) values (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10, 'Issued',
             $11, $12, $11, $12,
             $13::jsonb
           )
           returning id, template_code, department_id, file_number, document_id, document_title,
                     department_label, document_type, version, control_status, responsible_name,
                     downloaded_by_name, downloaded_at`,
          [
            template.code,
            department.id,
            financialYear,
            sequenceNo,
            fileNumber,
            documentId,
            documentTitle,
            template.departmentLabel,
            template.documentType,
            template.version,
            actor.employeeId,
            person.name,
            JSON.stringify({
              ...payload,
              ...(referenceDocument ? { referenceDocument } : {}),
              ...(manualReference !== undefined ? { manualReference } : {}),
            }),
          ],
        );
        const row = inserted.rows[0];
        if (!row) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Failed to record the form download.',
            500,
          );
        }
        await client.query('commit');
        const issue = mapIssue(row);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_form.issue',
          entityType: 'qms_form_issue',
          entityId: issue.id,
          newValues: {
            documentId: issue.documentId,
            fileNumber: issue.fileNumber,
            templateCode: template.code,
            ...(referenceDocument ? { referenceDocumentId: referenceDocument.documentId } : {}),
            ...(manualReference !== undefined ? { manualReference } : {}),
          },
          ...meta,
        });
        return {
          pdf,
          fileName: `${documentId.replaceAll('/', '-')}.pdf`,
          issue,
        };
      } catch (error) {
        await client.query('rollback');
        if (error instanceof AppError) throw error;
        const message = error instanceof Error ? error.message : '';
        if (/qms_form_counters|qms_form_issues|does not exist/i.test(message)) {
          throw new AppError(
            API_ERROR_CODES.SERVICE_UNAVAILABLE,
            'QMS form register is not migrated yet. Apply migration 120_qms_form_templates.sql.',
            503,
          );
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to issue the form.', 500);
      } finally {
        client.release();
      }
    },
  };
}

function mapIssue(row: IssueRow): QmsFormIssue {
  return {
    id: row.id,
    templateCode: row.template_code,
    departmentId: row.department_id,
    fileNumber: row.file_number,
    documentId: row.document_id,
    documentTitle: row.document_title,
    departmentLabel: row.department_label,
    documentType: row.document_type,
    version: row.version,
    controlStatus: row.control_status,
    responsibleName: row.responsible_name,
    downloadedByName: row.downloaded_by_name,
    downloadedAt: row.downloaded_at,
  };
}
