import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS, type Permission } from '../../shared/constants/permissions';
import { isSuperAdminOwner } from '../../shared/domain-owners';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';

export type RequestMeta = { ipAddress?: string | null; userAgent?: string | null };

export type QmsPortalDepartment = {
  id: string;
  code: string;
  name: string;
  gcsFolderPrefix: string;
  parentCode: string | null;
  parentName: string | null;
};

/** Resolved assignment scope for the signed-in employee (not an ERP managerial hat). */
export type QmsPortalAccess = {
  highAuthority: boolean;
  departments: QmsPortalDepartment[];
  departmentIds: Set<string>;
  canManageAssignments: boolean;
  hasPortalAccess: boolean;
};

export function hasQmsPerm(actor: RequestUser, ...codes: Permission[]): boolean {
  return codes.some((code) => actor.permissions.includes(code));
}

/** Super Admin grants department incharge / high-authority portal access. */
export function canManageQmsAssignments(actor: RequestUser): boolean {
  return isSuperAdminOwner(actor) && hasQmsPerm(actor, PERMISSIONS.QMS_ASSIGNMENTS_MANAGE);
}

export function assertCanManageQmsAssignments(actor: RequestUser): void {
  if (canManageQmsAssignments(actor)) return;
  throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage QMS assignments.', 403);
}

export function assertHasQmsPortalAccess(access: QmsPortalAccess): void {
  if (access.hasPortalAccess) return;
  throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You do not have QMS document access.', 403);
}

/** Every signed-in employee can open and fill QMS forms. */
export function assertCanUseQmsForms(actor: RequestUser): void {
  if (actor.employeeId) return;
  throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot use QMS forms.', 403);
}

export function canAccessQmsDepartment(access: QmsPortalAccess, departmentId: string): boolean {
  return access.highAuthority || access.departmentIds.has(departmentId);
}

export function assertCanAccessQmsDepartment(access: QmsPortalAccess, departmentId: string): void {
  assertHasQmsPortalAccess(access);
  if (access.highAuthority || access.departmentIds.has(departmentId)) return;
  throw new AppError(
    API_ERROR_CODES.FORBIDDEN,
    'You cannot access documents for this department.',
    403,
  );
}

/** Department incharge (assigned dept) or high-authority may submit. */
export function assertCanSubmitToDepartment(access: QmsPortalAccess, departmentId: string): void {
  assertCanAccessQmsDepartment(access, departmentId);
}

export function assertIsQmsHighAuthority(access: QmsPortalAccess): void {
  assertHasQmsPortalAccess(access);
  if (access.highAuthority) return;
  throw new AppError(
    API_ERROR_CODES.FORBIDDEN,
    'Only QMS high-authority users can perform this action.',
    403,
  );
}
