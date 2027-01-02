import type { PoolClient } from 'pg';
import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { assertCanAccessQmsDepartment, type RequestMeta } from './access';
import {
  isBmrCode,
  parseBmrInitial,
  parseBmrQc,
  type BmrCode,
  type BmrInitialData,
  type BmrQcData,
} from './bmr';
import { renderBmrPdf } from './bmr-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';
import { loadQmsPortalAccess } from './portal-access';

type BmrRow = {
  id: string;
  department_id: string;
  template_code: string;
  created_by: string;
  created_by_name: string;
  created_by_designation: string;
  financial_year: string;
  sequence_no: number;
  file_number: string;
  document_id: string;
  version: string;
  status: 'processing' | 'completed';
  initial_data: BmrInitialData;
  qc_data: BmrQcData | null;
  form_issue_id: string | null;
  started_at: string | Date;
  completed_at: string | Date | null;
  uploaded: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_BMR = `
  select b.*,
         exists (
           select 1 from public.qms_completed_audits a
            where a.form_issue_id = b.form_issue_id and a.is_complete
         ) as uploaded
    from public.qms_bmr_records b`;

function iso(value: string | Date): string {
  return new Date(value).toISOString();
}

function mapBmr(row: BmrRow) {
  return {
    id: row.id,
    departmentId: row.department_id,
    templateCode: row.template_code,
    fileNumber: row.file_number,
    documentId: row.document_id,
    version: row.version,
    status: row.status,
    initial: row.initial_data,
    qc: row.qc_data,
    startedAt: iso(row.started_at),
    completedAt: row.completed_at ? iso(row.completed_at) : null,
    uploaded: row.uploaded,
  };
}

function requireBmrCode(code: string): BmrCode {
  if (!isBmrCode(code)) {
    throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR form not found.', 404);
  }
  return code;
}

function template(code: string) {
  const result = findFormTemplate(requireBmrCode(code));
  if (!result) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'BMR template is not configured.', 500);
  }
  return result;
}

async function withMigrationErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === '42P01' || code === '42703') {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'BMR is not migrated yet. Apply migration 155_qms_bmr_testing_production.sql.',
        503,
      );
    }
    throw error;
  }
}

