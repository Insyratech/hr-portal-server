import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import {
  formatDisplayDate,
  type DailyAuditPayload,
  type QmsFormPayload,
  type QmsFormTemplate,
  type WeeklyAuditPayload,
  weeklyAuditSummary,
} from './form-templates';

export type IssuedFormIdentity = {
  fileNumber: string;
  documentId: string;
};

const LOGO_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../assets/30m-logo.png',
);

let logoDataUrl: string | null = null;

function logo(): string {
  if (!logoDataUrl) {
    logoDataUrl = `data:image/png;base64,${readFileSync(LOGO_PATH).toString('base64')}`;
  }
  return logoDataUrl;
}

export function renderFormPdf(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: QmsFormPayload,
): Buffer {
  if (payload.kind === 'daily') {
    return renderDailyRoster(template, identity, payload);
  }
  return renderWeeklyReport(template, identity, payload);
}

function renderDailyRoster(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: DailyAuditPayload,
): Buffer {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const left = 28;
  const right = pageWidth - 28;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('IT & AUTOMATION – DAILY / ALTERNATE-DAY AUDIT ROSTER', left, 36);
  doc.addImage(logo(), 'PNG', right - 118, 18, 118, 32);

  doc.setFontSize(9);
  doc.text(`Document No: ${identity.documentId}`, left, 54);
  doc.setFont('helvetica', 'normal');
  const financialYear = identity.fileNumber.split('/')[1] ?? '';
  doc.text(`Audit criteria / SOP references: 30M/${financialYear}/IT/003/002`, left, 70);
  doc.text('Department / site: IT', 340, 70);
  doc.text(`ISO standard / edition: ${template.isoStandard}`, 560, 70);

  doc.setDrawColor(40);
  doc.rect(left, 80, right - left, 22);
  doc.line(430, 80, 430, 102);
  doc.line(560, 80, 560, 102);
  doc.setFont('helvetica', 'bold');
  doc.text('Date Range:', left + 6, 94);
  doc.setFont('helvetica', 'normal');
  doc.text(`${formatDisplayDate(payload.dateFrom)} - ${formatDisplayDate(payload.dateTo)}`, left + 72, 94);
  doc.setFont('helvetica', 'bold');
  doc.text('Auditor:', 438, 94);
  doc.setFont('helvetica', 'normal');
  doc.text(payload.auditorName, 486, 94);

  const headers = [
    'S. No.',
    'Audit Date',
    'Supabase DB Logs\n(Daily)',
    'Render Logs\n(Daily)',
    'Vercel Logs\n(Daily)',
    'Checked By\n(Incharge)',
    'Verified By\n(Auditor)',
  ];
  const widths = [42, 90, 130, 120, 120, 140, 143];
  const tableTop = 114;
  const headerHeight = 32;
  const rowHeight = 42;
  drawTableHeader(doc, left, tableTop, widths, headers, headerHeight);

  payload.rows.forEach((row, index) => {
    const y = tableTop + headerHeight + index * rowHeight;
    const values = [
      String(index + 1),
      row.auditDate ? formatDisplayDate(row.auditDate) : '',
      row.supabaseLogs,
      row.renderLogs,
      row.vercelLogs,
      row.checkedBy,
      row.verifiedBy,
    ];
    drawTableRow(doc, left, y, widths, values, rowHeight);
  });

  const footerY = tableTop + headerHeight + 7 * rowHeight + 18;
  doc.setFontSize(8);
  doc.text(
    'Review scope: IT – Supabase / Render / Vercel logs.  Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
    left,
    footerY,
  );
  doc.text(`File No.: ${identity.fileNumber}`, left, footerY + 16);
  doc.text(`Approved by: ${template.approvedBy} ____________________`, 430, footerY + 16);

  return Buffer.from(doc.output('arraybuffer'));
}

