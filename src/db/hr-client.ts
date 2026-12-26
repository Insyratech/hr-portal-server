import type { Env } from '../config/env';
import { isHrGcsConfigured } from '../storage/config';
import { createGcsStorageApi } from '../storage/gcs-compat';
import { fromTable, type SqlQueryBuilder } from './query-builder';
import { callRpc } from './rpc';

type StorageError = { message: string };
type StorageResult<T> = Promise<{ data: T | null; error: StorageError | null }>;

type StorageBucketApi = {
  upload(
    path: string,
    body: unknown,
    options?: { contentType?: string; upsert?: boolean; cacheControl?: string },
  ): StorageResult<{ path: string }>;
  download(path: string): StorageResult<Blob>;
  remove(paths: string[]): StorageResult<Array<{ name: string }>>;
  createSignedUrl(path: string, expiresIn: number): StorageResult<{ signedUrl: string }>;
  createSignedUploadUrl(path: string): StorageResult<{ signedUrl: string; token: string; path: string }>;
};

export type HrStorageApi = {
  from(bucket: string): StorageBucketApi;
};

export type HrDataClient = {
  from(table: string): SqlQueryBuilder;
  rpc(name: string, args?: Record<string, unknown>): ReturnType<typeof callRpc>;
  storage: HrStorageApi;
};

function missingStorage(): HrStorageApi {
  const fail = async () => ({ data: null, error: { message: 'HR GCS storage is not configured.' } });
  return {
    from() {
      return {
        upload: fail,
        download: fail,
        remove: fail,
        createSignedUrl: fail,
        createSignedUploadUrl: fail,
      };
    },
  };
}

export function createHrDataClient(env: Env): HrDataClient {
  return {
    from(table: string) {
      return fromTable(env, table);
    },
    rpc(name: string, args?: Record<string, unknown>) {
      return callRpc(env, name, args ?? {});
    },
    storage: isHrGcsConfigured(env) ? createGcsStorageApi(env) : missingStorage(),
  };
}
