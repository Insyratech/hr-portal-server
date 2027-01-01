import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { assertCanAccessQmsDepartment, assertHasQmsPortalAccess, type RequestMeta } from './access';
import { financialYearLabel } from './form-templates';
import type { QmsFormIssue } from './form-service';
import {
  findPolicyDocument,
  FORM_FILE_KEYS,
  policyDocumentId,
  PURCHASE_POLICY_CODE,
  QMS_POLICY_DOCUMENTS,
  type QmsPolicyDocument,
} from './policy-documents';
import { renderPolicyPdf } from './policy-pdf';
import { loadQmsPortalAccess } from './portal-access';

export type QmsControlledDocument = {
  id: string;
  code: string | null;
  name: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  documentType: string;
  version: string | null;
  fileNumber: string;
  documentId: string | null;
  downloadable: boolean;
  registeredDocumentId: string | null;
  registeredVersionId: string | null;
};

type DepartmentRow = { id: string; code: string; name: string };

type FileRow = {
  id: string;
  department_id: string;
  file_number: string;
  file_name: string;
  file_type: string;
  file_key: string | null;
};

type RegisteredRow = {
  qms_file_id: string;
  id: string;
  document_code: string;
  document_name: string;
  current_version_id: string | null;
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

export function createQmsPolicyService(supabase: HrDataClient, env: Env) {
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
    policy: QmsPolicyDocument,
    departmentId: string,
    financialYear: string,
  ): Promise<string> {
    const pool = await getPool(env);
    await pool.query('select public.qms_seed_department_files($1::uuid, $2::text)', [
      departmentId,
      financialYear,
    ]);
    const result = await pool.query<{ file_number: string }>(
      `select f.file_number
         from public.qms_files f
        where f.department_id = $1::uuid
          and f.financial_year = $2::text
          and f.file_key = $3::text`,
      [departmentId, financialYear, policy.fileKey],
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

  async function preparedByName(actor: RequestUser): Promise<string> {
    const { data } = await supabase
      .from('employees')
      .select('full_name')
      .eq('id', actor.employeeId)
      .maybeSingle();
    const row = data as { full_name?: string } | null;
    return row?.full_name?.trim() || actor.fullName;
  }

  return {
    async listDocuments(actor: RequestUser, departmentId: string): Promise<QmsControlledDocument[]> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);
      assertCanAccessQmsDepartment(access, departmentId);
      const departments = await departmentsByCode();
      const department = [...departments.values()].find((row) => row.id === departmentId);
      if (!department) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS department not found.', 404);
      }

      const financialYear = financialYearLabel(new Date());
      const pool = await getPool(env);
      await pool.query('select public.qms_seed_department_files($1::uuid, $2::text)', [
        departmentId,
        financialYear,
      ]);
      const files = await pool.query<FileRow>(
        `select id, department_id, file_number, file_name, file_type, file_key
           from public.qms_files
          where department_id = $1::uuid
            and financial_year = $2::text
          order by file_number`,
        [departmentId, financialYear],
      );
      const registered = await pool.query<RegisteredRow>(
        `select d.qms_file_id, d.id, d.document_code, d.document_name, d.current_version_id
           from public.qms_documents d
          where d.department_id = $1::uuid
            and d.lifecycle_status in ('REGISTERED', 'EFFECTIVE')
          order by d.updated_at desc`,
        [departmentId],
      );
      const registeredByFile = new Map<string, RegisteredRow>();
      for (const row of registered.rows) {
        if (!registeredByFile.has(row.qms_file_id)) registeredByFile.set(row.qms_file_id, row);
      }

      const policiesByKey = new Map(
        QMS_POLICY_DOCUMENTS.filter((policy) => policy.departmentCode === department.code).map(
          (policy) => [policy.fileKey, policy],
        ),
      );
      const formKeys = new Set<string>(FORM_FILE_KEYS);

      return files.rows
        .filter((file) => file.file_type !== 'FORM' && !formKeys.has(file.file_key ?? ''))
        .map((file) => {
          const policy = file.file_key ? policiesByKey.get(file.file_key) : undefined;
          const registeredDocument = registeredByFile.get(file.id);
          return {
            id: file.id,
            code: policy?.code ?? null,
            name: policy?.name ?? file.file_name,
            departmentId: department.id,
            departmentCode: department.code,
            departmentName: department.name,
            documentType: policy?.documentType ?? file.file_type,
            version: policy?.version ?? null,
            fileNumber: file.file_number,
            documentId: policy
              ? policyDocumentId(file.file_number, policy.version)
              : (registeredDocument?.document_code ?? null),
            downloadable: Boolean(policy),
            registeredDocumentId: registeredDocument?.id ?? null,
            registeredVersionId: registeredDocument?.current_version_id ?? null,
          };
        })
        .sort((left, right) => {
          if (left.downloadable !== right.downloadable) return left.downloadable ? -1 : 1;
          return left.fileNumber.localeCompare(right.fileNumber);
        });
    },

    async getDocument(actor: RequestUser, code: string): Promise<QmsControlledDocument> {
      const policy = findPolicyDocument(code);
      if (!policy) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Controlled document not found.', 404);
      }
      const departments = await departmentsByCode();
      const department = departments.get(policy.departmentCode);
      if (!department) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document department is not configured.', 404);
      }
      const documents = await this.listDocuments(actor, department.id);
      const match = documents.find((document) => document.code === code);
      if (!match) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Controlled document not found.', 404);
      }
      return match;
    },

    listCompanyPolicies(): { code: string; name: string; version: string; effectiveDate: string }[] {
      return QMS_POLICY_DOCUMENTS.map((policy) => ({
        code: policy.code,
        name: policy.name,
        version: policy.version,
        effectiveDate: policy.effectiveDate,
      }));
    },

    async renderCompanyDocument(code: string): Promise<{
      pdf: Buffer;
      fileName: string;
      documentId: string;
      fileNumber: string;
      documentTitle: string;
    }> {
      return renderPolicy(code, null);
    },

    async renderDocument(
      actor: RequestUser,
      code: string,
    ): Promise<{
      pdf: Buffer;
      fileName: string;
      documentId: string;
      fileNumber: string;
      documentTitle: string;
    }> {
      return renderPolicy(code, actor);
    },

    async previewDocument(
      actor: RequestUser,
      code: string,
    ): Promise<{
      pdf: Buffer;
      fileName: string;
      documentId: string;
      fileNumber: string;
      documentTitle: string;
    }> {
      return this.renderDocument(actor, code);
    },

    async issueDocument(
      actor: RequestUser,
      code: string,
      meta: RequestMeta,
    ): Promise<{ pdf: Buffer; fileName: string; issue: QmsFormIssue }> {
      const policy = findPolicyDocument(code);
      if (!policy) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Controlled document not found.', 404);
      }
      const access = await loadQmsPortalAccess(supabase, actor);
      const departments = await departmentsByCode();
      const department = departments.get(policy.departmentCode);
      if (!department) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document department is not configured.', 404);
      }
      assertCanAccessQmsDepartment(access, department.id);

      const rendered = await this.renderDocument(actor, code);
      const pdf = rendered.pdf;
      const fileNumber = rendered.fileNumber;
      const documentId = rendered.documentId;
      const financialYear = financialYearLabel(new Date());
      const personName = await preparedByName(actor);
      const pool = await getPool(env);
      const client = await pool.connect();
      try {
        await client.query('begin');
        const allocated = await client.query<{ issued_sequence: number }>(
          `insert into public.qms_form_counters (template_code, financial_year, next_sequence)
           values ($1, $2, 2)
           on conflict (template_code, financial_year)
           do update set next_sequence = public.qms_form_counters.next_sequence + 1,
                         updated_at = now()
           returning next_sequence - 1 as issued_sequence`,
          [policy.code, financialYear],
        );
        const sequenceNo = allocated.rows[0]?.issued_sequence;
        if (!sequenceNo) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Failed to record the document download.',
            500,
          );
        }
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
            policy.code,
            department.id,
            financialYear,
            sequenceNo,
            fileNumber,
            documentId,
            policy.name,
            policy.departmentLabel,
            policy.documentType,
            policy.version,
            actor.employeeId,
            personName,
            JSON.stringify({ kind: 'policy', code: policy.code, version: policy.version }),
          ],
        );
        const row = inserted.rows[0];
        if (!row) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            'Failed to record the document download.',
            500,
          );
        }
        await client.query('commit');
        const issue = mapIssue(row);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_policy.issue',
          entityType: 'qms_form_issue',
          entityId: issue.id,
          newValues: {
            documentId: issue.documentId,
            fileNumber: issue.fileNumber,
            templateCode: policy.code,
            version: policy.version,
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
            'QMS document register is not migrated yet. Apply migration 139_qms_policy_documents.sql.',
            503,
          );
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to issue the document.', 500);
      } finally {
        client.release();
      }
    },
  };

  async function renderPolicy(
    code: string,
    actor: RequestUser | null,
  ): Promise<{
    pdf: Buffer;
    fileName: string;
    documentId: string;
    fileNumber: string;
    documentTitle: string;
  }> {
    const policy = findPolicyDocument(code);
    if (!policy) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Controlled document not found.', 404);
    }
    const departments = await departmentsByCode();
    const department = departments.get(policy.departmentCode);
    if (!department) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document department is not configured.', 404);
    }
    if (actor) {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertCanAccessQmsDepartment(access, department.id);
    }

    const financialYear = financialYearLabel(new Date());
    const fileNumber = await fileNumberFor(policy, department.id, financialYear);
    const documentId = policyDocumentId(fileNumber, policy.version);
    let purchasePolicyDocumentId: string | undefined;
    if (policy.code === 'FINANCE_POLICY') {
      const purchase = findPolicyDocument(PURCHASE_POLICY_CODE);
      const finance = departments.get('FINANCE');
      if (!purchase || !finance) {
        throw new AppError(
          API_ERROR_CODES.NOT_FOUND,
          'Purchase Policy File ID is not configured.',
          404,
        );
      }
      const purchaseFile = await fileNumberFor(purchase, finance.id, financialYear);
      purchasePolicyDocumentId = policyDocumentId(purchaseFile, purchase.version);
    }

    const pdf = renderPolicyPdf(policy, {
      fileNumber,
      documentId,
      purchasePolicyDocumentId,
    });
    return {
      pdf,
      fileName: `${documentId.replaceAll('/', '-')}.pdf`,
      documentId,
      fileNumber,
      documentTitle: policy.name,
    };
  }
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
