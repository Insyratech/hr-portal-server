import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';
import {
  createStubToken,
  getStubObject,
  putDownloadGrant,
  putPendingUpload,
} from './stub-store';
import type {
  CompleteUploadInput,
  CompleteUploadResult,
  CreateDownloadUrlInput,
  CreateDownloadUrlResult,
  CreateUploadUrlInput,
  CreateUploadUrlResult,
  QmsStorageDriver,
} from './types';

const DEFAULT_TTL_SECONDS = 10 * 60;

function expiresAtIso(ttlSeconds: number): { iso: string; ms: number } {
  const ms = Date.now() + ttlSeconds * 1000;
  return { iso: new Date(ms).toISOString(), ms };
}

export function createStubStorageDriver(): QmsStorageDriver {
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
      const stored = getStubObject(input.objectKey);
      if (!stored) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Upload not found. PUT the file to the upload URL before completing.',
          400,
        );
      }
      if (
        input.expectedContentType &&
        stored.contentType.toLowerCase() !== input.expectedContentType.toLowerCase()
      ) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded content type does not match.', 400);
      }
      if (
        input.expectedSizeBytes !== undefined &&
        stored.bytes.byteLength !== input.expectedSizeBytes
      ) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded size does not match.', 400);
      }
      if (input.expectedSha256 && stored.sha256 !== input.expectedSha256.toLowerCase()) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded checksum does not match.', 400);
      }
      return {
        objectKey: stored.objectKey,
        sizeBytes: stored.bytes.byteLength,
        contentType: stored.contentType,
        generation: stored.generation,
        sha256: stored.sha256,
      };
    },

    async createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult> {
      const stored = getStubObject(input.objectKey);
      if (!stored) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Stored object not found.', 404);
      }
      const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
      const { iso, ms } = expiresAtIso(ttl);
      const token = createStubToken();
      putDownloadGrant(token, {
        objectKey: input.objectKey,
        expiresAtMs: ms,
        downloadFileName: input.downloadFileName,
      });
      const base = input.publicApiBase.replace(/\/$/, '');
      return {
        downloadUrl: `${base}/api/v1/qms/storage/stub-download/${token}`,
        expiresAt: iso,
      };
    },
  };
}
