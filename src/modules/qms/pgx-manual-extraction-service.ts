import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { istCalendar } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { assertCanAccessQmsDepartment, type RequestMeta } from './access';
import {
  PGX_MANUAL_EXTRACTION_CODE,
  emptyPgxManualExtractionPayload,
  parsePgxManualExtractionPayload,
  restorePgxManualExtractionPayload,
} from './pgx-manual-extraction';
import {
  renderPgxManualExtractionPdf,
  type PgxManualExtractionPdfImage,
} from './pgx-manual-extraction-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';
import { loadQmsPortalAccess } from './portal-access';
import { buildUploadObjectKey, type QmsStorageDriver } from './storage';
import { QMS_MAX_UPLOAD_BYTES } from './storage-service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg']);

type PgxManualExtractionRow = {
  id: string;
  department_id: string;
  created_by: string;
  created_by_name: string;
  created_by_designation: string;
  financial_year: string;
  sequence_no: number;
  file_number: string;
  document_id: string;
  version: string;
  status: 'draft' | 'completed';
  payload: unknown;
  gel_object_id: string | null;
  gel_object_key: string | null;
  gel_file_name: string | null;
  gel_content_type: string | null;
  gel_storage_sa_email: string | null;
  form_issue_id: string | null;
  started_at: string | Date;
  updated_at: string | Date;
  completed_at: string | Date | null;
  uploaded: boolean;
};

export type PgxManualExtractionLookups = {
  references: Array<{ fileNumber: string; fileName: string }>;
  employees: Array<{ id: string; name: string; designation: string; employeeId: string }>;
};

function iso(value: string | Date): string {
  return new Date(value).toISOString();
}

function todayIst(): string {
  const { year, month, day } = istCalendar();
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function template() {
  const result = findFormTemplate(PGX_MANUAL_EXTRACTION_CODE);
  if (!result) {
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      'PGx manual extraction template is not configured.',
      500,
    );
  }
  return result;
}

async function withMigrationErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if ((error as { code?: string })?.code === '42P01') {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'PGx manual extraction is not migrated yet. Apply migration 150_qms_pgx_manual_extraction.sql.',
        503,
      );
    }
    throw error;
  }
}

