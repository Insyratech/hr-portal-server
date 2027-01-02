import { Type } from '@sinclair/typebox';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Env } from '../../config/env';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS } from '../../shared/constants/permissions';
import { AppError } from '../../shared/errors/app-error';
import { ok } from '../../shared/http/ok';
import { requireAuth, requirePermission } from '../../plugins/permissions';
import { createQmsService } from './service';
import { createQmsStorageDriver, QMS_TEMP_BUCKET } from './storage';
import {
  createQmsStorageService,
  QMS_MAX_UPLOAD_BYTES,
} from './storage-service';
import {
  consumePendingUpload,
  hashBytes,
  putUploadReceipt,
  takePendingUpload,
} from './storage/stub-store';
import type { QmsSubmissionStatus } from './submission-transitions';
import type { QmsDocumentLifecycleStatus, QmsSubmissionKind } from './types';
import { createQmsCompletedAuditService } from './completed-audit-service';
import { createQmsUploadedDocumentService } from './uploaded-document-service';
import { createQmsFileService } from './file-service';
import { createQmsFormService } from './form-service';
import { createQmsPolicyService } from './policy-service';
import { createQmsViewService } from './view-service';
import { createQmsAssayQcService } from './assay-qc-service';
import { createQmsBmrService } from './bmr-service';
import { createQmsExperimentPlanningService } from './experiment-planning-service';
import { createQmsBatchCoverLetterService } from './batch-cover-letter-service';
import { createQmsBatchIdGenerationService } from './batch-id-generation-service';
import { createQmsFileClosureCertificateService } from './file-closure-certificate-service';
import { createQmsTestingConsumablesService } from './testing-consumables-service';
import { createQmsPgxExtractionService } from './pgx-extraction-service';
import { createQmsPgxManualExtractionService } from './pgx-manual-extraction-service';
import { createQmsDailySampleProcessingService } from './daily-sample-processing-service';
import { createQmsChangeControlService } from './change-control-service';
import { createQmsWorkflowService } from './workflow-service';

