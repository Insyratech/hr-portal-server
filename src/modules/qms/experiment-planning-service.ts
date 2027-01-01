import type { PoolClient } from 'pg';
import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { istCalendar } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { displayLabId, displayManufacturerLot } from '../inventory/lot-identity';
import { assertCanAccessQmsDepartment, type RequestMeta } from './access';
import type {
  AssayQcInstrumentSelection,
  AssayQcLotSelection,
  AssayQcPlasticSelection,
} from './assay-qc';
import {
  EXPERIMENT_PLANNING_CODE,
  emptyExperimentPlanningPayload,
  parseExperimentPlanningPayload,
  restoreExperimentPlanningPayload,
  type ExperimentPlanningPayload,
} from './experiment-planning';
import { renderExperimentPlanningPdf } from './experiment-planning-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';
import { loadQmsPortalAccess } from './portal-access';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ExperimentPlanningRow = {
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
  form_issue_id: string | null;
  started_at: string | Date;
  updated_at: string | Date;
  completed_at: string | Date | null;
  uploaded: boolean;
};

export type ExperimentPlanningLookups = {
  lots: AssayQcLotSelection[];
  plastics: AssayQcPlasticSelection[];
  instruments: AssayQcInstrumentSelection[];
};

function iso(value: string | Date): string {
  return new Date(value).toISOString();
}

function todayIst(): string {
  const { year, month, day } = istCalendar();
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function template() {
  const result = findFormTemplate(EXPERIMENT_PLANNING_CODE);
  if (!result) {
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      'Experiment Planning Sheet template is not configured.',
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
        'Experiment Planning Sheet is not migrated yet. Apply migration 144_qms_experiment_planning_sheet.sql.',
        503,
      );
    }
    throw error;
  }
}

function personFrom(row: ExperimentPlanningRow) {
  return {
    name: row.created_by_name,
    designation: row.created_by_designation,
    employeeId: '',
  };
}

