import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { displayLabId, displayManufacturerLot } from '../inventory/lot-identity';
import { assertCanAccessQmsDepartment, type RequestMeta } from './access';
import {
  ASSAY_QC_CODE,
  ASSAY_QC_MAX_IMAGES,
  emptyPhase1,
  parseAssayQcPhase1,
  parseAssayQcPhase2,
  parseAssayQcPhase3,
  restoreAssayQcPhase1,
  restoreAssayQcPhase2,
  restoreAssayQcPhase3,
  type AssayQcImage,
  type AssayQcInstrumentSelection,
  type AssayQcLotSelection,
  type AssayQcPhase1,
  type AssayQcPhase3,
  type AssayQcPlasticSelection,
} from './assay-qc';
import { renderAssayQcPdf, type AssayQcPdfImage } from './assay-qc-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';
import { loadQmsPortalAccess } from './portal-access';
import { buildUploadObjectKey, type QmsStorageDriver } from './storage';
import { QMS_MAX_UPLOAD_BYTES } from './storage-service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg']);

type AssayQcRow = {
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
  completed_phase: number;
  phase1: unknown;
  phase2: unknown;
  phase3: unknown;
  form_issue_id: string | null;
  started_at: string | Date;
  updated_at: string | Date;
  completed_at: string | Date | null;
  uploaded: boolean;
};

type ImageRow = {
  id: string;
  record_id: string;
  storage_object_id: string;
  object_key: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  sort_order: number;
  storage_sa_email: string;
};

export type AssayQcLookups = {
  lots: AssayQcLotSelection[];
  plastics: AssayQcPlasticSelection[];
  instruments: AssayQcInstrumentSelection[];
};

function iso(value: string | Date): string {
  return new Date(value).toISOString();
}

function template() {
  const result = findFormTemplate(ASSAY_QC_CODE);
  if (!result) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Assay Specific QC template is not configured.', 500);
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
        'Assay Specific QC is not migrated yet. Apply migration 140_qms_assay_specific_qc.sql.',
        503,
      );
    }
    throw error;
  }
}

function mapImage(row: ImageRow): AssayQcImage {
  return {
    id: row.id,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    sortOrder: row.sort_order,
  };
}