export function createQmsPgxManualExtractionService(
  supabase: HrDataClient,
  env: Env,
  driver: QmsStorageDriver,
) {
  async function department(actor: RequestUser) {
    const access = await loadQmsPortalAccess(supabase, actor);
    const pool = await getPool(env);
    const result = await pool.query<{ id: string }>(
      'select id from public.qms_departments where code = $1 and is_active',
      [template().departmentCode],
    );
    const id = result.rows[0]?.id;
    if (!id) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Testing department is not configured.', 404);
    }
    assertCanAccessQmsDepartment(access, id);
    return id;
  }

  async function transaction<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await (await getPool(env)).connect();
    try {
      await client.query('begin');
      const result = await action(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async function employee(actor: RequestUser) {
    const result = await (
      await getPool(env)
    ).query<{ full_name: string; designation: string | null; employee_code: string | null }>(
      `select e.full_name, d.name as designation, e.employee_code
         from public.employees e
         left join public.designations d on d.id = e.designation_id
        where e.id = $1`,
      [actor.employeeId],
    );
    const row = result.rows[0];
    if (!row) throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Employee record not found.', 403);
    return {
      name: row.full_name.trim() || actor.fullName,
      designation: row.designation ?? '',
      employeeId: (row.employee_code ?? '').trim(),
    };
  }

  async function load(actor: RequestUser, id: string): Promise<PgxManualExtractionRow> {
    const departmentId = await department(actor);
    if (!UUID.test(id)) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'PGx manual extraction form not found.', 404);
    }
    const result = await (
      await getPool(env)
    ).query<PgxManualExtractionRow>(
      `select r.*,
              exists (
                select 1 from public.qms_completed_audits a
                 where a.form_issue_id = r.form_issue_id and a.is_complete
              ) as uploaded
         from public.qms_pgx_manual_extraction_records r
        where r.id = $1 and r.department_id = $2 and r.created_by = $3`,
      [id, departmentId, actor.employeeId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'PGx manual extraction form not found.', 404);
    }
    return row;
  }

  function mapRecord(row: PgxManualExtractionRow) {
    return {
      id: row.id,
      departmentId: row.department_id,
      fileNumber: row.file_number,
      documentId: row.document_id,
      version: row.version,
      status: row.status,
      createdByName: row.created_by_name,
      createdByDesignation: row.created_by_designation,
      payload: restorePgxManualExtractionPayload(
        row.payload,
        row.created_by_name,
        row.created_by_designation,
      ),
      gelImage: row.gel_file_name
        ? { fileName: row.gel_file_name, contentType: row.gel_content_type ?? '' }
        : null,
      startedAt: iso(row.started_at),
      updatedAt: iso(row.updated_at),
      completedAt: row.completed_at ? iso(row.completed_at) : null,
      uploaded: row.uploaded,
    };
  }

  async function lookups(departmentId: string): Promise<PgxManualExtractionLookups> {
    const pool = await getPool(env);
    const year = await pool.query<{ year: string }>('select public.qms_financial_year(now()) as year');
    const financialYear = year.rows[0]!.year;
    await pool.query('select public.qms_seed_department_files($1::uuid, $2::text)', [
      departmentId,
      financialYear,
    ]);
    const [references, employees] = await Promise.all([
      pool.query<{ file_number: string; file_name: string }>(
        `select file_number, file_name
           from public.qms_files
          where department_id = $1 and financial_year = $2
          order by file_number`,
        [departmentId, financialYear],
      ),
      pool.query<{
        id: string;
        full_name: string;
        designation: string | null;
        employee_code: string | null;
      }>(
        `select e.id, e.full_name, d.name as designation, e.employee_code
           from public.employees e
           left join public.designations d on d.id = e.designation_id
          where e.status = 'active' and e.deleted_at is null
          order by e.full_name`,
      ),
    ]);
    return {
      references: references.rows.map((row) => ({
        fileNumber: row.file_number,
        fileName: row.file_name,
      })),
      employees: employees.rows.map((row) => ({
        id: row.id,
        name: row.full_name.trim(),
        designation: row.designation ?? '',
        employeeId: (row.employee_code ?? '').trim(),
      })),
    };
  }

  async function gelImage(row: PgxManualExtractionRow): Promise<PgxManualExtractionPdfImage | null> {
    if (!row.gel_object_key || !row.gel_storage_sa_email || !row.gel_content_type || !row.gel_file_name) {
      return null;
    }
    return {
      bytes: await driver.readObject({
        objectKey: row.gel_object_key,
        storageSaEmail: row.gel_storage_sa_email,
      }),
      contentType: row.gel_content_type,
      fileName: row.gel_file_name,
    };
  }

  async function renderRecord(row: PgxManualExtractionRow) {
    const mapped = mapRecord(row);
    return renderPgxManualExtractionPdf(template(), {
      documentId: mapped.documentId,
      fileNumber: mapped.fileNumber,
      version: mapped.version,
      payload: mapped.payload,
      gelImage: await gelImage(row),
    });
  }

  return {
    list(actor: RequestUser) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        const records = await (
          await getPool(env)
        ).query<PgxManualExtractionRow>(
          `select r.*,
                  exists (
                    select 1 from public.qms_completed_audits a
                     where a.form_issue_id = r.form_issue_id and a.is_complete
                  ) as uploaded
             from public.qms_pgx_manual_extraction_records r
            where r.department_id = $1 and r.created_by = $2
            order by (r.status = 'draft') desc, r.started_at desc`,
          [departmentId, actor.employeeId],
        );
        return { records: records.rows.map((row) => mapRecord(row)) };
      });
    },

    get(actor: RequestUser, id: string) {
      return withMigrationErrors(async () => mapRecord(await load(actor, id)));
    },

    lookups(actor: RequestUser) {
      return withMigrationErrors(async () => lookups(await department(actor)));
    },

    start(actor: RequestUser, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        const form = template();
        const person = await employee(actor);
        const id = await transaction(async (client) => {
          await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
            'qms_document_codes',
          ]);
          const yearResult = await client.query<{ year: string }>(
            'select public.qms_financial_year(now()) as year',
          );
          const year = yearResult.rows[0]!.year;
          await client.query('select public.qms_seed_department_files($1::uuid, $2::text)', [
            departmentId,
            year,
          ]);
          const file = await client.query<{ file_number: string }>(
            `select file_number from public.qms_files
              where department_id = $1 and financial_year = $2
                and file_key = public.qms_form_file_key($3)`,
            [departmentId, year, PGX_MANUAL_EXTRACTION_CODE],
          );
          const fileNumber = file.rows[0]?.file_number;
          if (!fileNumber) {
            throw new AppError(
              API_ERROR_CODES.SERVICE_UNAVAILABLE,
              'PGx manual extraction File ID is not available. Apply migration 150_qms_pgx_manual_extraction.sql.',
              503,
            );
          }

          let sequence = 0;
          let documentId = '';
          for (;;) {
            const allocated = await client.query<{ sequence: number }>(
              `insert into public.qms_form_counters (template_code, financial_year, next_sequence)
               values ($1, $2, 2)
               on conflict (template_code, financial_year)
               do update set next_sequence = public.qms_form_counters.next_sequence + 1,
                             updated_at = now()
               returning next_sequence - 1 as sequence`,
              [PGX_MANUAL_EXTRACTION_CODE, year],
            );
            sequence = allocated.rows[0]!.sequence;
            documentId = formatDocumentId(form, fileNumber, sequence);
            const used = await client.query(
              `select 1 from (
                 select document_id as code from public.qms_form_issues
                 union all select document_code from public.qms_documents
                 union all select proposed_document_code from public.qms_submissions
                 union all select document_code from public.qms_completed_audits
                 union all select document_code from public.qms_uploaded_documents
                 union all select document_id from public.qms_bmr_records
                 union all select document_id from public.qms_assay_qc_records
                 union all select document_id from public.qms_experiment_planning_records
                 union all select document_id from public.qms_batch_cover_letter_records
                 union all select document_id from public.qms_batch_id_generation_records
                 union all select document_id from public.qms_file_closure_certificate_records
                 union all select document_id from public.qms_testing_consumables_records
                 union all select document_id from public.qms_pgx_extraction_records
                 union all select document_id from public.qms_pgx_manual_extraction_records
               ) used where upper(code) = upper($1) limit 1`,
              [documentId],
            );
            if (used.rows.length === 0) break;
          }

          const payload = {
            ...emptyPgxManualExtractionPayload(person.name, person.designation, person.employeeId),
            formDate: todayIst(),
          };
          const inserted = await client.query<{ id: string }>(
            `insert into public.qms_pgx_manual_extraction_records
               (department_id, created_by, created_by_name, created_by_designation,
                financial_year, sequence_no, file_number, document_id, version, payload)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
             returning id`,
            [
              departmentId,
              actor.employeeId,
              person.name,
              person.designation,
              year,
              sequence,
              fileNumber,
              documentId,
              form.version,
              JSON.stringify(payload),
            ],
          );
          return inserted.rows[0]!.id;
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_pgx_manual_extraction.start',
          entityType: 'qms_pgx_manual_extraction_record',
          entityId: id,
          newValues: { status: 'draft' },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    save(actor: RequestUser, id: string, raw: unknown, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        const parsed = parsePgxManualExtractionPayload(raw, false);
        await transaction(async (client) => {
          const locked = await client.query<PgxManualExtractionRow>(
            `select * from public.qms_pgx_manual_extraction_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) {
            throw new AppError(API_ERROR_CODES.NOT_FOUND, 'PGx manual extraction form not found.', 404);
          }
          if (row.status !== 'draft') {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'This PGx manual extraction form is already completed.',
              409,
            );
          }
          await client.query(
            `update public.qms_pgx_manual_extraction_records
                set payload = $2::jsonb, updated_at = now()
              where id = $1`,
            [id, JSON.stringify(parsed)],
          );
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_pgx_manual_extraction.save',
          entityType: 'qms_pgx_manual_extraction_record',
          entityId: id,
          newValues: { status: 'draft' },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    createGelUpload(
      actor: RequestUser,
      id: string,
      input: { fileName: string; contentType: string; sizeBytes: number; publicApiBase: string },
      meta: RequestMeta,
    ) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'draft') {
          throw new AppError(
            API_ERROR_CODES.CONFLICT,
            'The gel image can be added only while the draft is open.',
            409,
          );
        }
        const contentType = input.contentType.trim().toLowerCase();
        if (!IMAGE_TYPES.has(contentType)) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Upload a PNG or JPEG image.', 400);
        }
        if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > QMS_MAX_UPLOAD_BYTES) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Image size must be between 1 byte and 25 MB.',
            400,
          );
        }
        const departmentRow = await (
          await getPool(env)
        ).query<{ gcs_folder_prefix: string; storage_sa_email: string }>(
          'select gcs_folder_prefix, storage_sa_email from public.qms_departments where id = $1',
          [row.department_id],
        );
        const dept = departmentRow.rows[0];
        if (!dept) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Testing department is not configured.', 404);
        const objectId = randomUUID();
        const objectKey = buildUploadObjectKey({
          gcsFolderPrefix: dept.gcs_folder_prefix,
          originalFileName: input.fileName,
          objectId,
        });
        const { error } = await supabase.from('qms_storage_objects').insert({
          id: objectId,
          department_id: row.department_id,
          object_key: objectKey,
          original_file_name: input.fileName.trim().slice(0, 255),
          content_type: contentType,
          expected_size_bytes: input.sizeBytes,
          status: 'PENDING_UPLOAD',
          storage_sa_email: dept.storage_sa_email,
          uploaded_by: actor.employeeId,
        });
        if (error) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to create the gel image upload.', 500);
        }
        const signed = await driver.createUploadUrl({
          objectKey,
          contentType,
          contentLength: input.sizeBytes,
          storageSaEmail: dept.storage_sa_email,
          publicApiBase: input.publicApiBase,
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_pgx_manual_extraction.gel_upload_url',
          entityType: 'qms_pgx_manual_extraction_record',
          entityId: id,
          newValues: { objectId, fileName: input.fileName },
          ...meta,
        });
        return {
          objectId,
          uploadUrl: signed.uploadUrl,
          requiredHeaders: signed.requiredHeaders,
          expiresAt: signed.expiresAt,
        };
      });
    },

    completeGelUpload(actor: RequestUser, id: string, objectId: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'draft') {
          throw new AppError(
            API_ERROR_CODES.CONFLICT,
            'The gel image can be added only while the draft is open.',
            409,
          );
        }
        if (!UUID.test(objectId)) {
          throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Gel image upload not found.', 404);
        }
        const { data: object, error } = await supabase
          .from('qms_storage_objects')
          .select('*')
          .eq('id', objectId)
          .maybeSingle();
        if (error || !object) {
          throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Gel image upload not found.', 404);
        }
        if (object.department_id !== row.department_id || object.uploaded_by !== actor.employeeId) {
          throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot complete this gel image upload.', 403);
        }
        const completed = await driver.completeUpload({
          objectKey: object.object_key,
          storageSaEmail: object.storage_sa_email,
          expectedContentType: object.content_type,
          expectedSizeBytes: Number(object.expected_size_bytes) || undefined,
        });
        await supabase
          .from('qms_storage_objects')
          .update({
            status: 'UPLOADED',
            size_bytes: completed.sizeBytes,
            generation: completed.generation,
            uploaded_at: new Date().toISOString(),
          })
          .eq('id', objectId);
        await (
          await getPool(env)
        ).query(
          `update public.qms_pgx_manual_extraction_records
              set gel_object_id = $2,
                  gel_object_key = $3,
                  gel_file_name = $4,
                  gel_content_type = $5,
                  gel_storage_sa_email = $6,
                  updated_at = now()
            where id = $1 and status = 'draft'`,
          [
            id,
            objectId,
            object.object_key,
            object.original_file_name,
            object.content_type,
            object.storage_sa_email,
          ],
        );
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_pgx_manual_extraction.gel_complete',
          entityType: 'qms_pgx_manual_extraction_record',
          entityId: id,
          newValues: { objectId },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    deleteGelImage(actor: RequestUser, id: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'draft') {
          throw new AppError(
            API_ERROR_CODES.CONFLICT,
            'The gel image can be removed only while the draft is open.',
            409,
          );
        }
        await (
          await getPool(env)
        ).query(
          `update public.qms_pgx_manual_extraction_records
              set gel_object_id = null,
                  gel_object_key = null,
                  gel_file_name = null,
                  gel_content_type = null,
                  gel_storage_sa_email = null,
                  updated_at = now()
            where id = $1`,
          [id],
        );
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_pgx_manual_extraction.gel_delete',
          entityType: 'qms_pgx_manual_extraction_record',
          entityId: id,
          newValues: { gelImage: null },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    complete(actor: RequestUser, id: string, raw: unknown, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        await transaction(async (client) => {
          const locked = await client.query<PgxManualExtractionRow>(
            `select * from public.qms_pgx_manual_extraction_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) {
            throw new AppError(API_ERROR_CODES.NOT_FOUND, 'PGx manual extraction form not found.', 404);
          }
          if (row.status !== 'draft') {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'This PGx manual extraction form is already completed.',
              409,
            );
          }
          if (!row.gel_object_key || !row.gel_file_name || !row.gel_content_type || !row.gel_storage_sa_email) {
            throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Upload the gel image.', 400);
          }
          const payload = parsePgxManualExtractionPayload(raw ?? row.payload, true);
          const form = template();
          const completedAt = new Date().toISOString();
          const title = `${form.name} -- ${payload.testNo} -- ${payload.formDate}`;
          const issued = await client.query<{ id: string; document_id: string; file_number: string }>(
            `insert into public.qms_form_issues (
               template_code, department_id, financial_year, sequence_no, file_number, document_id,
               document_title, department_label, document_type, version, control_status,
               responsible_employee_id, responsible_name, downloaded_by_employee_id,
               downloaded_by_name, downloaded_at, form_payload
             ) values (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Issued',$11,$12,$11,$12,$13,$14::jsonb
             ) returning id, document_id, file_number`,
            [
              PGX_MANUAL_EXTRACTION_CODE,
              departmentId,
              row.financial_year,
              row.sequence_no,
              row.file_number,
              row.document_id,
              title,
              form.departmentLabel,
              form.documentType,
              row.version,
              actor.employeeId,
              row.created_by_name,
              completedAt,
              JSON.stringify({
                kind: 'pgx-manual-extraction',
                payload,
                gelImage: {
                  objectKey: row.gel_object_key,
                  fileName: row.gel_file_name,
                  contentType: row.gel_content_type,
                  storageSaEmail: row.gel_storage_sa_email,
                },
              }),
            ],
          );
          const issue = issued.rows[0];
          if (!issue || issue.document_id !== row.document_id || issue.file_number !== row.file_number) {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'The PGx manual extraction file mapping has changed. Contact an administrator before completing this form.',
              409,
            );
          }
          await client.query(
            `update public.qms_pgx_manual_extraction_records
                set payload = $2::jsonb, status = 'completed', form_issue_id = $3,
                    completed_at = $4, updated_at = now()
              where id = $1`,
            [id, JSON.stringify(payload), issue.id, completedAt],
          );
        });
        const completed = await load(actor, id);
        await renderRecord(completed);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_pgx_manual_extraction.complete',
          entityType: 'qms_pgx_manual_extraction_record',
          entityId: id,
          newValues: { status: 'completed' },
          ...meta,
        });
        return mapRecord(completed);
      });
    },

    download(actor: RequestUser, id: string) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        return {
          pdf: await renderRecord(row),
          documentId: row.document_id,
          fileNumber: row.file_number,
        };
      });
    },

    async renderIssued(
      rawPayload: unknown,
      identity: { documentId: string; fileNumber: string },
      version: string,
    ) {
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'This PGx manual extraction copy cannot be previewed.',
          409,
        );
      }
      const stored = rawPayload as {
        kind?: string;
        payload?: unknown;
        gelImage?: {
          objectKey?: string;
          fileName?: string;
          contentType?: string;
          storageSaEmail?: string;
        } | null;
      };
      if (stored.kind !== 'pgx-manual-extraction') {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'This PGx manual extraction copy cannot be previewed.',
          409,
        );
      }
      let gelImage: PgxManualExtractionPdfImage | null = null;
      if (
        stored.gelImage?.objectKey &&
        stored.gelImage.storageSaEmail &&
        stored.gelImage.contentType &&
        stored.gelImage.fileName
      ) {
        gelImage = {
          bytes: await driver.readObject({
            objectKey: stored.gelImage.objectKey,
            storageSaEmail: stored.gelImage.storageSaEmail,
          }),
          contentType: stored.gelImage.contentType,
          fileName: stored.gelImage.fileName,
        };
      }
      return renderPgxManualExtractionPdf(template(), {
        documentId: identity.documentId,
        fileNumber: identity.fileNumber,
        version,
        payload: restorePgxManualExtractionPayload(stored.payload, ''),
        gelImage,
      });
    },
  };
}
