import type { SupabaseClient } from '@supabase/supabase-js';
import {
  LEAVE_APPROVAL_REMINDER_HOUR,
  LEAVE_APPROVAL_REMINDER_TYPE,
  groupLeaveReminders,
  leaveDurationLabel,
  leaveReminderDigestPath,
  leaveReminderReferenceId,
  shortLeaveReason,
  type LeaveApprovalSnapshot,
  type LeaveReminderItem,
} from '../modules/leave/leave-approval-reminder';
import { portalUrl, sendPortalMail } from '../modules/notifications/mail';
import { notifyUser } from '../modules/notifications/notify-user';
import { listStaffByRole, loadStaffById, type StaffContact } from '../modules/notifications/notify-staff';
import { WORK_TIMEZONE, zonedClock } from '../modules/work/ist-clock';

export type LeaveApprovalReminderResult = {
  date: string;
  hour: number;
  timeZone: string;
  reminderHour: number;
  pendingLeaves: number;
  people: number;
  mailed: number;
  notified: number;
  skipped: boolean;
  skipReason: string | null;
};

type ApprovalRow = { approver_role: string; status: string };

type LeaveRow = {
  id: string;
  employee_id: string;
  status: string;
  reviewer_comment?: string | null;
  start_date: string;
  end_date: string;
  duration: string;
  quantity: number | string;
  reason: string | null;
  handover?: string | null;
  handover_employee_id?: string | null;
  project_id?: string | null;
  leave_types?: { name?: string | null } | { name?: string | null }[] | null;
  projects?:
    | { name?: string | null; lead_employee_id?: string | null }
    | { name?: string | null; lead_employee_id?: string | null }[]
    | null;
  leave_approvals?: ApprovalRow[] | null;
};

