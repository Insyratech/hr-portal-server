import { randomUUID } from 'node:crypto';
import { API_ERROR_CODES } from '../../../shared/constants/error-codes';
import { AppError } from '../../../shared/errors/app-error';
import { formatRevisionLabel } from '../submission-transitions';

const UNSAFE_NAME = /[^a-zA-Z0-9._-]+/g;

/** Sanitize a single path segment (document codes/names). Keeps full value; replaces unsafe chars. */
export function sanitizeObjectPathSegment(raw: string, fallback = 'NEW'): string {
  const cleaned = raw
    .trim()
    .replace(UNSAFE_NAME, '_')
    .replace(/^\.+/, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : fallback;
}

/** Sanitize a client filename for use as the leaf of a unique object key. */
export function sanitizeObjectFileName(raw: string, fallback = 'document.bin'): string {
  const base = raw.trim().split(/[/\\]/).pop() || fallback;
  return sanitizeObjectPathSegment(base, fallback);
}

function folderPrefix(raw: string): string {
  const prefix = raw.replace(/^\/+|\/+$/g, '');
  if (!prefix) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Department storage prefix is missing.', 400);
  }
  return prefix;
}

function documentTypeFolder(documentTypeCode: string): string {
  return sanitizeObjectPathSegment(documentTypeCode, 'document').toLowerCase();
}

/**
 * Department tree root for a controlled document:
 * `{prefix}/{type}/{documentCode}/{documentName}`
 * Example: `it-lis/plan/30M_PLAN_IT_001/IT_AUDIT_PLAN_MITIGATION_STRATEGY`
 */
export function buildDocumentTreePrefix(input: {
  gcsFolderPrefix: string;
  documentTypeCode: string;
  documentCode: string;
  documentName: string;
}): string {
  const type = documentTypeFolder(input.documentTypeCode);
  const code = sanitizeObjectPathSegment(input.documentCode, 'NEW');
  const name = sanitizeObjectPathSegment(input.documentName, 'untitled');
  return `${folderPrefix(input.gcsFolderPrefix)}/${type}/${code}/${name}`;
}

/**
 * Generic Phase C upload key (non-submission).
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
 * Submission upload key (create-only; never reused).
 * Layout: `{prefix}/{type}/{documentCode}/{documentName}/{submissionId}/{safeFileName}`
 * Example: `it-lis/plan/30M_PLAN_IT_001/IT_AUDIT_PLAN_…/2e16f607-…/file.pdf`
 */
export function buildSubmissionObjectKey(input: {
  gcsFolderPrefix: string;
  documentTypeCode: string;
  documentCode: string;
  documentName: string;
  submissionId: string;
  originalFileName: string;
  objectId: string;
}): string {
  const tree = buildDocumentTreePrefix(input);
  const fileName = sanitizeObjectFileName(input.originalFileName);
  return `${tree}/${input.submissionId}/${input.objectId}/${fileName}`;
}

/**
 * Published revision key (immutable).
 * Layout: `{prefix}/{type}/{documentCode}/{documentName}/REV-00/{safeFileName}`
 */
export function buildPublishedObjectKey(input: {
  gcsFolderPrefix: string;
  documentTypeCode: string;
  documentCode: string;
  documentName: string;
  revisionNumber: number;
  originalFileName: string;
}): string {
  const tree = buildDocumentTreePrefix(input);
  const fileName = sanitizeObjectFileName(input.originalFileName);
  return `${tree}/${formatRevisionLabel(input.revisionNumber)}/${fileName}`;
}