function metaOf(request: { ip: string; headers: { 'user-agent'?: string } }) {
  return { ipAddress: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

function requireDb(app: FastifyInstance, request: { user?: unknown }) {
  if (!app.db || !request.user) {
    throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Database is not configured.', 503);
  }
}

function publicApiBaseFromRequest(request: FastifyRequest, env: Env): string {
  const forwardedProto = String(request.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    ?.trim();
  const forwardedHost = String(request.headers['x-forwarded-host'] ?? '')
    .split(',')[0]
    ?.trim();
  const proto = forwardedProto || request.protocol || 'http';
  const host = forwardedHost || request.headers.host;
  if (host) return `${proto}://${host}`;
  return `http://127.0.0.1:${env.PORT}`;
}

const grantBody = Type.Object({
  employeeId: Type.String({ format: 'uuid' }),
  highAuthority: Type.Optional(Type.Boolean()),
  departmentIds: Type.Optional(Type.Array(Type.String({ format: 'uuid' }))),
  notes: Type.Optional(Type.String()),
});

const patchBody = Type.Object({
  notes: Type.Optional(Type.String()),
  isActive: Type.Optional(Type.Boolean()),
});

const documentListQuery = Type.Object({
  departmentId: Type.Optional(Type.String({ format: 'uuid' })),
  documentTypeId: Type.Optional(Type.String({ format: 'uuid' })),
  status: Type.Optional(
    Type.Union([
      Type.Literal('REGISTERED'),
      Type.Literal('EFFECTIVE'),
      Type.Literal('OBSOLETE'),
      Type.Literal('ARCHIVED'),
    ]),
  ),
  q: Type.Optional(Type.String()),
});

const uploadSessionBody = Type.Object({
  departmentId: Type.String({ format: 'uuid' }),
  fileName: Type.String({ minLength: 1, maxLength: 255 }),
  contentType: Type.String({ minLength: 1, maxLength: 120 }),
  sizeBytes: Type.Integer({ minimum: 1, maximum: QMS_MAX_UPLOAD_BYTES }),
});

const completeBody = Type.Object({
  sha256: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
});

const STUB_UPLOAD_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'application/octet-stream',
] as const;

export async function registerQmsRoutes(app: FastifyInstance, env: Env): Promise<void> {
  let cachedDriver: ReturnType<typeof createQmsStorageDriver> | null = null;
  const driver = () => {
    if (!app.db) {
      throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Database is not configured.', 503);
    }
    if (!cachedDriver) cachedDriver = createQmsStorageDriver(env, app.db);
    return cachedDriver;
  };
  const svc = () => createQmsService(app.db!);
  const storageSvc = () => createQmsStorageService(app.db!, driver());
  const workflowSvc = () => createQmsWorkflowService(app.db!, driver());
  const formSvc = () => createQmsFormService(app.db!, env);
  const policySvc = () => createQmsPolicyService(app.db!, env);
  const fileSvc = () => createQmsFileService(app.db!, env);
  const completedAuditSvc = () => createQmsCompletedAuditService(app.db!, env, driver());
  const uploadedDocumentSvc = () => createQmsUploadedDocumentService(app.db!, env, driver());

  app.get(
    '/api/v1/qms/uploaded-documents',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({ departmentId: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { departmentId } = request.query as { departmentId: string };
      return ok(await uploadedDocumentSvc().list(request.user!, departmentId));
    },
  );

  app.get(
    '/api/v1/qms/uploaded-documents/:id/download-url',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await uploadedDocumentSvc().download(
          request.user!,
          id,
          publicApiBaseFromRequest(request, env),
          metaOf(request),
        ),
      );
    },
  );

  for (const mime of STUB_UPLOAD_MIME_TYPES) {
    app.addContentTypeParser(mime, { parseAs: 'buffer' }, (_request, body, done) => {
      done(null, body);
    });
  }

  app.get('/api/v1/qms/me/access', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await svc().getMyAccess(request.user!));
  });

  app.get('/api/v1/qms/portal/departments', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await svc().listPortalDepartments(request.user!));
  });

  app.get('/api/v1/qms/portal/document-types', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await svc().listPortalDocumentTypes(request.user!));
  });

  app.get(
    '/api/v1/qms/documents',
    {
      preHandler: [requireAuth()],
      schema: { querystring: documentListQuery },
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as {
        departmentId?: string;
        documentTypeId?: string;
        status?: QmsDocumentLifecycleStatus;
        q?: string;
      };
      return ok(await svc().listDocuments(request.user!, query));
    },
  );

  app.get(
    '/api/v1/qms/documents/:id',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await svc().getDocument(request.user!, id));
    },
  );

  // --- Storage: upload-url → client PUT → complete → download-url ---

  app.post(
    '/api/v1/qms/storage/upload-url',
    {
      preHandler: [requireAuth()],
      schema: { body: uploadSessionBody },
    },
    async (request) => {
      requireDb(app, request);
      const body = request.body as {
        departmentId: string;
        fileName: string;
        contentType: string;
        sizeBytes: number;
      };
      return ok(
        await storageSvc().createUploadSession(
          request.user!,
          {
            ...body,
            publicApiBase: publicApiBaseFromRequest(request, env),
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/storage/objects/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: completeBody,
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { sha256?: string };
      return ok(await storageSvc().completeUpload(request.user!, id, body, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/storage/objects/:id/download-url',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await storageSvc().createDownloadSession(
          request.user!,
          id,
          publicApiBaseFromRequest(request, env),
          metaOf(request),
        ),
      );
    },
  );

  /**
   * Opaque PUT target (no JWT). Token is the credential — same model as a GCS V4 URL.
   * Bytes are written to private Supabase bucket `qms-temp-documents` until GCS flip.
   */
  app.put(
    '/api/v1/qms/storage/stub-upload/:token',
    {
      bodyLimit: QMS_MAX_UPLOAD_BYTES,
      schema: {
        params: Type.Object({ token: Type.String({ minLength: 8 }) }),
      },
    },
    async (request, reply) => {
      if (!app.db) {
        throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Database is not configured.', 503);
      }
      const { token } = request.params as { token: string };
      const pending = takePendingUpload(token);
      if (!pending) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Upload URL expired or invalid.', 404);
      }

      const bytes = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(request.body as ArrayBuffer);
      if (bytes.byteLength !== pending.contentLength) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          `Expected ${pending.contentLength} bytes, received ${bytes.byteLength}.`,
          400,
        );
      }

      const headerType = String(request.headers['content-type'] ?? '')
        .split(';')[0]
        ?.trim()
        .toLowerCase();
      if (headerType && headerType !== pending.contentType.toLowerCase()) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Content-Type does not match session.', 400);
      }

      const { error: uploadError } = await app.db.storage
        .from(QMS_TEMP_BUCKET)
        .upload(pending.objectKey, bytes, {
          contentType: pending.contentType,
          upsert: true,
        });
      if (uploadError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          uploadError.message || 'Failed to store QMS upload.',
          500,
        );
      }

      putUploadReceipt({
        objectKey: pending.objectKey,
        contentType: pending.contentType,
        sizeBytes: bytes.byteLength,
        sha256: hashBytes(bytes),
        generation: `temp-${Date.now()}`,
      });
      consumePendingUpload(token);
      return reply.code(200).send({ ok: true });
    },
  );

  app.get(
    '/api/v1/qms/files',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({ departmentId: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { departmentId } = request.query as { departmentId: string };
      return ok(await fileSvc().listFiles(request.user!, departmentId));
    },
  );

  app.get(
    '/api/v1/qms/files/preview',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({
          departmentId: Type.String({ format: 'uuid' }),
          documentTypeId: Type.String({ format: 'uuid' }),
          documentName: Type.String(),
          documentCode: Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as {
        departmentId: string;
        documentTypeId: string;
        documentName: string;
        documentCode?: string;
      };
      return ok(await fileSvc().previewFile(request.user!, query));
    },
  );

  app.get(
    '/api/v1/qms/files/:id/view',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await createQmsViewService(app.db!, env).resolveFileView(request.user!, id));
    },
  );

  app.get(
    '/api/v1/qms/files/:id/documents',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await fileSvc().listDocuments(request.user!, id));
    },
  );

  app.patch(
    '/api/v1/qms/files/:id',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({ fileName: Type.String({ minLength: 1, maxLength: 200 }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const { fileName } = request.body as { fileName: string };
      return ok(await fileSvc().renameFile(request.user!, id, fileName, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/completed-audits',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({
          departmentId: Type.String({ format: 'uuid' }),
          all: Type.Optional(Type.Boolean()),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { departmentId, all } = request.query as { departmentId: string; all?: boolean };
      return ok(await completedAuditSvc().list(request.user!, departmentId, all === true));
    },
  );

  app.post(
    '/api/v1/qms/completed-audits/upload-url',
    {
      preHandler: [requireAuth()],
      schema: {
        body: Type.Object({
          ...uploadSessionBody.properties,
          formIssueId: Type.Optional(Type.String({ format: 'uuid' })),
          title: Type.Optional(Type.String({ maxLength: 255 })),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const body = request.body as {
        departmentId: string;
        formIssueId?: string;
        title?: string;
        fileName: string;
        contentType: string;
        sizeBytes: number;
      };
      return ok(
        await completedAuditSvc().createUpload(
          request.user!,
          { ...body, publicApiBase: publicApiBaseFromRequest(request, env) },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/completed-audits/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await completedAuditSvc().complete(request.user!, id, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/completed-audits/:id/download-url',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await completedAuditSvc().download(
          request.user!,
          id,
          publicApiBaseFromRequest(request, env),
          metaOf(request),
        ),
      );
    },
  );

  app.get('/api/v1/qms/forms', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await formSvc().listTemplates(request.user!));
  });

  app.get('/api/v1/qms/forms/register', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await formSvc().listIssues(request.user!));
  });

  app.get(
    '/api/v1/qms/forms/register.xlsx',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({
          parent: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
          departmentId: Type.Optional(Type.String({ format: 'uuid' })),
        }),
      },
    },
    async (request, reply) => {
      requireDb(app, request);
      const query = request.query as { parent?: string; departmentId?: string };
      const workbook = await formSvc().exportRegister(request.user!, {
        parentCode: query.parent,
        departmentId: query.departmentId,
      });
      return reply
        .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', 'attachment; filename="qms-master-register.xlsx"')
        .send(workbook);
    },
  );

  app.get(
    '/api/v1/qms/forms/memorandum-employees',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await formSvc().listMemorandumEmployees(request.user!));
    },
  );

  app.get(
    '/api/v1/qms/forms/issues/:id/preview',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const preview = await createQmsViewService(app.db!, env).previewIssue(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `inline; filename="${preview.fileName}"`)
        .header('X-Qms-Document-Id', preview.documentId)
        .header('X-Qms-File-Number', preview.fileNumber)
        .header('X-Qms-Document-Title', encodeURIComponent(preview.documentTitle))
        .send(preview.pdf);
    },
  );

  app.get(
    '/api/v1/qms/forms/:code/preview',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ code: Type.String({ minLength: 1, maxLength: 80 }) }) },
    },
    async (request, reply) => {
      requireDb(app, request);
      const { code } = request.params as { code: string };
      const preview = await formSvc().previewTemplate(request.user!, code);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `inline; filename="${preview.fileName}"`)
        .header('X-Qms-Document-Id', preview.documentId)
        .header('X-Qms-File-Number', preview.fileNumber)
        .header('X-Qms-Document-Title', encodeURIComponent(preview.documentTitle))
        .send(preview.pdf);
    },
  );

  app.get(
    '/api/v1/qms/forms/:code',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ code: Type.String({ minLength: 1, maxLength: 80 }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { code } = request.params as { code: string };
      return ok(await formSvc().getTemplate(request.user!, code));
    },
  );

  app.post(
    '/api/v1/qms/forms/:code/issue',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ code: Type.String({ minLength: 1, maxLength: 80 }) }),
        body: Type.Record(Type.String(), Type.Unknown()),
      },
    },
    async (request, reply) => {
      requireDb(app, request);
      const { code } = request.params as { code: string };
      const issued = await formSvc().issueForm(
        request.user!,
        code,
        (request.body ?? {}) as Record<string, unknown>,
        metaOf(request),
      );
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${issued.fileName}"`)
        .header('X-Qms-Document-Id', issued.issue.documentId)
        .header('X-Qms-File-Number', issued.issue.fileNumber)
        .header('X-Qms-Document-Title', encodeURIComponent(issued.issue.documentTitle))
        .send(issued.pdf);
    },
  );

  app.get(
    '/api/v1/qms/controlled-documents',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({ departmentId: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { departmentId } = request.query as { departmentId: string };
      return ok(await policySvc().listDocuments(request.user!, departmentId));
    },
  );

  app.get(
    '/api/v1/qms/controlled-documents/:code/preview',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ code: Type.String({ minLength: 1, maxLength: 80 }) }) },
    },
    async (request, reply) => {
      requireDb(app, request);
      const { code } = request.params as { code: string };
      const preview = await policySvc().previewDocument(request.user!, code);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `inline; filename="${preview.fileName}"`)
        .header('X-Qms-Document-Id', preview.documentId)
        .header('X-Qms-File-Number', preview.fileNumber)
        .header('X-Qms-Document-Title', encodeURIComponent(preview.documentTitle))
        .send(preview.pdf);
    },
  );

  app.get(
    '/api/v1/qms/controlled-documents/:code',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ code: Type.String({ minLength: 1, maxLength: 80 }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { code } = request.params as { code: string };
      return ok(await policySvc().getDocument(request.user!, code));
    },
  );

  app.post(
    '/api/v1/qms/controlled-documents/:code/issue',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ code: Type.String({ minLength: 1, maxLength: 80 }) }) },
    },
    async (request, reply) => {
      requireDb(app, request);
      const { code } = request.params as { code: string };
      const issued = await policySvc().issueDocument(request.user!, code, metaOf(request));
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${issued.fileName}"`)
        .header('X-Qms-Document-Id', issued.issue.documentId)
        .header('X-Qms-File-Number', issued.issue.fileNumber)
        .header('X-Qms-Document-Title', encodeURIComponent(issued.issue.documentTitle))
        .send(issued.pdf);
    },
  );

  const bmrSvc = () => createQmsBmrService(app.db!, env);
  const bmrParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const bmrBody = Type.Record(Type.String(), Type.Unknown());

  const bmrListQuery = Type.Object({ code: Type.String({ minLength: 1 }) });
  app.get(
    '/api/v1/qms/bmr',
    { preHandler: [requireAuth()], schema: { querystring: bmrListQuery } },
    async (request) => {
      requireDb(app, request);
      const { code } = request.query as { code: string };
      return ok(await bmrSvc().list(request.user!, code));
    },
  );

  app.post(
    '/api/v1/qms/bmr',
    { preHandler: [requireAuth()], schema: { body: bmrBody } },
    async (request) => {
      requireDb(app, request);
      return ok(await bmrSvc().start(request.user!, request.body, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/bmr/:id',
    { preHandler: [requireAuth()], schema: { params: bmrParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await bmrSvc().get(request.user!, id));
    },
  );

  app.post(
    '/api/v1/qms/bmr/:id/complete',
    { preHandler: [requireAuth()], schema: { params: bmrParams, body: bmrBody } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await bmrSvc().complete(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/bmr/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: bmrParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await bmrSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const assayQcSvc = () => createQmsAssayQcService(app.db!, env, driver());
  const assayQcParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const assayQcImageParams = Type.Object({
    id: Type.String({ format: 'uuid' }),
    imageId: Type.String({ format: 'uuid' }),
  });
  const assayQcBody = Type.Record(Type.String(), Type.Unknown());
  const assayQcUploadBody = Type.Object({
    fileName: Type.String({ minLength: 1, maxLength: 255 }),
    contentType: Type.String({ minLength: 1, maxLength: 120 }),
    sizeBytes: Type.Integer({ minimum: 1, maximum: QMS_MAX_UPLOAD_BYTES }),
  });

  app.get('/api/v1/qms/assay-qc', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await assayQcSvc().list(request.user!));
  });

  app.get('/api/v1/qms/assay-qc/lookups', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await assayQcSvc().lookups(request.user!));
  });

  app.post('/api/v1/qms/assay-qc', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await assayQcSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/assay-qc/:id',
    { preHandler: [requireAuth()], schema: { params: assayQcParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await assayQcSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/assay-qc/:id',
    { preHandler: [requireAuth()], schema: { params: assayQcParams, body: assayQcBody } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await assayQcSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/assay-qc/:id/images/upload-url',
    { preHandler: [requireAuth()], schema: { params: assayQcParams, body: assayQcUploadBody } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = request.body as { fileName: string; contentType: string; sizeBytes: number };
      return ok(
        await assayQcSvc().createImageUpload(
          request.user!,
          id,
          { ...body, publicApiBase: publicApiBaseFromRequest(request, env) },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/assay-qc/:id/images/:imageId/complete',
    { preHandler: [requireAuth()], schema: { params: assayQcImageParams } },
    async (request) => {
      requireDb(app, request);
      const { id, imageId } = request.params as { id: string; imageId: string };
      return ok(await assayQcSvc().completeImageUpload(request.user!, id, imageId, metaOf(request)));
    },
  );

  app.delete(
    '/api/v1/qms/assay-qc/:id/images/:imageId',
    { preHandler: [requireAuth()], schema: { params: assayQcImageParams } },
    async (request) => {
      requireDb(app, request);
      const { id, imageId } = request.params as { id: string; imageId: string };
      return ok(await assayQcSvc().deleteImage(request.user!, id, imageId, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/assay-qc/:id/complete',
    { preHandler: [requireAuth()], schema: { params: assayQcParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await assayQcSvc().complete(request.user!, id, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/assay-qc/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: assayQcParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await assayQcSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const experimentPlanningSvc = () => createQmsExperimentPlanningService(app.db!, env);
  const experimentPlanningParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const experimentPlanningBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/experiment-planning', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await experimentPlanningSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/experiment-planning/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await experimentPlanningSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/experiment-planning', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await experimentPlanningSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/experiment-planning/:id',
    { preHandler: [requireAuth()], schema: { params: experimentPlanningParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await experimentPlanningSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/experiment-planning/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: experimentPlanningParams, body: experimentPlanningBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await experimentPlanningSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/experiment-planning/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: experimentPlanningParams, body: experimentPlanningBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await experimentPlanningSvc().complete(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.get(
    '/api/v1/qms/experiment-planning/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: experimentPlanningParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await experimentPlanningSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const batchCoverLetterSvc = () => createQmsBatchCoverLetterService(app.db!, env);
  const batchCoverLetterParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const batchCoverLetterBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/batch-cover-letter', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await batchCoverLetterSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/batch-cover-letter/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await batchCoverLetterSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/batch-cover-letter', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await batchCoverLetterSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/batch-cover-letter/:id',
    { preHandler: [requireAuth()], schema: { params: batchCoverLetterParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await batchCoverLetterSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/batch-cover-letter/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: batchCoverLetterParams, body: batchCoverLetterBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await batchCoverLetterSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/batch-cover-letter/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: batchCoverLetterParams, body: batchCoverLetterBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await batchCoverLetterSvc().complete(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.get(
    '/api/v1/qms/batch-cover-letter/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: batchCoverLetterParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await batchCoverLetterSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const batchIdGenerationSvc = () => createQmsBatchIdGenerationService(app.db!, env);
  const batchIdGenerationParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const batchIdGenerationBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/batch-id-generation', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await batchIdGenerationSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/batch-id-generation/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await batchIdGenerationSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/batch-id-generation', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await batchIdGenerationSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/batch-id-generation/:id',
    { preHandler: [requireAuth()], schema: { params: batchIdGenerationParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await batchIdGenerationSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/batch-id-generation/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: batchIdGenerationParams, body: batchIdGenerationBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await batchIdGenerationSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/batch-id-generation/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: batchIdGenerationParams, body: batchIdGenerationBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await batchIdGenerationSvc().complete(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.get(
    '/api/v1/qms/batch-id-generation/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: batchIdGenerationParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await batchIdGenerationSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const fileClosureCertificateSvc = () => createQmsFileClosureCertificateService(app.db!, env);
  const fileClosureCertificateParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const fileClosureCertificateBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/file-closure-certificate', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await fileClosureCertificateSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/file-closure-certificate/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await fileClosureCertificateSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/file-closure-certificate', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await fileClosureCertificateSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/file-closure-certificate/:id',
    { preHandler: [requireAuth()], schema: { params: fileClosureCertificateParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await fileClosureCertificateSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/file-closure-certificate/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: fileClosureCertificateParams, body: fileClosureCertificateBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await fileClosureCertificateSvc().save(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.post(
    '/api/v1/qms/file-closure-certificate/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: fileClosureCertificateParams, body: fileClosureCertificateBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await fileClosureCertificateSvc().complete(
          request.user!,
          id,
          request.body,
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/qms/file-closure-certificate/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: fileClosureCertificateParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await fileClosureCertificateSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const testingConsumablesSvc = () => createQmsTestingConsumablesService(app.db!, env);
  const testingConsumablesParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const testingConsumablesBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/testing-consumables', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await testingConsumablesSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/testing-consumables/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await testingConsumablesSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/testing-consumables', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await testingConsumablesSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/testing-consumables/:id',
    { preHandler: [requireAuth()], schema: { params: testingConsumablesParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await testingConsumablesSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/testing-consumables/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: testingConsumablesParams, body: testingConsumablesBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await testingConsumablesSvc().save(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.post(
    '/api/v1/qms/testing-consumables/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: testingConsumablesParams, body: testingConsumablesBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await testingConsumablesSvc().complete(
          request.user!,
          id,
          request.body,
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/qms/testing-consumables/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: testingConsumablesParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await testingConsumablesSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const pgxExtractionSvc = () => createQmsPgxExtractionService(app.db!, env);
  const pgxExtractionParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const pgxExtractionBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/pgx-extraction', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await pgxExtractionSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/pgx-extraction/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await pgxExtractionSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/pgx-extraction', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await pgxExtractionSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/pgx-extraction/:id',
    { preHandler: [requireAuth()], schema: { params: pgxExtractionParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await pgxExtractionSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/pgx-extraction/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: pgxExtractionParams, body: pgxExtractionBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await pgxExtractionSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/pgx-extraction/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: pgxExtractionParams, body: pgxExtractionBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await pgxExtractionSvc().complete(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.get(
    '/api/v1/qms/pgx-extraction/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: pgxExtractionParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await pgxExtractionSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`)
        .send(result.pdf);
    },
  );

  const pgxManualExtractionSvc = () => createQmsPgxManualExtractionService(app.db!, env, driver());
  const pgxManualExtractionParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const pgxManualExtractionImageParams = Type.Object({
    id: Type.String({ format: 'uuid' }),
    objectId: Type.String({ format: 'uuid' }),
  });
  const pgxManualExtractionBody = Type.Record(Type.String(), Type.Unknown());
  const pgxManualExtractionUploadBody = Type.Object({
    fileName: Type.String({ minLength: 1, maxLength: 255 }),
    contentType: Type.String({ minLength: 1, maxLength: 120 }),
    sizeBytes: Type.Integer({ minimum: 1, maximum: QMS_MAX_UPLOAD_BYTES }),
  });

  app.get('/api/v1/qms/pgx-manual-extraction', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await pgxManualExtractionSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/pgx-manual-extraction/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await pgxManualExtractionSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/pgx-manual-extraction', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await pgxManualExtractionSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/pgx-manual-extraction/:id',
    { preHandler: [requireAuth()], schema: { params: pgxManualExtractionParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await pgxManualExtractionSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/pgx-manual-extraction/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: pgxManualExtractionParams, body: pgxManualExtractionBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await pgxManualExtractionSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/pgx-manual-extraction/:id/gel-image/upload-url',
    {
      preHandler: [requireAuth()],
      schema: { params: pgxManualExtractionParams, body: pgxManualExtractionUploadBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = request.body as { fileName: string; contentType: string; sizeBytes: number };
      return ok(
        await pgxManualExtractionSvc().createGelUpload(
          request.user!,
          id,
          { ...body, publicApiBase: publicApiBaseFromRequest(request, env) },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/pgx-manual-extraction/:id/gel-image/:objectId/complete',
    { preHandler: [requireAuth()], schema: { params: pgxManualExtractionImageParams } },
    async (request) => {
      requireDb(app, request);
      const { id, objectId } = request.params as { id: string; objectId: string };
      return ok(
        await pgxManualExtractionSvc().completeGelUpload(
          request.user!,
          id,
          objectId,
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/qms/pgx-manual-extraction/:id/gel-image',
    { preHandler: [requireAuth()], schema: { params: pgxManualExtractionParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await pgxManualExtractionSvc().deleteGelImage(request.user!, id, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/pgx-manual-extraction/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: pgxManualExtractionParams, body: pgxManualExtractionBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await pgxManualExtractionSvc().complete(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.get(
    '/api/v1/qms/pgx-manual-extraction/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: pgxManualExtractionParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await pgxManualExtractionSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`,
        )
        .send(result.pdf);
    },
  );

  const dailySampleProcessingSvc = () => createQmsDailySampleProcessingService(app.db!, env);
  const dailySampleProcessingParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const dailySampleProcessingBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/daily-sample-processing', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await dailySampleProcessingSvc().list(request.user!));
  });

  app.get(
    '/api/v1/qms/daily-sample-processing/lookups',
    { preHandler: [requireAuth()] },
    async (request) => {
      requireDb(app, request);
      return ok(await dailySampleProcessingSvc().lookups(request.user!));
    },
  );

  app.post('/api/v1/qms/daily-sample-processing', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await dailySampleProcessingSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/daily-sample-processing/:id',
    { preHandler: [requireAuth()], schema: { params: dailySampleProcessingParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await dailySampleProcessingSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/daily-sample-processing/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: dailySampleProcessingParams, body: dailySampleProcessingBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await dailySampleProcessingSvc().save(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.post(
    '/api/v1/qms/daily-sample-processing/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: dailySampleProcessingParams, body: dailySampleProcessingBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await dailySampleProcessingSvc().complete(
          request.user!,
          id,
          request.body,
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/qms/daily-sample-processing/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: dailySampleProcessingParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await dailySampleProcessingSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`,
        )
        .send(result.pdf);
    },
  );

  const changeControlSvc = () => createQmsChangeControlService(app.db!, env);
  const changeControlParams = Type.Object({ id: Type.String({ format: 'uuid' }) });
  const changeControlBody = Type.Record(Type.String(), Type.Unknown());

  app.get('/api/v1/qms/change-control', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await changeControlSvc().list(request.user!));
  });

  app.get('/api/v1/qms/change-control/lookups', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await changeControlSvc().lookups(request.user!));
  });

  app.post('/api/v1/qms/change-control', { preHandler: [requireAuth()] }, async (request) => {
    requireDb(app, request);
    return ok(await changeControlSvc().start(request.user!, metaOf(request)));
  });

  app.get(
    '/api/v1/qms/change-control/:id',
    { preHandler: [requireAuth()], schema: { params: changeControlParams } },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await changeControlSvc().get(request.user!, id));
    },
  );

  app.put(
    '/api/v1/qms/change-control/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: changeControlParams, body: changeControlBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await changeControlSvc().save(request.user!, id, request.body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/change-control/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: { params: changeControlParams, body: changeControlBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await changeControlSvc().complete(request.user!, id, request.body, metaOf(request)),
      );
    },
  );

  app.get(
    '/api/v1/qms/change-control/:id/pdf',
    { preHandler: [requireAuth()], schema: { params: changeControlParams } },
    async (request, reply) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const result = await changeControlSvc().download(request.user!, id);
      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `attachment; filename="${result.documentId.replaceAll('/', '-')}.pdf"`,
        )
        .send(result.pdf);
    },
  );

  // --- Phase D controlled workflow ---

  app.post(
    '/api/v1/qms/documents',
    {
      preHandler: [requireAuth()],
      schema: {
        body: Type.Object({
          documentCode: Type.String({ minLength: 1, maxLength: 80 }),
          documentName: Type.String({ minLength: 1, maxLength: 255 }),
          departmentId: Type.String({ format: 'uuid' }),
          documentTypeId: Type.String({ format: 'uuid' }),
          confidentialityLevel: Type.Optional(Type.String()),
          ownerEmployeeId: Type.Optional(Type.Union([Type.String({ format: 'uuid' }), Type.Null()])),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await workflowSvc().createDocument(
          request.user!,
          request.body as {
            documentCode: string;
            documentName: string;
            departmentId: string;
            documentTypeId: string;
            confidentialityLevel?: string;
            ownerEmployeeId?: string | null;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/documents/:id/archive',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          mode: Type.Optional(Type.Union([Type.Literal('OBSOLETE'), Type.Literal('ARCHIVED')])),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { mode?: 'OBSOLETE' | 'ARCHIVED' };
      return ok(await workflowSvc().archiveDocument(request.user!, id, body, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/qms/documents/:id/versions',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await workflowSvc().listVersions(request.user!, id));
    },
  );

  app.get(
    '/api/v1/qms/versions/:id/download-url',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await workflowSvc().createVersionDownloadUrl(
          request.user!,
          id,
          publicApiBaseFromRequest(request, env),
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/qms/submissions',
    {
      preHandler: [requireAuth()],
      schema: {
        querystring: Type.Object({
          departmentId: Type.Optional(Type.String({ format: 'uuid' })),
          documentId: Type.Optional(Type.String({ format: 'uuid' })),
          status: Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as {
        departmentId?: string;
        documentId?: string;
        status?: QmsSubmissionStatus;
      };
      return ok(await workflowSvc().listSubmissions(request.user!, query));
    },
  );

  app.get(
    '/api/v1/qms/submissions/:id',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await workflowSvc().getSubmission(request.user!, id));
    },
  );

  app.get(
    '/api/v1/qms/submissions/:id/download-url',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await workflowSvc().createSubmissionDownloadUrl(
          request.user!,
          id,
          publicApiBaseFromRequest(request, env),
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/submissions',
    {
      preHandler: [requireAuth()],
      schema: {
        body: Type.Object({
          submissionKind: Type.Union([Type.Literal('NEW_DOCUMENT'), Type.Literal('REVISION')]),
          departmentId: Type.String({ format: 'uuid' }),
          documentId: Type.Optional(Type.String({ format: 'uuid' })),
          documentTypeId: Type.Optional(Type.String({ format: 'uuid' })),
          proposedDocumentCode: Type.Optional(Type.String()),
          proposedDocumentName: Type.Optional(Type.String()),
          changeReason: Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await workflowSvc().createSubmission(
          request.user!,
          request.body as {
            submissionKind: QmsSubmissionKind;
            departmentId: string;
            documentId?: string;
            documentTypeId?: string;
            proposedDocumentCode?: string;
            proposedDocumentName?: string;
            changeReason?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/submissions/:id/upload-url',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          fileName: Type.String({ minLength: 1, maxLength: 255 }),
          contentType: Type.String({ minLength: 1, maxLength: 120 }),
          sizeBytes: Type.Integer({ minimum: 1, maximum: QMS_MAX_UPLOAD_BYTES }),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = request.body as {
        fileName: string;
        contentType: string;
        sizeBytes: number;
      };
      return ok(
        await workflowSvc().createSubmissionUploadUrl(
          request.user!,
          id,
          {
            fileName: body.fileName,
            contentType: body.contentType,
            sizeBytes: body.sizeBytes,
            publicApiBase: publicApiBaseFromRequest(request, env),
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/submissions/:id/complete',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({ objectId: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = request.body as { objectId: string };
      return ok(
        await workflowSvc().completeSubmissionUpload(
          request.user!,
          id,
          body.objectId,
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/qms/submissions/:id/submit',
    {
      preHandler: [requireAuth()],
      schema: { params: Type.Object({ id: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await workflowSvc().submitSubmission(request.user!, id, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/qms/submissions/:id/reject',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({ comment: Type.String({ minLength: 1 }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = request.body as { comment: string };
      return ok(
        await workflowSvc().rejectSubmission(request.user!, id, body.comment, metaOf(request)),
      );
    },
  );

  app.post(
    '/api/v1/qms/submissions/:id/approve',
    {
      preHandler: [requireAuth()],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({ comment: Type.Optional(Type.String()) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { comment?: string };
      return ok(
        await workflowSvc().approveSubmission(
          request.user!,
          id,
          body.comment ?? '',
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/qms/departments',
    { preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listDepartments(request.user!));
    },
  );

  app.get(
    '/api/v1/qms/document-types',
    { preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listDocumentTypes(request.user!));
    },
  );

  app.get(
    '/api/v1/qms/employee-options',
    { preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listEmployeeOptions(request.user!));
    },
  );

  app.get(
    '/api/v1/qms/assignments',
    { preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listAssignments(request.user!));
    },
  );

  app.post(
    '/api/v1/qms/assignments',
    {
      preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)],
      schema: { body: grantBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await svc().grantAssignments(
          request.user!,
          request.body as {
            employeeId: string;
            highAuthority?: boolean;
            departmentIds?: string[];
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/qms/assignments/:id',
    {
      preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: patchBody,
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await svc().updateAssignment(
          request.user!,
          id,
          request.body as { notes?: string; isActive?: boolean },
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/qms/assignments/:id',
    {
      preHandler: [requirePermission(PERMISSIONS.QMS_ASSIGNMENTS_MANAGE)],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await svc().deleteAssignment(request.user!, id, metaOf(request)));
    },
  );
}
