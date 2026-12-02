import type { SupabaseClient } from '@supabase/supabase-js';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS } from '../../shared/constants/permissions';
import { isCsoDomainOwner } from '../../shared/domain-owners';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { portalUrl } from '../notifications/mail';
import { loadStaffById, notifyStaff } from '../notifications/notify-staff';
import { formatIsoDate } from '../leave/day-count';
import { loadWorkingDays } from '../leave/support';
import { weekBounds, nextWeekStart } from './week-bounds';
import { ensureWeeklyPlan } from './plans';
import { canViewOthersWork } from './access';
import { notifyProjectLeadAssigned } from './lead-desk';
import { notifyNewLeadOfPendingLeave } from '../leave/project-lead-approval';
import {
  ensureProjectMembership,
  ensureProjectMemberships,
  leaveProjectMembers,
  listProjectMemberHistory,
} from './project-membership';
import {
  assertCanApprovePriority,
  assertHasPriorityApprovers,
  canActorApprovePriority,
  canViewEmployeeAsPriorityApprover,
  collectApproverIdsForPriorities,
  leadPriorityReviewHref,
  loadStaffContactsByIds,
  notifyPriorityApprovers,
  resolvePriorityApproverIds,
  shouldAutoApprovePriorityWithoutLead,
  type PriorityForApproval,
} from './priority-approval';
import {
  canEditPriorityContent,
  canEditPriorityExecution,
  MIN_WORK_GOAL_MESSAGE,
  skipsWorkApprovalLoop,
  weekAllowsSkillSubmit,
  weekHasWorkGoal,
  type PriorityApprovalStatus,
} from './approval';
import { resolveProjectPriorityIsAdditional, projectMilestoneSubmitError, tallyMilestonePriorities } from './priority-milestone';

const SOFT_CAP = 5;
const TYPES = ['PROJECT', 'REGULAR', 'SKILL'] as const;
const REGULAR_SUBTYPES = [
  'TESTING',
  'PRODUCTION',
  'GENERAL_MANAGEMENT',
  'INVENTORY',
  'OTHER',
] as const;
const LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
const STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'COMPLETED',
  'PARTIALLY_COMPLETED',
  'BLOCKED',
  'CANCELLED',
  'CARRIED_FORWARD',
] as const;
const FEEDBACK_TYPES = ['POSITIVE', 'IMPROVEMENT', 'SUPPORT'] as const;
const INCOMPLETE_REASONS = [
  'DEPENDENCY',
  'APPROVAL',
  'TECHNICAL',
  'PRIORITY_CHANGE',
  'TIME',
  'URGENT_ASSIGNMENT',
  'OTHER',
] as const;

export type PriorityType = (typeof TYPES)[number];
export type RegularSubtype = (typeof REGULAR_SUBTYPES)[number];
export type PriorityLevel = (typeof LEVELS)[number];
export type PriorityStatus = (typeof STATUSES)[number];
export type IncompleteReason = (typeof INCOMPLETE_REASONS)[number];

type RequestMeta = { ipAddress?: string | null; userAgent?: string | null };

type PriorityRow = {
  id: string;
  plan_id: string;
  employee_id: string;
  priority_type: string;
  project_id: string | null;
  milestone_id: string | null;
  is_additional: boolean;
  regular_subtype: string | null;
  regular_subtype_label: string | null;
  title: string;
  description: string;
  expected_outcome: string;
  success_criteria: string;
  priority_level: string;
  status: string;
  incomplete_reason: string | null;
  assigned_by: string | null;
  carried_from_id: string | null;
  approval_status: string;
  cso_comment: string;
  submitted_at: string | null;
  approved_at: string | null;
  approved_by: string | null;
  resubmit_requested_at: string | null;
  created_at: string;
  updated_at: string;
  projects?: { name: string; code: string } | { name: string; code: string }[] | null;
  project_milestones?: { name: string } | { name: string }[] | null;
};

function asType<T extends readonly string[]>(value: string, allowed: T, label: string): T[number] {
  if (!allowed.includes(value as T[number])) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `Choose a valid ${label}.`, 400);
  }
  return value as T[number];
}

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function canViewOthers(actor: RequestUser): boolean {
  return canViewOthersWork(actor);
}

function canAssign(actor: RequestUser): boolean {
  return isCsoDomainOwner(actor) && actor.permissions.includes(PERMISSIONS.WORK_ASSIGN);
}

function canManageProjects(actor: RequestUser): boolean {
  return isCsoDomainOwner(actor) && actor.permissions.includes(PERMISSIONS.PROJECTS_MANAGE);
}

/** Resolve project / regular-subtype rules for create + content update. */
function resolveTypeFields(input: {
  type: PriorityType;
  projectId?: string | null;
  regularSubtype?: string | null;
  regularSubtypeLabel?: string | null;
}): {
  projectId: string | null;
  regularSubtype: string | null;
  regularSubtypeLabel: string | null;
} {
  if (input.type === 'PROJECT') {
    const projectId = input.projectId ?? null;
    if (!projectId) {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Pick a project for this R&D priority.', 400);
    }
    return { projectId, regularSubtype: null, regularSubtypeLabel: null };
  }
  if (input.type === 'REGULAR') {
    const regularSubtype = asType(
      String(input.regularSubtype ?? ''),
      REGULAR_SUBTYPES,
      'regular work type',
    );
    const label = (input.regularSubtypeLabel ?? '').trim();
    if (regularSubtype === 'OTHER' && !label) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'Describe the regular work type when you choose Other.',
        400,
      );
    }
    return {
      projectId: null,
      regularSubtype,
      regularSubtypeLabel: label || null,
    };
  }
  return { projectId: null, regularSubtype: null, regularSubtypeLabel: null };
}

function priorityForApproval(row: PriorityRow): PriorityForApproval {
  return {
    id: row.id,
    employee_id: row.employee_id,
    project_id: row.project_id,
    priority_type: row.priority_type,
  };
}

function mapPriority(row: PriorityRow, options?: { canApprove?: boolean }) {
  const project = firstRel(row.projects);
  const milestone = firstRel(row.project_milestones);
  return {
    id: row.id,
    planId: row.plan_id,
    employeeId: row.employee_id,
    type: row.priority_type as PriorityType,
    projectId: row.project_id,
    projectName: project?.name ?? null,
    projectCode: project?.code ?? null,
    milestoneId: row.milestone_id,
    milestoneName: milestone?.name ?? null,
    isAdditional: row.is_additional ?? false,
    regularSubtype: (row.regular_subtype as RegularSubtype | null) ?? null,
    regularSubtypeLabel: row.regular_subtype_label ?? null,
    title: row.title,
    description: row.description,
    expectedOutcome: row.expected_outcome,
    successCriteria: row.success_criteria,
    level: row.priority_level as PriorityLevel,
    status: row.status as PriorityStatus,
    incompleteReason: row.incomplete_reason as IncompleteReason | null,
    assignedBy: row.assigned_by,
    carriedFromId: row.carried_from_id,
    approvalStatus: (row.approval_status ?? 'DRAFT') as PriorityApprovalStatus,
    csoComment: row.cso_comment ?? '',
    submittedAt: row.submitted_at,
    approvedAt: row.approved_at,
    approvedBy: row.approved_by,
    resubmitRequestedAt: row.resubmit_requested_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(options?.canApprove !== undefined ? { canApprove: options.canApprove } : {}),
  };
}

async function writeHistory(
  supabase: SupabaseClient,
  input: {
    priorityId: string;
    actorId: string;
    action: string;
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
  },
): Promise<void> {
  await supabase.from('priority_history').insert({
    priority_id: input.priorityId,
    actor_id: input.actorId,
    action: input.action,
    old_values: input.oldValues ?? null,
    new_values: input.newValues ?? null,
  });
}

