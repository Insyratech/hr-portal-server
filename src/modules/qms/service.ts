import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import {
  assertCanAccessQmsDepartment,
  assertCanManageQmsAssignments,
  assertHasQmsPortalAccess,
  type RequestMeta,
} from './access';
import { loadQmsPortalAccess } from './portal-access';
import type {
  QmsAccessLevel,
  QmsAssignment,
  QmsConfidentialityLevel,
  QmsDepartment,
  QmsDocumentDetail,
  QmsDocumentLifecycleStatus,
  QmsDocumentListItem,
  QmsDocumentType,
  QmsEmployeeOption,
  QmsMyAccess,
} from './types';

type DepartmentRow = {
  id: string;
  parent_code: string | null;
  parent_name: string | null;
  code: string;
  name: string;
  gcs_folder_prefix: string;
  storage_sa_email: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

type DocumentTypeRow = {
  id: string;
  code: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

type EmployeeEmbed = {
  employee_code: string;
  full_name: string;
  email: string;
  status: string;
  deleted_at: string | null;
};

type DepartmentEmbed = {
  id: string;
  code: string;
  name: string;
  gcs_folder_prefix: string;
};

type AssignmentRow = {
  id: string;
  employee_id: string;
  access_level: QmsAccessLevel;
  department_id: string | null;
  is_active: boolean;
  notes: string;
  assigned_by: string | null;
  created_at: string;
  updated_at: string;
  employees?: EmployeeEmbed | EmployeeEmbed[] | null;
  qms_departments?: DepartmentEmbed | DepartmentEmbed[] | null;
};

type DocumentRow = {
  id: string;
  document_code: string;
  document_name: string;
  department_id: string;
  document_type_id: string;
  owner_employee_id: string | null;
  lifecycle_status: QmsDocumentLifecycleStatus;
  confidentiality_level: QmsConfidentialityLevel;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
  qms_departments?: DepartmentEmbed | DepartmentEmbed[] | null;
  qms_document_types?:
    | { id: string; code: string; name: string }
    | { id: string; code: string; name: string }[]
    | null;
  employees?:
    | { id: string; full_name: string }
    | { id: string; full_name: string }[]
    | null;
  current_version?:
    | { id: string; revision_number: number }
    | { id: string; revision_number: number }[]
    | null;
  qms_files?: { file_number: string } | { file_number: string }[] | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function mapDepartment(row: DepartmentRow): QmsDepartment {
  return {
    id: row.id,
    parentCode: row.parent_code,
    parentName: row.parent_name,
    code: row.code,
    name: row.name,
    gcsFolderPrefix: row.gcs_folder_prefix,
    storageSaEmail: row.storage_sa_email,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDocumentType(row: DocumentTypeRow): QmsDocumentType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAssignment(row: AssignmentRow): QmsAssignment {
  const employee = one(row.employees);
  const department = one(row.qms_departments);
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeCode: employee?.employee_code ?? '',
    employeeName: employee?.full_name ?? '',
    employeeEmail: employee?.email ?? '',
    accessLevel: row.access_level,
    departmentId: row.department_id,
    departmentCode: department?.code ?? null,
    departmentName: department?.name ?? null,
    isActive: row.is_active,
    notes: row.notes,
    assignedBy: row.assigned_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDocument(row: DocumentRow): QmsDocumentListItem {
  const department = one(row.qms_departments);
  const documentType = one(row.qms_document_types);
  const owner = one(row.employees);
  const currentVersion = one(row.current_version);
  const revisionNumber = currentVersion?.revision_number;
  return {
    id: row.id,
    documentCode: row.document_code,
    documentName: row.document_name,
    fileNumber: one(row.qms_files)?.file_number ?? null,
    departmentId: row.department_id,
    departmentCode: department?.code ?? '',
    departmentName: department?.name ?? '',
    documentTypeId: row.document_type_id,
    documentTypeCode: documentType?.code ?? '',
    documentTypeName: documentType?.name ?? '',
    ownerEmployeeId: row.owner_employee_id,
    ownerEmployeeName: owner?.full_name ?? null,
    lifecycleStatus: row.lifecycle_status,
    confidentialityLevel: row.confidentiality_level,
    currentVersionId: row.current_version_id,
    currentRevisionLabel:
      revisionNumber === undefined || revisionNumber === null
        ? null
        : `REV-${String(revisionNumber).padStart(2, '0')}`,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// employee_id + assigned_by both FK to employees — must disambiguate the embed.
const ASSIGNMENT_SELECT =
  '*, employees!employee_id(employee_code, full_name, email, status, deleted_at), qms_departments(id, code, name, gcs_folder_prefix)';

const DOCUMENT_SELECT =
  '*, qms_departments(id, code, name, gcs_folder_prefix), qms_document_types(id, code, name), qms_files(file_number), employees!owner_employee_id(id, full_name), current_version:qms_document_versions!qms_documents_current_version_fkey(id, revision_number)';

export function createQmsService(supabase: HrDataClient) {
  async function requireActiveEmployee(employeeId: string): Promise<void> {
    const { data, error } = await supabase
      .from('employees')
      .select('id, status, deleted_at')
      .eq('id', employeeId)
      .maybeSingle();
    if (error || !data || data.deleted_at || data.status !== 'active') {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select an active employee.', 400);
    }
  }

  async function requireActiveDepartments(departmentIds: string[]): Promise<void> {
    const unique = [...new Set(departmentIds)];
    if (unique.length === 0) return;
    const { data, error } = await supabase
      .from('qms_departments')
      .select('id, is_active')
      .in('id', unique);
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to validate departments.', 500);
    }
    const activeIds = new Set((data ?? []).filter((row) => row.is_active).map((row) => row.id));
    if (unique.some((id) => !activeIds.has(id))) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'One or more departments are invalid.', 400);
    }
  }

  async function upsertAssignmentRow(input: {
    employeeId: string;
    accessLevel: QmsAccessLevel;
    departmentId: string | null;
    notes: string;
    assignedBy: string;
  }): Promise<AssignmentRow> {
    let existingQuery = supabase
      .from('qms_user_department_roles')
      .select('id')
      .eq('employee_id', input.employeeId)
      .eq('access_level', input.accessLevel);

    if (input.accessLevel === 'HIGH_AUTHORITY') {
      existingQuery = existingQuery.is('department_id', null);
    } else {
      existingQuery = existingQuery.eq('department_id', input.departmentId!);
    }

    const { data: existing, error: existingError } = await existingQuery.maybeSingle();
    if (existingError) {
      throw new AppError(
        API_ERROR_CODES.INTERNAL_ERROR,
        existingError.message ?? 'Failed to look up QMS assignment.',
        500,
      );
    }

    const payload = {
      employee_id: input.employeeId,
      access_level: input.accessLevel,
      department_id: input.departmentId,
      is_active: true,
      notes: input.notes,
      assigned_by: input.assignedBy,
    };

    if (existing?.id) {
      const { data, error } = await supabase
        .from('qms_user_department_roles')
        .update(payload)
        .eq('id', existing.id)
        .select(ASSIGNMENT_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error?.message ?? 'Failed to update QMS assignment.',
          500,
        );
      }
      return data as AssignmentRow;
    }

    const { data, error } = await supabase
      .from('qms_user_department_roles')
      .insert(payload)
      .select(ASSIGNMENT_SELECT)
      .single();
    if (error || !data) {
      throw new AppError(
        API_ERROR_CODES.INTERNAL_ERROR,
        error?.message ?? 'Failed to create QMS assignment.',
        500,
      );
    }
    return data as AssignmentRow;
  }

  return {
    async listDepartments(actor: RequestUser, opts?: { activeOnly?: boolean }): Promise<QmsDepartment[]> {
      assertCanManageQmsAssignments(actor);
      let query = supabase.from('qms_departments').select('*').order('sort_order').order('name');
      if (opts?.activeOnly !== false) {
        query = query.eq('is_active', true);
      }
      const { data, error } = await query;
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list QMS departments.', 500);
      }
      return ((data ?? []) as DepartmentRow[]).map(mapDepartment);
    },

    async listDocumentTypes(actor: RequestUser): Promise<QmsDocumentType[]> {
      assertCanManageQmsAssignments(actor);
      const { data, error } = await supabase
        .from('qms_document_types')
        .select('*')
        .eq('is_active', true)
        .order('sort_order')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list QMS document types.', 500);
      }
      return ((data ?? []) as DocumentTypeRow[]).map(mapDocumentType);
    },

    async listEmployeeOptions(actor: RequestUser): Promise<QmsEmployeeOption[]> {
      assertCanManageQmsAssignments(actor);
      const { data, error } = await supabase
        .from('employees')
        .select('id, employee_code, full_name, email')
        .eq('status', 'active')
        .is('deleted_at', null)
        .order('full_name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list employees.', 500);
      }
      return ((data ?? []) as Array<{
        id: string;
        employee_code: string;
        full_name: string;
        email: string;
      }>).map((row) => ({
        id: row.id,
        employeeCode: row.employee_code,
        fullName: row.full_name,
        email: row.email,
      }));
    },

    async listAssignments(actor: RequestUser): Promise<QmsAssignment[]> {
      assertCanManageQmsAssignments(actor);
      const { data, error } = await supabase
        .from('qms_user_department_roles')
        .select(ASSIGNMENT_SELECT)
        .order('created_at', { ascending: false });
      if (error) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error.message || 'Failed to list QMS assignments.',
          500,
        );
      }
      return ((data ?? []) as AssignmentRow[]).map(mapAssignment);
    },

    async grantAssignments(
      actor: RequestUser,
      input: {
        employeeId: string;
        highAuthority?: boolean;
        departmentIds?: string[];
        notes?: string;
      },
      meta: RequestMeta,
    ): Promise<QmsAssignment[]> {
      assertCanManageQmsAssignments(actor);
      if (!input.employeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Employee is required.', 400);
      }

      const highAuthority = Boolean(input.highAuthority);
      const departmentIds = [...new Set((input.departmentIds ?? []).filter(Boolean))];
      if (!highAuthority && departmentIds.length === 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Grant high-authority and/or at least one department incharge.',
          400,
        );
      }

      await requireActiveEmployee(input.employeeId);
      await requireActiveDepartments(departmentIds);

      const notes = (input.notes ?? '').trim();
      const created: AssignmentRow[] = [];

      if (highAuthority) {
        created.push(
          await upsertAssignmentRow({
            employeeId: input.employeeId,
            accessLevel: 'HIGH_AUTHORITY',
            departmentId: null,
            notes,
            assignedBy: actor.employeeId,
          }),
        );
      }

      for (const departmentId of departmentIds) {
        created.push(
          await upsertAssignmentRow({
            employeeId: input.employeeId,
            accessLevel: 'DEPARTMENT_INCHARGE',
            departmentId,
            notes,
            assignedBy: actor.employeeId,
          }),
        );
      }

      const mapped = created.map(mapAssignment);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_assignment.grant',
        entityType: 'qms_user_department_role',
        entityId: mapped[0]?.id ?? null,
        newValues: {
          employeeId: input.employeeId,
          highAuthority,
          departmentIds,
          assignmentIds: mapped.map((row) => row.id),
        },
        ...meta,
      });
      return mapped;
    },

    async updateAssignment(
      actor: RequestUser,
      id: string,
      input: { notes?: string; isActive?: boolean },
      meta: RequestMeta,
    ): Promise<QmsAssignment> {
      assertCanManageQmsAssignments(actor);

      const { data: existing, error: existingError } = await supabase
        .from('qms_user_department_roles')
        .select(ASSIGNMENT_SELECT)
        .eq('id', id)
        .maybeSingle();
      if (existingError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load QMS assignment.', 500);
      }
      if (!existing) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS assignment not found.', 404);
      }

      const patch: Record<string, unknown> = {
        assigned_by: actor.employeeId,
      };
      if (input.notes !== undefined) patch.notes = input.notes.trim();
      if (input.isActive !== undefined) patch.is_active = input.isActive;

      const { data, error } = await supabase
        .from('qms_user_department_roles')
        .update(patch)
        .eq('id', id)
        .select(ASSIGNMENT_SELECT)
        .single();
      if (error || !data) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error?.message ?? 'Failed to update QMS assignment.',
          500,
        );
      }

      const mapped = mapAssignment(data as AssignmentRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_assignment.update',
        entityType: 'qms_user_department_role',
        entityId: mapped.id,
        oldValues: {
          notes: (existing as AssignmentRow).notes,
          isActive: (existing as AssignmentRow).is_active,
        },
        newValues: { notes: mapped.notes, isActive: mapped.isActive },
        ...meta,
      });
      return mapped;
    },

    async deleteAssignment(
      actor: RequestUser,
      id: string,
      meta: RequestMeta,
    ): Promise<{ id: string }> {
      assertCanManageQmsAssignments(actor);
      const { data, error } = await supabase
        .from('qms_user_department_roles')
        .delete()
        .eq('id', id)
        .select('id, employee_id, access_level, department_id')
        .single();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS assignment not found.', 404);
      }
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'qms_assignment.delete',
        entityType: 'qms_user_department_role',
        entityId: id,
        oldValues: {
          employeeId: data.employee_id,
          accessLevel: data.access_level,
          departmentId: data.department_id,
        },
        ...meta,
      });
      return { id };
    },

    async getMyAccess(actor: RequestUser): Promise<QmsMyAccess> {
      const access = await loadQmsPortalAccess(supabase, actor);
      const { data, error } = await supabase
        .from('qms_departments')
        .select('id, code, name, gcs_folder_prefix, parent_code, parent_name')
        .eq('is_active', true)
        .order('sort_order')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load QMS departments.', 500);
      }
      const formDepartments = ((data ?? []) as Array<{
        id: string;
        code: string;
        name: string;
        gcs_folder_prefix: string;
        parent_code: string | null;
        parent_name: string | null;
      }>).map((department) => ({
        id: department.id,
        code: department.code,
        name: department.name,
        gcsFolderPrefix: department.gcs_folder_prefix,
        parentCode: department.parent_code,
        parentName: department.parent_name,
      }));
      return {
        highAuthority: access.highAuthority,
        departments: access.departments,
        canManageAssignments: access.canManageAssignments,
        hasPortalAccess: access.hasPortalAccess,
        formDepartments,
      };
    },

    async listPortalDepartments(actor: RequestUser): Promise<QmsMyAccess['departments']> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);
      return access.departments;
    },

    async listPortalDocumentTypes(actor: RequestUser): Promise<QmsDocumentType[]> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);
      const { data, error } = await supabase
        .from('qms_document_types')
        .select('*')
        .eq('is_active', true)
        .order('sort_order')
        .order('name');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list QMS document types.', 500);
      }
      return ((data ?? []) as DocumentTypeRow[]).map(mapDocumentType);
    },

    async listDocuments(
      actor: RequestUser,
      filters: {
        departmentId?: string;
        documentTypeId?: string;
        status?: QmsDocumentLifecycleStatus;
        q?: string;
      },
    ): Promise<QmsDocumentListItem[]> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);

      if (filters.departmentId) {
        assertCanAccessQmsDepartment(access, filters.departmentId);
      }

      let query = supabase
        .from('qms_documents')
        .select(DOCUMENT_SELECT)
        .order('document_code', { ascending: true });

      if (filters.departmentId) {
        query = query.eq('department_id', filters.departmentId);
      } else if (!access.highAuthority) {
        const ids = [...access.departmentIds];
        if (ids.length === 0) return [];
        query = query.in('department_id', ids);
      }

      if (filters.documentTypeId) {
        query = query.eq('document_type_id', filters.documentTypeId);
      }
      if (filters.status) {
        query = query.eq('lifecycle_status', filters.status);
      }

      const needle = (filters.q ?? '').trim();
      if (needle) {
        const escaped = needle.replace(/[%_,]/g, '');
        if (escaped) {
          query = query.or(
            `document_code.ilike.%${escaped}%,document_name.ilike.%${escaped}%`,
          );
        }
      }

      const { data, error } = await query;
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list QMS documents.', 500);
      }
      return ((data ?? []) as DocumentRow[]).map(mapDocument);
    },

    async getDocument(actor: RequestUser, id: string): Promise<QmsDocumentDetail> {
      const access = await loadQmsPortalAccess(supabase, actor);
      assertHasQmsPortalAccess(access);

      const { data, error } = await supabase
        .from('qms_documents')
        .select(DOCUMENT_SELECT)
        .eq('id', id)
        .maybeSingle();
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load QMS document.', 500);
      }
      if (!data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'QMS document not found.', 404);
      }

      const row = data as DocumentRow;
      assertCanAccessQmsDepartment(access, row.department_id);
      return mapDocument(row);
    },
  };
}