function renderWeeklyReport(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: WeeklyAuditPayload,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  drawWeeklyHeader(doc, template, identity, payload);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('WEEKLY IT & AUTOMATION AUDIT REPORT', 297, 178, { align: 'center' });

  doc.setFontSize(10);
  doc.text('1. Objective and scope:', 36, 200);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const objective = doc.splitTextToSize(
    'To record the weekly review of IT systems and supporting services across projects managed by the IT Department, note any issues found, and track corrective action and verification.',
    520,
  );
  doc.text(objective, 36, 216);

  const widths = [36, 210, 52, 224];
  const headers = ['S. No.', 'Audit area', 'Status', 'Action taken'];
  const tableTop = 246;
  drawTableHeader(doc, 36, tableTop, widths, headers, 22);
  payload.checkpoints.forEach((checkpoint, index) => {
    const y = tableTop + 22 + index * 32;
    drawWrappedRow(doc, 36, y, widths, [
      String(index + 1),
      checkpoint.area,
      checkpoint.status,
      checkpoint.actionTaken,
    ], 32);
  });

  doc.setFontSize(8);
  doc.text('Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked', 36, 640);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('2. Audit summary', 36, 652);
  drawWeeklyFooter(doc, identity, 1);

  doc.addPage();
  drawWeeklyHeader(doc, template, identity, payload);
  const summary = weeklyAuditSummary(payload.checkpoints);
  const summaryWidths = [130, 130, 130, 132];
  drawTableHeader(
    doc,
    36,
    170,
    summaryWidths,
    ['Total checkpoints\nreviewed', 'No issue', 'Findings recorded', 'Corrective actions\ninitiated'],
    32,
  );
  drawTableRow(
    doc,
    36,
    202,
    summaryWidths,
    [
      String(summary.totalCheckpoints),
      String(summary.noIssue),
      String(summary.findingsRecorded),
      String(summary.correctiveActionsInitiated),
    ],
    24,
  );

  const prepared = payload.preparedByDesignation
    ? `${payload.preparedByName} (${payload.preparedByDesignation})`
    : payload.preparedByName;
  const signWidths = [110, 170, 120, 122];
  drawTableHeader(doc, 36, 430, signWidths, ['Role', 'Name & Designation', 'Signature', 'Date'], 22);
  const signRows = [
    ['Prepared by', prepared, '', ''],
    ['Verified by', template.verifiedBy ?? '', '', ''],
    ['Approved by', template.approvedBy, '', ''],
  ];
  signRows.forEach((row, index) => {
    drawWrappedRow(doc, 36, 452 + index * 42, signWidths, row, 42);
  });
  drawWeeklyFooter(doc, identity, 2);

  return Buffer.from(doc.output('arraybuffer'));
}

function drawWeeklyHeader(
  doc: jsPDF,
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: WeeklyAuditPayload,
): void {
  doc.setDrawColor(40);
  doc.rect(36, 28, 523, 118);
  doc.line(150, 28, 150, 78);
  doc.line(36, 78, 559, 78);
  doc.line(36, 100, 559, 100);
  doc.line(36, 122, 559, 122);
  doc.line(300, 78, 300, 146);
  doc.addImage(logo(), 'PNG', 44, 38, 98, 26);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Title: Weekly IT & Automation Audit Report', 158, 44);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const confidential = doc.splitTextToSize(
    'This document contains confidential information and must not be copied or reproduced without prior consent.',
    390,
  );
  doc.text(confidential, 158, 58);

  doc.setFontSize(8);
  doc.text(`Document No.: ${identity.documentId}`, 42, 92);
  doc.text(`Version No.: ${template.version}`, 308, 92);
  doc.text(`Audit Date : ${formatDisplayDate(payload.auditDate)}`, 42, 114);
  doc.text('Document Type: Weekly audit report', 308, 114);
  const prepared = payload.preparedByDesignation
    ? `${payload.preparedByName}, ${payload.preparedByDesignation}`
    : payload.preparedByName;
  doc.text(`Prepared by: ${prepared}`, 42, 136);
  doc.text('Audit type: Weekly audit/Consolidated review', 308, 136);
  if (template.formReference) {
    doc.setFontSize(7);
    doc.text(`Form reference: ${template.formReference}    File No.: ${identity.fileNumber}`, 36, 156);
  }
}

function drawWeeklyFooter(doc: jsPDF, identity: IssuedFormIdentity, page: number): void {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Document No:- ${identity.documentId}`, 36, 812);
  doc.text(`Page: ${page}/2`, 500, 812);
}

function drawTableHeader(
  doc: jsPDF,
  x: number,
  y: number,
  widths: number[],
  headers: string[],
  height: number,
): void {
  let cursor = x;
  headers.forEach((header, index) => {
    const width = widths[index] ?? 0;
    doc.setFillColor(245, 245, 245);
    doc.setDrawColor(40);
    doc.setTextColor(20);
    doc.rect(cursor, y, width, height, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    const lines = header.split('\n');
    lines.forEach((line, lineIndex) => {
      doc.text(line, cursor + width / 2, y + 12 + lineIndex * 10, { align: 'center' });
    });
    cursor += width;
  });
}

function drawTableRow(
  doc: jsPDF,
  x: number,
  y: number,
  widths: number[],
  values: string[],
  height: number,
): void {
  doc.setDrawColor(40);
  let cursor = x;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    doc.setDrawColor(40);
    doc.setTextColor(20);
    doc.rect(cursor, y, width, height);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    if (value) doc.text(value, cursor + width / 2, y + height / 2 + 3, { align: 'center' });
    cursor += width;
  });
}

function drawWrappedRow(
  doc: jsPDF,
  x: number,
  y: number,
  widths: number[],
  values: string[],
  height: number,
): void {
  doc.setDrawColor(40);
  let cursor = x;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    doc.setDrawColor(40);
    doc.setTextColor(20);
    doc.rect(cursor, y, width, height);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(value, width - 8);
    doc.text(lines, cursor + 4, y + 12);
    cursor += width;
  });
}
