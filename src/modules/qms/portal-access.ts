import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { canManageQmsAssignments, type QmsPortalAccess } from './access';
import type { QmsAccessLevel } from './types';

type DepartmentEmbed = {
  id: string;
  code: string;
  name: string;
  gcs_folder_prefix: string;
  parent_code: string | null;
  parent_name: string | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/** Resolve assignment-based QMS portal scope for the signed-in employee. */
export async function loadQmsPortalAccess(
  supabase: HrDataClient,
  actor: RequestUser,
): Promise<QmsPortalAccess> {
  const canManageAssignments = canManageQmsAssignments(actor);
  const { data, error } = await supabase
    .from('qms_user_department_roles')
    .select(
      'access_level, department_id, is_active, qms_departments(id, code, name, gcs_folder_prefix, parent_code, parent_name)',
    )
    .eq('employee_id', actor.employeeId)
    .eq('is_active', true);
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load QMS access.', 500);
  }

  let highAuthority = false;
  const departments: QmsPortalAccess['departments'] = [];
  const seen = new Set<string>();

  for (const row of (data ?? []) as Array<{
    access_level: QmsAccessLevel;
    department_id: string | null;
    qms_departments?: DepartmentEmbed | DepartmentEmbed[] | null;
  }>) {
    if (row.access_level === 'HIGH_AUTHORITY') {
      highAuthority = true;
      continue;
    }
    const department = one(row.qms_departments);
    if (!department || seen.has(department.id)) continue;
    seen.add(department.id);
    departments.push({
      id: department.id,
      code: department.code,
      name: department.name,
      gcsFolderPrefix: department.gcs_folder_prefix,
      parentCode: department.parent_code,
      parentName: department.parent_name,
    });
  }

  if (highAuthority) {
    const { data: allDepts, error: deptError } = await supabase
      .from('qms_departments')
      .select('id, code, name, gcs_folder_prefix, parent_code, parent_name')
      .eq('is_active', true)
      .order('sort_order')
      .order('name');
    if (deptError) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load QMS departments.', 500);
    }
    const all = ((allDepts ?? []) as DepartmentEmbed[]).map((dept) => ({
      id: dept.id,
      code: dept.code,
      name: dept.name,
      gcsFolderPrefix: dept.gcs_folder_prefix,
      parentCode: dept.parent_code,
      parentName: dept.parent_name,
    }));
    return {
      highAuthority: true,
      departments: all,
      departmentIds: new Set(all.map((dept) => dept.id)),
      canManageAssignments,
      hasPortalAccess: true,
    };
  }

  departments.sort((a, b) => a.name.localeCompare(b.name));
  return {
    highAuthority: false,
    departments,
    departmentIds: new Set(departments.map((dept) => dept.id)),
    canManageAssignments,
    hasPortalAccess: departments.length > 0,
  };
}