function first<T>(value: T | T[] | null | undefined): T | null {
  if (value == null) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function pendingRole(approvals: ApprovalRow[], role: string): boolean {
  return approvals.some((item) => item.approver_role === role && item.status === 'PENDING');
}

function hasRole(approvals: ApprovalRow[], role: string): boolean {
  return approvals.some((item) => item.approver_role === role);
}

function toSnapshot(row: LeaveRow, names: Record<string, string>): LeaveApprovalSnapshot {
  const approvals = row.leave_approvals ?? [];
  const project = first(row.projects);
  const handoverEmployeeId = row.handover_employee_id ?? null;
  return {
    id: row.id,
    status: row.status,
    reviewerComment: row.reviewer_comment ?? null,
    employeeName: names[row.employee_id]?.trim() || 'Employee',
    leaveTypeName: first(row.leave_types)?.name?.trim() || 'Leave',
    startDate: row.start_date,
    endDate: row.end_date,
    duration: row.duration,
    quantity: Number(row.quantity),
    reason: row.reason,
    handoverEmployeeId,
    handoverEmployeeName: handoverEmployeeId ? (names[handoverEmployeeId] ?? row.handover ?? null) : null,
    handoverPending: pendingRole(approvals, 'HANDOVER'),
    hasHandoverStep: hasRole(approvals, 'HANDOVER'),
    projectLeadEmployeeId: project?.lead_employee_id ?? null,
    projectName: project?.name ?? null,
    projectLeadPending: pendingRole(approvals, 'PROJECT_LEAD'),
    hasProjectLeadStep: hasRole(approvals, 'PROJECT_LEAD'),
    hrPending: pendingRole(approvals, 'HR_MANAGER'),
    hasHrStep: hasRole(approvals, 'HR_MANAGER'),
  };
}

async function loadEmployeeNames(supabase: SupabaseClient, rows: LeaveRow[]): Promise<Record<string, string>> {
  const ids = [
    ...new Set(
      rows.flatMap((row) => [row.employee_id, row.handover_employee_id]).filter((id): id is string => Boolean(id)),
    ),
  ];
  if (ids.length === 0) return {};
  const { data, error } = await supabase.from('employees').select('id, full_name').in('id', ids);
  if (error) {
    throw new Error(`Failed to load leave reminder names: ${error.message}`);
  }
  const names: Record<string, string> = {};
  for (const row of data ?? []) {
    names[row.id as string] = (row.full_name as string | null) ?? '';
  }
  return names;
}

async function hydrateHandoverIds(supabase: SupabaseClient, rows: LeaveRow[]): Promise<LeaveRow[]> {
  const unresolved = rows.filter((row) => !row.handover_employee_id && row.handover);
  if (unresolved.length === 0) return rows;
  const labels = [...new Set(unresolved.map((row) => row.handover as string))];
  const { data } = await supabase.from('employees').select('id, full_name').in('full_name', labels);
  const byName = new Map((data ?? []).map((item) => [item.full_name as string, item.id as string]));
  return rows.map((row) => ({
    ...row,
    handover_employee_id: row.handover_employee_id ?? (row.handover ? (byName.get(row.handover) ?? null) : null),
  }));
}

async function loadPendingLeaveSnapshots(supabase: SupabaseClient): Promise<LeaveApprovalSnapshot[]> {
  const columns =
    'id, employee_id, status, reviewer_comment, start_date, end_date, duration, quantity, reason, handover, handover_employee_id, project_id, leave_types ( name ), projects ( name, lead_employee_id ), leave_approvals ( approver_role, status )';
  const primary = await supabase
    .from('leave_applications')
    .select(columns)
    .eq('status', 'PENDING')
    .order('start_date', { ascending: true });
  const fallback =
    primary.error && /reviewer_comment/i.test(primary.error.message)
      ? await supabase
          .from('leave_applications')
          .select(columns.replace('reviewer_comment, ', ''))
          .eq('status', 'PENDING')
          .order('start_date', { ascending: true })
      : null;
  const result = fallback ?? primary;
  if (result.error) {
    throw new Error(`Failed to load pending leave for reminders: ${result.error.message}`);
  }
  const hydrated = await hydrateProjectLeads(
    supabase,
    await hydrateHandoverIds(supabase, (result.data ?? []) as LeaveRow[]),
  );
  const names = await loadEmployeeNames(supabase, hydrated);
  return hydrated.map((row) => toSnapshot(row, names));
}

async function hydrateProjectLeads(supabase: SupabaseClient, rows: LeaveRow[]): Promise<LeaveRow[]> {
  const missing = rows.filter((row) => row.project_id && !first(row.projects)?.lead_employee_id);
  if (missing.length === 0) return rows;
  const projectIds = [...new Set(missing.map((row) => row.project_id as string))];
  const { data, error } = await supabase.from('projects').select('id, name, lead_employee_id').in('id', projectIds);
  if (error) {
    throw new Error(`Failed to load project leads for leave reminders: ${error.message}`);
  }
  const byId = new Map(
    (data ?? []).map((row) => [
      row.id as string,
      {
        name: (row.name as string | null) ?? null,
        lead_employee_id: (row.lead_employee_id as string | null) ?? null,
      },
    ]),
  );
  return rows.map((row) => {
    if (!row.project_id || first(row.projects)?.lead_employee_id) return row;
    const project = byId.get(row.project_id);
    return project ? { ...row, projects: project } : row;
  });
}

async function claimReminder(
  supabase: SupabaseClient,
  employeeId: string,
  reminderDate: string,
): Promise<boolean> {
  const { error } = await supabase.from('leave_approval_reminder_log').insert({
    employee_id: employeeId,
    reminder_date: reminderDate,
  });
  if (!error) return true;
  if (error.code === '23505') return false;
  throw new Error(`Failed to claim leave approval reminder: ${error.message}`);
}

async function releaseReminder(
  supabase: SupabaseClient,
  employeeId: string,
  reminderDate: string,
): Promise<void> {
  const { error } = await supabase
    .from('leave_approval_reminder_log')
    .delete()
    .eq('employee_id', employeeId)
    .eq('reminder_date', reminderDate);
  if (error) {
    console.error('Leave approval reminder release failed', employeeId, reminderDate, error);
  }
}

function digestTitle(count: number): string {
  return count === 1 ? '1 leave approval waiting' : `${count} leave approvals waiting`;
}

function digestMessage(items: LeaveReminderItem[]): string {
  if (items.length === 1) {
    const item = items[0]!;
    return `${item.employeeName} · ${item.leaveTypeName} is waiting at ${item.stageLabel}.`;
  }
  return `${items.length} leave requests are waiting on your approval.`;
}

function digestSections(items: LeaveReminderItem[]) {
  return items.map((item) => ({
    title: `${item.employeeName} · ${item.leaveTypeName}`,
    details: [
      { label: 'Dates', value: `${item.startDate} – ${item.endDate}` },
      { label: 'Duration', value: leaveDurationLabel(item.duration, item.quantity) },
      { label: 'Reason', value: shortLeaveReason(item.reason) },
      { label: 'Track', value: item.track },
      { label: 'Waiting on', value: item.stageLabel },
      ...(item.projectName ? [{ label: 'Project', value: item.projectName }] : []),
      ...(item.handoverEmployeeName ? [{ label: 'Handover', value: item.handoverEmployeeName }] : []),
    ],
  }));
}

async function deliverDigest(
  supabase: SupabaseClient,
  person: StaffContact,
  items: LeaveReminderItem[],
  reminderDate: string,
): Promise<{ mailed: boolean; notified: boolean; mailFailed: boolean }> {
  const title = digestTitle(items.length);
  const message = digestMessage(items);
  const path = leaveReminderDigestPath(items);
  const referenceId = leaveReminderReferenceId(items, reminderDate);
  let notified = false;
  let mailed = false;
  let mailFailed = false;

  try {
    await notifyUser(supabase, {
      userId: person.userId,
      type: LEAVE_APPROVAL_REMINDER_TYPE,
      title,
      message,
      referenceType: LEAVE_APPROVAL_REMINDER_TYPE,
      referenceId,
    });
    notified = Boolean(person.userId);
  } catch (error) {
    console.error('Leave approval reminder notification failed', person.id, error);
  }

  if (!person.email.includes('@')) {
    return { mailed, notified, mailFailed };
  }

  try {
    const mail = await sendPortalMail({
      to: [person.email],
      subject: title,
      eyebrow: 'Leave',
      title,
      greeting: `Hi ${person.fullName},`,
      paragraphs: [
        items.length === 1
          ? 'This leave request is still waiting on your approval.'
          : `${items.length} leave requests are still waiting on your approval. They are listed below so you can clear them before month end.`,
        'Open ERP Portal to approve, decline, or ask for changes.',
      ],
      sections: digestSections(items),
      cta: { label: items.length === 1 ? 'Review leave' : 'Open pending leave', href: portalUrl(path) },
    });
    if (mail.sent) mailed = true;
    else if (mail.outcome === 'failed') mailFailed = true;
  } catch (error) {
    mailFailed = true;
    console.error('Leave approval reminder mail failed', person.id, error);
  }

  return { mailed, notified, mailFailed };
}

/**
 * Evening digest for whoever currently owns each pending leave step.
 * Self-gates on 8:00 pm IST and later the same day, and sends once per person per date.
 */
export async function runLeaveApprovalReminders(
  supabase: SupabaseClient,
  now = new Date(),
): Promise<LeaveApprovalReminderResult> {
  const clock = zonedClock(now);
  const base: LeaveApprovalReminderResult = {
    date: clock.isoDate,
    hour: clock.hour,
    timeZone: WORK_TIMEZONE,
    reminderHour: LEAVE_APPROVAL_REMINDER_HOUR,
    pendingLeaves: 0,
    people: 0,
    mailed: 0,
    notified: 0,
    skipped: false,
    skipReason: null,
  };

  if (clock.hour < LEAVE_APPROVAL_REMINDER_HOUR) {
    return { ...base, skipped: true, skipReason: 'before_8pm_ist' };
  }

  const snapshots = await loadPendingLeaveSnapshots(supabase);
  const hrStaff = await listStaffByRole(supabase, 'HR_MANAGER');
  const hrStageWaiting = snapshots.some(
    (row) =>
      row.status === 'PENDING' &&
      !row.reviewerComment?.trim() &&
      !row.handoverPending &&
      (!row.projectLeadPending || !row.projectLeadEmployeeId) &&
      row.hrPending,
  );
  if (hrStaff.length === 0 && hrStageWaiting) {
    console.error('Leave approval reminders found HR-stage leaves but no active HR manager.');
  }

  const grouped = groupLeaveReminders(
    snapshots,
    hrStaff.map((person) => person.id),
  );

  let mailed = 0;
  let notified = 0;
  let people = 0;

  for (const [employeeId, items] of grouped) {
    const person =
      hrStaff.find((row) => row.id === employeeId) ?? (await loadStaffById(supabase, employeeId));
    if (!person) continue;
    const { data: employee } = await supabase.from('employees').select('status').eq('id', employeeId).maybeSingle();
    if (employee?.status && employee.status !== 'active') continue;
    people += 1;
    if (!(await claimReminder(supabase, employeeId, clock.isoDate))) continue;
    const delivered = await deliverDigest(supabase, person, items, clock.isoDate);
    if (delivered.mailFailed) {
      await releaseReminder(supabase, employeeId, clock.isoDate);
      continue;
    }
    if (delivered.mailed) mailed += 1;
    if (delivered.notified) notified += 1;
  }

  return {
    ...base,
    pendingLeaves: snapshots.length,
    people,
    mailed,
    notified,
  };
}
