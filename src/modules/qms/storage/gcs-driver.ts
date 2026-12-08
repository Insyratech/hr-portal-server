import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';
import type { QmsStorageDriver } from './types';

/**
 * GCS driver placeholder for Phase E.
 * Flip QMS_STORAGE_DRIVER=gcs after runtime SA + impersonation are wired.
 * Do not implement signed URLs here until @google-cloud/storage + impersonation land.
 */
export function createGcsStorageDriver(_config: {
  projectId: string;
  bucket: string;
  runtimeSaJson: string;
}): QmsStorageDriver {
  const notReady = (): never => {
    throw new AppError(
      API_ERROR_CODES.SERVICE_UNAVAILABLE,
      'QMS GCS storage driver is not enabled yet. Keep QMS_STORAGE_DRIVER=stub until Phase E impersonation is wired.',
      503,
    );
  };

  return {
    name: 'gcs',
    async createUploadUrl() {
      return notReady();
    },
    async completeUpload() {
      return notReady();
    },
    async createDownloadUrl() {
      return notReady();
    },
  };
}
