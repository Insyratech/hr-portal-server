import type { HrDataClient } from '../../../db/hr-client';
import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';
import {
  createStubToken,
  putPendingUpload,
  takeUploadReceipt,
} from './stub-store';
import { QMS_TEMP_BUCKET } from './temp-bucket';
import type {
  CompleteUploadInput,
  CompleteUploadResult,
  CreateDownloadUrlInput,
  CreateDownloadUrlResult,
  CreateUploadUrlInput,
  CreateUploadUrlResult,
  QmsStorageDriver,
  ReadObjectInput,
} from './types';

const DEFAULT_TTL_SECONDS = 10 * 60;

function expiresAtIso(ttlSeconds: number): { iso: string; ms: number } {
  const ms = Date.now() + ttlSeconds * 1000;
  return { iso: new Date(ms).toISOString(), ms };
}

/**
 * Durable temp driver: opaque PUT → HR object storage `qms-temp-documents` → signed download.
 */
export function createStubStorageDriver(supabase: HrDataClient): QmsStorageDriver {
  return {
    name: 'stub',

    async createUploadUrl(input: CreateUploadUrlInput): Promise<CreateUploadUrlResult> {
      const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
      const { iso, ms } = expiresAtIso(ttl);
      const token = createStubToken();
      putPendingUpload(token, {
        objectKey: input.objectKey,
        contentType: input.contentType,
        contentLength: input.contentLength,
        expiresAtMs: ms,
      });

      const base = input.publicApiBase.replace(/\/$/, '');
      return {
        uploadUrl: `${base}/api/v1/qms/storage/stub-upload/${token}`,
        requiredHeaders: {
          'Content-Type': input.contentType,
        },
        expiresAt: iso,
        objectKey: input.objectKey,
      };
    },

    async completeUpload(input: CompleteUploadInput): Promise<CompleteUploadResult> {
      const receipt = takeUploadReceipt(input.objectKey);
      if (receipt) {
        if (
          input.expectedContentType &&
          receipt.contentType.toLowerCase() !== input.expectedContentType.toLowerCase()
        ) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded content type does not match.', 400);
        }
        if (
          input.expectedSizeBytes !== undefined &&
          receipt.sizeBytes !== input.expectedSizeBytes
        ) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded size does not match.', 400);
        }
        if (input.expectedSha256 && receipt.sha256 !== input.expectedSha256.toLowerCase()) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded checksum does not match.', 400);
        }
        return {
          objectKey: receipt.objectKey,
          sizeBytes: receipt.sizeBytes,
          contentType: receipt.contentType,
          generation: receipt.generation,
          sha256: receipt.sha256,
        };
      }

      const { data, error } = await supabase.storage.from(QMS_TEMP_BUCKET).download(input.objectKey);
      if (error || !data) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Upload not found. PUT the file to the upload URL before completing.',
          400,
        );
      }
      const bytes = Buffer.from(await data.arrayBuffer());
      if (
        input.expectedSizeBytes !== undefined &&
        bytes.byteLength !== input.expectedSizeBytes
      ) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded size does not match.', 400);
      }
      return {
        objectKey: input.objectKey,
        sizeBytes: bytes.byteLength,
        contentType: input.expectedContentType || 'application/octet-stream',
        generation: `temp-${Date.now()}`,
        sha256: null,
      };
    },

    async createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult> {
      const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
      // Omit `download` so Supabase serves inline (view) instead of Content-Disposition: attachment.
      const { data, error } = await supabase.storage
        .from(QMS_TEMP_BUCKET)
        .createSignedUrl(input.objectKey, ttl);
      if (error || !data?.signedUrl) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Stored object not found.', 404);
      }
      return {
        downloadUrl: data.signedUrl,
        expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      };
    },

    async readObject(input: ReadObjectInput): Promise<Buffer> {
      const { data, error } = await supabase.storage.from(QMS_TEMP_BUCKET).download(input.objectKey);
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Stored object not found.', 404);
      }
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

/** Remove a temp object after it has been copied to GCS (Phase E). */
export async function removeQmsTempObject(
  supabase: HrDataClient,
  objectKey: string,
): Promise<void> {
  await supabase.storage.from(QMS_TEMP_BUCKET).remove([objectKey]);
}
