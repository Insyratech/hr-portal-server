export const LEAVE_APPROVAL_REMINDER_HOUR = 20;
export const LEAVE_APPROVAL_REMINDER_TYPE = 'leave_approval_reminder';

export type LeaveApprovalStage = 'HANDOVER' | 'PROJECT_LEAD' | 'HR_MANAGER';

export type LeaveApprovalSnapshot = {
  id: string;
  status: string;
  reviewerComment: string | null;
  employeeName: string;
  leaveTypeName: string;
  startDate: string;
  endDate: string;
  duration: string;
  quantity: number;
  reason: string | null;
  handoverEmployeeId: string | null;
  handoverEmployeeName: string | null;
  handoverPending: boolean;
  hasHandoverStep: boolean;
  projectLeadEmployeeId: string | null;
  projectName: string | null;
  projectLeadPending: boolean;
  hasProjectLeadStep: boolean;
  hrPending: boolean;
  hasHrStep: boolean;
};

export type LeaveReminderItem = LeaveApprovalSnapshot & {
  stage: LeaveApprovalStage;
  responsibleEmployeeId: string;
  track: string;
  stageLabel: string;
};

const STAGE_LABEL: Record<LeaveApprovalStage, string> = {
  HANDOVER: 'Handover review',
  PROJECT_LEAD: 'Project lead',
  HR_MANAGER: 'HR review',
};

/** Current blocking stage. Later approvers are not reminded until earlier steps are done. */
export function currentLeaveApprovalStage(row: LeaveApprovalSnapshot): LeaveApprovalStage | null {
  if (row.status !== 'PENDING') return null;
  if (row.reviewerComment?.trim()) return null;
  if (row.handoverPending) return 'HANDOVER';
  if (row.projectLeadPending) return 'PROJECT_LEAD';
  if (row.hrPending) return 'HR_MANAGER';
  return null;
}

export function leaveApprovalTrack(row: LeaveApprovalSnapshot): string {
  const parts: string[] = [];
  if (row.hasHandoverStep) {
    parts.push(row.handoverPending ? 'Handover waiting' : 'Handover accepted');
  } else {
    parts.push('Handover not required');
  }
  if (row.hasProjectLeadStep) {
    parts.push(row.projectLeadPending ? 'Project lead waiting' : 'Project lead approved');
  } else {
    parts.push('Project lead not required');
  }
  if (row.hasHrStep) {
    parts.push(row.hrPending ? 'HR waiting' : 'HR approved');
  } else {
    parts.push('HR not required');
  }
  return parts.join(' · ');
}

export function responsibleEmployeeId(
  row: LeaveApprovalSnapshot,
  stage: LeaveApprovalStage,
): string | null {
  if (stage === 'HANDOVER') return row.handoverEmployeeId;
  if (stage === 'PROJECT_LEAD') return row.projectLeadEmployeeId;
  return null;
}

export function leaveReminderItem(
  row: LeaveApprovalSnapshot,
  hrEmployeeIds: string[],
): LeaveReminderItem[] {
  const stage = currentLeaveApprovalStage(row);
  if (!stage) return [];
  const track = leaveApprovalTrack(row);
  const stageLabel = STAGE_LABEL[stage];
  if (stage === 'HR_MANAGER' || (stage === 'PROJECT_LEAD' && !row.projectLeadEmployeeId)) {
    const label = stage === 'PROJECT_LEAD' ? 'Project lead missing' : stageLabel;
    return hrEmployeeIds.map((employeeId) => ({
      ...row,
      stage: 'HR_MANAGER',
      responsibleEmployeeId: employeeId,
      track,
      stageLabel: label,
    }));
  }
  const employeeId = responsibleEmployeeId(row, stage);
  if (!employeeId) return [];
  return [
    {
      ...row,
      stage,
      responsibleEmployeeId: employeeId,
      track,
      stageLabel,
    },
  ];
}

export function groupLeaveReminders(
  rows: LeaveApprovalSnapshot[],
  hrEmployeeIds: string[],
): Map<string, LeaveReminderItem[]> {
  const grouped = new Map<string, LeaveReminderItem[]>();
  for (const row of rows) {
    for (const item of leaveReminderItem(row, hrEmployeeIds)) {
      const list = grouped.get(item.responsibleEmployeeId) ?? [];
      list.push(item);
      grouped.set(item.responsibleEmployeeId, list);
    }
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.employeeName.localeCompare(b.employeeName));
  }
  return grouped;
}

export function leaveDurationLabel(duration: string, quantity: number): string {
  if (duration === 'half') return 'Half day';
  const days = `${quantity} day${quantity === 1 ? '' : 's'}`;
  return `${days} · Full day`;
}

export function shortLeaveReason(reason: string | null | undefined): string {
  const text = (reason ?? '').trim();
  if (!text) return 'No reason given';
  return text.length > 140 ? `${text.slice(0, 137)}…` : text;
}

export function leaveReminderReviewPath(stage: LeaveApprovalStage, applicationId: string): string {
  if (stage === 'HANDOVER') return `/leave/handover/${applicationId}`;
  if (stage === 'PROJECT_LEAD') return `/leave/lead/${applicationId}`;
  return `/hr/leaves/${applicationId}`;
}

export function leaveReminderListPath(stage: LeaveApprovalStage): string {
  if (stage === 'HR_MANAGER') return '/hr/leaves';
  return '/leave';
}

export function leaveReminderDigestPath(items: LeaveReminderItem[]): string {
  if (items.length === 1) {
    return leaveReminderReviewPath(items[0]!.stage, items[0]!.id);
  }
  const stages = new Set(items.map((item) => item.stage));
  if (stages.size === 1) return leaveReminderListPath(items[0]!.stage);
  return '/leave';
}

export function leaveReminderReferenceId(items: LeaveReminderItem[], reminderDate: string): string {
  if (items.length === 1) return items[0]!.id;
  const stages = new Set(items.map((item) => item.stage));
  if (stages.size === 1) return `digest:${items[0]!.stage}:${reminderDate}`;
  return `digest:MIXED:${reminderDate}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** In-app and push deep link for a leave-approval reminder. */
export function leaveApprovalReminderPath(input: {
  referenceId: string | null;
  message: string;
  roles: string[];
}): string {
  const id = input.referenceId?.trim() || null;
  const hrManager = input.roles.includes('HR_MANAGER');
  if (id && UUID_RE.test(id)) {
    if (/waiting at handover review/i.test(input.message)) return `/leave/handover/${encodeURIComponent(id)}`;
    if (/waiting at project lead\./i.test(input.message)) return `/leave/lead/${encodeURIComponent(id)}`;
    if (hrManager || /waiting at hr review/i.test(input.message) || /waiting at project lead missing/i.test(input.message)) {
      return `/hr/leaves/${encodeURIComponent(id)}`;
    }
    return `/leave?applicationId=${encodeURIComponent(id)}`;
  }
  if (id?.startsWith('digest:HR_MANAGER:')) return '/hr/leaves';
  if (hrManager && id?.startsWith('digest:MIXED:')) return '/hr/leaves';
  return '/leave';
}
