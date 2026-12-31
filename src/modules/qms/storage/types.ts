export type QmsStorageDriverName = 'stub' | 'gcs';

export type CreateUploadUrlInput = {
  objectKey: string;
  contentType: string;
  contentLength: number;
  /** Department (or admin) SA email — GCS uses this; stub ignores. */
  storageSaEmail: string;
  /** Absolute API origin used by the stub driver to mint opaque PUT URLs. */
  publicApiBase: string;
  ttlSeconds?: number;
};

export type CreateUploadUrlResult = {
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
  objectKey: string;
};

export type CompleteUploadInput = {
  objectKey: string;
  /** Department (or admin) SA — required for GCS impersonation on verify. */
  storageSaEmail?: string;
  expectedContentType?: string;
  expectedSizeBytes?: number;
  expectedSha256?: string;
};

export type CompleteUploadResult = {
  objectKey: string;
  sizeBytes: number;
  contentType: string;
  generation: string | null;
  sha256: string | null;
};

export type CreateDownloadUrlInput = {
  objectKey: string;
  storageSaEmail: string;
  publicApiBase: string;
  ttlSeconds?: number;
  /** Hint for Content-Disposition filename (always served inline for view). */
  downloadFileName?: string;
  /** Override response Content-Type so browsers can preview (e.g. PDF). */
  contentType?: string;
};

export type CreateDownloadUrlResult = {
  downloadUrl: string;
  expiresAt: string;
};

export type ReadObjectInput = {
  objectKey: string;
  storageSaEmail: string;
};

/** Opaque storage backend — stub (Supabase temp) or GCS (impersonated V4 signed URLs). */
export type QmsStorageDriver = {
  readonly name: QmsStorageDriverName;
  createUploadUrl(input: CreateUploadUrlInput): Promise<CreateUploadUrlResult>;
  completeUpload(input: CompleteUploadInput): Promise<CompleteUploadResult>;
  createDownloadUrl(input: CreateDownloadUrlInput): Promise<CreateDownloadUrlResult>;
  readObject(input: ReadObjectInput): Promise<Buffer>;
};