export function createQmsExperimentPlanningService(supabase: HrDataClient, env: Env) {
  async function department(actor: RequestUser) {
    const access = await loadQmsPortalAccess(supabase, actor);
    const pool = await getPool(env);
    const result = await pool.query<{ id: string }>(
      'select id from public.qms_departments where code = $1 and is_active',
      [template().departmentCode],
    );
    const id = result.rows[0]?.id;
    if (!id) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'R&D department is not configured.', 404);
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

  async function load(actor: RequestUser, id: string): Promise<ExperimentPlanningRow> {
    const departmentId = await department(actor);
    if (!UUID.test(id)) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Experiment Planning Sheet not found.', 404);
    }
    const result = await (
      await getPool(env)
    ).query<ExperimentPlanningRow>(
      `select r.*,
              exists (
                select 1 from public.qms_completed_audits a
                 where a.form_issue_id = r.form_issue_id and a.is_complete
              ) as uploaded
         from public.qms_experiment_planning_records r
        where r.id = $1 and r.department_id = $2 and r.created_by = $3`,
      [id, departmentId, actor.employeeId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Experiment Planning Sheet not found.', 404);
    }
    return row;
  }

  function mapRecord(row: ExperimentPlanningRow) {
    return {
      id: row.id,
      departmentId: row.department_id,
      fileNumber: row.file_number,
      documentId: row.document_id,
      version: row.version,
      status: row.status,
      createdByName: row.created_by_name,
      createdByDesignation: row.created_by_designation,
      payload: restoreExperimentPlanningPayload(row.payload, personFrom(row)),
      startedAt: iso(row.started_at),
      updatedAt: iso(row.updated_at),
      completedAt: row.completed_at ? iso(row.completed_at) : null,
      uploaded: row.uploaded,
    };
  }

  async function lookups(): Promise<ExperimentPlanningLookups> {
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
    selection: AssayQcLotSelection,
    available: AssayQcLotSelection[],
    label: string,
  ): AssayQcLotSelection {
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

  async function refreshPayload(payload: ExperimentPlanningPayload): Promise<ExperimentPlanningPayload> {
    if (!payload.reagents.length && !payload.instruments.length && !payload.plastics.length) {
      return payload;
    }
    const available = await lookups();
    return {
      ...payload,
      reagents: payload.reagents.map((item, index) =>
        refreshLot(item, available.lots, `Reagent ${index + 1}`),
      ),
      instruments: payload.instruments.map((item, index) =>
        refreshInstrument(item, available.instruments, `Instrument ${index + 1}`),
      ),
      plastics: payload.plastics.map((item, index) =>
        refreshPlastic(item, available.plastics, `Plasticware ${index + 1}`),
      ),
    };
  }

  function renderRecord(row: ExperimentPlanningRow) {
    const mapped = mapRecord(row);
    return renderExperimentPlanningPdf(template(), {
      documentId: mapped.documentId,
      fileNumber: mapped.fileNumber,
      version: mapped.version,
      payload: mapped.payload,
    });
  }

  return {
    list(actor: RequestUser) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        const records = await (
          await getPool(env)
        ).query<ExperimentPlanningRow>(
          `select r.*,
                  exists (
                    select 1 from public.qms_completed_audits a
                     where a.form_issue_id = r.form_issue_id and a.is_complete
                  ) as uploaded
             from public.qms_experiment_planning_records r
            where r.department_id = $1 and r.created_by = $2
            order by (r.status = 'draft') desc, r.started_at desc`,
          [departmentId, actor.employeeId],
        );
        return {
          records: records.rows.map((row) => mapRecord(row)),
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
            [departmentId, year, EXPERIMENT_PLANNING_CODE],
          );
          const fileNumber = file.rows[0]?.file_number;
          if (!fileNumber) {
            throw new AppError(
              API_ERROR_CODES.SERVICE_UNAVAILABLE,
              'Experiment Planning Sheet File ID is not available. Apply migration 144_qms_experiment_planning_sheet.sql.',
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
              [EXPERIMENT_PLANNING_CODE, year],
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
               ) used where upper(code) = upper($1) limit 1`,
              [documentId],
            );
            if (used.rows.length === 0) break;
          }

          const payload = {
            ...emptyExperimentPlanningPayload(person),
            date: todayIst(),
          };
          const inserted = await client.query<{ id: string }>(
            `insert into public.qms_experiment_planning_records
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
          action: 'qms_experiment_planning.start',
          entityType: 'qms_experiment_planning_record',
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
        const parsed = await refreshPayload(parseExperimentPlanningPayload(raw, false));
        await transaction(async (client) => {
          const locked = await client.query<ExperimentPlanningRow>(
            `select * from public.qms_experiment_planning_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) {
            throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Experiment Planning Sheet not found.', 404);
          }
          if (row.status !== 'draft') {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'This Experiment Planning Sheet is already completed.',
              409,
            );
          }
          await client.query(
            `update public.qms_experiment_planning_records
                set payload = $2::jsonb, updated_at = now()
              where id = $1`,
            [id, JSON.stringify(parsed)],
          );
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_experiment_planning.save',
          entityType: 'qms_experiment_planning_record',
          entityId: id,
          newValues: { status: 'draft' },
          ...meta,
        });
        return mapRecord(await load(actor, id));
      });
    },

    complete(actor: RequestUser, id: string, raw: unknown, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const departmentId = await department(actor);
        await transaction(async (client) => {
          const locked = await client.query<ExperimentPlanningRow>(
            `select * from public.qms_experiment_planning_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) {
            throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Experiment Planning Sheet not found.', 404);
          }
          if (row.status !== 'draft') {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'This Experiment Planning Sheet is already completed.',
              409,
            );
          }
          const payload = await refreshPayload(
            parseExperimentPlanningPayload(raw ?? row.payload, true),
          );
          const form = template();
          const completedAt = new Date().toISOString();
          const title = `${form.name} -- ${payload.project} -- ${payload.expNo}`;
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
              EXPERIMENT_PLANNING_CODE,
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
              JSON.stringify({ kind: 'experiment-planning', payload }),
            ],
          );
          const issue = issued.rows[0];
          if (!issue || issue.document_id !== row.document_id || issue.file_number !== row.file_number) {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'The Experiment Planning Sheet file mapping has changed. Contact an administrator before completing this form.',
              409,
            );
          }
          await client.query(
            `update public.qms_experiment_planning_records
                set payload = $2::jsonb, status = 'completed', form_issue_id = $3,
                    completed_at = $4, updated_at = now()
              where id = $1`,
            [id, JSON.stringify(payload), issue.id, completedAt],
          );
        });
        const completed = await load(actor, id);
        renderRecord(completed);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_experiment_planning.complete',
          entityType: 'qms_experiment_planning_record',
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
        return { pdf: renderRecord(row), documentId: row.document_id, fileNumber: row.file_number };
      });
    },

    renderIssued(rawPayload: unknown, identity: { documentId: string; fileNumber: string }, version: string) {
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'This Experiment Planning Sheet copy cannot be previewed.',
          409,
        );
      }
      const stored = rawPayload as { kind?: string; payload?: unknown };
      if (stored.kind !== 'experiment-planning') {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'This Experiment Planning Sheet copy cannot be previewed.',
          409,
        );
      }
      return renderExperimentPlanningPdf(template(), {
        documentId: identity.documentId,
        fileNumber: identity.fileNumber,
        version,
        payload: restoreExperimentPlanningPayload(stored.payload, {
          name: '',
          designation: '',
          employeeId: '',
        }),
      });
    },
  };
}
