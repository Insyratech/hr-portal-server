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
import { financialYearLabel, formatFileNumber, QMS_FORM_TEMPLATES } from './form-templates';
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
};

export type QmsFileDocument = {
  id: string;
  documentId: string;
  documentTitle: string;
  documentType: string;
  controlStatus: string;
  createdAt: string;
  registeredDocumentId: string | null;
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
};

type DocumentRow = {
  document_id: string;
  document_title: string;
  document_type: string;
  control_status: string;
  created_at: string;
  registered_document_id: string | null;
};

const DEPARTMENT_FILE_TYPES = [
  { series: '001', name: 'policies', type: 'POLICY' },
  { series: '002', name: 'standard operating procedures', type: 'SOP' },
  { series: '003', name: 'plans', type: 'PLAN' },
  { series: '004', name: 'reports', type: 'REPORT' },
  { series: '005', name: 'general documents', type: 'DOCUMENT' },
  { series: '006', name: 'forms', type: 'FORM' },
  { series: '007', name: 'registers', type: 'REGISTER' },
  { series: '008', name: 'manuals', type: 'MANUAL' },
  { series: '009', name: 'records', type: 'RECORDS' },
  { series: '010', name: 'templates', type: 'TEMPLATE' },
  { series: '011', name: 'schedules', type: 'SCHEDULE' },
];

const DEPARTMENT_FILE_NUMBERING = new Map<string, { prefix: string; label: string }>([
  ['MANAGEMENT', { prefix: 'MGMT', label: 'Management' }],
  ['QA', { prefix: 'QA', label: 'Quality Assurance (QA)' }],
  ['HR', { prefix: 'HR', label: 'Human Resources (HR)' }],
  ['FACILITIES', { prefix: 'LAB', label: 'Facilities and Laboratory Safety' }],
  ['EQUIPMENT_TECHNICAL', { prefix: 'EQP', label: 'Equipment and Technical Documentation' }],
  ['QC_STORES', { prefix: 'RGNT', label: 'Reagent and Consumable Management (QC/Stores)' }],
  ['SAMPLE_MANAGEMENT', { prefix: 'SMP', label: 'Sample Management' }],
  ['RD', { prefix: 'RD', label: 'R&D and Molecular Diagnostics' }],
  ['QC', { prefix: 'QC', label: 'Quality Control (QC)' }],
  ['TESTING', { prefix: 'TEST', label: 'Testing and Reporting' }],
  ['IT_LIS', { prefix: 'IT', label: 'IT & LIS' }],
]);

const FILE_SELECT = `
  select f.id, f.department_id, d.name as department_name, f.file_number, f.file_name,
         f.file_type, f.financial_year, f.document_count, f.last_document_at, f.created_at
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
        const department = access.departments.find((item) => item.id === departmentId);
        const financialYear = financialYearLabel(new Date());

        if (department) {
          const seeds = new Map<string, { fileNumber: string; name: string; type: string }>();
          const numbering = DEPARTMENT_FILE_NUMBERING.get(department.code);
          if (numbering) {
            for (const file of DEPARTMENT_FILE_TYPES) {
              const fileNumber = `30M/${financialYear}/${numbering.prefix}/${file.series}`;
              seeds.set(fileNumber, {
                fileNumber,
                name: `${numbering.label} ${file.name}`,
                type: file.type,
              });
            }
          }
          for (const template of QMS_FORM_TEMPLATES) {
            if (template.departmentCode !== department.code) continue;
            const fileNumber = formatFileNumber(template, financialYear);
            seeds.set(fileNumber, {
              fileNumber,
              name: template.fileName,
              type: template.documentType,
            });
          }
          if (seeds.size > 0) {
            await pool.query(
              `insert into public.qms_files
                 (department_id, file_number, file_name, file_type, financial_year)
               select $1::uuid, seed."fileNumber", seed.name, seed.type, $2::text
                 from jsonb_to_recordset($3::jsonb) as seed("fileNumber" text, name text, type text)
                order by seed."fileNumber"
               on conflict (department_id, file_number) do nothing`,
              [departmentId, financialYear, JSON.stringify([...seeds.values()])],
            );
          }
        }

        const result = await pool.query<FileRow>(
          `${FILE_SELECT}
            where f.department_id = $1
            order by f.financial_year desc nulls last, f.file_number asc`,
          [departmentId],
        );
        return result.rows.map(mapFile);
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
                  d.id as registered_document_id
             from (select * from public.qms_form_issues where qms_file_id = $1) i
             full outer join (select * from public.qms_documents where qms_file_id = $1) d
               on upper(d.document_code) = upper(i.document_id)
             left join public.qms_document_types t on t.id = d.document_type_id
            order by 5 desc, 1 asc`,
          [id],
        );
        return result.rows.map((row) => ({
          id: row.document_id,
          documentId: row.document_id,
          documentTitle: row.document_title,
          documentType: row.document_type,
          controlStatus: row.control_status,
          createdAt: row.created_at,
          registeredDocumentId: row.registered_document_id,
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
