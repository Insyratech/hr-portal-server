import { randomUUID } from 'node:crypto';
import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';

const UNSAFE_NAME = /[^a-zA-Z0-9._-]+/g;

/** Sanitize a client filename for use as the leaf of a unique object key. */
export function sanitizeObjectFileName(raw: string, fallback = 'document.bin'): string {
  const base = raw.trim().split(/[/\\]/).pop() || fallback;
  const cleaned = base.replace(UNSAFE_NAME, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

function folderPrefix(raw: string): string {
  const prefix = raw.replace(/^\/+|\/+$/g, '');
  if (!prefix) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Department storage prefix is missing.', 400);
  }
  return prefix;
}

/**
 * Unique, never-reused object key under a department managed-folder prefix.
 * Layout: `{prefix}/uploads/{uuid}/{safeFileName}`
 */
export function buildUploadObjectKey(input: {
  gcsFolderPrefix: string;
  originalFileName: string;
  objectId?: string;
}): string {
  const id = input.objectId ?? randomUUID();
  const fileName = sanitizeObjectFileName(input.originalFileName);
  return `${folderPrefix(input.gcsFolderPrefix)}/uploads/${id}/${fileName}`;
}

/**
 * Submission object key (create-only; never reused).
 * Layout: `{prefix}/submissions/{docCode}/{submissionId}/{safeFileName}`
 */
export function buildSubmissionObjectKey(input: {
  gcsFolderPrefix: string;
  documentCode: string;
  submissionId: string;
  originalFileName: string;
}): string {
  const code = sanitizeObjectFileName(input.documentCode, 'NEW');
  const fileName = sanitizeObjectFileName(input.originalFileName);
  return `${folderPrefix(input.gcsFolderPrefix)}/submissions/${code}/${input.submissionId}/${fileName}`;
}
