import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import {
  assertCanAccessQmsDepartment,
  assertCanSubmitToDepartment,
  type RequestMeta,
} from './access';
import { loadQmsPortalAccess } from './portal-access';
import type { QmsStorageDriver } from './storage';
import { createQmsStorageService, QMS_MAX_UPLOAD_BYTES } from './storage-service';
import { createQmsWorkflowService } from './workflow-service';

const FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

type CompletedAuditRow = {
  id: string;
  department_id: string;
  department_name: string;
  form_issue_id: string | null;
  submission_id: string | null;
  storage_object_id: string;
  title: string;
  file_number: string | null;
  document_code: string | null;
  original_file_name: string;
  content_type: string;
  size_bytes: string | number | null;
  uploaded_by: string | null;
  uploaded_by_name: string;
  uploaded_at: string;
  is_complete: boolean;
  status: string;
};

type IssuedAudit = {
  id: string;
  document_id: string;
  document_title: string;
  file_number: string;
  document_type: string;
};

const SELECT_AUDITS = `
  select a.id, a.department_id, d.name as department_name, a.form_issue_id,
         a.submission_id, a.storage_object_id, a.title, a.file_number, a.document_code,
         o.original_file_name, o.content_type, coalesce(o.size_bytes, o.expected_size_bytes) as size_bytes,
         a.uploaded_by, a.uploaded_by_name, a.uploaded_at, a.is_complete,
         case
           when s.status is not null then
             case s.status
               when 'APPROVED' then 'Effective'
               when 'REJECTED' then 'Rejected'
               when 'UNDER_REVIEW' then 'Under Review'
               when 'SUBMITTED' then 'Under Review'
               else 'Uploaded'
             end
           when i.id is not null and i.control_status <> 'Issued' then i.control_status
           else 'Uploaded'
         end as status
    from public.qms_completed_audits a
    join public.qms_departments d on d.id = a.department_id
    join public.qms_storage_objects o on o.id = a.storage_object_id
    left join public.qms_submissions s on s.id = a.submission_id
    left join public.qms_form_issues i on i.id = a.form_issue_id`;

function mapAudit(row: CompletedAuditRow) {
  return {
    id: row.id,
    departmentId: row.department_id,
    departmentName: row.department_name,
    formIssueId: row.form_issue_id,
    submissionId: row.submission_id,
    title: row.title,
    fileNumber: row.file_number,
    documentId: row.document_code,
    originalFileName: row.original_file_name,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes ?? 0),
    uploadedByName: row.uploaded_by_name,
    uploadedAt: row.uploaded_at,
    status: row.status,
  };
}

function invalid(message: string): never {
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, message, 400);
}

async function withMigrationErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if ((error as { code?: string })?.code === '42P01') {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'Completed audits are not migrated yet. Apply migration 122_qms_completed_audits.sql.',
        503,
      );
    }
    throw error;
  }
}

