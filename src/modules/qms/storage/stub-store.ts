import { createHash, randomBytes } from 'node:crypto';

export type StubPendingUpload = {
  objectKey: string;
  contentType: string;
  contentLength: number;
  expiresAtMs: number;
};

/** Short-lived receipt after opaque PUT so complete can validate without re-download. */
export type StubUploadReceipt = {
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  generation: string;
};

/** Pending upload tokens only — file bytes live in Supabase `qms-temp-documents`. */
const pendingUploads = new Map<string, StubPendingUpload>();
const uploadReceipts = new Map<string, StubUploadReceipt>();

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

export function putUploadReceipt(receipt: StubUploadReceipt): void {
  uploadReceipts.set(receipt.objectKey, receipt);
}

export function takeUploadReceipt(objectKey: string): StubUploadReceipt | null {
  const receipt = uploadReceipts.get(objectKey) ?? null;
  if (receipt) uploadReceipts.delete(objectKey);
  return receipt;
}

export function hashBytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
