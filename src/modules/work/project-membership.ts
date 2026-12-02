import type { SupabaseClient } from '@supabase/supabase-js';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const PROJECT_MEMBER_LEFT_REASONS = [
  'manual_remove',
  'inactive_or_deleted',
  'employee_deactivate',
  'employee_delete',
  'employee_projects_set',
] as const;

export type ProjectMemberLeftReason = (typeof PROJECT_MEMBER_LEFT_REASONS)[number];

export type ProjectMemberHistoryRow = {
  employeeId: string;
  fullName: string;
  joinedAt: string;
  leftAt: string | null;
  leftReason: ProjectMemberLeftReason | null;
};

export type LeaveProjectsResult = {
  projectIds: string[];
  clearedLeadProjectIds: string[];
};

/** Ensure live roster + open history row for an active membership. */
export async function ensureProjectMembership(
  supabase: SupabaseClient,
  projectId: string,
  employeeId: string,
): Promise<void> {
  const { error: rosterError } = await supabase
    .from('project_members')
    .upsert({ project_id: projectId, employee_id: employeeId }, { onConflict: 'project_id,employee_id' });
  if (rosterError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to assign project members.', 500);
  }

  const { data: openRow, error: openError } = await supabase
    .from('project_member_history')
    .select('id')
    .eq('project_id', projectId)
    .eq('employee_id', employeeId)
    .is('left_at', null)
    .maybeSingle();
  if (openError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load membership history.', 500);
  }
  if (openRow) return;

  const { error: insertError } = await supabase.from('project_member_history').insert({
    project_id: projectId,
    employee_id: employeeId,
    joined_at: new Date().toISOString(),
  });
  if (insertError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to record membership history.', 500);
  }
}

export async function ensureProjectMemberships(
  supabase: SupabaseClient,
  projectId: string,
  employeeIds: string[],
): Promise<void> {
  const unique = [...new Set(employeeIds.filter(Boolean))];
  for (const employeeId of unique) {
    await ensureProjectMembership(supabase, projectId, employeeId);
  }
}

/** Close open history and remove live roster rows for the given people on one project. */
export async function leaveProjectMembers(
  supabase: SupabaseClient,
  input: {
    projectId: string;
    employeeIds: string[];
    reason: ProjectMemberLeftReason;
    removedByEmployeeId: string | null;
  },
): Promise<string[]> {
  const unique = [...new Set(input.employeeIds.filter(Boolean))];
  if (unique.length === 0) return [];

  const leftAt = new Date().toISOString();
  const { error: historyError } = await supabase
    .from('project_member_history')
    .update({
      left_at: leftAt,
      left_reason: input.reason,
      removed_by_employee_id: input.removedByEmployeeId,
    })
    .eq('project_id', input.projectId)
    .in('employee_id', unique)
    .is('left_at', null);
  if (historyError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to close membership history.', 500);
  }

  const { error: deleteError } = await supabase
    .from('project_members')
    .delete()
    .eq('project_id', input.projectId)
    .in('employee_id', unique);
  if (deleteError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to remove project members.', 500);
  }

  return unique;
}

/**
 * Employee left the org (deactivate / delete): leave every project, clear lead seats (Q1 B).
 * Does not write audit — caller folds project ids into the lifecycle audit entry.
 */
export async function leaveAllProjectsForEmployee(
  supabase: SupabaseClient,
  input: {
    employeeId: string;
    reason: 'employee_deactivate' | 'employee_delete';
    removedByEmployeeId: string | null;
  },
): Promise<LeaveProjectsResult> {
  const { data: memberRows, error: memberError } = await supabase
    .from('project_members')
    .select('project_id')
    .eq('employee_id', input.employeeId);
  if (memberError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load project memberships.', 500);
  }
  const projectIds = [...new Set((memberRows ?? []).map((row) => row.project_id as string))];

  const { data: ledRows, error: ledError } = await supabase
    .from('projects')
    .select('id')
    .eq('lead_employee_id', input.employeeId);
  if (ledError) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load led projects.', 500);
  }
  const clearedLeadProjectIds = (ledRows ?? []).map((row) => row.id as string);

  if (clearedLeadProjectIds.length) {
    const { error: clearLeadError } = await supabase
      .from('projects')
      .update({ lead_employee_id: null })
      .eq('lead_employee_id', input.employeeId);
    if (clearLeadError) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to clear project lead.', 500);
    }
  }

  if (projectIds.length === 0 && clearedLeadProjectIds.length === 0) {
    return { projectIds: [], clearedLeadProjectIds: [] };
  }

  const leftAt = new Date().toISOString();
  if (projectIds.length) {
    const { error: historyError } = await supabase
      .from('project_member_history')
      .update({
        left_at: leftAt,
        left_reason: input.reason,
        removed_by_employee_id: input.removedByEmployeeId,
      })
      .eq('employee_id', input.employeeId)
      .is('left_at', null);
    if (historyError) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to close membership history.', 500);
    }

    const { error: deleteError } = await supabase
      .from('project_members')
      .delete()
      .eq('employee_id', input.employeeId);
    if (deleteError) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to remove project memberships.', 500);
    }
  }

  return { projectIds, clearedLeadProjectIds };
}

export async function listProjectMemberHistory(
  supabase: SupabaseClient,
  projectId: string,
): Promise<{ current: ProjectMemberHistoryRow[]; past: ProjectMemberHistoryRow[] }> {
  const { data, error } = await supabase
    .from('project_member_history')
    .select('employee_id, joined_at, left_at, left_reason')
    .eq('project_id', projectId)
    .order('left_at', { ascending: false, nullsFirst: true })
    .order('joined_at', { ascending: false });
  if (error) {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load membership history.', 500);
  }

  const rows = data ?? [];
  const employeeIds = [...new Set(rows.map((row) => row.employee_id as string))];
  const nameById = new Map<string, string>();
  if (employeeIds.length) {
    const { data: employees, error: employeeError } = await supabase
      .from('employees')
      .select('id, full_name')
      .in('id', employeeIds);
    if (employeeError) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load employee names.', 500);
    }
    for (const employee of employees ?? []) {
      nameById.set(employee.id as string, employee.full_name as string);
    }
  }

  const mapped: ProjectMemberHistoryRow[] = rows.map((row) => ({
    employeeId: row.employee_id as string,
    fullName: nameById.get(row.employee_id as string) ?? 'Employee',
    joinedAt: row.joined_at as string,
    leftAt: (row.left_at as string | null) ?? null,
    leftReason: (row.left_reason as ProjectMemberLeftReason | null) ?? null,
  }));

  return {
    current: mapped.filter((row) => row.leftAt === null),
    past: mapped.filter((row) => row.leftAt !== null),
  };
}
