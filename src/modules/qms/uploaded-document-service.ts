import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { assertCanAccessQmsDepartment, type RequestMeta } from './access';
import { loadQmsPortalAccess } from './portal-access';
import type { QmsStorageDriver } from './storage';
import { createQmsStorageService } from './storage-service';

type UploadedDocumentRow = {
  id: string;
  department_id: string;
  department_name: string;
  storage_object_id: string;
  submission_id: string | null;
  registered_document_id: string | null;
  document_name: string;
  document_code: string | null;
  file_number: string | null;
  document_type: string | null;
  version: string | null;
  status: string;
  original_file_name: string;
  content_type: string;
  size_bytes: string | number;
  uploaded_by_name: string;
  uploaded_at: string;
};

const SELECT_UPLOADED_DOCUMENTS = `
  select u.*, d.name as department_name
    from public.qms_uploaded_documents u
    join public.qms_departments d on d.id = u.department_id`;

async function withMigrationErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if ((error as { code?: string })?.code === '42P01') {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'Uploaded documents are not migrated yet. Apply migration 125_qms_uploaded_documents.sql.',
        503,
      );
    }
    throw error;
  }
}

export function createQmsUploadedDocumentService(
  supabase: HrDataClient,
  env: Env,
  driver: QmsStorageDriver,
) {
  const storage = createQmsStorageService(supabase, driver);

  return {
    list(actor: RequestUser, departmentId: string) {
      return withMigrationErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertCanAccessQmsDepartment(access, departmentId);
        const pool = await getPool(env);
        const result = await pool.query<UploadedDocumentRow>(
          `${SELECT_UPLOADED_DOCUMENTS}
            where u.department_id = $1
            order by u.uploaded_at desc, u.id desc`,
          [departmentId],
        );
        return result.rows.map((row) => ({
          id: row.id,
          departmentId: row.department_id,
          departmentName: row.department_name,
          submissionId: row.submission_id,
          registeredDocumentId: row.registered_document_id,
          documentName: row.document_name,
          documentId: row.document_code,
          fileNumber: row.file_number,
          documentType: row.document_type,
          version: row.version,
          status: row.status,
          originalFileName: row.original_file_name,
          contentType: row.content_type,
          sizeBytes: Number(row.size_bytes),
          uploadedByName: row.uploaded_by_name,
          uploadedAt: row.uploaded_at,
        }));
      });
    },

    download(actor: RequestUser, id: string, publicApiBase: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        const pool = await getPool(env);
        const result = await pool.query<UploadedDocumentRow>(
          `${SELECT_UPLOADED_DOCUMENTS} where u.id = $1`,
          [id],
        );
        const row = result.rows[0];
        if (!row) {
          throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Uploaded document not found.', 404);
        }
        assertCanAccessQmsDepartment(access, row.department_id);
        return storage.createDownloadSession(actor, row.storage_object_id, publicApiBase, meta);
      });
    },
  };
}
