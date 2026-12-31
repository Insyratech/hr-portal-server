import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';
import type {
  CompleteUploadInput,
  CreateDownloadUrlInput,
  CreateUploadUrlInput,
  QmsStorageDriver,
  ReadObjectInput,
} from './types';

/**
 * New uploads go to GCS. Downloads fall back to Supabase temp for files
 * uploaded before the driver flip (or lost from an earlier in-memory stub).
 */
export function createGcsWithTempFallbackDriver(
  gcs: QmsStorageDriver,
  temp: QmsStorageDriver,
): QmsStorageDriver {
  return {
    name: 'gcs',

    createUploadUrl(input: CreateUploadUrlInput) {
      return gcs.createUploadUrl(input);
    },

    completeUpload(input: CompleteUploadInput) {
      return gcs.completeUpload(input);
    },

    async createDownloadUrl(input: CreateDownloadUrlInput) {
      try {
        return await gcs.createDownloadUrl(input);
      } catch (cause) {
        const missingInGcs =
          cause instanceof AppError &&
          cause.code === API_ERROR_CODES.NOT_FOUND &&
          cause.statusCode === 404;
        if (!missingInGcs) throw cause;
        try {
          return await temp.createDownloadUrl(input);
        } catch {
          throw new AppError(
            API_ERROR_CODES.NOT_FOUND,
            'Stored object not found in GCS or temp storage. Upload a new file (create a new submission or re-upload while status is Uploaded).',
            404,
          );
        }
      }
    },

    async readObject(input: ReadObjectInput) {
      try {
        return await gcs.readObject(input);
      } catch (cause) {
        const missingInGcs =
          cause instanceof AppError &&
          cause.code === API_ERROR_CODES.NOT_FOUND &&
          cause.statusCode === 404;
        if (!missingInGcs) throw cause;
        try {
          return await temp.readObject(input);
        } catch {
          throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Stored object not found.', 404);
        }
      }
    },
  };
}
