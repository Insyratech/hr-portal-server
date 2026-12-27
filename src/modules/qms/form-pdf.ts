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
  doc.text(`File ID: ${identity.fileNumber}`, left, footerTop + 26);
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
  const layout = weeklyLayout(doc);
  drawWeeklyPageFrame(doc, layout);
  const headerBottom = drawWeeklyHeader(doc, template, identity, payload, layout);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(20);
  doc.text('WEEKLY IT & AUTOMATION AUDIT REPORT', layout.pageWidth / 2, headerBottom + 22, {
    align: 'center',
  });

  doc.setFontSize(10);
  doc.text('1. Objective and scope:', layout.left, headerBottom + 44);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const objective = doc.splitTextToSize(
    'To record the weekly review of IT systems and supporting services across projects managed by the IT Department, note any issues found, and track corrective action and verification.',
    layout.contentWidth,
  );
  doc.text(objective, layout.left, headerBottom + 58);

  const widths = [
    layout.contentWidth * 0.08,
    layout.contentWidth * 0.4,
    layout.contentWidth * 0.12,
    layout.contentWidth * 0.4,
  ];
  widths[3] = layout.contentWidth - widths[0]! - widths[1]! - widths[2]!;
  const tableTop = headerBottom + 78;
  const headerHeight = 20;
  const continuationTop = layout.margin + 10 + 118 + 24;
  const rowBottom = layout.footerY - 40;
  const checkpointRows = payload.checkpoints.map((checkpoint, index) => {
    const values = [String(index + 1), checkpoint.area, checkpoint.status, checkpoint.actionTaken];
    return { values, height: weeklyCheckpointRowHeight(doc, widths, values) };
  });
  const checkpointPages = splitWeeklyCheckpointPages(
    checkpointRows,
    tableTop + headerHeight,
    continuationTop + headerHeight,
    rowBottom,
  );
  const totalPages = checkpointPages.length + 1;

  checkpointPages.forEach((pageRows, pageIndex) => {
    if (pageIndex > 0) {
      doc.addPage();
      drawWeeklyPageFrame(doc, layout);
    }
    const pageTableTop =
      pageIndex === 0
        ? tableTop
        : drawWeeklyHeader(doc, template, identity, payload, layout) + 24;
    drawTableHeader(
      doc,
      layout.left,
      pageTableTop,
      widths,
      ['S. No.', 'Audit area', 'Status', 'Action taken'],
      headerHeight,
    );
    let rowY = pageTableTop + headerHeight;
    pageRows.forEach((row) => {
      drawWrappedRow(doc, layout.left, rowY, widths, row.values, row.height);
      rowY += row.height;
    });
    if (pageIndex === checkpointPages.length - 1) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(20);
      doc.text(
        'Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
        layout.left,
        rowY + 14,
      );
    }
    drawWeeklyFooter(doc, identity, layout, pageIndex + 1, totalPages);
  });

  doc.addPage();
  drawWeeklyPageFrame(doc, layout);
  const pageTwoHeaderBottom = drawWeeklyHeader(doc, template, identity, payload, layout);
  const summary = weeklyAuditSummary(payload.checkpoints);
  const summaryWidths = [
    layout.contentWidth * 0.25,
    layout.contentWidth * 0.25,
    layout.contentWidth * 0.25,
    layout.contentWidth * 0.25,
  ];
  summaryWidths[3] = layout.contentWidth - summaryWidths[0]! - summaryWidths[1]! - summaryWidths[2]!;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(20);
  doc.text('2. Audit summary', layout.left, pageTwoHeaderBottom + 20);
  const summaryTop = pageTwoHeaderBottom + 30;
  drawTableHeader(
    doc,
    layout.left,
    summaryTop,
    summaryWidths,
    ['Total checkpoints\nreviewed', 'No issue', 'Findings recorded', 'Corrective actions\ninitiated'],
    32,
  );
  drawTableRow(
    doc,
    layout.left,
    summaryTop + 32,
    summaryWidths,
    [
      String(summary.totalCheckpoints),
      String(summary.noIssue),
      String(summary.findingsRecorded),
      String(summary.correctiveActionsInitiated),
    ],
    24,
  );

  const signWidths = [
    layout.contentWidth * 0.2,
    layout.contentWidth * 0.34,
    layout.contentWidth * 0.24,
    layout.contentWidth * 0.22,
  ];
  signWidths[3] = layout.contentWidth - signWidths[0]! - signWidths[1]! - signWidths[2]!;
  const signHeaderHeight = 22;
  const signRowHeight = 36;
  const signTop = layout.footerY - 24 - signHeaderHeight - signRowHeight * 3;
  drawTableHeader(
    doc,
    layout.left,
    signTop,
    signWidths,
    ['Role', 'Name & Designation', 'Signature', 'Date'],
    signHeaderHeight,
  );
  const signRows = [
    ['Prepared by', payload.preparedByName, '', ''],
    ['Verified by', template.verifiedBy ?? '', '', ''],
    ['Approved by', template.approvedBy, '', ''],
  ];
  signRows.forEach((row, index) => {
    drawWrappedRow(
      doc,
      layout.left,
      signTop + signHeaderHeight + index * signRowHeight,
      signWidths,
      row,
      signRowHeight,
    );
  });
  drawWeeklyFooter(doc, identity, layout, totalPages, totalPages);

  return Buffer.from(doc.output('arraybuffer'));
}

