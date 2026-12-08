import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../../../config/env';
import { gcsProjectIdFromRuntimeSaJson, isQmsGcsConfigured } from '../../../config/env';
import { createGcsStorageDriver } from './gcs-driver';
import { createGcsWithTempFallbackDriver } from './gcs-with-temp-fallback';
import { createStubStorageDriver } from './stub-driver';
import type { QmsStorageDriver } from './types';

export type { QmsStorageDriver, QmsStorageDriverName } from './types';
export {
  buildDocumentTreePrefix,
  buildPublishedObjectKey,
  buildSubmissionObjectKey,
  buildUploadObjectKey,
  sanitizeObjectFileName,
  sanitizeObjectPathSegment,
} from './object-keys';
export { removeQmsTempObject } from './stub-driver';
export { QMS_TEMP_BUCKET } from './temp-bucket';

export function createQmsStorageDriver(env: Env, supabase: SupabaseClient): QmsStorageDriver {
  if (env.QMS_STORAGE_DRIVER === 'gcs') {
    const projectId = gcsProjectIdFromRuntimeSaJson(env.GCS_RUNTIME_SA_JSON);
    if (!isQmsGcsConfigured(env) || !projectId) {
      throw new Error(
        'QMS_STORAGE_DRIVER=gcs requires GCS_RUNTIME_SA_JSON (valid SA JSON with project_id). Bucket defaults to 30mg-qms-documents.',
      );
    }
    const gcs = createGcsStorageDriver({
      projectId,
      bucket: env.GCS_BUCKET,
      runtimeSaJson: env.GCS_RUNTIME_SA_JSON,
    });
    const temp = createStubStorageDriver(supabase);
    return createGcsWithTempFallbackDriver(gcs, temp);
  }
  return createStubStorageDriver(supabase);
}
