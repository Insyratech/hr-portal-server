import { existsSync } from 'node:fs';
import type { Env } from '../config/env';

export function hrGcsBucketName(env: Env): string {
  return env.HR_GCS_BUCKET.trim();
}

export function hrGcsServiceAccountJson(env: Env): string {
  return env.HR_GCS_SERVICE_ACCOUNT_JSON.trim() || env.CLOUD_SQL_SERVICE_ACCOUNT_JSON.trim();
}

export function hrGcsKeyFile(env: Env): string {
  return env.HR_GCS_KEY_FILE.trim();
}

export function isHrGcsConfigured(env: Env): boolean {
  if (env.HR_STORAGE_DRIVER !== 'gcs' || !hrGcsBucketName(env)) return false;
  const keyFile = hrGcsKeyFile(env);
  if (keyFile && existsSync(keyFile)) return true;
  const raw = hrGcsServiceAccountJson(env);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown };
    return typeof parsed.client_email === 'string' && typeof parsed.private_key === 'string';
  } catch {
    return false;
  }
}