export function createQmsBmrService(supabase: HrDataClient, env: Env) {
  async function department(actor: RequestUser, code: string) {
    const access = await loadQmsPortalAccess(supabase, actor);
    const pool = await getPool(env);
    const result = await pool.query<{ id: string }>(
      'select id from public.qms_departments where code = $1 and is_active',
      [template(code).departmentCode],
    );
    const id = result.rows[0]?.id;
    if (!id) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR department is not configured.', 404);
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

  async function load(actor: RequestUser, id: string): Promise<BmrRow> {
    if (!UUID.test(id)) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR not found.', 404);
    }
    const result = await (
      await getPool(env)
    ).query<BmrRow>(`${SELECT_BMR} where b.id = $1 and b.created_by = $2`, [id, actor.employeeId]);
    const row = result.rows[0];
    if (!row) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR not found.', 404);
    if (!row.template_code) {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'BMR is not migrated yet. Apply migration 155_qms_bmr_testing_production.sql.',
        503,
      );
    }
    if (!isBmrCode(row.template_code)) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR not found.', 404);
    }
    const departmentId = await department(actor, row.template_code);
    if (row.department_id !== departmentId) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR not found.', 404);
    }
    return row;
  }

  async function employee(actor: RequestUser) {
    const result = await (
      await getPool(env)
    ).query<{
      full_name: string;
      employee_code: string;
      designation: string | null;
    }>(
      `select e.full_name, e.employee_code, d.name as designation
         from public.employees e
         left join public.designations d on d.id = e.designation_id
        where e.id = $1`,
      [actor.employeeId],
    );
    const row = result.rows[0];
    if (!row) throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Employee record not found.', 403);
    return {
      name: row.full_name.trim() || actor.fullName,
      employeeNumber: row.employee_code ?? '',
      designation: row.designation ?? '',
    };
  }

  return {
    list(actor: RequestUser, code: string) {
      return withMigrationErrors(async () => {
        const form = template(code);
        const departmentId = await department(actor, form.code);
        const pool = await getPool(env);
        const records = await pool.query<BmrRow>(
          `${SELECT_BMR}
            where b.department_id = $1 and b.created_by = $2 and b.template_code = $3
            order by (b.status = 'processing') desc, b.started_at desc`,
          [departmentId, actor.employeeId, form.code],
        );
        const person = await employee(actor);
        return {
          records: records.rows.map(mapBmr),
          operator: {
            name: person.name,
            employeeNumber: person.employeeNumber,
            role: person.designation,
          },
        };
      });
    },

    get(actor: RequestUser, id: string) {
      return withMigrationErrors(async () => mapBmr(await load(actor, id)));
    },

    start(actor: RequestUser, raw: unknown, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const body = raw && typeof raw === 'object' ? (raw as { templateCode?: unknown }) : {};
        if (typeof body.templateCode !== 'string') {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'BMR form is required.', 400);
        }
        const form = template(body.templateCode);
        const departmentId = await department(actor, form.code);
        const initial = parseBmrInitial(raw);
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
            [departmentId, year, form.code],
          );
          const fileNumber = file.rows[0]?.file_number;
          if (!fileNumber) {
            throw new AppError(
              API_ERROR_CODES.SERVICE_UNAVAILABLE,
              'BMR File ID is not available. Apply migration 155_qms_bmr_testing_production.sql.',
              503,
            );
          }

          let sequence: number;
          let documentId: string;
          for (;;) {
            const allocated = await client.query<{ sequence: number }>(
              `insert into public.qms_form_counters (template_code, financial_year, next_sequence)
               values ($1, $2, 2)
               on conflict (template_code, financial_year)
               do update set next_sequence = public.qms_form_counters.next_sequence + 1,
                             updated_at = now()
               returning next_sequence - 1 as sequence`,
              [form.code, year],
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
            `insert into public.qms_bmr_records
               (department_id, template_code, created_by, created_by_name, created_by_designation,
                financial_year, sequence_no, file_number, document_id, version, initial_data)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
             returning id`,
            [
              departmentId,
              form.code,
              actor.employeeId,
              person.name,
              person.designation,
              year,
              sequence,
              fileNumber,
              documentId,
              form.version,
              JSON.stringify(initial),
            ],
          );
          return inserted.rows[0]!.id;
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_bmr.start',
          entityType: 'qms_bmr_record',
          entityId: id,
          newValues: { status: 'processing' },
          ...meta,
        });
        return mapBmr(await load(actor, id));
      });
    },

    complete(actor: RequestUser, id: string, raw: unknown, meta: RequestMeta) {
      return withMigrationErrors(async () => {
        const existing = await load(actor, id);
        const departmentId = existing.department_id;
        const qc = parseBmrQc(raw);
        await transaction(async (client) => {
          const locked = await client.query<BmrRow>(
            `select * from public.qms_bmr_records
              where id = $1 and department_id = $2 and created_by = $3
              for update`,
            [id, departmentId, actor.employeeId],
          );
          const row = locked.rows[0];
          if (!row) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'BMR not found.', 404);
          if (row.status !== 'processing') {
            throw new AppError(API_ERROR_CODES.CONFLICT, 'This BMR is already completed.', 409);
          }
          const form = template(row.template_code);
          const completedAt = new Date().toISOString();
          renderBmrPdf(form, {
            documentId: row.document_id,
            fileNumber: row.file_number,
            version: row.version,
            completedAt,
            preparedByName: row.created_by_name,
            preparedByDesignation: row.created_by_designation,
            initial: row.initial_data,
            qc,
          });
          const title = `${form.name} -- ${row.initial_data.reagentName} (${row.initial_data.batchId})`;
          const issued = await client.query<{
            id: string;
            document_id: string;
            file_number: string;
          }>(
            `insert into public.qms_form_issues (
               template_code, department_id, financial_year, sequence_no, file_number, document_id,
               document_title, department_label, document_type, version, control_status,
               responsible_employee_id, responsible_name, downloaded_by_employee_id,
               downloaded_by_name, downloaded_at, form_payload
             ) values (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Issued',$11,$12,$11,$12,$13,$14::jsonb
             ) returning id, document_id, file_number`,
            [
              form.code,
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
              JSON.stringify({ kind: 'bmr', initial: row.initial_data, qc }),
            ],
          );
          const issue = issued.rows[0];
          if (
            !issue ||
            issue.document_id !== row.document_id ||
            issue.file_number !== row.file_number
          ) {
            throw new AppError(
              API_ERROR_CODES.CONFLICT,
              'The BMR file mapping has changed. Contact an administrator before completing this BMR.',
              409,
            );
          }
          await client.query(
            `update public.qms_bmr_records
                set status = 'completed', qc_data = $2::jsonb, form_issue_id = $3, completed_at = $4
              where id = $1`,
            [id, JSON.stringify(qc), issue.id, completedAt],
          );
        });
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_bmr.complete',
          entityType: 'qms_bmr_record',
          entityId: id,
          newValues: { status: 'completed' },
          ...meta,
        });
        return mapBmr(await load(actor, id));
      });
    },

    download(actor: RequestUser, id: string) {
      return withMigrationErrors(async () => {
        const row = await load(actor, id);
        if (row.status !== 'completed' || !row.qc_data || !row.completed_at) {
          throw new AppError(
            API_ERROR_CODES.CONFLICT,
            'Complete the QC results before downloading the BMR report.',
            409,
          );
        }
        const pdf = renderBmrPdf(template(row.template_code), {
          documentId: row.document_id,
          fileNumber: row.file_number,
          version: row.version,
          completedAt: iso(row.completed_at),
          preparedByName: row.created_by_name,
          preparedByDesignation: row.created_by_designation,
          initial: row.initial_data,
          qc: row.qc_data,
        });
        return { pdf, documentId: row.document_id, fileNumber: row.file_number };
      });
    },
  };
}
