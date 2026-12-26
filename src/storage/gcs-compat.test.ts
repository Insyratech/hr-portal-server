import { describe, expect, it } from 'vitest';
import { gcsObjectKey } from './gcs-compat';
import { isHrGcsConfigured } from './config';
import { loadEnv } from '../config/env';

describe('HR GCS object keys', () => {
  it('prefixes the original Supabase bucket name', () => {
    expect(gcsObjectKey('company-logos', 'abc/logo.png')).toBe('company-logos/abc/logo.png');
  });
});

describe('isHrGcsConfigured', () => {
  it('is false until the GCS driver and service account are set', () => {
    expect(isHrGcsConfigured(loadEnv({ NODE_ENV: 'test' }))).toBe(false);
    expect(
      isHrGcsConfigured(
        loadEnv({
          NODE_ENV: 'test',
          HR_STORAGE_DRIVER: 'gcs',
          HR_GCS_BUCKET: 'mg-hr-documents',
        }),
      ),
    ).toBe(false);
  });
});
