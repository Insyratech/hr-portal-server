import { randomUUID } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import {
  assertCanUseQmsForms,
  canAccessQmsDepartment,
  type RequestMeta,
} from './access';
import { loadQmsPortalAccess } from './portal-access';
import { buildUploadObjectKey, type QmsStorageDriver } from './storage';

export const QMS_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'application/octet-stream',
]);

export type QmsStorageUploadSession = {
  objectId: string;
  objectKey: string;
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
  contentType: string;
  expectedSizeBytes: number;
};

export type QmsStorageObjectSummary = {
  id: string;
  departmentId: string;
  objectKey: string;
  originalFileName: string;
  contentType: string;
  expectedSizeBytes: number;
  sizeBytes: number | null;
  sha256: string | null;
  generation: string | null;
  status: 'PENDING_UPLOAD' | 'UPLOADED' | 'FAILED';
  uploadedAt: string | null;
  createdAt: string;
};

export type QmsStorageDownloadSession = {
  objectId: string;
  downloadUrl: string;
  expiresAt: string;
  fileName: string | null;
  contentType: string | null;
};

type StorageObjectRow = {
  id: string;
  department_id: string;
  object_key: string;
  original_file_name: string;
  content_type: string;
  expected_size_bytes: number | string;
  size_bytes: number | string | null;
  sha256: string | null;
  generation: string | null;
  status: 'PENDING_UPLOAD' | 'UPLOADED' | 'FAILED';
  storage_sa_email: string;
  uploaded_by: string;
  created_at: string;
  updated_at: string;
  uploaded_at: string | null;
};

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function mapObject(row: StorageObjectRow): QmsStorageObjectSummary {
  return {
    id: row.id,
    departmentId: row.department_id,
    objectKey: row.object_key,
    originalFileName: row.original_file_name,
    contentType: row.content_type,
    expectedSizeBytes: toNumber(row.expected_size_bytes) ?? 0,
    sizeBytes: toNumber(row.size_bytes),
    sha256: row.sha256,
    generation: row.generation,
    status: row.status,
    uploadedAt: row.uploaded_at,
    createdAt: row.created_at,
  };
}

function normalizeContentType(raw: string): string {
  const value = raw.trim().toLowerCase() || 'application/octet-stream';
  if (!ALLOWED_CONTENT_TYPES.has(value)) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Unsupported file type. Use PDF, Word, PNG, or JPEG.',
      400,
    );
  }
  return value;
}

