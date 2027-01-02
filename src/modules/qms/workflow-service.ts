import { randomUUID } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { syncFormIssueControlStatus } from './form-register';
import {
  assertCanAccessQmsDepartment,
  assertCanSubmitToDepartment,
  assertCanUseQmsForms,
  assertHasQmsPortalAccess,
  assertIsQmsHighAuthority,
  canAccessQmsDepartment,
  type RequestMeta,
} from './access';
import { loadQmsPortalAccess } from './portal-access';
import { buildSubmissionObjectKey, type QmsStorageDriver } from './storage';
import {
  createQmsStorageService,
  QMS_MAX_UPLOAD_BYTES,
  type QmsStorageDownloadSession,
  type QmsStorageUploadSession,
} from './storage-service';
import {
  assertSubmissionTransition,
  formatRevisionLabel,
  type QmsSubmissionStatus,
} from './submission-transitions';
import type {
  QmsApproval,
  QmsApprovalDecision,
  QmsDocumentVersion,
  QmsSubmission,
  QmsSubmissionKind,
  QmsVersionStatus,
} from './types';

type DepartmentRow = {
  id: string;
  code: string;
  name: string;
  gcs_folder_prefix: string;
  storage_sa_email: string;
  is_active: boolean;
};

type SubmissionRow = {
  id: string;
  submission_kind: QmsSubmissionKind;
  status: QmsSubmissionStatus;
  department_id: string;
  document_id: string | null;
  document_type_id: string | null;
  proposed_document_code: string | null;
  proposed_document_name: string | null;
  change_reason: string;
  storage_object_id: string | null;
  submitted_by: string;
  submitted_at: string | null;
  resulting_version_id: string | null;
  created_at: string;
  updated_at: string;
  qms_departments?: { id: string; code: string; name: string } | { id: string; code: string; name: string }[] | null;
  qms_documents?:
    | { id: string; document_code: string; document_name: string }
    | { id: string; document_code: string; document_name: string }[]
    | null;
  qms_document_types?:
    | { id: string; code: string; name: string }
    | { id: string; code: string; name: string }[]
    | null;
  submitter?: { id: string; full_name: string } | { id: string; full_name: string }[] | null;
  qms_approvals?: ApprovalRow[] | null;
  file?:
    | { original_file_name: string; content_type: string }
    | { original_file_name: string; content_type: string }[]
    | null;
};

type ApprovalRow = {
  id: string;
  submission_id: string;
  decision: QmsApprovalDecision;
  comment: string;
  actor_employee_id: string;
  created_at: string;
  actor?: { id: string; full_name: string } | { id: string; full_name: string }[] | null;
};