type WeeklyLayout = {
  pageWidth: number;
  pageHeight: number;
  left: number;
  right: number;
  contentWidth: number;
  margin: number;
  footerY: number;
};

function weeklyLayout(doc: jsPDF): WeeklyLayout {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 18;
  const left = margin + 10;
  const right = pageWidth - margin - 10;
  return {
    pageWidth,
    pageHeight,
    left,
    right,
    contentWidth: right - left,
    margin,
    footerY: pageHeight - margin - 18,
  };
}

function drawWeeklyPageFrame(doc: jsPDF, layout: WeeklyLayout): void {
  doc.setDrawColor(30);
  doc.setLineWidth(0.8);
  doc.rect(
    layout.margin,
    layout.margin,
    layout.pageWidth - layout.margin * 2,
    layout.pageHeight - layout.margin * 2,
  );
}

function drawWeeklyHeader(
  doc: jsPDF,
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: WeeklyAuditPayload,
  layout: WeeklyLayout,
): number {
  const top = layout.margin + 10;
  const logoWidth = 118;
  const headerHeight = 118;
  const split = layout.left + layout.contentWidth / 2;
  doc.setDrawColor(40);
  doc.setLineWidth(0.6);
  doc.rect(layout.left, top, layout.contentWidth, headerHeight);
  doc.line(layout.left + logoWidth, top, layout.left + logoWidth, top + 50);
  doc.line(layout.left, top + 50, layout.right, top + 50);
  doc.line(layout.left, top + 72, layout.right, top + 72);
  doc.line(layout.left, top + 94, layout.right, top + 94);
  doc.line(split, top + 50, split, top + headerHeight);
  doc.addImage(logo(), 'PNG', layout.left + 8, top + 10, 102, 28);

  doc.setTextColor(20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Title: Weekly IT & Automation Audit Report', layout.left + logoWidth + 8, top + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const confidential = doc.splitTextToSize(
    'This document contains confidential information and must not be copied or reproduced without prior consent.',
    layout.right - (layout.left + logoWidth + 16),
  );
  doc.text(confidential, layout.left + logoWidth + 8, top + 32);

  doc.setFontSize(8);
  doc.text(`Document No.: ${identity.documentId}`, layout.left + 6, top + 64);
  doc.text(`Version No.: ${template.version}`, split + 6, top + 64);
  doc.text(`Audit Date: ${formatDisplayDate(payload.auditDate)}`, layout.left + 6, top + 86);
  doc.text('Document Type: Weekly audit report', split + 6, top + 86);
  doc.text(`Prepared by: ${payload.preparedByName}`, layout.left + 6, top + 108);
  doc.text('Audit type: Weekly audit/Consolidated review', split + 6, top + 108);
  return top + headerHeight;
}

function drawWeeklyFooter(
  doc: jsPDF,
  identity: IssuedFormIdentity,
  layout: WeeklyLayout,
  page: number,
  totalPages: number,
): void {
  doc.setDrawColor(180);
  doc.setLineWidth(0.4);
  doc.line(layout.left, layout.footerY - 12, layout.right, layout.footerY - 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(20);
  doc.text(`File ID: ${identity.fileNumber}`, layout.left, layout.footerY);
  doc.text(`Page: ${page}/${totalPages}`, layout.right, layout.footerY, { align: 'right' });
}

function weeklyCheckpointRowHeight(doc: jsPDF, widths: number[], values: string[]): number {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  let lines = 1;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    lines = Math.max(lines, doc.splitTextToSize(value, Math.max(width - 6, 8)).length);
  });
  return lines <= 1 ? 22 : 8 + lines * 10;
}

function splitWeeklyCheckpointPages<T extends { height: number }>(
  rows: T[],
  firstStart: number,
  nextStart: number,
  rowBottom: number,
): T[][] {
  const pages: T[][] = [[]];
  let cursor = firstStart;
  rows.forEach((row) => {
    if (cursor + row.height > rowBottom) {
      if (pages[pages.length - 1]!.length === 0 || row.height > rowBottom - nextStart) {
        throw new Error('A weekly audit checkpoint row is too tall to print.');
      }
      pages.push([]);
      cursor = nextStart;
    }
    pages[pages.length - 1]!.push(row);
    cursor += row.height;
  });
  return pages;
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
    const lines = doc.splitTextToSize(value, width - 6);
    const lineHeight = 9.2;
    const blockHeight = Math.max(lines.length, 1) * lineHeight;
    const textY = y + (height - blockHeight) / 2 + 8;
    if (lines.length <= 1) {
      doc.text(lines[0] ?? '', cursor + 3, textY);
    } else {
      doc.text(lines, cursor + 3, textY, { lineHeightFactor: 1.15 });
    }
    cursor += width;
  });
}
