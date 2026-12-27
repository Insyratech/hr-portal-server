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
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const left = margin + 8;
  const right = pageWidth - margin - 8;
  const contentWidth = right - left;
  const financialYear = identity.fileNumber.split('/')[1] ?? '';

  doc.setDrawColor(30);
  doc.setLineWidth(0.8);
  doc.rect(margin, margin, pageWidth - margin * 2, pageHeight - margin * 2);

  const logoWidth = 108;
  const logoLeft = right - logoWidth;
  doc.addImage(logo(), 'PNG', logoLeft, margin + 5, logoWidth, 29);
  doc.setTextColor(20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  const title = 'IT & AUTOMATION – DAILY / ALTERNATE-DAY AUDIT ROSTER';
  doc.text(title, left, margin + 22);
  const titleWidth = doc.getTextWidth(title);
  const documentNo = `Document No: ${identity.documentId}`;
  doc.setFontSize(9);
  const documentNoWidth = doc.getTextWidth(documentNo);
  const gapStart = left + titleWidth + 12;
  const gapEnd = logoLeft - 12;
  doc.text(documentNo, gapStart + Math.max(0, (gapEnd - gapStart - documentNoWidth) / 2), margin + 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const metaY = margin + 46;
  doc.text(`Audit criteria / SOP references: 30M/${financialYear}/IT/003/002`, left, metaY);
  doc.text('Department / site: IT', left + contentWidth * 0.42, metaY);
  doc.text(`ISO standard / edition: ${template.isoStandard}`, right, metaY, { align: 'right' });

  const dateTop = margin + 54;
  const dateHeight = 22;
  const auditorSplit = left + contentWidth * 0.68;
  doc.setDrawColor(40);
  doc.setLineWidth(0.6);
  doc.rect(left, dateTop, contentWidth, dateHeight);
  doc.line(auditorSplit, dateTop, auditorSplit, dateTop + dateHeight);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Date Range:', left + 6, dateTop + 14);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${formatDisplayDate(payload.dateFrom)} - ${formatDisplayDate(payload.dateTo)}`,
    left + 68,
    dateTop + 14,
  );
  doc.setFont('helvetica', 'bold');
  doc.text('Auditor:', auditorSplit + 6, dateTop + 14);
  doc.setFont('helvetica', 'normal');
  doc.text(payload.auditorName, auditorSplit + 52, dateTop + 14);

  const headers = [
    'S. No.',
    'Audit Date',
    'Supabase DB Logs\n(Daily)',
    'Render Logs\n(Daily)',
    'Vercel Logs\n(Daily)',
    'Checked By\n(Incharge)',
    'Verified By\n(Auditor)',
  ];
  const weights = [0.06, 0.12, 0.16, 0.15, 0.15, 0.18, 0.18];
  const widths = weights.map((weight) => contentWidth * weight);
  widths[widths.length - 1] = contentWidth - widths.slice(0, -1).reduce((sum, width) => sum + width, 0);

  const tableTop = dateTop + dateHeight + 8;
  const headerHeight = 28;
  const footerTop = pageHeight - margin - 36;
  const rowHeight = (footerTop - 8 - tableTop - headerHeight) / 7;
  drawTableHeader(doc, left, tableTop, widths, headers, headerHeight);

  payload.rows.forEach((row, index) => {
    const y = tableTop + headerHeight + index * rowHeight;
    drawTableRow(
      doc,
      left,
      y,
      widths,
      [
        String(index + 1),
        row.auditDate ? formatDisplayDate(row.auditDate) : '',
        row.supabaseLogs,
        row.renderLogs,
        row.vercelLogs,
        row.checkedBy,
        row.verifiedBy,
      ],
      rowHeight,
    );
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(20);
  doc.text(
    'Review scope: IT – Supabase / Render / Vercel logs.  Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
    left,
    footerTop + 12,
  );
  doc.text(`File No.: ${identity.fileNumber}`, left, footerTop + 26);
  doc.setFont('helvetica', 'bold');
  doc.text(`Approved by: ${template.approvedBy} ____________________`, right, footerTop + 26, {
    align: 'right',
  });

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