type VersionRow = {
  id: string;
  document_id: string;
  revision_number: number;
  version_status: QmsVersionStatus;
  storage_object_id: string;
  object_key: string;
  original_file_name: string;
  content_type: string;
  size_bytes: number | string;
  change_reason: string;
  approved_by: string;
  approved_at: string;
  effective_at: string | null;
  source_submission_id: string | null;
  created_at: string;
  approver?: { id: string; full_name: string } | { id: string; full_name: string }[] | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function toNumber(value: number | string): number {
  return typeof value === 'number' ? value : Number(value);
}

const SUBMISSION_SELECT = `
  *,
  qms_departments(id, code, name),
  qms_documents(id, document_code, document_name),
  qms_document_types(id, code, name),
  submitter:employees!qms_submissions_submitted_by_fkey(id, full_name),
  file:qms_storage_objects!storage_object_id(original_file_name, content_type),
  qms_approvals(
    id, submission_id, decision, comment, actor_employee_id, created_at,
    actor:employees!qms_approvals_actor_employee_id_fkey(id, full_name)
  )
`;

const VERSION_SELECT = `
  *,
  approver:employees!qms_document_versions_approved_by_fkey(id, full_name)
`;

function mapApproval(row: ApprovalRow): QmsApproval {
  const actor = one(row.actor);
  return {
    id: row.id,
    submissionId: row.submission_id,
    decision: row.decision,
    comment: row.comment,
    actorEmployeeId: row.actor_employee_id,
    actorEmployeeName: actor?.full_name ?? '',
    createdAt: row.created_at,
  };
}

function mapSubmission(row: SubmissionRow): QmsSubmission {
  const department = one(row.qms_departments);
  const document = one(row.qms_documents);
  const documentType = one(row.qms_document_types);
  const submitter = one(row.submitter);
  const file = one(row.file);
  const approvals = [...(row.qms_approvals ?? [])]
    .map(mapApproval)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    id: row.id,
    submissionKind: row.submission_kind,
    status: row.status,
    departmentId: row.department_id,
    departmentCode: department?.code ?? '',
    departmentName: department?.name ?? '',
    documentId: row.document_id,
    documentCode: document?.document_code ?? row.proposed_document_code,
    documentName: document?.document_name ?? row.proposed_document_name,
    documentTypeId: row.document_type_id,
    documentTypeCode: documentType?.code ?? null,
    documentTypeName: documentType?.name ?? null,
    proposedDocumentCode: row.proposed_document_code,
    proposedDocumentName: row.proposed_document_name,
    changeReason: row.change_reason,
    storageObjectId: row.storage_object_id,
    hasUploadedFile: Boolean(row.storage_object_id),
    originalFileName: file?.original_file_name ?? null,
    contentType: file?.content_type ?? null,
    submittedBy: row.submitted_by,
    submittedByName: submitter?.full_name ?? '',
    submittedAt: row.submitted_at,
    resultingVersionId: row.resulting_version_id,
    approvals,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVersion(row: VersionRow): QmsDocumentVersion {
  const approver = one(row.approver);
  return {
    id: row.id,
    documentId: row.document_id,
    revisionNumber: row.revision_number,
    revisionLabel: formatRevisionLabel(row.revision_number),
    versionStatus: row.version_status,
    storageObjectId: row.storage_object_id,
    objectKey: row.object_key,
    originalFileName: row.original_file_name,
    contentType: row.content_type,
    sizeBytes: toNumber(row.size_bytes),
    changeReason: row.change_reason,
    approvedBy: row.approved_by,
    approvedByName: approver?.full_name ?? '',
    approvedAt: row.approved_at,
    effectiveAt: row.effective_at,
    sourceSubmissionId: row.source_submission_id,
    createdAt: row.created_at,
  };
}

function transitionError(cause: unknown): never {
  if (cause instanceof Error && cause.message === 'INVALID_STATUS_TRANSITION') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Invalid submission status transition.', 400);
  }
  if (cause instanceof Error && cause.message === 'INVALID_STATUS') {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Invalid submission status.', 400);
  }
  throw cause;
}

export function createQmsWorkflowService(
  supabase: HrDataClient,
  driver: QmsStorageDriver,
) {
  const storage = createQmsStorageService(supabase, driver);

  async function loadSubmission(id: string): Promise<SubmissionRow> {
    const { data, error } = await supabase
      .from('qms_submissions')
      .select(SUBMISSION_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load submission.', 500);
    }
    if (!data) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Submission not found.', 404);
    }
    return data as SubmissionRow;
  }

  async function insertApproval(input: {
    submissionId: string;
    decision: QmsApprovalDecision;
    comment: string;
    actorId: string;
  }): Promise<void> {
    const { error } = await supabase.from('qms_approvals').insert({
      submission_id: input.submissionId,
      decision: input.decision,
      comment: input.comment.trim(),
      actor_employee_id: input.actorId,
    });
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to record approval decision.', 500);
    }
  }

  async function nextRevisionNumber(documentId: string): Promise<number> {
    const { data, error } = await supabase
      .from('qms_document_versions')
      .select('revision_number')
      .eq('document_id', documentId)
      .order('revision_number', { ascending: false })
      .limit(1);
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to allocate revision number.', 500);
    }
    const latest = data?.[0]?.revision_number;
    return latest === undefined || latest === null ? 0 : Number(latest) + 1;
  }

  return {
    async createDocument(
      actor: RequestUser,
      input: {
        documentCode: string;
        documentName: string;
        departmentId: string;
        documentTypeId: string;
        confidentialityLevel?: string;
        ownerEmployeeId?: string | null;
      },
      meta: RequestMeta,
    ) {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertIsQmsHighAuthority(access);
      assertCanAccessQmsDepartment(access, input.departmentId);

      const code = input.documentCode.trim().toUpperCase();
      const name = input.documentName.trim();
      if (!code || !name) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Document code and name are required.', 400);
      }

      const { data, error } = await supabase
        .from('qms_documents')
        .insert({
          document_code: code,
          document_name: name,
          department_id: input.departmentId,
          document_type_id: input.documentTypeId,
          owner_employee_id: input.ownerEmployeeId ?? actor.employeeId,
          confidentiality_level: input.confidentialityLevel ?? 'INTERNAL',
          lifecycle_status: 'REGISTERED',
        })
        .select('id, document_code')
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Document code already exists.', 400);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to create document.', 500);
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_document.create',
        entityType: 'qms_document',
        entityId: data.id,
        newValues: { documentCode: data.document_code, departmentId: input.departmentId },
        ...meta,
      });
      return { id: data.id as string, documentCode: data.document_code as string };
    },

    async archiveDocument(
      actor: RequestUser,
      documentId: string,
      input: { mode?: 'OBSOLETE' | 'ARCHIVED' },
      meta: RequestMeta,
    ) {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertIsQmsHighAuthority(access);

      const { data: doc, error } = await supabase
        .from('qms_documents')
        .select('id, department_id, lifecycle_status, current_version_id')
        .eq('id', documentId)
        .maybeSingle();
      if (error || !doc) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document not found.', 404);
      }
      assertCanAccessQmsDepartment(access, doc.department_id);

      const nextStatus = input.mode === 'OBSOLETE' ? 'OBSOLETE' : 'ARCHIVED';
      const { error: updateError } = await supabase
        .from('qms_documents')
        .update({ lifecycle_status: nextStatus })
        .eq('id', documentId);
      if (updateError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to archive document.', 500);
      }

      if (doc.current_version_id) {
        await supabase
          .from('qms_document_versions')
          .update({ version_status: nextStatus })
          .eq('id', doc.current_version_id)
          .eq('version_status', 'EFFECTIVE');
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_document.archive',
        entityType: 'qms_document',
        entityId: documentId,
        newValues: { lifecycleStatus: nextStatus },
        ...meta,
      });
      return { id: documentId, lifecycleStatus: nextStatus };
    },

    async createSubmission(
      actor: RequestUser,
      input: {
        submissionKind: QmsSubmissionKind;
        departmentId: string;
        documentId?: string;
        documentTypeId?: string;
        proposedDocumentCode?: string;
        proposedDocumentName?: string;
        changeReason?: string;
      },
      meta: RequestMeta,
    ): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      if (!canAccessQmsDepartment(access, input.departmentId)) {
        assertCanUseQmsForms(actor);
        const code = (input.proposedDocumentCode ?? '').trim();
        const issue = code
          ? await supabase
              .from('qms_form_issues')
              .select('id')
              .eq('department_id', input.departmentId)
              .eq('document_id', code)
              .maybeSingle()
          : { data: null, error: null };
        if (issue.error || !issue.data) {
          throw new AppError(
            API_ERROR_CODES.FORBIDDEN,
            'You cannot access documents for this department.',
            403,
          );
        }
      }

      if (input.submissionKind === 'NEW_DOCUMENT') {
        const code = (input.proposedDocumentCode ?? '').trim().toUpperCase();
        const name = (input.proposedDocumentName ?? '').trim();
        if (!input.documentTypeId || !code || !name) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'New document submissions require type, code, and name.',
            400,
          );
        }
        const { data: existing } = await supabase
          .from('qms_documents')
          .select('id')
          .eq('document_code', code)
          .maybeSingle();
        if (existing) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Document code already exists.', 400);
        }

        const { data: openSameCode } = await supabase
          .from('qms_submissions')
          .select('id')
          .eq('submission_kind', 'NEW_DOCUMENT')
          .eq('proposed_document_code', code)
          .in('status', ['UPLOADED', 'SUBMITTED', 'UNDER_REVIEW'])
          .limit(1)
          .maybeSingle();
        if (openSameCode) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'An open submission already uses this document code.',
            400,
          );
        }

        const { data, error } = await supabase
          .from('qms_submissions')
          .insert({
            submission_kind: 'NEW_DOCUMENT',
            status: 'UPLOADED',
            department_id: input.departmentId,
            document_type_id: input.documentTypeId,
            proposed_document_code: code,
            proposed_document_name: name,
            change_reason: '',
            submitted_by: actor.employeeId,
          })
          .select(SUBMISSION_SELECT)
          .single();
        if (error || !data) {
          throw new AppError(
            API_ERROR_CODES.INTERNAL_ERROR,
            error?.message ?? 'Failed to create submission.',
            500,
          );
        }
        const mapped = mapSubmission(data as SubmissionRow);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_submission.create',
          entityType: 'qms_submission',
          entityId: mapped.id,
          newValues: { kind: 'NEW_DOCUMENT', code: mapped.proposedDocumentCode ?? code },
          ...meta,
        });
        return mapped;
      }

      if (!input.documentId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Revision submissions require a document.', 400);
      }
      const reason = (input.changeReason ?? '').trim();
      if (!reason) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Change reason is required for revisions.', 400);
      }

      const { data: document, error: docError } = await supabase
        .from('qms_documents')
        .select('id, department_id, lifecycle_status')
        .eq('id', input.documentId)
        .maybeSingle();
      if (docError || !document) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document not found.', 404);
      }
      if (document.department_id !== input.departmentId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Department does not match document.', 400);
      }
      if (document.lifecycle_status === 'ARCHIVED' || document.lifecycle_status === 'OBSOLETE') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Cannot revise an archived document.', 400);
      }
      assertCanSubmitToDepartment(access, document.department_id);

      const { data, error } = await supabase
        .from('qms_submissions')
        .insert({
          submission_kind: 'REVISION',
          status: 'UPLOADED',
          department_id: document.department_id,
          document_id: document.id,
          change_reason: reason,
          submitted_by: actor.employeeId,
        })
        .select(SUBMISSION_SELECT)
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'This document already has an open submission.',
            400,
          );
        }
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error?.message ?? 'Failed to create submission.',
          500,
        );
      }
      const mapped = mapSubmission(data as SubmissionRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_submission.create',
        entityType: 'qms_submission',
        entityId: mapped.id,
        newValues: { kind: 'REVISION', documentId: document.id },
        ...meta,
      });
      return mapped;
    },

    async listSubmissions(
      actor: RequestUser,
      filters: { departmentId?: string; status?: QmsSubmissionStatus; documentId?: string },
    ): Promise<QmsSubmission[]> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);

      let query = supabase
        .from('qms_submissions')
        .select(SUBMISSION_SELECT)
        .order('created_at', { ascending: false });

      if (filters.departmentId) {
        assertCanAccessQmsDepartment(access, filters.departmentId);
        query = query.eq('department_id', filters.departmentId);
      } else if (!access.highAuthority) {
        const ids = [...access.departmentIds];
        if (ids.length === 0) return [];
        query = query.in('department_id', ids);
      }
      if (filters.status) query = query.eq('status', filters.status);
      if (filters.documentId) query = query.eq('document_id', filters.documentId);

      const { data, error } = await query;
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list submissions.', 500);
      }
      return ((data ?? []) as SubmissionRow[]).map(mapSubmission);
    },

    async getSubmission(actor: RequestUser, id: string): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      const row = await loadSubmission(id);
      if (!canAccessQmsDepartment(access, row.department_id)) {
        assertCanUseQmsForms(actor);
        if (row.submitted_by !== actor.employeeId) {
          throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot access this submission.', 403);
        }
      }
      return mapSubmission(row);
    },

    async createSubmissionUploadUrl(
      actor: RequestUser,
      submissionId: string,
      input: { fileName: string; contentType: string; sizeBytes: number; publicApiBase: string },
      meta: RequestMeta,
    ): Promise<QmsStorageUploadSession & { submissionId: string }> {
      const access = await loadQmsPortalAccess(supabase, actor);
      const row = await loadSubmission(submissionId);
      if (!canAccessQmsDepartment(access, row.department_id)) assertCanUseQmsForms(actor);

      if (row.status !== 'UPLOADED') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Upload is only allowed before submit.', 400);
      }
      if (row.submitted_by !== actor.employeeId && !access.highAuthority) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Only the submitter can upload this file.', 403);
      }
      if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'File size is required.', 400);
      }
      if (input.sizeBytes > QMS_MAX_UPLOAD_BYTES) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'File exceeds the 25 MB QMS upload limit.', 400);
      }

      const contentType = (input.contentType || 'application/octet-stream').trim().toLowerCase();
      const { data: department, error: deptError } = await supabase
        .from('qms_departments')
        .select('id, gcs_folder_prefix, storage_sa_email, is_active')
        .eq('id', row.department_id)
        .maybeSingle();
      if (deptError || !department || !(department as DepartmentRow).is_active) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Department is invalid.', 400);
      }

      const dept = department as DepartmentRow;
      const linkedDocument = one(row.qms_documents);
      const linkedType = one(row.qms_document_types);
      let documentTypeCode = linkedType?.code ?? '';
      if (!documentTypeCode && row.document_id) {
        const { data: docWithType } = await supabase
          .from('qms_documents')
          .select('document_type_id, qms_document_types(code)')
          .eq('id', row.document_id)
          .maybeSingle();
        const embeddedType = docWithType?.qms_document_types as
          | { code: string }
          | { code: string }[]
          | null
          | undefined;
        documentTypeCode = one(embeddedType)?.code ?? '';
      }
      if (!documentTypeCode) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Document type is required to store the file under the correct folder.',
          400,
        );
      }
      const documentCode =
        linkedDocument?.document_code ?? row.proposed_document_code ?? 'NEW';
      const documentName =
        linkedDocument?.document_name ?? row.proposed_document_name ?? 'untitled';
      const objectId = randomUUID();
      const objectKey = buildSubmissionObjectKey({
        gcsFolderPrefix: dept.gcs_folder_prefix,
        documentTypeCode,
        documentCode,
        documentName,
        submissionId,
        originalFileName: input.fileName,
        objectId,
      });

      const { error: insertError } = await supabase.from('qms_storage_objects').insert({
        id: objectId,
        department_id: row.department_id,
        object_key: objectKey,
        original_file_name: input.fileName.trim().slice(0, 255),
        content_type: contentType,
        expected_size_bytes: input.sizeBytes,
        status: 'PENDING_UPLOAD',
        storage_sa_email: dept.storage_sa_email,
        uploaded_by: actor.employeeId,
      });
      if (insertError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          insertError.message ?? 'Failed to create storage object.',
          500,
        );
      }

      const signed = await driver.createUploadUrl({
        objectKey,
        contentType,
        contentLength: input.sizeBytes,
        storageSaEmail: dept.storage_sa_email,
        publicApiBase: input.publicApiBase,
      });

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_submission.upload_url',
        entityType: 'qms_submission',
        entityId: submissionId,
        newValues: { objectId, objectKey, driver: driver.name },
        ...meta,
      });

      return {
        objectId,
        objectKey: signed.objectKey,
        uploadUrl: signed.uploadUrl,
        requiredHeaders: signed.requiredHeaders,
        expiresAt: signed.expiresAt,
        contentType,
        expectedSizeBytes: input.sizeBytes,
        submissionId,
      };
    },

    async completeSubmissionUpload(
      actor: RequestUser,
      submissionId: string,
      objectId: string,
      meta: RequestMeta,
    ): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      const row = await loadSubmission(submissionId);
      if (!canAccessQmsDepartment(access, row.department_id)) assertCanUseQmsForms(actor);
      if (row.status !== 'UPLOADED') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Cannot attach upload in this status.', 400);
      }

      await storage.completeUpload(actor, objectId, {}, meta);

      const { data, error } = await supabase
        .from('qms_submissions')
        .update({ storage_object_id: objectId })
        .eq('id', submissionId)
        .select(SUBMISSION_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to attach upload to submission.', 500);
      }
      return mapSubmission(data as SubmissionRow);
    },

    async submitSubmission(
      actor: RequestUser,
      submissionId: string,
      meta: RequestMeta,
    ): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      const row = await loadSubmission(submissionId);
      if (!canAccessQmsDepartment(access, row.department_id)) assertCanUseQmsForms(actor);
      if (row.submitted_by !== actor.employeeId && !access.highAuthority) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Only the submitter can submit this for review.', 403);
      }
      if (!row.storage_object_id) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Upload a file before submitting.', 400);
      }

      try {
        assertSubmissionTransition(row.status, 'UNDER_REVIEW');
      } catch (cause) {
        transitionError(cause);
      }

      const { data, error } = await supabase
        .from('qms_submissions')
        .update({
          status: 'UNDER_REVIEW',
          submitted_at: new Date().toISOString(),
        })
        .eq('id', submissionId)
        .select(SUBMISSION_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to submit.', 500);
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_submission.submit',
        entityType: 'qms_submission',
        entityId: submissionId,
        newValues: { status: 'UNDER_REVIEW' },
        ...meta,
      });
      await syncFormIssueControlStatus(supabase, row.proposed_document_code, 'Under Review');
      return mapSubmission(data as SubmissionRow);
    },

    async createSubmissionDownloadUrl(
      actor: RequestUser,
      submissionId: string,
      publicApiBase: string,
      meta: RequestMeta,
    ): Promise<QmsStorageDownloadSession> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);
      const row = await loadSubmission(submissionId);
      assertCanAccessQmsDepartment(access, row.department_id);
      if (!row.storage_object_id) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'No file uploaded for this submission.', 400);
      }
      return storage.createDownloadSession(actor, row.storage_object_id, publicApiBase, meta);
    },

    async rejectSubmission(
      actor: RequestUser,
      submissionId: string,
      comment: string,
      meta: RequestMeta,
    ): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertIsQmsHighAuthority(access);
      const row = await loadSubmission(submissionId);
      assertCanAccessQmsDepartment(access, row.department_id);
      if (!comment.trim()) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Comment is required.', 400);
      }
      try {
        assertSubmissionTransition(row.status, 'REJECTED');
      } catch (cause) {
        transitionError(cause);
      }

      await insertApproval({
        submissionId,
        decision: 'REJECT',
        comment,
        actorId: actor.employeeId,
      });

      const { data, error } = await supabase
        .from('qms_submissions')
        .update({ status: 'REJECTED' })
        .eq('id', submissionId)
        .select(SUBMISSION_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to reject submission.', 500);
      }
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_submission.reject',
        entityType: 'qms_submission',
        entityId: submissionId,
        newValues: { status: 'REJECTED' },
        ...meta,
      });
      await syncFormIssueControlStatus(supabase, row.proposed_document_code, 'Rejected');
      return mapSubmission(data as SubmissionRow);
    },

    async approveSubmission(
      actor: RequestUser,
      submissionId: string,
      comment: string,
      meta: RequestMeta,
    ): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertIsQmsHighAuthority(access);
      const row = await loadSubmission(submissionId);
      assertCanAccessQmsDepartment(access, row.department_id);
      if (row.status === 'APPROVED') {
        return this.publishSubmission(actor, submissionId, meta);
      }
      if (!row.storage_object_id) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Submission has no uploaded file.', 400);
      }
      try {
        assertSubmissionTransition(row.status, 'APPROVED');
      } catch (cause) {
        transitionError(cause);
      }

      const { data: storageObj, error: storageError } = await supabase
        .from('qms_storage_objects')
        .select('*')
        .eq('id', row.storage_object_id)
        .maybeSingle();
      if (storageError || !storageObj || storageObj.status !== 'UPLOADED') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded file is not ready.', 400);
      }

      let documentId = row.document_id;
      if (row.submission_kind === 'NEW_DOCUMENT') {
        const { data: createdDoc, error: createError } = await supabase
          .from('qms_documents')
          .insert({
            document_code: row.proposed_document_code,
            document_name: row.proposed_document_name,
            department_id: row.department_id,
            document_type_id: row.document_type_id,
            owner_employee_id: row.submitted_by,
            lifecycle_status: 'REGISTERED',
          })
          .select('id')
          .single();
        if (createError || !createdDoc) {
          if (createError?.code === '23505') {
            throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Document code already exists.', 400);
          }
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to register document.', 500);
        }
        documentId = createdDoc.id as string;
      }

      if (!documentId) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Document id missing for approval.', 500);
      }

      const revisionNumber = await nextRevisionNumber(documentId);
      const { data: priorEffective } = await supabase
        .from('qms_document_versions')
        .select('id')
        .eq('document_id', documentId)
        .eq('version_status', 'EFFECTIVE')
        .maybeSingle();

      const { data: version, error: versionError } = await supabase
        .from('qms_document_versions')
        .insert({
          document_id: documentId,
          revision_number: revisionNumber,
          version_status: 'APPROVED',
          storage_object_id: row.storage_object_id,
          object_key: storageObj.object_key,
          generation: storageObj.generation,
          sha256: storageObj.sha256,
          original_file_name: storageObj.original_file_name,
          content_type: storageObj.content_type,
          size_bytes: storageObj.size_bytes,
          change_reason: row.change_reason,
          supersedes_version_id: priorEffective?.id ?? null,
          source_submission_id: submissionId,
          approved_by: actor.employeeId,
          approved_at: new Date().toISOString(),
        })
        .select('id')
        .single();
      if (versionError || !version) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          versionError?.message ?? 'Failed to create version.',
          500,
        );
      }

      await insertApproval({
        submissionId,
        decision: 'APPROVE',
        comment: comment || 'Approved',
        actorId: actor.employeeId,
      });

      const { data, error } = await supabase
        .from('qms_submissions')
        .update({
          status: 'APPROVED',
          document_id: documentId,
          resulting_version_id: version.id,
        })
        .eq('id', submissionId)
        .select(SUBMISSION_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to approve submission.', 500);
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_submission.approve',
        entityType: 'qms_submission',
        entityId: submissionId,
        newValues: {
          versionId: version.id,
          revisionNumber,
          documentId,
        },
        ...meta,
      });
      const published = await this.publishSubmission(actor, submissionId, meta);
      await syncFormIssueControlStatus(supabase, row.proposed_document_code, 'Effective');
      return published;
    },

    async publishSubmission(
      actor: RequestUser,
      submissionId: string,
      meta: RequestMeta,
    ): Promise<QmsSubmission> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertIsQmsHighAuthority(access);
      const row = await loadSubmission(submissionId);
      assertCanAccessQmsDepartment(access, row.department_id);

      if (row.status !== 'APPROVED' || !row.resulting_version_id || !row.document_id) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Only an approved submission with a version can be published.',
          400,
        );
      }

      const versionId = row.resulting_version_id;
      const documentId = row.document_id;

      const { data: targetVersion } = await supabase
        .from('qms_document_versions')
        .select('id, version_status')
        .eq('id', versionId)
        .maybeSingle();
      if (targetVersion?.version_status === 'EFFECTIVE') {
        return mapSubmission(row);
      }

      const { data: currentEffective } = await supabase
        .from('qms_document_versions')
        .select('id')
        .eq('document_id', documentId)
        .eq('version_status', 'EFFECTIVE')
        .maybeSingle();

      if (currentEffective?.id && currentEffective.id !== versionId) {
        const { error: supersedeError } = await supabase
          .from('qms_document_versions')
          .update({ version_status: 'SUPERSEDED' })
          .eq('id', currentEffective.id)
          .eq('version_status', 'EFFECTIVE');
        if (supersedeError) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to supersede prior revision.', 500);
        }
      }

      const now = new Date().toISOString();
      const { error: versionError } = await supabase
        .from('qms_document_versions')
        .update({ version_status: 'EFFECTIVE', effective_at: now })
        .eq('id', versionId);
      if (versionError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to publish revision.', 500);
      }

      const { error: docError } = await supabase
        .from('qms_documents')
        .update({
          lifecycle_status: 'EFFECTIVE',
          current_version_id: versionId,
        })
        .eq('id', documentId);
      if (docError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update document pointer.', 500);
      }

      await insertApproval({
        submissionId,
        decision: 'PUBLISH',
        comment: 'Published',
        actorId: actor.employeeId,
      });

      const refreshed = await loadSubmission(submissionId);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_submission.publish',
        entityType: 'qms_submission',
        entityId: submissionId,
        newValues: {
          versionId,
          documentId,
          previousVersionId: currentEffective?.id ?? null,
        },
        ...meta,
      });
      return mapSubmission(refreshed);
    },

    async listVersions(actor: RequestUser, documentId: string): Promise<QmsDocumentVersion[]> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);

      const { data: doc, error: docError } = await supabase
        .from('qms_documents')
        .select('id, department_id')
        .eq('id', documentId)
        .maybeSingle();
      if (docError || !doc) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document not found.', 404);
      }
      assertCanAccessQmsDepartment(access, doc.department_id);

      const { data, error } = await supabase
        .from('qms_document_versions')
        .select(VERSION_SELECT)
        .eq('document_id', documentId)
        .order('revision_number', { ascending: false });
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list versions.', 500);
      }
      return ((data ?? []) as VersionRow[]).map(mapVersion);
    },

    async createVersionDownloadUrl(
      actor: RequestUser,
      versionId: string,
      publicApiBase: string,
      meta: RequestMeta,
    ) {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);

      const { data: version, error } = await supabase
        .from('qms_document_versions')
        .select('id, document_id, storage_object_id')
        .eq('id', versionId)
        .maybeSingle();
      if (error || !version) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Version not found.', 404);
      }
      // Do not embed qms_documents here: versions↔documents has two FKs
      // (document_id and documents.current_version_id), so PostgREST embed is ambiguous.
      const { data: document, error: docError } = await supabase
        .from('qms_documents')
        .select('id, department_id')
        .eq('id', version.document_id as string)
        .maybeSingle();
      if (docError || !document?.department_id) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Version department missing.', 500);
      }
      assertCanAccessQmsDepartment(access, document.department_id as string);

      return storage.createDownloadSession(
        actor,
        version.storage_object_id as string,
        publicApiBase,
        meta,
      );
    },
  };
}
