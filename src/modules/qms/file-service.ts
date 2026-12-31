import type { Env } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { getPool } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import {
  assertCanAccessQmsDepartment,
  assertIsQmsHighAuthority,
  type RequestMeta,
} from './access';
import { financialYearLabel } from './form-templates';
import { loadQmsPortalAccess } from './portal-access';

export type QmsFile = {
  id: string;
  departmentId: string;
  departmentName: string;
  fileNumber: string;
  fileName: string;
  fileType: string;
  financialYear: string | null;
  documentCount: number;
  lastDocumentAt: string | null;
  createdAt: string;
  fileKey: string | null;
};

export type QmsFileDocument = {
  id: string;
  documentId: string;
  documentTitle: string;
  documentType: string;
  controlStatus: string;
  createdAt: string;
  registeredDocumentId: string | null;
  registeredVersionId: string | null;
  issueId: string | null;
};

type FileRow = {
  id: string;
  department_id: string;
  department_name: string;
  file_number: string;
  file_name: string;
  file_type: string;
  financial_year: string | null;
  document_count: number;
  last_document_at: string | null;
  created_at: string;
  file_key: string | null;
};

type DocumentRow = {
  document_id: string;
  document_title: string;
  document_type: string;
  control_status: string;
  created_at: string;
  registered_document_id: string | null;
  registered_version_id: string | null;
  issue_id: string | null;
};

const FILE_SELECT = `
  select f.id, f.department_id, d.name as department_name, f.file_number, f.file_name,
         f.file_type, f.financial_year, f.document_count, f.last_document_at, f.created_at,
         f.file_key
    from public.qms_files f
    join public.qms_departments d on d.id = f.department_id`;

function mapFile(row: FileRow): QmsFile {
  return {
    id: row.id,
    departmentId: row.department_id,
    departmentName: row.department_name,
    fileNumber: row.file_number,
    fileName: row.file_name,
    fileType: row.file_type,
    financialYear: row.financial_year,
    documentCount: Number(row.document_count),
    lastDocumentAt: row.last_document_at,
    createdAt: row.created_at,
    fileKey: row.file_key,
  };
}

async function withFileErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as { code?: string })?.code === '42P01') {
      throw new AppError(
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
        'QMS file register is not migrated yet. Apply migration 121_qms_files.sql.',
        503,
      );
    }
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to access the QMS file register.', 500);
  }
}

export function createQmsFileService(supabase: HrDataClient, env: Env) {
  async function getFile(actor: RequestUser, id: string): Promise<QmsFile> {
    const access = await loadQmsPortalAccess(supabase, actor);
    const pool = await getPool(env);
    const result = await pool.query<FileRow>(`${FILE_SELECT} where f.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS file not found.', 404);
    }
    assertCanAccessQmsDepartment(access, row.department_id);
    return mapFile(row);
  }

  return {
    listFiles(actor: RequestUser, departmentId: string): Promise<QmsFile[]> {
      return withFileErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertCanAccessQmsDepartment(access, departmentId);
        const pool = await getPool(env);
        await pool.query('select public.qms_seed_department_files($1::uuid, $2::text)', [
          departmentId,
          financialYearLabel(new Date()),
        ]);

        const result = await pool.query<FileRow>(
          `${FILE_SELECT}
            where f.department_id = $1
            order by f.financial_year desc nulls last, f.file_number asc`,
          [departmentId],
        );
        return result.rows.map(mapFile);
      });
    },

    previewFile(
      actor: RequestUser,
      input: {
        departmentId: string;
        documentTypeId: string;
        documentName: string;
        documentCode?: string;
      },
    ): Promise<{ fileNumber: string; fileName: string; isNew: boolean } | null> {
      return withFileErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertCanAccessQmsDepartment(access, input.departmentId);
        const pool = await getPool(env);
        const result = await pool.query<{
          file_number: string;
          file_name: string;
          is_new: boolean;
        }>(
          `select coalesce(
                    case when f.financial_year = context.year then f.file_number
                         when f.id is not null then
                           '30M/' || context.year || '/' || public.qms_department_file_prefix($1::uuid)
                           || '/' || substring(f.file_number from '/([0-9]+)$')
                    end,
                    public.qms_next_file_number($1::uuid, context.year)
                  ) as file_number,
                  coalesce(f.file_name, btrim($3::text)) as file_name,
                  f.id is null as is_new
             from (
               select public.qms_document_file_year($1::uuid, $4::text, now()) as year,
                      upper(t.code) as type
                 from public.qms_document_types t
                where t.id = $2::uuid
             ) context
             left join public.qms_files f
               on f.id = public.qms_find_document_file(
                 $1::uuid, $3::text, context.type, context.year, nullif($4::text, '')
               )
            where public.qms_department_file_prefix($1::uuid) is not null`,
          [input.departmentId, input.documentTypeId, input.documentName, input.documentCode ?? ''],
        );
        const row = result.rows[0];
        return row
          ? { fileNumber: row.file_number, fileName: row.file_name, isNew: row.is_new }
          : null;
      });
    },

    listDocuments(actor: RequestUser, id: string): Promise<QmsFileDocument[]> {
      return withFileErrors(async () => {
        await getFile(actor, id);
        const pool = await getPool(env);
        const result = await pool.query<DocumentRow>(
          `select coalesce(i.document_id, d.document_code) as document_id,
                  coalesce(i.document_title, d.document_name) as document_title,
                  coalesce(i.document_type, upper(t.code)) as document_type,
                  coalesce(i.control_status, d.lifecycle_status) as control_status,
                  coalesce(i.downloaded_at, d.created_at) as created_at,
                  d.id as registered_document_id,
                  d.current_version_id as registered_version_id,
                  i.id as issue_id
             from (select * from public.qms_form_issues where qms_file_id = $1) i
             full outer join (select * from public.qms_documents where qms_file_id = $1) d
               on upper(d.document_code) = upper(i.document_id)
             left join public.qms_document_types t on t.id = d.document_type_id
            order by 5 desc, 1 asc`,
          [id],
        );
        return result.rows.map((row) => ({
          id: row.issue_id ?? row.registered_document_id ?? row.document_id,
          documentId: row.document_id,
          documentTitle: row.document_title,
          documentType: row.document_type,
          controlStatus: row.control_status,
          createdAt: row.created_at,
          registeredDocumentId: row.registered_document_id,
          registeredVersionId: row.registered_version_id,
          issueId: row.issue_id,
        }));
      });
    },

    renameFile(actor: RequestUser, id: string, fileName: string, meta: RequestMeta): Promise<QmsFile> {
      return withFileErrors(async () => {
        const access = await loadQmsPortalAccess(supabase, actor);
        assertIsQmsHighAuthority(access);
        const previous = await getFile(actor, id);
        const name = fileName.trim();
        if (!name || name.length > 200) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'File name must contain between 1 and 200 characters.',
            400,
          );
        }
        const pool = await getPool(env);
        await pool.query('update public.qms_files set file_name = $1 where id = $2', [name, id]);
        await writeAuditLog(supabase, {
          actorId: actor.employeeId,
          action: 'qms_file.rename',
          entityType: 'qms_file',
          entityId: id,
          oldValues: { fileName: previous.fileName },
          newValues: { fileName: name, fileNumber: previous.fileNumber },
          ...meta,
        });
        return getFile(actor, id);
      });
    },
  };
}
