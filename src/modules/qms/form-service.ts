import * as XLSX from 'xlsx';
import type { PoolClient } from 'pg';
import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { assertCanAccessQmsDepartment, assertHasQmsPortalAccess, type RequestMeta } from './access';
import {
  FACILITY_DAILY_CODE,
  FACILITY_DAILY_COLUMNS,
  FACILITY_WEEKLY_COLUMNS,
  isFacilityRoster,
} from './facility-rosters';
import { renderFormPdf } from './form-pdf';
import {
  documentTitleFor,
  financialYearLabel,
  findFormTemplate,
  formatDocumentId,
  parseFormPayload,
  QMS_FORM_TEMPLATES,
  sequenceStartFor,
  type QmsFormTemplate,
} from './form-templates';
import { loadQmsPortalAccess } from './portal-access';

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

type DepartmentRow = { id: string; code: string; name: string };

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
      .select('id, code, name')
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
    const connection = db ?? await getPool(env);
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
        'QMS File ID is not available. Apply migration 127_qms_document_name_file_mapping.sql.',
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
    const row = data as
      | { full_name?: string; designations?: { name: string } | { name: string }[] | null }
      | null;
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
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);
      const departments = await departmentsByCode();
      const financialYear = financialYearLabel(new Date());
      const views: QmsFormTemplateView[] = [];
      for (const template of QMS_FORM_TEMPLATES) {
        const department = departments.get(template.departmentCode);
        if (!department) continue;
        if (!access.highAuthority && !access.departmentIds.has(department.id)) continue;
        const sequenceNo = await nextSequence(template, financialYear);
        const fileNumber = await fileNumberFor(template, department.id, financialYear);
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
                rosterColumns: (template.code === FACILITY_DAILY_CODE
                  ? FACILITY_DAILY_COLUMNS
                  : FACILITY_WEEKLY_COLUMNS
                ).map(({ key, label, kind }) => ({ key, label, kind })),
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
      if (findFormTemplate(code)?.requiresReferenceDocument) {
        const pool = await getPool(env);
        const result = await pool.query<ReferenceDocumentRow>(
          `${REFERENCE_DOCUMENTS_SELECT} order by d.document_name, d.document_code`,
          [match.departmentId],
        );
        return { ...match, referenceDocuments: result.rows.map(mapReferenceDocument) };
      }
      return match;
    },

    async listIssues(actor: RequestUser): Promise<QmsFormIssue[]> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);
      const pool = await getPool(env);
      const result = await pool.query<IssueRow>(
        `select id, template_code, department_id, file_number, document_id, document_title,
                department_label, document_type, version, control_status, responsible_name,
                downloaded_by_name, downloaded_at
           from public.qms_form_issues
          order by downloaded_at desc`,
      );
      return result.rows
        .filter((row) => access.highAuthority || access.departmentIds.has(row.department_id))
        .map(mapIssue);
    },

    async exportRegister(actor: RequestUser): Promise<Buffer> {
      const issues = await this.listIssues(actor);
      const sheet = XLSX.utils.json_to_sheet(
        issues.map((issue) => ({
          'File ID': issue.fileNumber,
          'Document ID': issue.documentId,
          'Document Title': issue.documentTitle,
          Department: issue.departmentLabel,
          'Document Type': issue.documentType,
          Version: issue.version,
          'Control Status': issue.controlStatus,
          Responsible: issue.responsibleName,
          'Downloaded By': issue.downloadedByName,
          'Downloaded At': issue.downloadedAt,
        })),
      );
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, 'IT & LIS');
      return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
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
      const access = await loadQmsPortalAccess(supabase, actor);
      const departments = await departmentsByCode();
      const department = departments.get(template.departmentCode);
      if (!department) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Form department is not configured.', 404);
      }
      assertCanAccessQmsDepartment(access, department.id);

      const referenceDocumentId = raw.referenceDocumentId;
      if (template.requiresReferenceDocument) {
        if (typeof referenceDocumentId !== 'string' || !UUID.test(referenceDocumentId)) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Select an approved reference document from this department.',
            400,
          );
        }
      } else if (referenceDocumentId !== undefined && referenceDocumentId !== null && referenceDocumentId !== '') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'This form does not use a reference document.',
          400,
        );
      }

      const person = await preparedBy(actor);
      const payload = parseFormPayload(template, raw, person);
      const financialYear = financialYearLabel(new Date());
      const pool = await getPool(env);
      const client = await pool.connect();
      try {
        await client.query('begin');
        let referenceDocument: QmsReferenceDocument | undefined;
        if (template.requiresReferenceDocument) {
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
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to allocate a document number.', 500);
        }
        const fileNumber = await fileNumberFor(template, department.id, financialYear, client);
        const documentId = formatDocumentId(template, fileNumber, sequenceNo);
        const documentTitle = documentTitleFor(template, payload);
        const pdf = renderFormPdf(template, { fileNumber, documentId, referenceDocument }, payload);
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
            JSON.stringify(referenceDocument ? { ...payload, referenceDocument } : payload),
          ],
        );
        const row = inserted.rows[0];
        if (!row) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to record the form download.', 500);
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
