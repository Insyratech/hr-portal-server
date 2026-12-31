import { Storage, type Bucket, type File } from '@google-cloud/storage';
import { Impersonated, JWT } from 'google-auth-library';
import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';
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
const IMPERSONATION_LIFETIME_SECONDS = 3600;
const STORAGE_SCOPES = ['https://www.googleapis.com/auth/devstorage.read_write'];

type RuntimeSaJson = {
  type?: string;
  project_id?: string;
  private_key?: string;
  client_email?: string;
};

function expiresAtIso(ttlSeconds: number): { iso: string; ms: number } {
  const ms = Date.now() + ttlSeconds * 1000;
  return { iso: new Date(ms).toISOString(), ms };
}

function parseRuntimeSaJson(raw: string): RuntimeSaJson {
  try {
    return JSON.parse(raw) as RuntimeSaJson;
  } catch {
    throw new AppError(
      API_ERROR_CODES.SERVICE_UNAVAILABLE,
      'GCS_RUNTIME_SA_JSON is not valid JSON.',
      503,
    );
  }
}

function requireSaEmail(email: string | undefined, action: string): string {
  const value = (email ?? '').trim();
  if (!value) {
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      `Missing storage SA email for GCS ${action}.`,
      500,
    );
  }
  return value;
}

/**
 * GCS driver: runtime SA JSON → impersonate department/admin SA → V4 signed URLs.
 * Requires Track A IAM (Token Creator + folder Object Viewer/Creator).
 */
export function createGcsStorageDriver(config: {
  projectId: string;
  bucket: string;
  runtimeSaJson: string;
}): QmsStorageDriver {
  const runtime = parseRuntimeSaJson(config.runtimeSaJson);
  if (!runtime.client_email || !runtime.private_key) {
    throw new AppError(
      API_ERROR_CODES.SERVICE_UNAVAILABLE,
      'GCS_RUNTIME_SA_JSON must include client_email and private_key.',
      503,
    );
  }

  const sourceClient = new JWT({
    email: runtime.client_email,
    key: runtime.private_key,
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });

  const storageBySa = new Map<string, Storage>();

  function storageFor(storageSaEmail: string): Storage {
    const existing = storageBySa.get(storageSaEmail);
    if (existing) return existing;

    const impersonated = new Impersonated({
      sourceClient,
      targetPrincipal: storageSaEmail,
      lifetime: IMPERSONATION_LIFETIME_SECONDS,
      delegates: [],
      targetScopes: STORAGE_SCOPES,
    });

    const storage = new Storage({
      projectId: config.projectId,
      authClient: impersonated,
    });
    storageBySa.set(storageSaEmail, storage);
    return storage;
  }

  function bucketFor(storageSaEmail: string): Bucket {
    return storageFor(storageSaEmail).bucket(config.bucket);
  }

  function fileFor(storageSaEmail: string, objectKey: string): File {
    return bucketFor(storageSaEmail).file(objectKey);
  }

  async function withGcsError<T>(action: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (cause) {
      const message =
        cause instanceof Error && cause.message.trim()
          ? cause.message
          : `GCS ${action} failed.`;
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, message, 500);
    }
  }

  return {
    name: 'gcs',

    async createUploadUrl(input: CreateUploadUrlInput): Promise<CreateUploadUrlResult> {
      const storageSaEmail = requireSaEmail(input.storageSaEmail, 'upload');
      const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
      const { iso, ms } = expiresAtIso(ttl);
      const file = fileFor(storageSaEmail, input.objectKey);

      // Create-only: reject overwrite of an existing generation.
      const extensionHeaders = {
        'x-goog-if-generation-match': '0',
      };

      const [uploadUrl] = await withGcsError('signed upload URL', () =>
        file.getSignedUrl({
          version: 'v4',
          action: 'write',
          expires: ms,
          contentType: input.contentType,
          extensionHeaders,
        }),
      );

      return {
        uploadUrl,
        requiredHeaders: {
          'Content-Type': input.contentType,
          'x-goog-if-generation-match': '0',
        },
        expiresAt: iso,
        objectKey: input.objectKey,
      };
    },

    async completeUpload(input: CompleteUploadInput): Promise<CompleteUploadResult> {
      const storageSaEmail = requireSaEmail(input.storageSaEmail, 'complete');
      const file = fileFor(storageSaEmail, input.objectKey);

      const [exists] = await withGcsError('object existence check', () => file.exists());
      if (!exists) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Upload not found. PUT the file to the upload URL before completing.',
          400,
        );
      }

      const [metadata] = await withGcsError('object metadata', () => file.getMetadata());
      const sizeBytes = Number(metadata.size ?? 0);
      const contentType = String(metadata.contentType ?? input.expectedContentType ?? '');
      const generation =
        metadata.generation !== undefined && metadata.generation !== null
          ? String(metadata.generation)
          : null;

      if (
        input.expectedContentType &&
        contentType &&
        contentType.toLowerCase() !== input.expectedContentType.toLowerCase()
      ) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded content type does not match.', 400);
      }
      if (input.expectedSizeBytes !== undefined && sizeBytes !== input.expectedSizeBytes) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Uploaded size does not match.', 400);
      }

      return {
        objectKey: input.objectKey,
        sizeBytes,
        contentType: contentType || input.expectedContentType || 'application/octet-stream',
        generation,
        sha256: null,
      };
    },

    async createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult> {
      const storageSaEmail = requireSaEmail(input.storageSaEmail, 'download');
      const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
      const { iso, ms } = expiresAtIso(ttl);
      const file = fileFor(storageSaEmail, input.objectKey);

      const [exists] = await withGcsError('object existence check', () => file.exists());
      if (!exists) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Stored object not found.', 404);
      }

      const queryParams: Record<string, string> = {};
      // Always inline so View opens in-browser (PDF) or Office Online can fetch the bytes.
      const safeName = (input.downloadFileName || 'document').replace(/"/g, '');
      queryParams['response-content-disposition'] = `inline; filename="${safeName}"`;
      if (input.contentType) {
        queryParams['response-content-type'] = input.contentType;
      }

      const [downloadUrl] = await withGcsError('signed download URL', () =>
        file.getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: ms,
          queryParams,
        }),
      );

      return {
        downloadUrl,
        expiresAt: iso,
      };
    },

    async readObject(input: ReadObjectInput): Promise<Buffer> {
      const storageSaEmail = requireSaEmail(input.storageSaEmail, 'download');
      const file = fileFor(storageSaEmail, input.objectKey);
      const [exists] = await withGcsError('object existence check', () => file.exists());
      if (!exists) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Stored object not found.', 404);
      }
      const [bytes] = await withGcsError('object download', () => file.download());
      return Buffer.from(bytes);
    },
  };
}
