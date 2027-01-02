import { jsPDF } from 'jspdf';
import {
  CHANGE_CONTROL_CHECKS,
  CHANGE_CONTROL_EFFECTIVE_DATE,
  CHANGE_CONTROL_IMPACT_AREAS,
  emptyChangeControlPayload,
  type ChangeControlPayload,
} from './change-control';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type ChangeControlPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: ChangeControlPayload;
};

const LEFT = 36;
const RIGHT = 595.28 - 36;
const WIDTH = RIGHT - LEFT;
const PAGE_HEIGHT = 841.89;
const BOTTOM = PAGE_HEIGHT - 48;

function blank(value: string): string {
  return value.trim();
}

function displayDate(value: string): string {
  return value ? formatDisplayDate(value) : '';
}

function mark(selected: boolean): string {
  return selected ? '[X]' : '[ ]';
}

export function emptyChangeControlPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): ChangeControlPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyChangeControlPayload(),
  };
}

export function renderChangeControlPdf(
  template: QmsFormTemplate,
  data: ChangeControlPdfData,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  const payload = data.payload;
  let y = 36;

  function header() {
    doc.addImage(logo(), 'PNG', LEFT, 24, 108, 29);
    useFont(doc, 'bold', 13);
    doc.text(`Title: ${template.name}`, LEFT + 118, 38);
    useFont(doc, 'normal', 8);
    doc.text(
      'This document contains confidential information and must not be copied or reproduced without prior consent.',
      LEFT + 118,
      50,
      { maxWidth: WIDTH - 118 },
    );
    useFont(doc, 'normal', 9);
    doc.text(`Doc No.: ${data.documentId}`, LEFT, 72);
    doc.text(`Effective date: ${CHANGE_CONTROL_EFFECTIVE_DATE}`, LEFT + 230, 72);
    doc.text(`Version No.: ${data.version}`, RIGHT, 72, { align: 'right' });
    doc.text(`File ID: ${data.fileNumber}`, LEFT, 86);
    doc.text(`Ref ID: ${blank(payload.refId) || '____________________'}`, LEFT + 230, 86);
    doc.text(`Change control No. ${data.documentId}`, LEFT, 100);
    y = 116;
  }

  function newPage() {
    doc.addPage();
    header();
  }

  function ensure(height: number) {
    if (y + height <= BOTTOM) return;
    newPage();
  }

  function heading(text: string) {
    ensure(18);
    useFont(doc, 'bold', 11);
    doc.text(text, LEFT, y);
    y += 14;
  }

  function line(label: string, value: string) {
    const labelWidth = 230;
    useFont(doc, 'bold', 9);
    const labelLines = doc.splitTextToSize(label, labelWidth - 10) as string[];
    useFont(doc, 'normal', 9);
    const valueLines = doc.splitTextToSize(value || ' ', WIDTH - labelWidth) as string[];
    const height = Math.max(14, labelLines.length * 11, valueLines.length * 11);
    ensure(height);
    useFont(doc, 'bold', 9);
    doc.text(labelLines, LEFT, y);
    useFont(doc, 'normal', 9);
    doc.text(valueLines, LEFT + labelWidth, y);
    y += height;
  }

  function paragraph(label: string, value: string) {
    ensure(36);
    useFont(doc, 'bold', 9);
    doc.text(label, LEFT, y);
    y += 12;
    useFont(doc, 'normal', 9);
    const lines = doc.splitTextToSize(value || ' ', WIDTH) as string[];
    for (const text of lines) {
      ensure(12);
      doc.text(text, LEFT, y);
      y += 11;
    }
    y += 8;
  }

  header();
  heading('1. Change request');
  line('Requested by', blank(payload.requestedBy));
  line('Request date', displayDate(payload.requestDate));
  line('Change title', blank(payload.changeTitle));
  paragraph('Affected item, document or equipment ID and current revision', blank(payload.affectedItem));
  line(
    'Change type',
    `${mark(payload.changeType === 'Permanent')} Permanent    ${mark(payload.changeType === 'Temporary')} Temporary until ${displayDate(payload.temporaryUntil) || '____________'}`,
  );
  line('Proposed implementation date', displayDate(payload.proposedImplementationDate));
  paragraph('Current practice', blank(payload.currentPractice));
  paragraph('Proposed change', blank(payload.proposedChange));
  paragraph('Reason for change and supporting evidence', blank(payload.reason));

  heading('2. Impact and risk assessment');
  ensure(16);
  useFont(doc, 'bold', 9);
  doc.text('Area reviewed', LEFT, y);
  doc.text('Impact', LEFT + 250, y);
  doc.text('Impact details or reference', LEFT + 330, y);
  y += 14;
  for (const area of CHANGE_CONTROL_IMPACT_AREAS) {
    const row = payload.impacts.find((item) => item.key === area.key);
    const details = doc.splitTextToSize(blank(row?.details ?? '') || ' ', WIDTH - 330) as string[];
    const height = Math.max(16, details.length * 11);
    ensure(height);
    useFont(doc, 'normal', 9);
    doc.text(area.label, LEFT, y, { maxWidth: 240 });
    doc.text(`${mark(row?.impact === 'Yes')} Yes  ${mark(row?.impact === 'No')} No`, LEFT + 250, y);
    doc.text(details, LEFT + 330, y);
    y += height;
  }
  y += 4;
  paragraph('Identified risks, controls and remaining risk after controls', blank(payload.identifiedRisks));
  line(
    'Risk rating after controls',
    `${mark(payload.riskRating === 'Low')} Low   ${mark(payload.riskRating === 'Medium')} Medium   ${mark(payload.riskRating === 'High')} High`,
  );
  line('Risk assessment ref.', blank(payload.riskAssessmentRef));

  heading('3. Review and authorization before implementation');
  line('Department head', blank(payload.departmentHeadName));
  line('Department head date', displayDate(payload.departmentHeadDate));
  line('Department head signature', '____________________');
  line('QA approver', blank(payload.qaApproverName));
  line('QA approver date', displayDate(payload.qaApproverDate));
  line('QA approver signature', '____________________');
  line(
    'Decision',
    `${mark(payload.decision === 'Approved')} Approved   ${mark(payload.decision === 'Rejected')} Rejected   ${mark(payload.decision === 'Returned for revision')} Returned for revision`,
  );
  paragraph('Conditions or reason for decision', blank(payload.decisionReason));

  heading('4. Implementation plan and completion record');
  ensure(16);
  useFont(doc, 'bold', 8);
  doc.text('Action required', LEFT, y);
  doc.text('Owner', LEFT + 210, y);
  doc.text('Due date', LEFT + 320, y);
  doc.text('Date completed / evidence ref.', LEFT + 390, y);
  y += 13;
  const actions = payload.actions.length > 0 ? payload.actions : emptyChangeControlPayload().actions;
  for (const row of actions) {
    useFont(doc, 'normal', 8);
    const actionLines = doc.splitTextToSize(blank(row.action) || ' ', 200) as string[];
    const ownerLines = doc.splitTextToSize(blank(row.owner) || ' ', 100) as string[];
    const completedLines = doc.splitTextToSize(blank(row.completed) || ' ', WIDTH - 390) as string[];
    const height = Math.max(14, actionLines.length * 10, ownerLines.length * 10, completedLines.length * 10);
    ensure(height);
    doc.text(actionLines, LEFT, y);
    doc.text(ownerLines, LEFT + 210, y);
    doc.text(row.dueDate ? formatDisplayDate(row.dueDate) : ' ', LEFT + 320, y);
    doc.text(completedLines, LEFT + 390, y);
    y += height + 2;
  }
  y += 4;
  paragraph(
    'Acceptance criteria and verification method agreed before implementation',
    blank(payload.acceptanceCriteria),
  );
  paragraph(
    'Reversal plan and restoration date for a temporary change, or reason if not applicable',
    blank(payload.reversalPlan),
  );

  heading('5. Implementation verification');
  for (const check of CHANGE_CONTROL_CHECKS) {
    const row = payload.checks.find((item) => item.key === check.key);
    line(
      check.label,
      `${mark(row?.status === 'Done')} Done   ${mark(row?.status === 'N/A')} N/A    ${blank(row?.remarks ?? '')}`,
    );
  }
  line('Implemented by', blank(payload.implementedBy));
  line('Implemented by signature', '____________________');
  line('Actual implementation date', displayDate(payload.actualImplementationDate));
  paragraph('Deviations, outstanding actions or linked corrective action No.', blank(payload.deviations));

  heading('6. Effectiveness review and QA closure');
  line('Review due date', displayDate(payload.reviewDueDate));
  line('Actual review date', displayDate(payload.actualReviewDate));
  paragraph('Results against acceptance criteria and evidence reference', blank(payload.reviewResults));
  line(
    'Outcome',
    `${mark(payload.outcome === 'Effective')} Effective   ${mark(payload.outcome === 'Ineffective')} Ineffective   ${mark(payload.outcome === 'Further review required')} Further review required`,
  );
  paragraph('Follow-up action, owner and due date, if required', blank(payload.followUp));
  line('Verified by', blank(payload.verifiedBy));
  line('Verified by signature', '____________________');
  line('Verification date', displayDate(payload.verifiedDate));
  line(
    'QA decision',
    `${mark(payload.qaDecision === 'Closed')} Closed   ${mark(payload.qaDecision === 'Remains open')} Remains open`,
  );
  line('Next review date, if open', displayDate(payload.nextReviewDate));
  line('QA name', blank(payload.qaName));
  line('QA signature', '____________________');
  line('Decision date', displayDate(payload.qaDecisionDate));

  const pages = doc.getNumberOfPages();
  for (let index = 1; index <= pages; index += 1) {
    doc.setPage(index);
    useFont(doc, 'normal', 9);
    doc.text(`File ID: ${data.fileNumber}`, LEFT, PAGE_HEIGHT - 28);
    doc.text(`Page ${index} of ${pages}`, RIGHT, PAGE_HEIGHT - 28, { align: 'right' });
    doc.text('Change control No. Department Internal use', LEFT + 150, PAGE_HEIGHT - 28);
  }
  return Buffer.from(doc.output('arraybuffer'));
}
