import { createHash, randomBytes } from 'node:crypto';

export type StubPendingUpload = {
  objectKey: string;
  contentType: string;
  contentLength: number;
  expiresAtMs: number;
};

export type StubStoredObject = {
  objectKey: string;
  contentType: string;
  bytes: Buffer;
  sha256: string;
  generation: string;
  storedAtMs: number;
};

export type StubDownloadGrant = {
  objectKey: string;
  expiresAtMs: number;
  downloadFileName?: string;
};

/** Process-local stub storage (Phase C). Survives only for the API process lifetime. */
const pendingUploads = new Map<string, StubPendingUpload>();
const objects = new Map<string, StubStoredObject>();
const downloadGrants = new Map<string, StubDownloadGrant>();

export function createStubToken(): string {
  return randomBytes(24).toString('base64url');
}

export function putPendingUpload(token: string, pending: StubPendingUpload): void {
  pendingUploads.set(token, pending);
}

export function takePendingUpload(token: string): StubPendingUpload | null {
  const pending = pendingUploads.get(token) ?? null;
  if (!pending) return null;
  if (Date.now() > pending.expiresAtMs) {
    pendingUploads.delete(token);
    return null;
  }
  return pending;
}

export function consumePendingUpload(token: string): void {
  pendingUploads.delete(token);
}

export function storeStubObject(input: {
  objectKey: string;
  contentType: string;
  bytes: Buffer;
}): StubStoredObject {
  const sha256 = createHash('sha256').update(input.bytes).digest('hex');
  const stored: StubStoredObject = {
    objectKey: input.objectKey,
    contentType: input.contentType,
    bytes: input.bytes,
    sha256,
    generation: `stub-${Date.now()}`,
    storedAtMs: Date.now(),
  };
  objects.set(input.objectKey, stored);
  return stored;
}

export function getStubObject(objectKey: string): StubStoredObject | null {
  return objects.get(objectKey) ?? null;
}

export function putDownloadGrant(token: string, grant: StubDownloadGrant): void {
  downloadGrants.set(token, grant);
}

export function takeDownloadGrant(token: string): StubDownloadGrant | null {
  const grant = downloadGrants.get(token) ?? null;
  if (!grant) return null;
  if (Date.now() > grant.expiresAtMs) {
    downloadGrants.delete(token);
    return null;
  }
  return grant;
}