export function createQmsStorageService(
  supabase: HrDataClient,
  driver: QmsStorageDriver,
) {
  return {
    async createUploadSession(
      actor: RequestUser,
      input: {
        departmentId: string;
        fileName: string;
        contentType: string;
        sizeBytes: number;
        publicApiBase: string;
        allowFormUpload?: boolean;
      },
      meta: RequestMeta,
    ): Promise<QmsStorageUploadSession> {
      const access = await loadQmsPortalAccess(supabase, actor);
      if (!canAccessQmsDepartment(access, input.departmentId)) {
        if (!input.allowFormUpload) {
          throw new AppError(
            API_ERROR_CODES.FORBIDDEN,
            'You cannot access documents for this department.',
            403,
          );
        }
        assertCanUseQmsForms(actor);
      }

      if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'File size is required.', 400);
      }
      if (input.sizeBytes > QMS_MAX_UPLOAD_BYTES) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'File exceeds the 25 MB QMS upload limit.',
          400,
        );
      }

      const contentType = normalizeContentType(input.contentType);
      const { data: department, error: deptError } = await supabase
        .from('qms_departments')
        .select('id, gcs_folder_prefix, storage_sa_email, is_active')
        .eq('id', input.departmentId)
        .maybeSingle();
      if (deptError || !department || !department.is_active) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Department is invalid.', 400);
      }

      const objectId = randomUUID();
      const objectKey = buildUploadObjectKey({
        gcsFolderPrefix: department.gcs_folder_prefix,
        originalFileName: input.fileName,
        objectId,
      });

      const { data: row, error } = await supabase
        .from('qms_storage_objects')
        .insert({
          id: objectId,
          department_id: input.departmentId,
          object_key: objectKey,
          original_file_name: input.fileName.trim().slice(0, 255),
          content_type: contentType,
          expected_size_bytes: input.sizeBytes,
          status: 'PENDING_UPLOAD',
          storage_sa_email: department.storage_sa_email,
          uploaded_by: actor.employeeId,
        })
        .select('*')
        .single();
      if (error || !row) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error?.message ?? 'Failed to create storage object.',
          500,
        );
      }

      const signed = await driver.createUploadUrl({
        objectKey,
        contentType,
        contentLength: input.sizeBytes,
        storageSaEmail: department.storage_sa_email,
        publicApiBase: input.publicApiBase,
      });

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_storage.upload_url',
        entityType: 'qms_storage_object',
        entityId: objectId,
        newValues: {
          departmentId: input.departmentId,
          objectKey,
          contentType,
          sizeBytes: input.sizeBytes,
          driver: driver.name,
        },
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
      };
    },

    async completeUpload(
      actor: RequestUser,
      objectId: string,
      input: { sha256?: string },
      meta: RequestMeta,
    ): Promise<QmsStorageObjectSummary> {
      const access = await loadQmsPortalAccess(supabase, actor);

      const { data: row, error } = await supabase
        .from('qms_storage_objects')
        .select('*')
        .eq('id', objectId)
        .maybeSingle();
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load storage object.', 500);
      }
      if (!row) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Storage object not found.', 404);
      }

      const existing = row as StorageObjectRow;
      if (!canAccessQmsDepartment(access, existing.department_id)) {
        assertCanUseQmsForms(actor);
        if (existing.uploaded_by !== actor.employeeId) {
          throw new AppError(
            API_ERROR_CODES.FORBIDDEN,
            'Only the uploader can complete this upload.',
            403,
          );
        }
      }

      if (existing.status === 'UPLOADED') {
        return mapObject(existing);
      }
      if (existing.uploaded_by !== actor.employeeId && !access.highAuthority) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Only the uploader can complete this upload.', 403);
      }

      let completed;
      try {
        completed = await driver.completeUpload({
          objectKey: existing.object_key,
          storageSaEmail: existing.storage_sa_email,
          expectedContentType: existing.content_type,
          expectedSizeBytes: toNumber(existing.expected_size_bytes) ?? undefined,
          expectedSha256: input.sha256,
        });
      } catch (cause) {
        await supabase
          .from('qms_storage_objects')
          .update({ status: 'FAILED' })
          .eq('id', objectId);
        throw cause;
      }

      const { data: updated, error: updateError } = await supabase
        .from('qms_storage_objects')
        .update({
          status: 'UPLOADED',
          size_bytes: completed.sizeBytes,
          sha256: completed.sha256,
          generation: completed.generation,
          uploaded_at: new Date().toISOString(),
        })
        .eq('id', objectId)
        .select('*')
        .single();
      if (updateError || !updated) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          updateError?.message ?? 'Failed to finalize upload.',
          500,
        );
      }

      const mapped = mapObject(updated as StorageObjectRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_storage.complete',
        entityType: 'qms_storage_object',
        entityId: objectId,
        newValues: {
          objectKey: mapped.objectKey,
          sizeBytes: mapped.sizeBytes,
          sha256: mapped.sha256,
          generation: mapped.generation,
        },
        ...meta,
      });
      return mapped;
    },

    async createDownloadSession(
      actor: RequestUser,
      objectId: string,
      publicApiBase: string,
      meta: RequestMeta,
    ): Promise<QmsStorageDownloadSession> {
      const access = await loadQmsPortalAccess(supabase, actor);

      const { data: row, error } = await supabase
        .from('qms_storage_objects')
        .select('*')
        .eq('id', objectId)
        .maybeSingle();
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load storage object.', 500);
      }
      if (!row) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Storage object not found.', 404);
      }

      const existing = row as StorageObjectRow;
      if (!canAccessQmsDepartment(access, existing.department_id)) {
        assertCanUseQmsForms(actor);
        const linked = await supabase
          .from('qms_completed_audits')
          .select('id')
          .eq('storage_object_id', objectId)
          .eq('is_complete', true)
          .maybeSingle();
        if (linked.error || !linked.data) {
          throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot download this file.', 403);
        }
      }
      if (existing.status !== 'UPLOADED') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Object is not ready for download.', 400);
      }

      const signed = await driver.createDownloadUrl({
        objectKey: existing.object_key,
        storageSaEmail: existing.storage_sa_email,
        publicApiBase,
        downloadFileName: existing.original_file_name || undefined,
        contentType: existing.content_type || undefined,
      });

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_storage.download_url',
        entityType: 'qms_storage_object',
        entityId: objectId,
        newValues: { objectKey: existing.object_key, driver: driver.name },
        ...meta,
      });

      return {
        objectId,
        downloadUrl: signed.downloadUrl,
        expiresAt: signed.expiresAt,
        fileName: existing.original_file_name || null,
        contentType: existing.content_type || null,
      };
    },
  };
}
