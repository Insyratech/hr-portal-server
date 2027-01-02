import { describe, expect, it } from 'vitest';
import {
  emptyChangeControlPayload,
  parseChangeControlPayload,
  restoreChangeControlPayload,
} from './change-control';
import { emptyChangeControlPdfData, renderChangeControlPdf } from './change-control-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

function completePayload() {
  const started = emptyChangeControlPayload('Ananya Rao');
  return {
    ...started,
    refId: '30M/26-27/QAQC/013',
    requestedBy: 'Ananya Rao',
    requestDate: '2027-01-02',
    changeTitle: 'Update extraction SOP revision',
    affectedItem: 'Change Control SOP, revision 01',
    changeType: 'Permanent' as const,
    proposedImplementationDate: '2027-01-10',
    currentPractice: 'Current SOP revision 01 is in use.',
    proposedChange: 'Issue SOP revision 02.',
    reason: 'Process update after internal audit finding.',
    impacts: started.impacts.map((row) => ({
      ...row,
      impact: row.key === 'sops' ? ('Yes' as const) : ('No' as const),
      details: row.key === 'sops' ? 'SOP and training records' : '',
    })),
    identifiedRisks: 'Uncontrolled copies. Retrain staff and replace copies.',
    riskRating: 'Low' as const,
    riskAssessmentRef: 'RA-014',
    departmentHeadName: 'Department Head',
    departmentHeadDate: '2027-01-03',
    qaApproverName: 'QA Approver',
    qaApproverDate: '2027-01-03',
    decision: 'Approved' as const,
    decisionReason: 'Approved with training before use.',
    actions: [
      {
        action: 'Replace obsolete SOP copies',
        owner: 'QA',
        dueDate: '2027-01-09',
        completed: '09-JAN-2027 / CC-EV-001',
      },
    ],
    acceptanceCriteria: 'All copies replaced and staff trained.',
    reversalPlan: 'Not applicable for a permanent change.',
    checks: started.checks.map((row) => ({
      ...row,
      status: 'Done' as const,
      remarks: 'Recorded',
    })),
    implementedBy: 'QA',
    actualImplementationDate: '2027-01-10',
    deviations: 'None',
    reviewDueDate: '2027-02-10',
    actualReviewDate: '2027-02-10',
    reviewResults: 'Acceptance criteria met.',
    outcome: 'Effective' as const,
    followUp: '',
    verifiedBy: 'QA',
    verifiedDate: '2027-02-10',
    qaDecision: 'Closed' as const,
    nextReviewDate: '',
    qaName: 'QA Approver',
    qaDecisionDate: '2027-02-10',
  };
}

describe('Change control parsers', () => {
  it('keeps a started draft with blank required fields', () => {
    const restored = restoreChangeControlPayload(emptyChangeControlPayload('Ananya Rao'), 'Ananya Rao');
    expect(restored.requestedBy).toBe('Ananya Rao');
    expect(restored.impacts).toHaveLength(5);
    expect(restored.checks).toHaveLength(4);
    expect(restored.actions).toHaveLength(3);
    expect(() => parseChangeControlPayload(restored, true)).toThrow(/required/);
    expect(() => parseChangeControlPayload({ ...completePayload(), refId: '' }, true)).toThrow(
      'Ref ID is required.',
    );
  });

  it('accepts a complete form with a typed or selected Ref ID', () => {
    const parsed = parseChangeControlPayload(completePayload(), true);
    expect(parsed.refId).toBe('30M/26-27/QAQC/013');
    expect(parsed.actions).toHaveLength(1);
    expect(parsed.changeType).toBe('Permanent');
  });

  it('requires a temporary-until date and a next review date when those choices apply', () => {
    expect(() =>
      parseChangeControlPayload({ ...completePayload(), changeType: 'Temporary', temporaryUntil: '' }, true),
    ).toThrow('Temporary until is required.');
    expect(() =>
      parseChangeControlPayload(
        { ...completePayload(), qaDecision: 'Remains open', nextReviewDate: '' },
        true,
      ),
    ).toThrow('Next review date is required.');
  });
});

describe('Change control PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('CHANGE_CONTROL_FORM');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('Change Control Form');
    expect(template?.departmentCode).toBe('QA');
    expect(template?.documentType).toBe('REPORT');
    expect(formatDocumentId(template!, '30M/26-27/QAQC/024', 1)).toBe('30M/26-27/QAQC/024/CC/001');
    const pdf = renderChangeControlPdf(
      template!,
      emptyChangeControlPdfData(
        {
          documentId: '30M/26-27/QAQC/024/CC/001',
          fileNumber: '30M/26-27/QAQC/024',
        },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