export function createWorkService(supabase: SupabaseClient) {
  async function ensurePlan(employeeId: string, start: string, end: string): Promise<string> {
    return ensureWeeklyPlan(supabase, employeeId, start, end);
  }

  async function loadPriorityRows(planId: string): Promise<PriorityRow[]> {
    const { data, error } = await supabase
      .from('weekly_priorities')
      .select('*, projects ( name, code ), project_milestones ( name )')
      .eq('plan_id', planId)
      .order('created_at');
    if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load priorities.', 500);
    return (data ?? []) as PriorityRow[];
  }

  async function loadPriorities(planId: string) {
    return (await loadPriorityRows(planId)).map((row) => mapPriority(row));
  }

  async function loadPrioritiesForViewer(actor: RequestUser, employeeId: string, planId: string) {
    const rows = await loadPriorityRows(planId);
    if (employeeId === actor.employeeId) {
      return rows.map((row) => mapPriority(row));
    }
    const viewingAsApprover = await canViewEmployeeAsPriorityApprover(
      supabase,
      actor.employeeId,
      employeeId,
    );
    if (!viewingAsApprover) {
      return rows.map((row) => mapPriority(row));
    }
    const mapped = [];
    for (const row of rows) {
      const canApprove = await canActorApprovePriority(supabase, actor.employeeId, priorityForApproval(row));
      mapped.push(mapPriority(row, { canApprove }));
    }
    return mapped;
  }

  async function assertProjectAccess(employeeId: string, projectId: string, actor: RequestUser): Promise<void> {
    if (canManageProjects(actor) || canAssign(actor)) {
      const { data } = await supabase.from('projects').select('id, status').eq('id', projectId).maybeSingle();
      if (!data || data.status !== 'active') {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Project not found.', 404);
      }
      await ensureProjectMembership(supabase, projectId, employeeId);
      return;
    }
    const { data } = await supabase
      .from('project_members')
      .select('project_id')
      .eq('project_id', projectId)
      .eq('employee_id', employeeId)
      .maybeSingle();
    if (!data) {
      throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You can only pick a project assigned to you.', 403);
    }
  }

  async function loadPriority(id: string): Promise<PriorityRow> {
    const { data, error } = await supabase
      .from('weekly_priorities')
      .select('*, projects ( name, code ), project_milestones ( name )')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Priority not found.', 404);
    return data as PriorityRow;
  }

  async function loadActiveMilestonesByProject(
    projectIds: string[],
  ): Promise<
    Map<string, { id: string; name: string; goalName: string; targetDate: string | null }>
  > {
    if (projectIds.length === 0) return new Map();
    const { data, error } = await supabase
      .from('project_milestones')
      .select('id, name, project_id, target_date, project_goals ( name )')
      .in('project_id', projectIds)
      .eq('status', 'ACTIVE');
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load project milestones.', 500);
    }
    return new Map(
      (data ?? []).map((row) => {
        const goalRel = row.project_goals as { name: string } | { name: string }[] | null;
        const goalName = Array.isArray(goalRel) ? (goalRel[0]?.name ?? '') : (goalRel?.name ?? '');
        return [
          row.project_id as string,
          {
            id: row.id as string,
            name: row.name as string,
            goalName,
            targetDate: row.target_date ? String(row.target_date).slice(0, 10) : null,
          },
        ];
      }),
    );
  }

  function enrichProjectsForWeek<T extends { id: string }>(
    projects: T[],
    milestonesByProject: Map<
      string,
      { id: string; name: string; goalName: string; targetDate: string | null }
    >,
    priorities: ReturnType<typeof mapPriority>[],
  ) {
    return projects.map((project) => {
      const active = milestonesByProject.get(project.id) ?? null;
      const milestoneSummary = tallyMilestonePriorities(
        priorities,
        project.id,
        active?.id ?? null,
      );
      return {
        ...project,
        activeMilestone: active
          ? {
              id: active.id,
              name: active.name,
              goalName: active.goalName,
              targetDate: active.targetDate,
            }
          : null,
        milestoneSummary,
      };
    });
  }

  async function resolveActiveProjectMilestone(
    projectId: string,
    milestoneId?: string | null,
  ): Promise<string> {
    if (milestoneId) {
      const { data, error } = await supabase
        .from('project_milestones')
        .select('id, project_id, status')
        .eq('id', milestoneId)
        .maybeSingle();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Pick a valid project milestone.', 400);
      }
      if ((data.project_id as string) !== projectId) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'This milestone does not belong to the selected project.',
          400,
        );
      }
      if ((data.status as string) !== 'ACTIVE') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Only the active project milestone can be used for new R&D priorities.',
          400,
        );
      }
      return data.id as string;
    }
    const { data, error } = await supabase
      .from('project_milestones')
      .select('id')
      .eq('project_id', projectId)
      .eq('status', 'ACTIVE')
      .maybeSingle();
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the active milestone.', 500);
    }
    if (!data) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        'No active milestone — ask your project lead.',
        400,
      );
    }
    return data.id as string;
  }

  function assertCanEdit(actor: RequestUser, employeeId: string): void {
    if (actor.employeeId === employeeId) return;
    throw new AppError(
      API_ERROR_CODES.FORBIDDEN,
      'Employees own their weekly priorities. You can view this week but not change it.',
      403,
    );
  }

  async function listAllProjects(includeInactive = false) {
    let query = supabase
      .from('projects')
      .select('id, name, code, status, lead_employee_id')
      .order('name');
    if (!includeInactive) query = query.eq('status', 'active');
    const { data, error } = await query;
    if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load projects.', 500);
    return data ?? [];
  }

  async function loadEmployeeNames(employeeIds: string[]) {
    const unique = [...new Set(employeeIds.filter(Boolean))];
    if (unique.length === 0) return new Map<string, string>();
    const { data } = await supabase.from('employees').select('id, full_name').in('id', unique);
    return new Map((data ?? []).map((row) => [row.id as string, row.full_name as string]));
  }

  /** Active, non-deleted employee ids only — used to hide stale project_members rows. */
  async function loadActiveEmployeeIds(employeeIds: string[]): Promise<Set<string>> {
    const unique = [...new Set(employeeIds.filter(Boolean))];
    if (unique.length === 0) return new Set();
    const { data } = await supabase
      .from('employees')
      .select('id')
      .in('id', unique)
      .eq('status', 'active')
      .is('deleted_at', null);
    return new Set((data ?? []).map((row) => row.id as string));
  }

  async function loadProjectMemberMap(projectIds: string[]) {
    const map = new Map<string, { employeeId: string; fullName: string }[]>();
    if (projectIds.length === 0) return map;
    const { data: memberRows, error } = await supabase
      .from('project_members')
      .select('project_id, employee_id')
      .in('project_id', projectIds);
    if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load project members.', 500);
    const employeeIds = [...new Set((memberRows ?? []).map((row) => row.employee_id as string))];
    const activeIds = await loadActiveEmployeeIds(employeeIds);
    const nameById = await loadEmployeeNames([...activeIds]);
    for (const row of memberRows ?? []) {
      const projectId = row.project_id as string;
      const employeeId = row.employee_id as string;
      if (!activeIds.has(employeeId)) continue;
      const list = map.get(projectId) ?? [];
      list.push({ employeeId, fullName: nameById.get(employeeId) ?? 'Employee' });
      map.set(projectId, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.fullName.localeCompare(b.fullName));
    }
    return map;
  }

  async function listAllProjectsWithMembers() {
    const projects = await listAllProjects(true);
    const projectIds = projects.map((row) => row.id as string);
    const membersByProject = await loadProjectMemberMap(projectIds);
    const leadIds = projects
      .map((row) => row.lead_employee_id as string | null)
      .filter((id): id is string => Boolean(id));
    const leadNames = await loadEmployeeNames(leadIds);
    return projects.map((row) => {
      const members = membersByProject.get(row.id as string) ?? [];
      const leadEmployeeId = (row.lead_employee_id as string | null) ?? null;
      return {
        id: row.id as string,
        name: row.name as string,
        code: row.code as string,
        status: row.status as string,
        leadEmployeeId,
        leadName: leadEmployeeId ? (leadNames.get(leadEmployeeId) ?? null) : null,
        memberCount: members.length,
        members,
      };
    });
  }

  async function listAllProjectsWithMembersAndMilestones(
    priorities: ReturnType<typeof mapPriority>[] = [],
  ) {
    const projects = await listAllProjectsWithMembers();
    const milestonesByProject = await loadActiveMilestonesByProject(projects.map((row) => row.id));
    return enrichProjectsForWeek(projects, milestonesByProject, priorities);
  }

  async function assertActiveProject(projectId: string): Promise<void> {
    const { data } = await supabase.from('projects').select('id, status').eq('id', projectId).maybeSingle();
    if (!data || data.status !== 'active') {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Project not found.', 404);
    }
  }

  async function assertActiveEmployee(employeeId: string): Promise<void> {
    const { data } = await supabase
      .from('employees')
      .select('id, status, deleted_at')
      .eq('id', employeeId)
      .maybeSingle();
    if (!data || data.status !== 'active' || data.deleted_at) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Employee not found.', 404);
    }
  }

  async function assertProjectLeadCanUsePortal(leadEmployeeId: string): Promise<void> {
    const { data } = await supabase
      .from('employees')
      .select('id, status, deleted_at, user_id, full_name')
      .eq('id', leadEmployeeId)
      .maybeSingle();
    if (!data || data.status !== 'active' || data.deleted_at) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Employee not found.', 404);
    }
    if (!(data.user_id as string | null)) {
      throw new AppError(
        API_ERROR_CODES.VALIDATION_ERROR,
        `${(data.full_name as string) || 'This employee'} does not have a portal login yet. Link their account before making them project lead.`,
        400,
      );
    }
  }

  async function listMemberProjects(memberId: string) {
    const { data, error } = await supabase
      .from('project_members')
      .select('projects ( id, name, code, status, lead_employee_id )')
      .eq('employee_id', memberId);
    if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load projects.', 500);
    const rows: {
      id: string;
      name: string;
      code: string;
      status: string;
      leadEmployeeId: string | null;
    }[] = [];
    for (const row of data ?? []) {
      const project = firstRel(
        (
          row as {
            projects?:
              | { id: string; name: string; code: string; status: string; lead_employee_id: string | null }
              | { id: string; name: string; code: string; status: string; lead_employee_id: string | null }[];
          }
        ).projects,
      );
      if (project && project.status === 'active') {
        rows.push({
          id: project.id,
          name: project.name,
          code: project.code,
          status: project.status,
          leadEmployeeId: project.lead_employee_id ?? null,
        });
      }
    }
    return rows;
  }

  /**
   * Every active project the employee belongs to, whether they lead it or not.
   * Legacy rows may miss the lead's membership row, so led projects are unioned in.
   */
  async function listMyProjectRows(employeeId: string) {
    // Independent lookups: this list backs the nav on every page, so keep the round-trips parallel.
    const [memberProjects, led] = await Promise.all([
      listMemberProjects(employeeId),
      supabase
        .from('projects')
        .select('id, name, code, status, lead_employee_id')
        .eq('lead_employee_id', employeeId)
        .eq('status', 'active'),
    ]);
    const { data: ledRows, error } = led;
    if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load led projects.', 500);
    const byId = new Map(memberProjects.map((project) => [project.id, project]));
    for (const row of ledRows ?? []) {
      const id = row.id as string;
      const leadEmployeeId = (row.lead_employee_id as string | null) ?? employeeId;
      const existing = byId.get(id);
      if (existing) {
        // Membership embed can omit/stale lead_employee_id; the led-projects row is source of truth.
        byId.set(id, { ...existing, leadEmployeeId });
        continue;
      }
      byId.set(id, {
        id,
        name: row.name as string,
        code: row.code as string,
        status: row.status as string,
        leadEmployeeId,
      });
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  return {
    /** Read-only project list for the signed-in employee — membership scoped, never org-wide. */
    async listMyProjects(actor: RequestUser) {
      if (!actor.employeeId) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Your account is not linked to an employee.', 403);
      }
      const baseProjects = await listMyProjectRows(actor.employeeId);
      const projectIds = baseProjects.map((row) => row.id);
      const [membersByProject, leadNames, milestonesByProject] = await Promise.all([
        loadProjectMemberMap(projectIds),
        loadEmployeeNames(
          baseProjects.map((row) => row.leadEmployeeId).filter((id): id is string => Boolean(id)),
        ),
        loadActiveMilestonesByProject(projectIds),
      ]);
      return enrichProjectsForWeek(baseProjects, milestonesByProject, []).map((project) => {
        const members = membersByProject.get(project.id) ?? [];
        return {
          ...project,
          leadName: project.leadEmployeeId ? (leadNames.get(project.leadEmployeeId) ?? null) : null,
          memberCount: members.length,
          members,
          isLead: project.leadEmployeeId === actor.employeeId,
        };
      });
    },

    async getWeek(actor: RequestUser, input: { employeeId?: string; date?: string }) {
      const employeeId = input.employeeId ?? actor.employeeId;
      if (employeeId !== actor.employeeId && !canViewOthers(actor)) {
        const canLead = await canViewEmployeeAsPriorityApprover(supabase, actor.employeeId, employeeId);
        if (!canLead) {
          throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view another person’s week.', 403);
        }
      }
      const isoDate = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : formatIsoDate(new Date());
      const workingDays = await loadWorkingDays(supabase);
      const week = weekBounds(isoDate, workingDays);
      const planId = await ensurePlan(employeeId, week.start, week.end);
      const priorities = await loadPrioritiesForViewer(actor, employeeId, planId);
      const baseProjects =
        canManageProjects(actor) || canAssign(actor)
          ? await listAllProjectsWithMembers()
          : await listMemberProjects(employeeId);
      const milestonesByProject = await loadActiveMilestonesByProject(baseProjects.map((row) => row.id));
      const projects = enrichProjectsForWeek(baseProjects, milestonesByProject, priorities);
      const { data: feedbackRows } = await supabase
        .from('week_feedback')
        .select('id, feedback_type, comment, actor_id, created_at')
        .eq('plan_id', planId)
        .order('created_at', { ascending: false });
      const actorIds = [...new Set((feedbackRows ?? []).map((row) => row.actor_id as string).filter(Boolean))];
      const { data: actors } = actorIds.length
        ? await supabase.from('employees').select('id, full_name').in('id', actorIds)
        : { data: [] };
      const actorName = new Map((actors ?? []).map((row) => [row.id as string, row.full_name as string]));
      const feedback = (feedbackRows ?? []).map((row) => ({
        id: row.id as string,
        type: row.feedback_type as string,
        comment: row.comment as string,
        actorId: row.actor_id as string,
        actorName: actorName.get(row.actor_id as string) ?? 'Colleague',
        createdAt: row.created_at as string,
      }));
      return {
        week: {
          planId,
          start: week.start,
          end: week.end,
          label: `${week.start} – ${week.end}`,
          isLastWorkingDay: isoDate === week.end,
        },
        priorities,
        projects,
        feedback,
        softCap: SOFT_CAP,
        overCap: priorities.length > SOFT_CAP,
      };
    },

    async listProjects(actor: RequestUser, employeeId?: string) {
      if (canManageProjects(actor) || canAssign(actor)) {
        return listAllProjectsWithMembersAndMilestones();
      }
      const memberId = employeeId ?? actor.employeeId;
      if (memberId !== actor.employeeId) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot list another person’s projects.', 403);
      }
      const baseProjects = await listMemberProjects(memberId);
      const milestonesByProject = await loadActiveMilestonesByProject(baseProjects.map((row) => row.id));
      return enrichProjectsForWeek(baseProjects, milestonesByProject, []);
    },

    async getProjectMembers(actor: RequestUser, projectId: string) {
      await assertActiveProject(projectId);
      if (!canManageProjects(actor) && !canViewOthersWork(actor)) {
        const { data: membership } = await supabase
          .from('project_members')
          .select('project_id')
          .eq('project_id', projectId)
          .eq('employee_id', actor.employeeId)
          .maybeSingle();
        if (!membership) {
          throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view project members.', 403);
        }
      }
      const membersByProject = await loadProjectMemberMap([projectId]);
      const history = await listProjectMemberHistory(supabase, projectId);
      return {
        projectId,
        members: membersByProject.get(projectId) ?? [],
        pastMembers: history.past,
      };
    },

    async setProjectMembers(
      actor: RequestUser,
      projectId: string,
      input: { employeeIds: string[]; leadEmployeeId: string },
      meta: RequestMeta,
    ) {
      if (!canManageProjects(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage projects.', 403);
      }
      await assertActiveProject(projectId);
      const leadEmployeeId = input.leadEmployeeId?.trim();
      if (!leadEmployeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose a project lead.', 400);
      }
      await assertProjectLeadCanUsePortal(leadEmployeeId);

      const { data: existingProject } = await supabase
        .from('projects')
        .select('lead_employee_id, name, code')
        .eq('id', projectId)
        .maybeSingle();
      const previousLeadId = (existingProject?.lead_employee_id as string | null) ?? null;

      const { data: existingRows, error: existingError } = await supabase
        .from('project_members')
        .select('employee_id')
        .eq('project_id', projectId);
      if (existingError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load current members.', 500);
      }
      const existing = new Set((existingRows ?? []).map((row) => row.employee_id as string));

      // Client may still send soft-deleted / inactive people who linger on project_members.
      // Drop those stale rows on save; only reject inactive ids that are newly selected.
      const requestedIds = [...new Set([...input.employeeIds.filter(Boolean), leadEmployeeId])];
      const activeRequested = await loadActiveEmployeeIds(requestedIds);
      const uniqueIds: string[] = [];
      for (const employeeId of requestedIds) {
        if (activeRequested.has(employeeId)) {
          uniqueIds.push(employeeId);
          continue;
        }
        if (existing.has(employeeId)) continue;
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Employee not found.', 404);
      }
      if (!uniqueIds.includes(leadEmployeeId)) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'The project lead must also be a member.', 400);
      }

      const next = new Set(uniqueIds);
      const toRemove = [...existing].filter((id) => !next.has(id));
      const toAdd = uniqueIds.filter((id) => !existing.has(id));

      const activeAmongRemoved = await loadActiveEmployeeIds(toRemove);
      const removedInactive = toRemove.filter((id) => !activeAmongRemoved.has(id));
      const removedManual = toRemove.filter((id) => activeAmongRemoved.has(id));
      const removedReasons: Record<string, 'manual_remove' | 'inactive_or_deleted'> = {};
      for (const id of removedManual) removedReasons[id] = 'manual_remove';
      for (const id of removedInactive) removedReasons[id] = 'inactive_or_deleted';

      if (removedManual.length) {
        await leaveProjectMembers(supabase, {
          projectId,
          employeeIds: removedManual,
          reason: 'manual_remove',
          removedByEmployeeId: actor.employeeId,
        });
      }
      if (removedInactive.length) {
        await leaveProjectMembers(supabase, {
          projectId,
          employeeIds: removedInactive,
          reason: 'inactive_or_deleted',
          removedByEmployeeId: actor.employeeId,
        });
      }
      if (toAdd.length) {
        await ensureProjectMemberships(supabase, projectId, toAdd);
      }

      const { error: leadError } = await supabase
        .from('projects')
        .update({ lead_employee_id: leadEmployeeId })
        .eq('id', projectId);
      if (leadError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to set the project lead.', 500);
      }

      if (leadEmployeeId !== previousLeadId) {
        await notifyProjectLeadAssigned(supabase, {
          projectId,
          projectName: (existingProject?.name as string) ?? 'Project',
          projectCode: (existingProject?.code as string) ?? '',
          leadEmployeeId,
        });
        await notifyNewLeadOfPendingLeave(supabase, {
          projectId,
          projectName: (existingProject?.name as string) ?? 'Project',
          leadEmployeeId,
        });
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'project.members_set',
        entityType: 'project',
        entityId: projectId,
        newValues: {
          employeeIds: uniqueIds,
          leadEmployeeId,
          added: toAdd,
          removed: toRemove,
          removedReasons,
        },
        ...meta,
      });

      const membersByProject = await loadProjectMemberMap([projectId]);
      const members = membersByProject.get(projectId) ?? [];
      const history = await listProjectMemberHistory(supabase, projectId);
      const leadNames = await loadEmployeeNames([leadEmployeeId]);
      return {
        projectId,
        memberCount: members.length,
        members,
        pastMembers: history.past,
        leadEmployeeId,
        leadName: leadNames.get(leadEmployeeId) ?? null,
      };
    },

    async setProjectStatus(
      actor: RequestUser,
      projectId: string,
      status: 'active' | 'inactive',
      meta: RequestMeta,
    ) {
      if (!canManageProjects(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage projects.', 403);
      }
      if (status !== 'active' && status !== 'inactive') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Status must be active or inactive.', 400);
      }
      const { data: existing, error: loadError } = await supabase
        .from('projects')
        .select('id, name, code, status, lead_employee_id')
        .eq('id', projectId)
        .maybeSingle();
      if (loadError || !existing) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Project not found.', 404);
      }
      if (status === 'active' && !existing.lead_employee_id) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Assign a project lead before reactivating this project.',
          400,
        );
      }
      if (existing.status === status) {
        return {
          id: existing.id as string,
          name: existing.name as string,
          code: existing.code as string,
          status: existing.status as string,
          leadEmployeeId: (existing.lead_employee_id as string | null) ?? null,
        };
      }
      const { error } = await supabase.from('projects').update({ status }).eq('id', projectId);
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update project status.', 500);
      }
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'project.status_set',
        entityType: 'project',
        entityId: projectId,
        oldValues: { status: existing.status },
        newValues: { status },
        ...meta,
      });
      return {
        id: existing.id as string,
        name: existing.name as string,
        code: existing.code as string,
        status,
        leadEmployeeId: (existing.lead_employee_id as string | null) ?? null,
      };
    },

    async listEmployeeProjects(actor: RequestUser, employeeId: string) {
      if (!canManageProjects(actor) && !canAssign(actor) && actor.employeeId !== employeeId) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view these project assignments.', 403);
      }
      if (actor.employeeId !== employeeId) {
        await assertActiveEmployee(employeeId);
      }
      const projects = await listMemberProjects(employeeId);
      return {
        employeeId,
        projects: projects.map((row) => ({
          id: row.id,
          name: row.name,
          code: row.code,
          status: row.status,
          leadEmployeeId: row.leadEmployeeId,
        })),
      };
    },

    async setEmployeeProjects(
      actor: RequestUser,
      employeeId: string,
      projectIds: string[],
      meta: RequestMeta,
    ) {
      if (!canManageProjects(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage projects.', 403);
      }
      await assertActiveEmployee(employeeId);
      const uniqueIds = [...new Set(projectIds.filter(Boolean))];
      for (const projectId of uniqueIds) {
        await assertActiveProject(projectId);
      }

      const current = await listMemberProjects(employeeId);
      const existing = new Set(current.map((row) => row.id));
      const next = new Set(uniqueIds);
      const toRemove = [...existing].filter((id) => !next.has(id));
      const toAdd = uniqueIds.filter((id) => !existing.has(id));

      const leadBlocked = current.filter(
        (row) => toRemove.includes(row.id) && row.leadEmployeeId === employeeId,
      );
      if (leadBlocked.length) {
        const codes = leadBlocked.map((row) => row.code).join(', ');
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          `This person is the project lead for ${codes}. Choose a new lead on Projects before removing them.`,
          400,
        );
      }

      for (const projectId of toRemove) {
        await leaveProjectMembers(supabase, {
          projectId,
          employeeIds: [employeeId],
          reason: 'employee_projects_set',
          removedByEmployeeId: actor.employeeId,
        });
      }
      for (const projectId of toAdd) {
        await ensureProjectMembership(supabase, projectId, employeeId);
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'employee.projects_set',
        entityType: 'employee',
        entityId: employeeId,
        newValues: { projectIds: uniqueIds, added: toAdd, removed: toRemove },
        ...meta,
      });

      const projects = await listMemberProjects(employeeId);
      return {
        employeeId,
        projects: projects.map((row) => ({
          id: row.id,
          name: row.name,
          code: row.code,
          status: row.status,
          leadEmployeeId: row.leadEmployeeId,
        })),
      };
    },

    async createProject(
      actor: RequestUser,
      input: { name: string; code: string; employeeIds?: string[]; leadEmployeeId: string },
      meta: RequestMeta,
    ) {
      if (!canManageProjects(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage projects.', 403);
      }
      const name = input.name.trim();
      const code = input.code.trim().toUpperCase();
      const leadEmployeeId = input.leadEmployeeId?.trim();
      if (!name || !code) throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Add a project name and code.', 400);
      if (!leadEmployeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose a project lead.', 400);
      }
      await assertProjectLeadCanUsePortal(leadEmployeeId);
      const members = [...new Set([actor.employeeId, leadEmployeeId, ...(input.employeeIds ?? [])])];
      for (const employeeId of members) {
        if (employeeId === actor.employeeId || employeeId === leadEmployeeId) continue;
        await assertActiveEmployee(employeeId);
      }

      const { data, error } = await supabase
        .from('projects')
        .insert({ name, code, lead_employee_id: leadEmployeeId })
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') throw new AppError(API_ERROR_CODES.CONFLICT, 'A project with this code already exists.', 409);
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to create the project.', 500);
      }
      if (members.length) {
        await ensureProjectMemberships(supabase, data.id as string, members);
      }
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'project.create',
        entityType: 'project',
        entityId: data.id as string,
        newValues: { name, code, memberIds: members, leadEmployeeId },
        ...meta,
      });
      await notifyProjectLeadAssigned(supabase, {
        projectId: data.id as string,
        projectName: name,
        projectCode: code,
        leadEmployeeId,
      });
      const membersByProject = await loadProjectMemberMap([data.id as string]);
      const memberList = membersByProject.get(data.id as string) ?? [];
      const leadNames = await loadEmployeeNames([leadEmployeeId]);
      return {
        id: data.id as string,
        name: data.name as string,
        code: data.code as string,
        status: data.status as string,
        leadEmployeeId,
        leadName: leadNames.get(leadEmployeeId) ?? null,
        memberCount: memberList.length,
        members: memberList,
      };
    },

    async addProjectMember(actor: RequestUser, projectId: string, employeeId: string, meta: RequestMeta) {
      if (!canManageProjects(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage projects.', 403);
      }
      await assertActiveProject(projectId);
      await assertActiveEmployee(employeeId);
      await ensureProjectMembership(supabase, projectId, employeeId);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'project.member_add',
        entityType: 'project',
        entityId: projectId,
        newValues: { employeeId },
        ...meta,
      });
      return { projectId, employeeId };
    },

    async createPriority(
      actor: RequestUser,
      input: {
        employeeId?: string;
        type: string;
        projectId?: string | null;
        milestoneId?: string | null;
        regularSubtype?: string | null;
        regularSubtypeLabel?: string | null;
        title: string;
        description?: string;
        expectedOutcome?: string;
        successCriteria?: string;
        level: string;
      },
      meta: RequestMeta,
    ) {
      const employeeId = input.employeeId ?? actor.employeeId;
      if (employeeId !== actor.employeeId) {
        throw new AppError(
          API_ERROR_CODES.FORBIDDEN,
          'Employees set their own weekly priorities. You can view them, not assign them.',
          403,
        );
      }
      if (!actor.permissions.includes(PERMISSIONS.WORK_OWN)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot set weekly priorities.', 403);
      }
      if (skipsWorkApprovalLoop(actor.roles)) {
        throw new AppError(
          API_ERROR_CODES.FORBIDDEN,
          'Your role does not use the weekly priority and daily update loop.',
          403,
        );
      }
      const type = asType(input.type, TYPES, 'priority type');
      const level = asType(input.level, LEVELS, 'priority level');
      const title = input.title.trim();
      if (!title) throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Add a short priority title.', 400);
      const fields = resolveTypeFields({
        type,
        projectId: input.projectId,
        regularSubtype: input.regularSubtype,
        regularSubtypeLabel: input.regularSubtypeLabel,
      });
      if (type === 'PROJECT' && fields.projectId) {
        await assertProjectAccess(employeeId, fields.projectId, actor);
      }

      let milestoneId: string | null = null;
      if (type === 'PROJECT' && fields.projectId) {
        milestoneId = await resolveActiveProjectMilestone(fields.projectId, input.milestoneId);
      }

      const workingDays = await loadWorkingDays(supabase);
      const week = weekBounds(formatIsoDate(new Date()), workingDays);
      const planId = await ensurePlan(employeeId, week.start, week.end);
      const existing = await loadPriorities(planId);
      const isAdditional = resolveProjectPriorityIsAdditional(existing, type, milestoneId);

      const { data, error } = await supabase
        .from('weekly_priorities')
        .insert({
          plan_id: planId,
          employee_id: employeeId,
          priority_type: type,
          project_id: fields.projectId,
          milestone_id: milestoneId,
          is_additional: isAdditional,
          regular_subtype: fields.regularSubtype,
          regular_subtype_label: fields.regularSubtypeLabel,
          title,
          description: input.description?.trim() ?? '',
          expected_outcome: input.expectedOutcome?.trim() ?? '',
          success_criteria: input.successCriteria?.trim() ?? '',
          priority_level: level,
          assigned_by: null,
          approval_status: 'DRAFT',
        })
        .select('*, projects ( name, code ), project_milestones ( name )')
        .single();
      if (error || !data) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to save this priority.', 500);
      const mapped = mapPriority(data as PriorityRow);
      await writeHistory(supabase, {
        priorityId: mapped.id,
        actorId: actor.employeeId,
        action: 'created',
        newValues: mapped,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'weekly_priority.create',
        entityType: 'weekly_priority',
        entityId: mapped.id,
        newValues: mapped,
        ...meta,
      });
      const count = existing.length + 1;
      return {
        priority: mapped,
        overCap: count > SOFT_CAP,
        warning:
          count > SOFT_CAP
            ? `You now have ${count} priorities. Try to keep 3–5 so this stays a plan, not a task dump.`
            : count === SOFT_CAP
              ? 'That is 5 priorities — a good weekly maximum.'
              : null,
      };
    },

    async updatePriority(
      actor: RequestUser,
      id: string,
      input: {
        title?: string;
        description?: string;
        expectedOutcome?: string;
        successCriteria?: string;
        level?: string;
        regularSubtype?: string | null;
        regularSubtypeLabel?: string | null;
        status?: string;
        incompleteReason?: string | null;
      },
      meta: RequestMeta,
    ) {
      const existing = await loadPriority(id);
      assertCanEdit(actor, existing.employee_id);
      if (existing.status === 'CARRIED_FORWARD') {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This priority was carried forward. Update it on next week’s plan.', 409);
      }
      const approval = (existing.approval_status ?? 'DRAFT') as string;
      const contentTouch =
        input.title !== undefined ||
        input.description !== undefined ||
        input.expectedOutcome !== undefined ||
        input.successCriteria !== undefined ||
        input.level !== undefined ||
        input.regularSubtype !== undefined ||
        input.regularSubtypeLabel !== undefined;
      if (contentTouch && !canEditPriorityContent(approval)) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          approval === 'SUBMITTED'
            ? 'This priority is waiting for project lead review. You can edit it only if they ask for a resubmit.'
            : 'Approved priorities stay fixed. Ask your project lead to request a resubmit if something must change.',
          409,
        );
      }
      if (input.status !== undefined && !canEditPriorityExecution(approval)) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'Update progress only after your project lead has approved this priority.',
          409,
        );
      }
      const patch: Record<string, unknown> = {};
      if (input.title !== undefined) {
        const title = input.title.trim();
        if (!title) throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Add a short priority title.', 400);
        patch.title = title;
      }
      if (input.description !== undefined) patch.description = input.description.trim();
      if (input.expectedOutcome !== undefined) patch.expected_outcome = input.expectedOutcome.trim();
      if (input.successCriteria !== undefined) patch.success_criteria = input.successCriteria.trim();
      if (input.level !== undefined) patch.priority_level = asType(input.level, LEVELS, 'priority level');
      if (input.regularSubtype !== undefined || input.regularSubtypeLabel !== undefined) {
        const fields = resolveTypeFields({
          type: existing.priority_type as PriorityType,
          projectId: existing.project_id,
          regularSubtype:
            input.regularSubtype !== undefined ? input.regularSubtype : existing.regular_subtype,
          regularSubtypeLabel:
            input.regularSubtypeLabel !== undefined
              ? input.regularSubtypeLabel
              : existing.regular_subtype_label,
        });
        if (existing.priority_type === 'REGULAR') {
          patch.regular_subtype = fields.regularSubtype;
          patch.regular_subtype_label = fields.regularSubtypeLabel;
          patch.project_id = null;
        }
      }
      if (input.status !== undefined) {
        const status = asType(input.status, STATUSES, 'status');
        if (status === 'CARRIED_FORWARD') {
          return this.carryForward(actor, id, input.incompleteReason ?? null, meta);
        }
        patch.status = status;
        if (input.incompleteReason !== undefined) {
          patch.incomplete_reason = input.incompleteReason
            ? asType(input.incompleteReason, INCOMPLETE_REASONS, 'reason')
            : null;
        }
      } else if (input.incompleteReason !== undefined) {
        patch.incomplete_reason = input.incompleteReason
          ? asType(input.incompleteReason, INCOMPLETE_REASONS, 'reason')
          : null;
      }
      if (Object.keys(patch).length === 0) {
        return mapPriority(existing);
      }
      const { data, error } = await supabase
        .from('weekly_priorities')
        .update(patch)
        .eq('id', id)
        .select('*, projects ( name, code )')
        .single();
      if (error || !data) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update this priority.', 500);
      const mapped = mapPriority(data as PriorityRow);
      await writeHistory(supabase, {
        priorityId: id,
        actorId: actor.employeeId,
        action: input.status ? 'status' : 'updated',
        oldValues: mapPriority(existing),
        newValues: mapped,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'weekly_priority.update',
        entityType: 'weekly_priority',
        entityId: id,
        oldValues: mapPriority(existing),
        newValues: mapped,
        ...meta,
      });
      return mapped;
    },

    async carryForward(actor: RequestUser, id: string, incompleteReason: string | null, meta: RequestMeta) {
      const existing = await loadPriority(id);
      assertCanEdit(actor, existing.employee_id);
      if (!canEditPriorityExecution(existing.approval_status ?? 'DRAFT')) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'Carry forward only after your project lead has approved this priority.',
          409,
        );
      }
      if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Completed or cancelled work is not carried forward.', 400);
      }
      if (existing.status === 'CARRIED_FORWARD') {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This priority is already carried forward.', 409);
      }
      const { data: plan } = await supabase.from('weekly_plans').select('week_end').eq('id', existing.plan_id).maybeSingle();
      if (!plan) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Weekly plan not found.', 404);
      const workingDays = await loadWorkingDays(supabase);
      const next = weekBounds(nextWeekStart(plan.week_end as string, workingDays), workingDays);
      const nextPlanId = await ensurePlan(existing.employee_id, next.start, next.end);
      const { data: already } = await supabase
        .from('weekly_priorities')
        .select('id')
        .eq('plan_id', nextPlanId)
        .eq('carried_from_id', id)
        .maybeSingle();
      if (already) throw new AppError(API_ERROR_CODES.CONFLICT, 'This priority is already on next week’s plan.', 409);

      const reason = incompleteReason ? asType(incompleteReason, INCOMPLETE_REASONS, 'reason') : existing.incomplete_reason;
      let carryMilestoneId: string | null = null;
      if (existing.priority_type === 'PROJECT' && existing.project_id) {
        carryMilestoneId = await resolveActiveProjectMilestone(existing.project_id);
      }
      const { data: updated, error: updateError } = await supabase
        .from('weekly_priorities')
        .update({ status: 'CARRIED_FORWARD', incomplete_reason: reason })
        .eq('id', id)
        .select('*, projects ( name, code ), project_milestones ( name )')
        .single();
      if (updateError || !updated) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to mark this as carried forward.', 500);

      const { data: created, error: createError } = await supabase
        .from('weekly_priorities')
        .insert({
          plan_id: nextPlanId,
          employee_id: existing.employee_id,
          priority_type: existing.priority_type,
          project_id: existing.project_id,
          milestone_id: carryMilestoneId,
          is_additional: false,
          regular_subtype: existing.regular_subtype,
          regular_subtype_label: existing.regular_subtype_label,
          title: existing.title,
          description: existing.description,
          expected_outcome: existing.expected_outcome,
          success_criteria: existing.success_criteria,
          priority_level: existing.priority_level,
          assigned_by: existing.assigned_by,
          carried_from_id: id,
          approval_status: 'DRAFT',
        })
        .select('*, projects ( name, code ), project_milestones ( name )')
        .single();
      if (createError || !created) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to copy this priority to next week.', 500);

      const original = mapPriority(updated as PriorityRow);
      const nextRow = mapPriority(created as PriorityRow);
      await writeHistory(supabase, {
        priorityId: id,
        actorId: actor.employeeId,
        action: 'carried_forward',
        oldValues: mapPriority(existing),
        newValues: { original, next: nextRow },
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'weekly_priority.carry_forward',
        entityType: 'weekly_priority',
        entityId: id,
        newValues: { originalId: id, nextId: nextRow.id, nextWeek: next },
        ...meta,
      });
      return { original, next: nextRow, nextWeek: next };
    },

    async submitPriorityForApproval(
      actor: RequestUser,
      id: string,
      meta: RequestMeta,
      options?: { notify?: boolean },
    ) {
      const existing = await loadPriority(id);
      assertCanEdit(actor, existing.employee_id);
      if (!actor.permissions.includes(PERMISSIONS.WORK_OWN)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot submit priorities for approval.', 403);
      }
      if (skipsWorkApprovalLoop(actor.roles)) {
        throw new AppError(
          API_ERROR_CODES.FORBIDDEN,
          'Your role does not use the weekly priority and daily update loop.',
          403,
        );
      }
      if (existing.status === 'CANCELLED' || existing.status === 'CARRIED_FORWARD') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This priority cannot be submitted.', 400);
      }
      const approval = existing.approval_status ?? 'DRAFT';
      if (approval !== 'DRAFT' && approval !== 'RESUBMIT_REQUESTED') {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          approval === 'SUBMITTED'
            ? 'This priority is already waiting for project lead review.'
            : 'This priority is already approved.',
          409,
        );
      }
      const wasResubmit = approval === 'RESUBMIT_REQUESTED';
      if (existing.priority_type === 'SKILL') {
        const week = await this.getWeek(actor, { employeeId: existing.employee_id });
        if (!weekAllowsSkillSubmit(week.priorities)) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, MIN_WORK_GOAL_MESSAGE, 400);
        }
      }
      if (existing.priority_type === 'PROJECT' && existing.project_id) {
        const milestoneId = existing.milestone_id as string | null;
        let milestoneRow: { project_id: string; status: string } | null = null;
        if (milestoneId) {
          const { data } = await supabase
            .from('project_milestones')
            .select('project_id, status')
            .eq('id', milestoneId)
            .maybeSingle();
          milestoneRow = data
            ? { project_id: data.project_id as string, status: data.status as string }
            : null;
        }
        const milestoneError = projectMilestoneSubmitError(
          existing.priority_type,
          existing.project_id as string | null,
          milestoneId,
          milestoneRow
            ? { projectId: milestoneRow.project_id, status: milestoneRow.status }
            : null,
        );
        if (milestoneError) {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, milestoneError, 400);
        }
      }

      const priorityRef = priorityForApproval(existing);
      const leadIds = await resolvePriorityApproverIds(supabase, priorityRef);
      const autoApprove =
        leadIds.length === 0 && (await shouldAutoApprovePriorityWithoutLead(supabase, priorityRef));
      if (leadIds.length === 0 && !autoApprove) {
        await assertHasPriorityApprovers(supabase, priorityRef);
      }

      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('weekly_priorities')
        .update(
          autoApprove
            ? {
                approval_status: 'APPROVED',
                submitted_at: nowIso,
                approved_at: nowIso,
                approved_by: null,
                resubmit_requested_at: null,
                cso_comment: '',
              }
            : {
                approval_status: 'SUBMITTED',
                submitted_at: nowIso,
                resubmit_requested_at: null,
              },
        )
        .eq('id', id)
        .select('*, projects ( name, code )')
        .single();
      if (error || !data) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to submit this priority.', 500);
      const mapped = mapPriority(data as PriorityRow);
      await writeHistory(supabase, {
        priorityId: id,
        actorId: actor.employeeId,
        action: autoApprove ? 'auto_approved' : wasResubmit ? 'resubmitted' : 'submitted',
        oldValues: mapPriority(existing),
        newValues: mapped,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: autoApprove
          ? 'weekly_priority.auto_approve'
          : wasResubmit
            ? 'weekly_priority.resubmit'
            : 'weekly_priority.submit',
        entityType: 'weekly_priority',
        entityId: id,
        oldValues: mapPriority(existing),
        newValues: mapped,
        ...meta,
      });

      if (autoApprove || options?.notify === false) {
        return mapped;
      }

      const employee = await loadStaffById(supabase, existing.employee_id);
      const reviewHref = leadPriorityReviewHref(existing.employee_id);
      if (wasResubmit) {
        await notifyPriorityApprovers(supabase, priorityRef, {
          type: 'work',
          title: 'Priority resubmitted for approval',
          message: `${employee?.fullName ?? 'An employee'} resubmitted “${mapped.title}” after your comment.`,
          referenceType: 'weekly_priority',
          referenceId: existing.employee_id,
          eyebrow: 'Work',
          paragraphs: [
            `${employee?.fullName ?? 'An employee'} updated and resubmitted a weekly priority for your review.`,
            mapped.csoComment ? `Your previous comment: ${mapped.csoComment}` : 'Please approve or ask for another change.',
          ],
          details: [
            { label: 'Employee', value: employee?.fullName ?? existing.employee_id },
            { label: 'Priority', value: mapped.title },
            ...(mapped.milestoneName ? [{ label: 'Milestone', value: mapped.milestoneName }] : []),
            ...(mapped.isAdditional ? [{ label: 'Type', value: 'Mid-week addition' }] : []),
          ],
          ctaLabel: 'Review priorities',
          ctaHref: reviewHref,
        });
      } else {
        await notifyPriorityApprovers(supabase, priorityRef, {
          type: 'work',
          title: 'Priority submitted for approval',
          message: `${employee?.fullName ?? 'An employee'} submitted “${mapped.title}” for your approval.`,
          referenceType: 'weekly_priority',
          referenceId: existing.employee_id,
          eyebrow: 'Work',
          paragraphs: [
            `${employee?.fullName ?? 'An employee'} submitted a weekly priority. Review each line and approve or ask for a resubmit.`,
          ],
          details: [
            { label: 'Employee', value: employee?.fullName ?? existing.employee_id },
            { label: 'Priority', value: mapped.title },
            ...(mapped.milestoneName ? [{ label: 'Milestone', value: mapped.milestoneName }] : []),
            ...(mapped.isAdditional ? [{ label: 'Type', value: 'Mid-week addition' }] : []),
          ],
          ctaLabel: 'Review priorities',
          ctaHref: reviewHref,
        });
      }
      return mapped;
    },

    async submitAllPendingPriorities(actor: RequestUser, meta: RequestMeta) {
      if (!actor.permissions.includes(PERMISSIONS.WORK_OWN)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot submit priorities for approval.', 403);
      }
      const week = await this.getWeek(actor, {});
      const pending = week.priorities.filter(
        (row) =>
          row.status !== 'CANCELLED' &&
          row.status !== 'CARRIED_FORWARD' &&
          (row.approvalStatus === 'DRAFT' || row.approvalStatus === 'RESUBMIT_REQUESTED'),
      );
      if (pending.length === 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'No draft priorities to submit. Add week goals first, or wait if everything is already with your project lead.',
          400,
        );
      }
      if (!weekHasWorkGoal(week.priorities)) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, MIN_WORK_GOAL_MESSAGE, 400);
      }
      const resubmitCount = pending.filter((row) => row.approvalStatus === 'RESUBMIT_REQUESTED').length;
      const workFirst = [
        ...pending.filter((row) => row.type === 'PROJECT' || row.type === 'REGULAR'),
        ...pending.filter((row) => row.type === 'SKILL'),
      ];
      const submitted = [];
      for (const item of workFirst) {
        submitted.push(await this.submitPriorityForApproval(actor, item.id, meta, { notify: false }));
      }
      const employee = await loadStaffById(supabase, actor.employeeId);
      const titles = submitted.map((row) => row.title).join('; ');
      const allResubmits = resubmitCount === pending.length;
      const mixedResubmits = resubmitCount > 0 && !allResubmits;
      const notifyTitle = allResubmits
        ? 'Priorities resubmitted for approval'
        : mixedResubmits
          ? 'Priorities submitted and resubmitted for approval'
          : 'Weekly priorities submitted for approval';
      const notifyMessage = allResubmits
        ? `${employee?.fullName ?? 'An employee'} resubmitted ${submitted.length} priorit${submitted.length === 1 ? 'y' : 'ies'} after your comment.`
        : `${employee?.fullName ?? 'An employee'} submitted ${submitted.length} priorit${submitted.length === 1 ? 'y' : 'ies'} for your approval.`;
      const leadIds = await collectApproverIdsForPriorities(
        supabase,
        submitted.map((row) => ({
          id: row.id,
          employee_id: row.employeeId,
          project_id: row.projectId,
          priority_type: row.type,
        })),
      );
      const leads = await loadStaffContactsByIds(supabase, leadIds);
      if (leads.length > 0) {
        await notifyStaff(supabase, leads, {
          type: 'work',
          title: notifyTitle,
          message: notifyMessage,
          referenceType: 'weekly_plan',
          referenceId: actor.employeeId,
          eyebrow: 'Work',
          paragraphs: [
            allResubmits
              ? `${employee?.fullName ?? 'An employee'} updated and resubmitted ${submitted.length} weekly priorit${submitted.length === 1 ? 'y' : 'ies'} for your review.`
              : `${employee?.fullName ?? 'An employee'} submitted ${submitted.length} weekly priorit${submitted.length === 1 ? 'y' : 'ies'} for your review.`,
            titles,
          ],
          details: [
            { label: 'Employee', value: employee?.fullName ?? actor.employeeId },
            { label: 'Count', value: String(submitted.length) },
          ],
          ctaLabel: 'Review priorities',
          ctaHref: leadPriorityReviewHref(actor.employeeId),
        });
      }
      return { submitted, week: await this.getWeek(actor, {}) };
    },

    async approvePriority(
      actor: RequestUser,
      id: string,
      meta: RequestMeta,
      options?: { notify?: boolean },
    ) {
      const existing = await loadPriority(id);
      await assertCanApprovePriority(supabase, actor, priorityForApproval(existing), 'approve weekly priorities');
      if (
        !actor.permissions.includes(PERMISSIONS.WORK_OWN) &&
        !actor.permissions.includes(PERMISSIONS.WORK_VIEW) &&
        !actor.permissions.includes(PERMISSIONS.WORK_ASSIGN)
      ) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot approve priorities.', 403);
      }
      if ((existing.approval_status ?? 'DRAFT') !== 'SUBMITTED') {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'Only priorities waiting for review can be approved.',
          409,
        );
      }
      const { data, error } = await supabase
        .from('weekly_priorities')
        .update({
          approval_status: 'APPROVED',
          approved_at: new Date().toISOString(),
          approved_by: actor.employeeId,
          resubmit_requested_at: null,
        })
        .eq('id', id)
        .select('*, projects ( name, code )')
        .single();
      if (error || !data) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to approve this priority.', 500);
      const mapped = mapPriority(data as PriorityRow);
      await writeHistory(supabase, {
        priorityId: id,
        actorId: actor.employeeId,
        action: 'approved',
        oldValues: mapPriority(existing),
        newValues: mapped,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'weekly_priority.approve',
        entityType: 'weekly_priority',
        entityId: id,
        oldValues: mapPriority(existing),
        newValues: mapped,
        ...meta,
      });
      if (options?.notify === false) {
        return mapped;
      }
      const employee = await loadStaffById(supabase, existing.employee_id);
      const approver = await loadStaffById(supabase, actor.employeeId);
      const approverName = approver?.fullName ?? 'Your project lead';
      await notifyStaff(supabase, employee, {
        type: 'work',
        title: 'Priority approved',
        message: `${approverName} approved “${mapped.title}”. You can log today’s work update against this approved priority.`,
        referenceType: 'weekly_priority',
        referenceId: id,
        eyebrow: 'Work',
        paragraphs: [
          `Your priority “${mapped.title}” was approved by ${approverName}.`,
          'You can start today’s work update against approved priorities, even if other lines are still with your project lead.',
        ],
        details: [{ label: 'Priority', value: mapped.title }],
        ctaLabel: 'Open priorities',
        ctaHref: portalUrl('/work/priorities'),
      });
      return mapped;
    },

    async approveAllSubmittedPriorities(
      actor: RequestUser,
      input: { employeeId: string; date?: string },
      meta: RequestMeta,
    ) {
      if (
        !actor.permissions.includes(PERMISSIONS.WORK_OWN) &&
        !actor.permissions.includes(PERMISSIONS.WORK_VIEW) &&
        !actor.permissions.includes(PERMISSIONS.WORK_ASSIGN)
      ) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot approve priorities.', 403);
      }
      const employeeId = input.employeeId.trim();
      if (!employeeId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Choose an employee to approve.', 400);
      }
      const week = await this.getWeek(actor, { employeeId, date: input.date });
      const pending = week.priorities.filter(
        (row) =>
          row.status !== 'CANCELLED' &&
          row.status !== 'CARRIED_FORWARD' &&
          row.approvalStatus === 'SUBMITTED' &&
          row.canApprove !== false,
      );
      if (pending.length === 0) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Nothing left to approve for this employee this week.',
          400,
        );
      }
      const approved = [];
      for (const item of pending) {
        approved.push(await this.approvePriority(actor, item.id, meta, { notify: false }));
      }
      const employee = await loadStaffById(supabase, employeeId);
      const approver = await loadStaffById(supabase, actor.employeeId);
      const approverName = approver?.fullName ?? 'Your project lead';
      const titles = approved.map((row) => row.title).join('; ');
      await notifyStaff(supabase, employee, {
        type: 'work',
        title:
          approved.length === 1
            ? 'Priority approved'
            : `${approved.length} priorities approved`,
        message:
          approved.length === 1
            ? `${approverName} approved “${approved[0].title}”. You can log today’s work update against this approved priority.`
            : `${approverName} approved ${approved.length} of your weekly priorities. You can log today’s work update against the approved lines.`,
        referenceType: 'weekly_plan',
        referenceId: employeeId,
        eyebrow: 'Work',
        paragraphs: [
          approved.length === 1
            ? `Your priority “${approved[0].title}” was approved by ${approverName}.`
            : `${approverName} approved ${approved.length} priorities for this week.`,
          titles,
          'You can start today’s work update against approved priorities, even if other lines are still with your project lead.',
        ],
        details: [
          { label: 'Count', value: String(approved.length) },
        ],
        ctaLabel: 'Open priorities',
        ctaHref: portalUrl('/work/priorities'),
      });
      return { approved, week: await this.getWeek(actor, { employeeId, date: input.date }) };
    },

    async requestPriorityResubmit(actor: RequestUser, id: string, comment: string, meta: RequestMeta) {
      const note = comment.trim();
      if (!note) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Add a short comment so the employee knows what to change.', 400);
      }
      const existing = await loadPriority(id);
      await assertCanApprovePriority(supabase, actor, priorityForApproval(existing), 'request priority resubmits');
      if (
        !actor.permissions.includes(PERMISSIONS.WORK_OWN) &&
        !actor.permissions.includes(PERMISSIONS.WORK_VIEW) &&
        !actor.permissions.includes(PERMISSIONS.WORK_ASSIGN)
      ) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot request a resubmit.', 403);
      }
      if ((existing.approval_status ?? 'DRAFT') !== 'SUBMITTED') {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'Only priorities waiting for review can be sent back.',
          409,
        );
      }
      const { data, error } = await supabase
        .from('weekly_priorities')
        .update({
          approval_status: 'RESUBMIT_REQUESTED',
          cso_comment: note,
          resubmit_requested_at: new Date().toISOString(),
          approved_at: null,
          approved_by: null,
        })
        .eq('id', id)
        .select('*, projects ( name, code )')
        .single();
      if (error || !data) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to request a resubmit.', 500);
      const mapped = mapPriority(data as PriorityRow);
      await writeHistory(supabase, {
        priorityId: id,
        actorId: actor.employeeId,
        action: 'resubmit_requested',
        oldValues: mapPriority(existing),
        newValues: mapped,
      });
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'weekly_priority.resubmit_request',
        entityType: 'weekly_priority',
        entityId: id,
        oldValues: mapPriority(existing),
        newValues: mapped,
        ...meta,
      });
      const employee = await loadStaffById(supabase, existing.employee_id);
      const approver = await loadStaffById(supabase, actor.employeeId);
      const approverName = approver?.fullName ?? 'Your project lead';
      await notifyStaff(supabase, employee, {
        type: 'work',
        title: 'Please resubmit this priority',
        message: `${approverName} asked you to update “${mapped.title}”: ${note}`,
        referenceType: 'weekly_priority',
        referenceId: id,
        eyebrow: 'Work',
        paragraphs: [
          `${approverName} reviewed “${mapped.title}” and asked for a resubmit.`,
          note,
          'Edit the priority, then submit it again for approval.',
        ],
        details: [
          { label: 'Priority', value: mapped.title },
          { label: 'Lead comment', value: note },
        ],
        ctaLabel: 'Update priorities',
        ctaHref: portalUrl('/work/priorities'),
      });
      return mapped;
    },

    async createFeedback(
      actor: RequestUser,
      input: { employeeId: string; comment: string; type: string },
      meta: RequestMeta,
    ) {
      if (!isCsoDomainOwner(actor) || !actor.permissions.includes(PERMISSIONS.WORK_FEEDBACK)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot leave work feedback.', 403);
      }
      const type = asType(input.type, FEEDBACK_TYPES, 'feedback type');
      const comment = input.comment.trim();
      if (!comment) throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Write a short feedback note.', 400);
      const week = await this.getWeek(actor, { employeeId: input.employeeId });
      const { data, error } = await supabase
        .from('week_feedback')
        .insert({
          plan_id: week.week.planId,
          employee_id: input.employeeId,
          actor_id: actor.employeeId,
          feedback_type: type,
          comment,
        })
        .select('id')
        .single();
      if (error || !data) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to save feedback.', 500);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'week_feedback.create',
        entityType: 'week_feedback',
        entityId: data.id as string,
        newValues: { employeeId: input.employeeId, type, comment },
        ...meta,
      });
      return this.getWeek(actor, { employeeId: input.employeeId });
    },
  };
}
