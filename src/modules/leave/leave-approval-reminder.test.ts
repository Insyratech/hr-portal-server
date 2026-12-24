import { describe, expect, it } from 'vitest';
import {
  currentLeaveApprovalStage,
  groupLeaveReminders,
  leaveApprovalTrack,
  leaveApprovalReminderPath,
  leaveReminderDigestPath,
  leaveReminderReferenceId,
  type LeaveApprovalSnapshot,
} from './leave-approval-reminder';

function snapshot(overrides: Partial<LeaveApprovalSnapshot> = {}): LeaveApprovalSnapshot {
  return {
    id: 'leave-1',
    status: 'PENDING',
    reviewerComment: null,
    employeeName: 'Badur Chakritha',
    leaveTypeName: 'Menstrual Leave',
    startDate: '2026-12-23',
    endDate: '2026-12-23',
    duration: 'full',
    quantity: 1,
    reason: 'ML',
    handoverEmployeeId: 'handover-1',
    handoverEmployeeName: 'Vengalaraju Raghavaraju',
    handoverPending: false,
    hasHandoverStep: true,
    projectLeadEmployeeId: 'lead-1',
    projectName: 'TPMT',
    projectLeadPending: true,
    hasProjectLeadStep: true,
    hrPending: true,
    hasHrStep: true,
    ...overrides,
  };
}

describe('currentLeaveApprovalStage', () => {
  it('reminds handover before project lead or HR', () => {
    expect(currentLeaveApprovalStage(snapshot({ handoverPending: true }))).toBe('HANDOVER');
  });

  it('reminds the project lead after handover is accepted', () => {
    expect(currentLeaveApprovalStage(snapshot())).toBe('PROJECT_LEAD');
  });

  it('reminds HR only after handover and project lead are done', () => {
    expect(currentLeaveApprovalStage(snapshot({ projectLeadPending: false }))).toBe('HR_MANAGER');
  });

  it('skips leaves waiting on the employee after a change request', () => {
    expect(currentLeaveApprovalStage(snapshot({ reviewerComment: 'Please attach dates' }))).toBeNull();
  });

  it('skips leaves that are no longer pending', () => {
    expect(currentLeaveApprovalStage(snapshot({ status: 'APPROVED', projectLeadPending: false, hrPending: false }))).toBeNull();
  });
});

describe('leaveApprovalTrack', () => {
  it('shows the approval track used in the digest', () => {
    expect(leaveApprovalTrack(snapshot())).toBe(
      'Handover accepted · Project lead waiting · HR waiting',
    );
  });
});

describe('groupLeaveReminders', () => {
  it('sends project-lead leaves to the lead and HR leaves to every HR manager', () => {
    const grouped = groupLeaveReminders(
      [
        snapshot({ id: 'lead-leave' }),
        snapshot({
          id: 'hr-leave',
          employeeName: 'Dudekula Hazi Moulali',
          projectLeadPending: false,
        }),
      ],
      ['hr-1', 'hr-2'],
    );

    expect(grouped.get('lead-1')?.map((row) => row.id)).toEqual(['lead-leave']);
    expect(grouped.get('hr-1')?.map((row) => row.id)).toEqual(['hr-leave']);
    expect(grouped.get('hr-2')?.map((row) => row.id)).toEqual(['hr-leave']);
    expect(grouped.has('handover-1')).toBe(false);
  });

  it('opens the single review page, or the list when several leaves are waiting', () => {
    const one = groupLeaveReminders([snapshot()], ['hr-1']).get('lead-1') ?? [];
    expect(leaveReminderDigestPath(one)).toBe('/leave/lead/leave-1');

    const many = groupLeaveReminders(
      [snapshot({ id: 'a' }), snapshot({ id: 'b', startDate: '2026-12-24' })],
      ['hr-1'],
    ).get('lead-1') ?? [];
    expect(leaveReminderDigestPath(many)).toBe('/leave');
  });

  it('reminds the handover person while handover is still waiting', () => {
    const grouped = groupLeaveReminders(
      [snapshot({ id: 'handover-leave', handoverPending: true, projectLeadPending: true })],
      ['hr-1'],
    );
    expect(grouped.get('handover-1')?.map((row) => row.id)).toEqual(['handover-leave']);
    expect(grouped.has('lead-1')).toBe(false);
    expect(grouped.has('hr-1')).toBe(false);
  });

  it('sends a project-lead step with no lead to HR', () => {
    const grouped = groupLeaveReminders(
      [snapshot({ id: 'orphan-lead', projectLeadEmployeeId: null, projectName: null })],
      ['hr-1'],
    );
    expect(grouped.get('hr-1')?.[0]?.stageLabel).toBe('Project lead missing');
    expect(grouped.has('lead-1')).toBe(false);
  });

  it('routes a reminder to the stage that is waiting', () => {
    expect(
      leaveApprovalReminderPath({
        referenceId: '11111111-1111-4111-8111-111111111111',
        message: 'Badur Chakritha · Menstrual Leave is waiting at Project lead.',
        roles: ['EMPLOYEE'],
      }),
    ).toBe('/leave/lead/11111111-1111-4111-8111-111111111111');

    const many = groupLeaveReminders(
      [
        snapshot({ id: 'hr-a', projectLeadPending: false }),
        snapshot({ id: 'hr-b', projectLeadPending: false, startDate: '2026-12-24' }),
      ],
      ['hr-1'],
    ).get('hr-1') ?? [];
    expect(leaveReminderReferenceId(many, '2026-12-24')).toBe('digest:HR_MANAGER:2026-12-24');
    expect(
      leaveApprovalReminderPath({
        referenceId: 'digest:HR_MANAGER:2026-12-24',
        message: '2 leave requests are waiting on your approval.',
        roles: ['HR_MANAGER'],
      }),
    ).toBe('/hr/leaves');
  });
});
