import { Storage, type Bucket } from '@google-cloud/storage';
import type { Env } from '../config/env';
import { hrGcsBucketName, hrGcsKeyFile, hrGcsServiceAccountJson, isHrGcsConfigured } from './config';

type StorageError = { message: string };
type StorageResult<T> = Promise<{ data: T | null; error: StorageError | null }>;

type UploadOptions = {
  contentType?: string;
  upsert?: boolean;
  cacheControl?: string;
};

function objectKey(bucket: string, path: string): string {
  return `${bucket}/${path}`.replace(/^\/+/, '');
}

function asBuffer(body: unknown): Buffer {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (typeof body === 'string') return Buffer.from(body);
  throw new Error('Unsupported upload body.');
}

async function bodyToBuffer(body: unknown): Promise<Buffer> {
  if (body && typeof body === 'object' && 'arrayBuffer' in body && typeof body.arrayBuffer === 'function') {
    return Buffer.from(await body.arrayBuffer());
  }
  return asBuffer(body);
}

function fail(message: string): { data: null; error: StorageError } {
  return { data: null, error: { message } };
}

export function createGcsStorageApi(env: Env) {
  if (!isHrGcsConfigured(env)) {
    throw new Error('HR GCS storage is not configured.');
  }

  const keyFile = hrGcsKeyFile(env);
  const storage = keyFile
    ? new Storage({ keyFilename: keyFile })
    : (() => {
        const credentials = JSON.parse(hrGcsServiceAccountJson(env)) as {
          client_email: string;
          private_key: string;
          project_id?: string;
        };
        return new Storage({
          projectId: credentials.project_id,
          credentials: {
            client_email: credentials.client_email,
            private_key: credentials.private_key,
          },
        });
      })();
  const bucket: Bucket = storage.bucket(hrGcsBucketName(env));

  return {
    from(bucketName: string) {
      return {
        async upload(path: string, body: unknown, options?: UploadOptions): StorageResult<{ path: string }> {
          try {
            const file = bucket.file(objectKey(bucketName, path));
            if (!options?.upsert) {
              const [exists] = await file.exists();
              if (exists) {
                return fail('The resource already exists.');
              }
            }
            await file.save(await bodyToBuffer(body), {
              resumable: false,
              contentType: options?.contentType || 'application/octet-stream',
              metadata: options?.cacheControl ? { cacheControl: options.cacheControl } : undefined,
            });
            return { data: { path }, error: null };
          } catch (error) {
            return fail(error instanceof Error ? error.message : 'Upload failed.');
          }
        },

        async download(path: string): StorageResult<Blob> {
          try {
            const file = bucket.file(objectKey(bucketName, path));
            const [exists] = await file.exists();
            if (!exists) return fail('Object not found.');
            const [bytes] = await file.download();
            return { data: new Blob([new Uint8Array(bytes)]), error: null };
          } catch (error) {
            return fail(error instanceof Error ? error.message : 'Download failed.');
          }
        },

        async remove(paths: string[]): StorageResult<Array<{ name: string }>> {
          try {
            await Promise.all(
              paths.map(async (path) => {
                await bucket.file(objectKey(bucketName, path)).delete({ ignoreNotFound: true });
              }),
            );
            return { data: paths.map((name) => ({ name })), error: null };
          } catch (error) {
            return fail(error instanceof Error ? error.message : 'Delete failed.');
          }
        },

        async createSignedUrl(path: string, expiresIn: number): StorageResult<{ signedUrl: string }> {
          try {
            const file = bucket.file(objectKey(bucketName, path));
            const [exists] = await file.exists();
            if (!exists) return fail('Object not found.');
            const [signedUrl] = await file.getSignedUrl({
              version: 'v4',
              action: 'read',
              expires: Date.now() + expiresIn * 1000,
            });
            return { data: { signedUrl }, error: null };
          } catch (error) {
            return fail(error instanceof Error ? error.message : 'Could not sign download URL.');
          }
        },

        async createSignedUploadUrl(path: string): StorageResult<{ signedUrl: string; token: string; path: string }> {
          try {
            const [signedUrl] = await bucket.file(objectKey(bucketName, path)).getSignedUrl({
              version: 'v4',
              action: 'write',
              expires: Date.now() + 15 * 60 * 1000,
            });
            return { data: { signedUrl, token: 'gcs', path }, error: null };
          } catch (error) {
            return fail(error instanceof Error ? error.message : 'Could not sign upload URL.');
          }
        },
      };
    },
  };
}

export function gcsObjectKey(bucket: string, path: string): string {
  return objectKey(bucket, path);
}