export function createQmsCompletedAuditService(
  supabase: HrDataClient,
  env: Env,
  driver: QmsStorageDriver,
) {
  const storage = createQmsStorageService(supabase, driver);
  const workflow = createQmsWorkflowService(supabase, driver);

  async function loadAudit(id: string): Promise<CompletedAuditRow> {
    const pool = await getPool(env);
    const result = await pool.query<CompletedAuditRow>(`${SELECT_AUDITS} where a.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Completed audit upload not found.', 404);
    }
    return row;
  }

  return {
    list(actor: RequestUser, departmentId: string, all: boolean) {
      return withMigrationErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertCanAccessQmsDepartment(access, departmentId);
        const pool = await getPool(env);
        const [items, count] = await Promise.all([
          pool.query<CompletedAuditRow>(
            `${SELECT_AUDITS}
              where a.department_id = $1 and a.is_complete
              order by a.uploaded_at desc, a.id desc
              limit $2`,
            [departmentId, all ? null : 5],
          ),
          pool.query<{ total: number }>(
            `select count(*)::integer as total
               from public.qms_completed_audits
              where department_id = $1 and is_complete`,
            [departmentId],
          ),
        ]);
        return { items: items.rows.map(mapAudit), total: count.rows[0]?.total ?? 0 };
      });
    },

    createUpload(
      actor: RequestUser,
      input: {
        departmentId: string;
        formIssueId?: string;
        title?: string;
        fileName: string;
        contentType: string;
        sizeBytes: number;
        publicApiBase: string;
      },
      meta: RequestMeta,
    ) {
      return withMigrationErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertCanSubmitToDepartment(access, input.departmentId);
        const fileName = input.fileName.trim();
        const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
        const contentType = input.contentType.trim().toLowerCase();
        if (!fileName || !FILE_TYPES[extension] || FILE_TYPES[extension] !== contentType) {
          invalid('Upload a PDF, PNG, or JPEG photo.');
        }
        if (
          !Number.isInteger(input.sizeBytes) ||
          input.sizeBytes <= 0 ||
          input.sizeBytes > QMS_MAX_UPLOAD_BYTES
        ) {
          invalid('Choose a file larger than 0 bytes and no larger than 25 MB.');
        }

        const pool = await getPool(env);
        await pool.query('select 1 from public.qms_completed_audits limit 1');

        let title = input.title?.trim() ?? '';
        let issue: IssuedAudit | null = null;
        let submissionId: string | null = null;

        if (input.formIssueId) {
          const result = await pool.query<IssuedAudit>(
            `select id, document_id, document_title, file_number, document_type
               from public.qms_form_issues
              where id = $1 and department_id = $2`,
            [input.formIssueId, input.departmentId],
          );
          issue = result.rows[0] ?? null;
          if (!issue) {
            throw new AppError(
              API_ERROR_CODES.NOT_FOUND,
              'Downloaded form not found in this department.',
              404,
            );
          }
          title = issue.document_title;

          const submissions = await pool.query<{
            id: string;
            status: string;
            submitted_by: string;
            department_id: string;
          }>(
            `select s.id, s.status, s.submitted_by, s.department_id
               from public.qms_submissions s
               left join public.qms_documents d on d.id = s.document_id
              where upper(case when s.submission_kind = 'REVISION'
                               then d.document_code else s.proposed_document_code end) = upper($1)
                and s.status in ('UPLOADED', 'SUBMITTED', 'UNDER_REVIEW')
              order by s.created_at desc`,
            [issue.document_id],
          );
          const open = submissions.rows[0];
          const documents = await pool.query<{ id: string }>(
            'select id from public.qms_documents where upper(document_code) = upper($1)',
            [issue.document_id],
          );

          if (open?.status === 'UPLOADED') {
            if (
              open.submitted_by !== actor.employeeId ||
              open.department_id !== input.departmentId
            ) {
              throw new AppError(
                API_ERROR_CODES.CONFLICT,
                'Another user has an unfinished upload for this document.',
                409,
              );
            }
            submissionId = open.id;
          } else if (!open && documents.rows.length === 0) {
            const types = await pool.query<{ id: string }>(
              'select id from public.qms_document_types where upper(code) = upper($1) and is_active',
              [issue.document_type],
            );
            const documentTypeId = types.rows[0]?.id;
            if (!documentTypeId) invalid('The document type for this form is not configured.');
            const submission = await workflow.createSubmission(
              actor,
              {
                submissionKind: 'NEW_DOCUMENT',
                departmentId: input.departmentId,
                documentTypeId,
                proposedDocumentCode: issue.document_id,
                proposedDocumentName: issue.document_title,
              },
              meta,
            );
            submissionId = submission.id;
          }
          // Additional copies of an already submitted document remain linked to the same issue.
        } else if (!title) {
          invalid('Audit title is required.');
        }
        if (title.length > 255) invalid('Audit title must be 255 characters or fewer.');

        const file = {
          fileName,
          contentType,
          sizeBytes: input.sizeBytes,
          publicApiBase: input.publicApiBase,
        };
        const session = submissionId
          ? await workflow.createSubmissionUploadUrl(actor, submissionId, file, meta)
          : await storage.createUploadSession(
              actor,
              { ...file, departmentId: input.departmentId },
              meta,
            );

        const employee = await pool.query<{ full_name: string }>(
          'select full_name from public.employees where id = $1',
          [actor.employeeId],
        );
        const uploaderName = employee.rows[0]?.full_name.trim() || actor.fullName;

        const client = await pool.connect();
        let id: string;
        try {
          await client.query('begin');
          if (submissionId) {
            await client.query(
              'delete from public.qms_completed_audits where submission_id = $1 and not is_complete',
              [submissionId],
            );
          }
          const inserted = await client.query<{ id: string }>(
            `insert into public.qms_completed_audits
               (department_id, form_issue_id, submission_id, storage_object_id,
                title, file_number, document_code, uploaded_by, uploaded_by_name)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             returning id`,
            [
              input.departmentId,
              issue?.id ?? null,
              submissionId,
              session.objectId,
              title,
              issue?.file_number ?? null,
              issue?.document_id ?? null,
              actor.employeeId,
              uploaderName,
            ],
          );
          const insertedId = inserted.rows[0]?.id;
          if (!insertedId) {
            throw new AppError(
              API_ERROR_CODES.INTERNAL_ERROR,
              'Failed to record the audit upload.',
              500,
            );
          }
          id = insertedId;
          await client.query('commit');
        } catch (error) {
          await client.query('rollback');
          throw error;
        } finally {
          client.release();
        }

        return {
          id,
          uploadUrl: session.uploadUrl,
          requiredHeaders: session.requiredHeaders,
        };
      });
    },

    complete(actor: RequestUser, id: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        const row = await loadAudit(id);
        assertCanSubmitToDepartment(access, row.department_id);
        if (row.uploaded_by !== actor.employeeId) {
          throw new AppError(
            API_ERROR_CODES.FORBIDDEN,
            'Only the uploader can complete this upload.',
            403,
          );
        }
        if (row.is_complete) return mapAudit(row);

        const pool = await getPool(env);
        if (row.submission_id) {
          const submission = await workflow.getSubmission(actor, row.submission_id);
          if (submission.status === 'UPLOADED') {
            await workflow.completeSubmissionUpload(
              actor,
              row.submission_id,
              row.storage_object_id,
              meta,
            );
            await workflow.submitSubmission(actor, row.submission_id, meta);
          } else if (submission.storageObjectId !== row.storage_object_id) {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'This document was submitted with a different file. Upload the file again.',
              409,
            );
          }
        } else {
          await storage.completeUpload(actor, row.storage_object_id, {}, meta);
        }

        await pool.query(
          `update public.qms_completed_audits
              set is_complete = true, uploaded_at = now()
            where id = $1 and not is_complete`,
          [id],
        );
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_completed_audit.upload',
          entityType: 'qms_completed_audit',
          entityId: id,
          newValues: {
            departmentId: row.department_id,
            documentId: row.document_code,
            fileName: row.original_file_name,
          },
          ...meta,
        });
        return mapAudit(await loadAudit(id));
      });
    },

    download(actor: RequestUser, id: string, publicApiBase: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        const row = await loadAudit(id);
        assertCanAccessQmsDepartment(access, row.department_id);
        if (!row.is_complete) invalid('This audit upload is not complete.');
        return storage.createDownloadSession(actor, row.storage_object_id, publicApiBase, meta);
      });
    },
  };
}
