import type { Env } from '../../../config/env';
import { gcsProjectIdFromRuntimeSaJson, isQmsGcsConfigured } from '../../../config/env';
import { createGcsStorageDriver } from './gcs-driver';
import { createStubStorageDriver } from './stub-driver';
import type { QmsStorageDriver } from './types';

export type { QmsStorageDriver, QmsStorageDriverName } from './types';
export {
  buildSubmissionObjectKey,
  buildUploadObjectKey,
  sanitizeObjectFileName,
} from './object-keys';

export function createQmsStorageDriver(env: Env): QmsStorageDriver {
  if (env.QMS_STORAGE_DRIVER === 'gcs') {
    const projectId = gcsProjectIdFromRuntimeSaJson(env.GCS_RUNTIME_SA_JSON);
    if (!isQmsGcsConfigured(env) || !projectId) {
      throw new Error(
        'QMS_STORAGE_DRIVER=gcs requires GCS_RUNTIME_SA_JSON (valid SA JSON with project_id). Bucket defaults to 30mg-qms-documents.',
      );
    }
    return createGcsStorageDriver({
      projectId,
      bucket: env.GCS_BUCKET,
      runtimeSaJson: env.GCS_RUNTIME_SA_JSON,
    });
  }
  return createStubStorageDriver();
}