export function createQmsAssayQcService(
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
    ).query<{ full_name: string; designation: string | null }>(
      `select e.full_name, d.name as designation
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
    };
  }

  async function load(actor: RequestUser, id: string): Promise<AssayQcRow> {
    const departmentId = await department(actor);
    if (!UUID.test(id)) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Assay QC record not found.', 404);
    const result = await (
      await getPool(env)
    ).query<AssayQcRow>(
      `select r.*,
              exists (
                select 1 from public.qms_completed_audits a
                 where a.form_issue_id = r.form_issue_id and a.is_complete
              ) as uploaded
         from public.qms_assay_qc_records r
        where r.id = $1 and r.department_id = $2 and r.created_by = $3`,
      [id, departmentId, actor.employeeId],
    );
    const row = result.rows[0];
    if (!row) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Assay QC record not found.', 404);
    return row;
  }

  async function imagesFor(recordId: string): Promise<ImageRow[]> {
    const result = await (
      await getPool(env)
    ).query<ImageRow>(
      `select i.*, o.storage_sa_email
         from public.qms_assay_qc_images i
         join public.qms_storage_objects o on o.id = i.storage_object_id
        where i.record_id = $1
        order by i.sort_order`,
      [recordId],
    );
    return result.rows;
  }

  async function mapRecord(row: AssayQcRow) {
    const images = await imagesFor(row.id);
    const phase1 = restoreAssayQcPhase1(row.phase1, row.created_by_name);
    return {
      id: row.id,
      departmentId: row.department_id,
      fileNumber: row.file_number,
      documentId: row.document_id,
      version: row.version,
      status: row.status,
      completedPhase: row.completed_phase,
      createdByName: row.created_by_name,
      createdByDesignation: row.created_by_designation,
      phase1,
      phase2: restoreAssayQcPhase2(row.phase2, phase1.targetCount || 0),
      phase3: restoreAssayQcPhase3(row.phase3),
      images: images.map(mapImage),
      startedAt: iso(row.started_at),
      updatedAt: iso(row.updated_at),
      completedAt: row.completed_at ? iso(row.completed_at) : null,
      uploaded: row.uploaded,
    };
  }

  async function lookups(): Promise<AssayQcLookups> {
    const pool = await getPool(env);
    const [lots, plastics, instruments] = await Promise.all([
      pool.query<{
        id: string;
        lab_id: string | null;
        lot_code: string;
        manufacturer_lot: string | null;
        batch_number: string | null;
        expiry_date: string | null;
        name: string;
        brand_name: string | null;
        catalog_number: string | null;
      }>(
        `select l.id, l.lab_id, l.lot_code, l.manufacturer_lot, l.batch_number, l.expiry_date,
                c.name, c.brand_name, c.catalog_number
           from public.inventory_lots l
           join public.inventory_catalog_items c on c.id = l.catalog_item_id
          where l.status = 'active'
          order by c.name, l.lab_id, l.lot_code`,
      ),
      pool.query<{
        id: string;
        stock_code: string;
        manufacturer: string;
        size_label: string;
        name: string;
        brand_name: string | null;
        catalog_number: string | null;
      }>(
        `select s.id, s.stock_code, s.manufacturer, s.size_label,
                c.name, c.brand_name, c.catalog_number
           from public.inventory_plastic_stock s
           join public.inventory_catalog_items c on c.id = s.catalog_item_id
          where s.status = 'active'
          order by c.name, s.stock_code`,
      ),
      pool.query<{
        id: string;
        description: string;
        make: string;
        id_no: string;
        calibration_due: string | null;
      }>(
        `select id, description, make, id_no, calibration_due
           from public.inventory_instruments
          where status = 'active'
          order by description, id_no`,
      ),
    ]);
    return {
      lots: lots.rows.map((row) => ({
        lotId: row.id,
        name: row.name,
        brandName: row.brand_name ?? '',
        catalogNumber: row.catalog_number ?? '',
        labId: displayLabId(row.lab_id, row.lot_code),
        manufacturerLot: displayManufacturerLot(row.manufacturer_lot),
        batchNo: (row.batch_number ?? '').trim(),
        expiryDate: row.expiry_date ?? '',
      })),
      plastics: plastics.rows.map((row) => ({
        stockId: row.id,
        name: row.name,
        brandName: row.brand_name ?? '',
        catalogNumber: row.catalog_number ?? '',
        stockCode: row.stock_code,
        manufacturer: row.manufacturer,
        sizeLabel: row.size_label,
      })),
      instruments: instruments.rows.map((row) => ({
        instrumentId: row.id,
        description: row.description,
        make: row.make,
        idNo: row.id_no,
        calibrationDue: row.calibration_due ?? '',
      })),
    };
  }

  function refreshLot(
    selection: AssayQcLotSelection | null,
    available: AssayQcLotSelection[],
    label: string,
    required: boolean,
  ): AssayQcLotSelection | null {
    if (!selection?.lotId) {
      if (required) throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
      return null;
    }
    const match = available.find((item) => item.lotId === selection.lotId);
    if (!match) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${label} is not an active inventory lot.`,
        400,
      );
    }
    return match;
  }

  function refreshInstrument(
    selection: AssayQcInstrumentSelection,
    available: AssayQcInstrumentSelection[],
    label: string,
  ): AssayQcInstrumentSelection {
    const match = available.find((item) => item.instrumentId === selection.instrumentId);
    if (!match) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${label} is not an active inventory instrument.`,
        400,
      );
    }
    return match;
  }

  function refreshPlastic(
    selection: AssayQcPlasticSelection,
    available: AssayQcPlasticSelection[],
    label: string,
  ): AssayQcPlasticSelection {
    const match = available.find((item) => item.stockId === selection.stockId);
    if (!match) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${label} is not an active plasticware stock item.`,
        400,
      );
    }
    return match;
  }

  async function refreshPhase1(phase: AssayQcPhase1, required: boolean): Promise<AssayQcPhase1> {
    const available = await lookups();
    return {
      ...phase,
      instruments: phase.instruments.map((item, index) =>
        refreshInstrument(item, available.instruments, `Instrument ${index + 1}`),
      ),
      masterMix: refreshLot(phase.masterMix, available.lots, 'Master mix', required),
      primers: refreshLot(phase.primers, available.lots, 'Primers', required),
      otherReagent: refreshLot(phase.otherReagent, available.lots, 'Other critical reagent', false),
    };
  }

  async function refreshPhase3(phase: AssayQcPhase3): Promise<AssayQcPhase3> {
    const available = await lookups();
    return {
      ...phase,
      materials: phase.materials.map((item, index) =>
        refreshLot(item, available.lots, `Material ${index + 1}`, true)!,
      ),
      plastics: phase.plastics.map((item, index) =>
        refreshPlastic(item, available.plastics, `Plasticware ${index + 1}`),
      ),
      instruments: phase.instruments.map((item, index) =>
        refreshInstrument(item, available.instruments, `QC form instrument ${index + 1}`),
      ),
    };
  }

  async function pdfImages(rows: ImageRow[]): Promise<AssayQcPdfImage[]> {
    const images: AssayQcPdfImage[] = [];
    for (const row of rows) {
      images.push({
        ...mapImage(row),
        bytes: await driver.readObject({
          objectKey: row.object_key,
          storageSaEmail: row.storage_sa_email,
        }),
      });
    }
    return images;
  }

  async function renderRecord(row: AssayQcRow, includeImages: boolean) {
    const mapped = await mapRecord(row);
    return renderAssayQcPdf(template(), {
      documentId: mapped.documentId,
      fileNumber: mapped.fileNumber,
      version: mapped.version,
      completedAt: mapped.completedAt ?? '',
      preparedByName: mapped.createdByName,
      phase1: mapped.phase1,
      phase2: mapped.phase2,
      phase3: mapped.phase3,
      images: includeImages ? await pdfImages(await imagesFor(row.id)) : [],
    });
  }

  return {
    list(actor: RequestUser) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        const records = await (
          await getPool(env)
        ).query<AssayQcRow>(
          `select r.*,
                  exists (
                    select 1 from public.qms_completed_audits a
                     where a.form_issue_id = r.form_issue_id and a.is_complete
                  ) as uploaded
             from public.qms_assay_qc_records r
            where r.department_id = $1 and r.created_by = $2
            order by (r.status = 'draft') desc, r.started_at desc`,
          [departmentId, actor.employeeId],
        );
        const person = await employee(actor);
        return {
          records: await Promise.all(records.rows.map((row) => mapRecord(row))),
          technician: person.name,
        };
      });
    },

    get(actor: RequestUser, id: string) {
      return withMigrationErrors(async () => mapRecord(await load(actor, id)));
    },

    lookups(actor: RequestUser) {
      return withMigrationErrors(async () => {
        await department(actor);
        return lookups();
      });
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
            [departmentId, year, ASSAY_QC_CODE],
          );
          const fileNumber = file.rows[0]?.file_number;
          if (!fileNumber) {
            throw new AppError(
              API_ERROR_CODES.SERVICE_UNAVAILABLE,
              'Assay Specific QC File ID is not available. Apply migration 140_qms_assay_specific_qc.sql.',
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
              [ASSAY_QC_CODE, year],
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
               ) used where upper(code) = upper($1) limit 1`,
              [documentId],
            );
            if (used.rows.length === 0) break;
          }

          const inserted = await client.query<{ id: string }>(
            `insert into public.qms_assay_qc_records
               (department_id, created_by, created_by_name, created_by_designation,
                financial_year, sequence_no, file_number, document_id, version, phase1)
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
              JSON.stringify(emptyPhase1(person.name)),
            ],
          );
          return inserted.rows[0]!.id;
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_assay_qc.start',
          entityType: 'qms_assay_qc_record',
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
        const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
        const completePhase = body.completePhase;
        if (
          completePhase !== undefined &&
          completePhase !== 1 &&
          completePhase !== 2 &&
          completePhase !== 3
        ) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phase must be 1, 2, or 3.', 400);
        }
        await transaction(async (client) => {
          const locked = await client.query<AssayQcRow>(
            `select * from public.qms_assay_qc_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Assay QC record not found.', 404);
          if (row.status !== 'draft') {
            throw new AppError(API_ERROR_CODES.CONFLICT, 'This Assay QC record is already completed.', 409);
          }

          let phase1 = restoreAssayQcPhase1(row.phase1, row.created_by_name);
          let phase2 = restoreAssayQcPhase2(row.phase2, phase1.targetCount || 0);
          let phase3 = restoreAssayQcPhase3(row.phase3);
          let completedPhase = row.completed_phase;

          if (body.phase1 !== undefined) {
            const required = completePhase === 1 || completedPhase >= 1;
            phase1 = parseAssayQcPhase1(body.phase1, required);
            if (phase1.instruments.length || phase1.masterMix || phase1.primers || phase1.otherReagent) {
              phase1 = await refreshPhase1(phase1, required);
            }
            if (phase2.rows.length !== phase1.targetCount) {
              phase2 = restoreAssayQcPhase2(phase2, phase1.targetCount || 0);
            }
          }
          if (body.phase2 !== undefined) {
            if (completedPhase < 1 && completePhase !== 2) {
              throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phase 1 before saving phase 2.', 400);
            }
            phase2 = parseAssayQcPhase2(body.phase2, phase1.targetCount, completePhase === 2 || completedPhase >= 2);
          }
          if (body.phase3 !== undefined) {
            if (completedPhase < 2 && completePhase !== 3) {
              throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phase 2 before saving phase 3.', 400);
            }
            phase3 = parseAssayQcPhase3(body.phase3, completePhase === 3 || completedPhase >= 3);
            if (phase3.materials.length || phase3.plastics.length || phase3.instruments.length) {
              phase3 = await refreshPhase3(phase3);
            }
          }

          if (completePhase === 1) {
            phase1 = await refreshPhase1(parseAssayQcPhase1(body.phase1 ?? phase1, true), true);
            completedPhase = Math.max(completedPhase, 1);
            phase2 = restoreAssayQcPhase2(phase2, phase1.targetCount);
          }
          if (completePhase === 2) {
            if (completedPhase < 1) {
              throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phase 1 first.', 400);
            }
            phase2 = parseAssayQcPhase2(body.phase2 ?? phase2, phase1.targetCount, true);
            completedPhase = Math.max(completedPhase, 2);
          }
          if (completePhase === 3) {
            if (completedPhase < 2) {
              throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phase 2 first.', 400);
            }
            phase3 = await refreshPhase3(parseAssayQcPhase3(body.phase3 ?? phase3, true));
            completedPhase = Math.max(completedPhase, 3);
          }

          await client.query(
            `update public.qms_assay_qc_records
                set phase1 = $2::jsonb, phase2 = $3::jsonb, phase3 = $4::jsonb,
                    completed_phase = $5, updated_at = now()
              where id = $1`,
            [id, JSON.stringify(phase1), JSON.stringify(phase2), JSON.stringify(phase3), completedPhase],
          );
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_assay_qc.save',
          entityType: 'qms_assay_qc_record',
          entityId: id,
          newValues: { completePhase: completePhase ?? null },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    async createImageUpload(
      actor: RequestUser,
      id: string,
      input: { fileName: string; contentType: string; sizeBytes: number; publicApiBase: string },
      meta: RequestMeta,
    ) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'draft') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'Images can be added only while the draft is open.', 409);
        }
        if (row.completed_phase < 3) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phase 3 before uploading images.', 400);
        }
        const existing = await imagesFor(id);
        if (existing.length >= ASSAY_QC_MAX_IMAGES) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `Upload at most ${ASSAY_QC_MAX_IMAGES} images.`, 400);
        }
        const contentType = input.contentType.trim().toLowerCase();
        if (!IMAGE_TYPES.has(contentType)) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Upload a PNG or JPEG image.', 400);
        }
        if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > QMS_MAX_UPLOAD_BYTES) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Image size must be between 1 byte and 25 MB.', 400);
        }
        const department = await (
          await getPool(env)
        ).query<{ gcs_folder_prefix: string; storage_sa_email: string }>(
          'select gcs_folder_prefix, storage_sa_email from public.qms_departments where id = $1',
          [row.department_id],
        );
        const dept = department.rows[0];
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
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to create the image upload.', 500);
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
          action: 'qms_assay_qc.image_upload_url',
          entityType: 'qms_assay_qc_record',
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

    async completeImageUpload(actor: RequestUser, id: string, objectId: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'draft') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'Images can be added only while the draft is open.', 409);
        }
        if (!UUID.test(objectId)) {
          throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Image upload not found.', 404);
        }
        const { data: object, error } = await supabase
          .from('qms_storage_objects')
          .select('*')
          .eq('id', objectId)
          .maybeSingle();
        if (error || !object) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Image upload not found.', 404);
        if (object.department_id !== row.department_id || object.uploaded_by !== actor.employeeId) {
          throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot complete this image upload.', 403);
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
        const existing = await imagesFor(id);
        if (existing.some((image) => image.storage_object_id === objectId)) {
          return mapRecord(await load(actor, id));
        }
        const sortOrder = existing.length + 1;
        await (
          await getPool(env)
        ).query(
          `insert into public.qms_assay_qc_images
             (record_id, storage_object_id, object_key, file_name, content_type, size_bytes, sort_order)
           values ($1,$2,$3,$4,$5,$6,$7)`,
          [
            id,
            objectId,
            object.object_key,
            object.original_file_name,
            object.content_type,
            completed.sizeBytes,
            sortOrder,
          ],
        );
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_assay_qc.image_complete',
          entityType: 'qms_assay_qc_record',
          entityId: id,
          newValues: { objectId, sortOrder },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    async deleteImage(actor: RequestUser, id: string, imageId: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'draft') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'Images can be removed only while the draft is open.', 409);
        }
        await transaction(async (client) => {
          const deleted = await client.query(
            `delete from public.qms_assay_qc_images
              where id = $1 and record_id = $2
              returning id`,
            [imageId, id],
          );
          if (deleted.rows.length === 0) {
            throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Image not found.', 404);
          }
          const remaining = await client.query<{ id: string }>(
            `select id from public.qms_assay_qc_images where record_id = $1 order by sort_order`,
            [id],
          );
          await client.query(
            `update public.qms_assay_qc_images set sort_order = sort_order + 1000 where record_id = $1`,
            [id],
          );
          for (const [index, image] of remaining.rows.entries()) {
            await client.query('update public.qms_assay_qc_images set sort_order = $2 where id = $1', [
              image.id,
              index + 1,
            ]);
          }
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_assay_qc.image_delete',
          entityType: 'qms_assay_qc_record',
          entityId: id,
          newValues: { imageId },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    complete(actor: RequestUser, id: string, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        await transaction(async (client) => {
          const locked = await client.query<AssayQcRow>(
            `select * from public.qms_assay_qc_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Assay QC record not found.', 404);
          if (row.status !== 'draft') {
            throw new AppError(API_ERROR_CODES.CONFLICT, 'This Assay QC record is already completed.', 409);
          }
          if (row.completed_phase < 3) {
            throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Complete phases 1 to 3 before finishing the form.', 400);
          }
          const images = await client.query<{ count: string }>(
            'select count(*)::text as count from public.qms_assay_qc_images where record_id = $1',
            [id],
          );
          if (Number(images.rows[0]?.count ?? 0) < 1) {
            throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Upload at least one labelled image.', 400);
          }
          const form = template();
          const completedAt = new Date().toISOString();
          const phase1 = restoreAssayQcPhase1(row.phase1, row.created_by_name);
          const title = `${form.name} -- Assay ${phase1.assay} -- ${phase1.patientLabId}`;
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
              ASSAY_QC_CODE,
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
                kind: 'assay-qc',
                phase1: restoreAssayQcPhase1(row.phase1, row.created_by_name),
                phase2: restoreAssayQcPhase2(row.phase2, phase1.targetCount),
                phase3: restoreAssayQcPhase3(row.phase3),
                images: (await imagesFor(id)).map((image) => ({
                  objectKey: image.object_key,
                  fileName: image.file_name,
                  contentType: image.content_type,
                  storageSaEmail: image.storage_sa_email,
                })),
              }),
            ],
          );
          const issue = issued.rows[0];
          if (!issue || issue.document_id !== row.document_id || issue.file_number !== row.file_number) {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'The Assay QC file mapping has changed. Contact an administrator before completing this form.',
              409,
            );
          }
          await client.query(
            `update public.qms_assay_qc_records
                set status = 'completed', completed_phase = 4, form_issue_id = $2,
                    completed_at = $3, updated_at = now()
              where id = $1`,
            [id, issue.id, completedAt],
          );
        });
        const completed = await load(actor, id);
        await renderRecord(completed, true);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_assay_qc.complete',
          entityType: 'qms_assay_qc_record',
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
        const pdf = await renderRecord(row, row.status === 'completed' || row.completed_phase >= 3);
        return { pdf, documentId: row.document_id, fileNumber: row.file_number };
      });
    },

    async renderIssued(rawPayload: unknown, identity: { documentId: string; fileNumber: string }, meta: {
      version: string;
      completedAt: string;
      preparedByName: string;
    }) {
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This Assay QC copy cannot be previewed.', 409);
      }
      const payload = rawPayload as {
        kind?: string;
        phase1?: unknown;
        phase2?: unknown;
        phase3?: unknown;
        images?: Array<{ objectKey: string; fileName: string; contentType: string; storageSaEmail: string }>;
      };
      if (payload.kind !== 'assay-qc') {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This Assay QC copy cannot be previewed.', 409);
      }
      const phase1 = restoreAssayQcPhase1(payload.phase1, meta.preparedByName);
      const images: AssayQcPdfImage[] = [];
      for (const [index, image] of (payload.images ?? []).entries()) {
        images.push({
          id: `${index + 1}`,
          fileName: image.fileName,
          contentType: image.contentType,
          sizeBytes: 1,
          sortOrder: index + 1,
          bytes: await driver.readObject({
            objectKey: image.objectKey,
            storageSaEmail: image.storageSaEmail,
          }),
        });
      }
      return renderAssayQcPdf(template(), {
        documentId: identity.documentId,
        fileNumber: identity.fileNumber,
        version: meta.version,
        completedAt: meta.completedAt,
        preparedByName: meta.preparedByName,
        phase1,
        phase2: restoreAssayQcPhase2(payload.phase2, phase1.targetCount),
        phase3: restoreAssayQcPhase3(payload.phase3),
        images,
      });
    },
  };
}
