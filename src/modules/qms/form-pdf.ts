import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import {
  QA_QC_WEEKLY_CODE,
  rosterColumnsFor,
  type FacilityRosterPayload,
} from './facility-rosters';
import {
  formatDisplayDate,
  formatDisplayMonth,
  type DailyAuditPayload,
  type MonthlyAuditPayload,
  type QmsFormPayload,
  type QmsFormTemplate,
  type WeeklyAuditPayload,
  type WeeklyCheckpoint,
  weeklyAuditSummary,
} from './form-templates';

export type IssuedFormIdentity = {
  fileNumber: string;
  documentId: string;
  referenceDocument?: {
    documentId: string;
    revisionNumber: number | null;
  };
  manualReference?: string;
};

const LOGO_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../assets/30m-logo.png',
);

const FONT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../assets/fonts',
);
const FONT = 'TimesNewRoman';
const FONT_FILES = [
  { fileName: 'LiberationSerif-Regular.ttf', vfsName: 'TimesNewRoman.ttf', style: 'normal' },
  { fileName: 'LiberationSerif-Bold.ttf', vfsName: 'TimesNewRoman-Bold.ttf', style: 'bold' },
  { fileName: 'LiberationSerif-Italic.ttf', vfsName: 'TimesNewRoman-Italic.ttf', style: 'italic' },
  {
    fileName: 'LiberationSerif-BoldItalic.ttf',
    vfsName: 'TimesNewRoman-BoldItalic.ttf',
    style: 'bolditalic',
  },
] as const;
const TITLE_SIZE = 14;
const HEADING_SIZE = 13;
const BODY_SIZE = 12;
const BODY_LINE = 15;
const WEEKLY_HEADER_HEIGHT = 140;
const WEEKLY_LOGO_WIDTH = 118;

let logoDataUrl: string | null = null;

export function logo(): string {
  if (!logoDataUrl) {
    logoDataUrl = `data:image/png;base64,${readFileSync(LOGO_PATH).toString('base64')}`;
  }
  return logoDataUrl;
}

function readPdfFont(fileName: string): Buffer {
  try {
    return readFileSync(path.join(FONT_DIR, fileName));
  } catch {
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'PDF font files are missing.', 500);
  }
}

export function applyTimesFont(doc: jsPDF): void {
  for (const font of FONT_FILES) {
    doc.addFileToVFS(font.vfsName, readPdfFont(font.fileName).toString('base64'));
    doc.addFont(font.vfsName, FONT, font.style);
  }
}

export function useFont(doc: jsPDF, style: 'normal' | 'bold', size: number): void {
  doc.setFont(FONT, style);
  doc.setFontSize(size);
  doc.setTextColor(20);
}

function referenceMetadataLayout(
  doc: jsPDF,
  identity: IssuedFormIdentity,
  department: string,
  isoStandard: string,
  left: number,
  right: number,
  departmentPosition: number,
) {
  useFont(doc, 'normal', BODY_SIZE);
  const reference = `Audit criteria / SOP references: ${identity.manualReference ?? identity.referenceDocument?.documentId ?? ''}`;
  const referenceWidth = doc.getTextWidth(reference);
  let departmentX = left + (right - left) * departmentPosition;
  if (left + referenceWidth + 12 <= departmentX) {
    return { referenceLines: [reference], departmentX, extraHeight: 0 };
  }

  const isoLeft = right - doc.getTextWidth(`ISO standard / edition: ${isoStandard}`);
  departmentX = left + referenceWidth + 12;
  if (departmentX + doc.getTextWidth(department) + 12 <= isoLeft) {
    return { referenceLines: [reference], departmentX, extraHeight: 0 };
  }

  const referenceLines = doc.splitTextToSize(reference, right - left) as string[];
  return {
    referenceLines,
    departmentX: left,
    extraHeight: referenceLines.length * BODY_LINE,
  };
}

function drawReferenceMetadata(
  doc: jsPDF,
  layout: ReturnType<typeof referenceMetadataLayout>,
  department: string,
  isoStandard: string,
  left: number,
  right: number,
  metaY: number,
) {
  useFont(doc, 'normal', BODY_SIZE);
  layout.referenceLines.forEach((line, index) => {
    doc.text(line, left, metaY + index * BODY_LINE);
  });
  const detailsY = metaY + layout.extraHeight;
  doc.text(department, layout.departmentX, detailsY);
  doc.text(`ISO standard / edition: ${isoStandard}`, right, detailsY, { align: 'right' });
}

export function renderFormPdf(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: QmsFormPayload,
): Buffer {
  if (payload.kind === 'daily') {
    return renderDailyRoster(template, identity, payload);
  }
  if (payload.kind === 'facility-roster') {
    return renderFacilityRoster(template, identity, payload);
  }
  if (payload.kind === 'weekly') {
    return renderWeeklyReport(template, identity, payload);
  }
  if (payload.kind === 'monthly') {
    return renderMonthlyReport(template, identity, payload);
  }
  throw new AppError(
    API_ERROR_CODES.INTERNAL_ERROR,
    'This form PDF renderer is not available.',
    500,
  );
}

function renderDailyRoster(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: DailyAuditPayload,
): Buffer {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const left = margin + 8;
  const right = pageWidth - margin - 8;
  const contentWidth = right - left;

  doc.setDrawColor(30);
  doc.setLineWidth(0.8);
  doc.rect(margin, margin, pageWidth - margin * 2, pageHeight - margin * 2);

  const logoWidth = 108;
  const logoLeft = right - logoWidth;
  doc.addImage(logo(), 'PNG', logoLeft, margin + 5, logoWidth, 29);
  useFont(doc, 'bold', HEADING_SIZE);
  const title = 'IT & AUTOMATION – DAILY / ALTERNATE-DAY AUDIT ROSTER';
  doc.text(title, left, margin + 22);
  const titleWidth = doc.getTextWidth(title);
  const documentNo = `Document No: ${identity.documentId}`;
  useFont(doc, 'normal', BODY_SIZE);
  const documentNoWidth = doc.getTextWidth(documentNo);
  const gapStart = left + titleWidth + 10;
  const gapEnd = logoLeft - 10;
  doc.text(
    documentNo,
    gapStart + Math.max(0, (gapEnd - gapStart - documentNoWidth) / 2),
    margin + 22,
  );

  useFont(doc, 'normal', BODY_SIZE);
  const metaY = margin + 48;
  const department = 'Department / site: IT';
  const metadata = referenceMetadataLayout(
    doc,
    identity,
    department,
    template.isoStandard,
    left,
    right,
    0.46,
  );
  drawReferenceMetadata(doc, metadata, department, template.isoStandard, left, right, metaY);

  const dateTop = margin + 58 + metadata.extraHeight;
  const dateHeight = 26;
  const auditorSplit = left + contentWidth * 0.68;
  doc.setDrawColor(40);
  doc.setLineWidth(0.6);
  doc.rect(left, dateTop, contentWidth, dateHeight);
  doc.line(auditorSplit, dateTop, auditorSplit, dateTop + dateHeight);
  useFont(doc, 'bold', BODY_SIZE);
  doc.text('Date Range:', left + 6, dateTop + 17);
  useFont(doc, 'normal', BODY_SIZE);
  doc.text(
    `${formatDisplayDate(payload.dateFrom)} - ${formatDisplayDate(payload.dateTo)}`,
    left + 78,
    dateTop + 17,
  );
  useFont(doc, 'bold', BODY_SIZE);
  doc.text('Auditor:', auditorSplit + 6, dateTop + 17);
  useFont(doc, 'normal', BODY_SIZE);
  doc.text(payload.auditorName, auditorSplit + 58, dateTop + 17);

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
  widths[widths.length - 1] =
    contentWidth - widths.slice(0, -1).reduce((sum, width) => sum + width, 0);

  const tableTop = dateTop + dateHeight + 8;
  const headerHeight = 36;
  const footerTop = pageHeight - margin - 52;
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

  useFont(doc, 'normal', BODY_SIZE);
  doc.text(
    'Review scope: IT – Supabase / Render / Vercel logs.  Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
    left,
    footerTop + 16,
  );
  doc.text(`File ID: ${identity.fileNumber}`, left, footerTop + 36);
  useFont(doc, 'bold', BODY_SIZE);
  doc.text(`Approved by: ${template.approvedBy} ____________________`, right, footerTop + 36, {
    align: 'right',
  });

  return Buffer.from(doc.output('arraybuffer'));
}

function renderFacilityRoster(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: FacilityRosterPayload,
): Buffer {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const left = margin + 8;
  const right = pageWidth - margin - 8;
  const contentWidth = right - left;
  const daily = payload.schedule === 'daily';
  const qaQc = template.code === QA_QC_WEEKLY_CODE;
  const columns = rosterColumnsFor(template.code);

  const headers = ['S. No.', 'Audit Date', ...columns.map((column) => column.pdfHeader)];
  const weights = daily
    ? [0.044, 0.082, 0.096, 0.092, 0.078, 0.084, 0.091, 0.068, 0.075, 0.124, 0.083, 0.083]
    : qaQc
      ? [0.058, 0.09, 0.12, 0.072, 0.092, 0.06, 0.17, 0.1, 0.108, 0.13]
      : [0.045, 0.09, 0.11, 0.1, 0.1, 0.085, 0.16, 0.1, 0.11, 0.1];
  const widths = weights.map((weight) => contentWidth * weight);
  widths[widths.length - 1] =
    contentWidth - widths.slice(0, -1).reduce((sum, width) => sum + width, 0);

  useFont(doc, 'bold', BODY_SIZE);
  const headerLines = headers.map((header, index) =>
    daily ? header.split('\n') : (doc.splitTextToSize(header, widths[index]! - 8) as string[]),
  );
  const headerHeight = Math.max(...headerLines.map((lines) => lines.length)) * BODY_LINE + 14;

  useFont(doc, 'normal', BODY_SIZE);
  const notes = daily
    ? [
        'Review scope: Housekeeping and organisation; glassware/consumables; equipment status; storage temperature; reagent/material labelling and sample/material movement; PPE, staff discipline and waste management.',
        `Ref: ${identity.manualReference ?? identity.referenceDocument?.documentId ?? ''}${identity.referenceDocument?.revisionNumber != null ? `, REV-${String(identity.referenceDocument.revisionNumber).padStart(2, '0')}` : ''}. Download on Monday and submit the completed roster at the end of the week.`,
        'Audit status: C = Compliant | NC = Non-conformity | N/A = Not applicable | U = Not checked (roster only)',
      ]
    : qaQc
      ? [
          'Conduct one audit per week. Enter the audit status after review; record findings, evidence references and any N/A justification in the observations column.',
          'Review scope: Documentation – SOPs, records and document control; Testing – methods, results and QC records; Laboratory – equipment, calibration and safety; IT – access, backups and Supabase / Render / Vercel logs, where applicable.',
          'Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
        ]
      : [
          'Conduct one audit per week; use an additional sheet for a fifth week if applicable. Record status, findings, evidence, corrective actions and N/A justification.',
          'Review scope: Reagents/materials – lot, expiry and storage; Equipment/conditions – calibration, maintenance and temperature logs; Testing/controls – sample traceability, control results and acceptance criteria; Records/CAPA – SOP compliance, QC records, deviations and action closure.',
          'Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
        ];
  const noteLines = notes.flatMap((note) => doc.splitTextToSize(note, contentWidth) as string[]);
  const approvalY = pageHeight - margin - 16;
  const notesTop = approvalY - 24 - noteLines.length * BODY_LINE;
  const tableBottom = notesTop - 10;

  const auditorSplit = left + contentWidth * 0.62;
  const auditorLines = doc.splitTextToSize(
    payload.auditorName,
    right - auditorSplit - 72,
  ) as string[];
  const department = `Department / site: ${daily || qaQc ? template.departmentLabel : 'QC'}`;
  const metadata = referenceMetadataLayout(
    doc,
    identity,
    department,
    template.isoStandard,
    left,
    right,
    0.38,
  );
  const dateTop = margin + 58 + metadata.extraHeight;
  const dateHeight = Math.max(28, auditorLines.length * BODY_LINE + 12);
  const tableTop = dateTop + dateHeight + 8;
  const bodyTop = tableTop + headerHeight;

  const rows = payload.rows.map((row, index) => {
    const values = [
      String(index + 1),
      formatDisplayDate(row.auditDate),
      ...columns.map((column) => {
        const value = row.values[column.key] ?? '';
        return column.kind === 'date' && value ? formatDisplayDate(value) : value;
      }),
    ];
    const cells = values.map((value, columnIndex) =>
      value ? (doc.splitTextToSize(value, widths[columnIndex]! - 8) as string[]) : [],
    );
    const lineCount = Math.max(1, ...cells.map((cell) => cell.length));
    return { cells, requiredHeight: Math.max(32, lineCount * BODY_LINE + 8) };
  });

  const available = tableBottom - bodyTop;
  const required = rows.reduce((sum, row) => sum + row.requiredHeight, 0);
  const pages: Array<Array<{ cells: string[][]; height: number }>> = [];
  if (required <= available) {
    const extra = (available - required) / rows.length;
    pages.push(rows.map((row) => ({ cells: row.cells, height: row.requiredHeight + extra })));
  } else {
    let current: Array<{ cells: string[][]; height: number }> = [];
    let used = 0;
    for (const row of rows) {
      if (row.requiredHeight > available) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'An audit row contains too much text to print. Shorten the entries and try again.',
          400,
        );
      }
      if (current.length > 0 && used + row.requiredHeight > available) {
        pages.push(current);
        current = [];
        used = 0;
      }
      current.push({ cells: row.cells, height: row.requiredHeight });
      used += row.requiredHeight;
    }
    if (current.length > 0) pages.push(current);
  }

  pages.forEach((page, pageIndex) => {
    if (pageIndex > 0) doc.addPage();
    doc.setDrawColor(30);
    doc.setLineWidth(0.8);
    doc.rect(margin, margin, pageWidth - margin * 2, pageHeight - margin * 2);

    const logoWidth = 108;
    const logoLeft = right - logoWidth;
    doc.addImage(logo(), 'PNG', logoLeft, margin + 5, logoWidth, 29);
    useFont(doc, 'bold', HEADING_SIZE);
    const title = template.name.toUpperCase();
    doc.text(title, left, margin + 22);
    const gapStart = left + doc.getTextWidth(title) + 10;
    const gapEnd = logoLeft - 10;
    useFont(doc, 'normal', BODY_SIZE);
    const documentNo = `Document No: ${identity.documentId}`;
    doc.text(documentNo, (gapStart + gapEnd) / 2, margin + 22, { align: 'center' });

    drawReferenceMetadata(
      doc,
      metadata,
      department,
      template.isoStandard,
      left,
      right,
      margin + 48,
    );

    doc.setDrawColor(40);
    doc.setLineWidth(0.6);
    doc.rect(left, dateTop, contentWidth, dateHeight);
    doc.line(auditorSplit, dateTop, auditorSplit, dateTop + dateHeight);
    useFont(doc, 'bold', BODY_SIZE);
    doc.text(daily ? 'Date Range:' : 'Month:', left + 8, dateTop + 18);
    doc.text('Auditor:', auditorSplit + 8, dateTop + 18);
    useFont(doc, 'normal', BODY_SIZE);
    doc.text(
      daily
        ? `${formatDisplayDate(payload.dateFrom)} - ${formatDisplayDate(payload.dateTo)}`
        : formatDisplayMonth(payload.dateFrom),
      left + 80,
      dateTop + 18,
    );
    auditorLines.forEach((line, index) => {
      doc.text(line, auditorSplit + 62, dateTop + 18 + index * BODY_LINE);
    });

    drawTableHeader(
      doc,
      left,
      tableTop,
      widths,
      headerLines.map((lines) => lines.join('\n')),
      headerHeight,
    );
    let y = bodyTop;
    for (const row of page) {
      let x = left;
      row.cells.forEach((cell, index) => {
        const width = widths[index]!;
        doc.setDrawColor(40);
        doc.rect(x, y, width, row.height);
        useFont(doc, 'normal', BODY_SIZE);
        const start = y + (row.height - cell.length * BODY_LINE) / 2 + 11;
        const columnKey = columns[index - 2]?.key;
        const leftAligned = columnKey === 'observations' || columnKey === 'remarks';
        cell.forEach((line, lineIndex) => {
          doc.text(line, leftAligned ? x + 6 : x + width / 2, start + lineIndex * BODY_LINE, {
            align: leftAligned ? 'left' : 'center',
          });
        });
        x += width;
      });
      y += row.height;
    }

    useFont(doc, 'normal', BODY_SIZE);
    noteLines.forEach((line, index) => {
      doc.text(line, left, notesTop + 11 + index * BODY_LINE);
    });
    doc.text(`File ID: ${identity.fileNumber}`, left, approvalY);
    if (pages.length > 1) {
      doc.text(`Page ${pageIndex + 1}/${pages.length}`, left + contentWidth * 0.4, approvalY, {
        align: 'center',
      });
    }
    useFont(doc, 'bold', BODY_SIZE);
    doc.text(`Approved by: ${template.approvedBy} ____________________`, right, approvalY, {
      align: 'right',
    });
  });

  return Buffer.from(doc.output('arraybuffer'));
}

type WeeklyCheckpointRow = {
  values: string[];
  height: number;
};

type WeeklyPagePlan = {
  continuation: boolean;
  rows: WeeklyCheckpointRow[];
  legend: boolean;
  summary: boolean;
  signatures: boolean;
};

type PeriodAuditReport = {
  reportTitle: string;
  headerTitle: string;
  documentType: string;
  auditType: string;
  objective: string;
  auditDate: string;
  preparedByName: string;
  preparedByDesignation: string;
  checkpoints: WeeklyCheckpoint[];
  refId?: string;
};

function renderWeeklyReport(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: WeeklyAuditPayload,
): Buffer {
  return renderPeriodAuditReport(template, identity, {
    reportTitle: 'WEEKLY IT & AUTOMATION AUDIT REPORT',
    headerTitle: 'Title: Weekly IT & Automation Audit Report',
    documentType: 'Weekly audit report',
    auditType: 'Weekly audit/Consolidated review',
    objective:
      'To record the weekly review of IT systems and supporting services across projects managed by the IT Department, note any issues found, and track corrective action and verification.',
    auditDate: payload.auditDate,
    preparedByName: payload.preparedByName,
    preparedByDesignation: payload.preparedByDesignation,
    checkpoints: payload.checkpoints,
  });
}

function renderMonthlyReport(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  payload: MonthlyAuditPayload,
): Buffer {
  return renderPeriodAuditReport(template, identity, {
    reportTitle: 'MONTHLY IT & AUTOMATION AUDIT REPORT',
    headerTitle: 'Title: Monthly IT & Automation Audit Report',
    documentType: 'Monthly audit report',
    auditType: 'Monthly audit/Consolidated review',
    objective:
      'To record the monthly review of IT systems and supporting services across projects managed by the IT Department, note any issues found, and track corrective action and verification.',
    auditDate: payload.auditDate,
    preparedByName: payload.preparedByName,
    preparedByDesignation: payload.preparedByDesignation,
    checkpoints: payload.checkpoints,
    refId: payload.refId,
  });
}

function renderPeriodAuditReport(
  template: QmsFormTemplate,
  identity: IssuedFormIdentity,
  report: PeriodAuditReport,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  const layout = weeklyLayout(doc, periodHeaderHeight(report));
  const widths = weeklyCheckpointWidths(layout);
  const checkpointRows = report.checkpoints.map((checkpoint, index) => {
    const values = [String(index + 1), checkpoint.area, checkpoint.status, checkpoint.actionTaken];
    return { values, height: weeklyCheckpointRowHeight(doc, widths, values) };
  });
  const pages = planWeeklyPages(doc, layout, template, report, checkpointRows);
  const totalPages = pages.length;

  pages.forEach((page, pageIndex) => {
    if (pageIndex > 0) doc.addPage();
    drawWeeklyPageFrame(doc, layout);
    const headerBottom = drawWeeklyHeader(doc, template, identity, report, layout);
    let cursor = headerBottom + 18;

    if (!page.continuation && pageIndex === 0) {
      useFont(doc, 'bold', TITLE_SIZE);
      doc.text(report.reportTitle, layout.pageWidth / 2, headerBottom + 24, {
        align: 'center',
      });
      useFont(doc, 'bold', HEADING_SIZE);
      doc.text('1. Objective and scope:', layout.left, headerBottom + 46);
      useFont(doc, 'normal', BODY_SIZE);
      const objective = doc.splitTextToSize(report.objective, layout.contentWidth);
      doc.text(objective, layout.left, headerBottom + 62);
      cursor = headerBottom + 62 + objective.length * BODY_LINE + 8;
    }

    if (page.rows.length > 0) {
      const headerHeight = 24;
      drawTableHeader(
        doc,
        layout.left,
        cursor,
        widths,
        ['S. No.', 'Audit area', 'Status', 'Action taken'],
        headerHeight,
      );
      cursor += headerHeight;
      page.rows.forEach((row) => {
        drawWrappedRow(doc, layout.left, cursor, widths, row.values, row.height);
        cursor += row.height;
      });
    }

    if (page.legend) {
      useFont(doc, 'normal', BODY_SIZE);
      doc.text(
        'Audit status: C = Compliant | NC = Non-compliant | N/A = Not applicable | U = Not checked',
        layout.left,
        cursor + 16,
      );
      cursor += 28;
    }

    if (page.summary) {
      cursor = drawWeeklySummary(doc, layout, report, cursor);
    }
    if (page.signatures) {
      drawWeeklySignatures(
        doc,
        layout,
        template,
        report,
        weeklySignatureTop(doc, layout, template, report),
      );
    }
    drawWeeklyFooter(doc, identity, layout, pageIndex + 1, totalPages);
  });

  return Buffer.from(doc.output('arraybuffer'));
}

function periodHeaderHeight(report: PeriodAuditReport): number {
  return report.refId === undefined ? WEEKLY_HEADER_HEIGHT : WEEKLY_HEADER_HEIGHT + 24;
}

type WeeklyLayout = {
  pageWidth: number;
  pageHeight: number;
  left: number;
  right: number;
  contentWidth: number;
  margin: number;
  footerY: number;
  headerHeight: number;
};

function weeklyLayout(doc: jsPDF, headerHeight = WEEKLY_HEADER_HEIGHT): WeeklyLayout {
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
    headerHeight,
  };
}

function weeklyContentBottom(layout: WeeklyLayout): number {
  return layout.footerY - 22;
}

/** Signature table sits above the footer rule, with padding under the table. */
function weeklySignatureBottom(layout: WeeklyLayout): number {
  return layout.footerY - 14 - 12;
}

function weeklySignatureTop(
  doc: jsPDF,
  layout: WeeklyLayout,
  template: QmsFormTemplate,
  report: PeriodAuditReport,
): number {
  return weeklySignatureBottom(layout) - weeklySignatureHeight(doc, layout, template, report);
}

function weeklyCheckpointWidths(layout: WeeklyLayout): number[] {
  const widths = [
    layout.contentWidth * 0.08,
    layout.contentWidth * 0.42,
    layout.contentWidth * 0.1,
    layout.contentWidth * 0.4,
  ];
  widths[3] = layout.contentWidth - widths[0]! - widths[1]! - widths[2]!;
  return widths;
}

function planWeeklyPages(
  doc: jsPDF,
  layout: WeeklyLayout,
  template: QmsFormTemplate,
  report: PeriodAuditReport,
  rows: WeeklyCheckpointRow[],
): WeeklyPagePlan[] {
  const contentBottom = weeklyContentBottom(layout);
  const headerBottom = layout.margin + 10 + layout.headerHeight;
  useFont(doc, 'normal', BODY_SIZE);
  const objectiveLines = doc.splitTextToSize(report.objective, layout.contentWidth).length;
  const firstTableTop = headerBottom + 62 + objectiveLines * BODY_LINE + 8;
  const continuationTableTop = headerBottom + 18;
  const summaryHeight = weeklySummaryHeight();
  const signatureTop = weeklySignatureTop(doc, layout, template, report);
  const pages: WeeklyPagePlan[] = [];
  let rowIndex = 0;

  while (rowIndex < rows.length || pages.length === 0) {
    const continuation = pages.length > 0;
    let cursor = continuation ? continuationTableTop : firstTableTop;
    const pageRows: WeeklyCheckpointRow[] = [];
    if (rowIndex < rows.length) {
      cursor += 24;
      while (rowIndex < rows.length) {
        const row = rows[rowIndex]!;
        if (cursor + row.height > contentBottom) break;
        pageRows.push(row);
        cursor += row.height;
        rowIndex += 1;
      }
      if (pageRows.length === 0) {
        throw new Error('A weekly audit checkpoint row is too tall to print.');
      }
    }

    const legend = rowIndex >= rows.length;
    if (legend) cursor += 28;
    const summary = legend && cursor + summaryHeight <= contentBottom;
    if (summary) cursor += summaryHeight;
    const signatures = summary && cursor + 2 <= signatureTop;
    pages.push({
      continuation,
      rows: pageRows,
      legend,
      summary,
      signatures,
    });
    if (legend) break;
  }

  const last = pages[pages.length - 1]!;
  if (!last.summary) {
    const summaryStart = headerBottom + 18;
    pages.push({
      continuation: true,
      rows: [],
      legend: false,
      summary: true,
      signatures: summaryStart + summaryHeight + 2 <= signatureTop,
    });
  }
  if (!pages[pages.length - 1]!.signatures) {
    pages.push({
      continuation: true,
      rows: [],
      legend: false,
      summary: false,
      signatures: true,
    });
  }
  return pages;
}

function weeklySummaryHeight(): number {
  return 84;
}

function drawWeeklySummary(
  doc: jsPDF,
  layout: WeeklyLayout,
  report: PeriodAuditReport,
  cursor: number,
): number {
  const summary = weeklyAuditSummary(report.checkpoints);
  const summaryWidths = [
    layout.contentWidth * 0.25,
    layout.contentWidth * 0.25,
    layout.contentWidth * 0.25,
    layout.contentWidth * 0.25,
  ];
  summaryWidths[3] =
    layout.contentWidth - summaryWidths[0]! - summaryWidths[1]! - summaryWidths[2]!;
  useFont(doc, 'bold', HEADING_SIZE);
  doc.text('2. Audit summary', layout.left, cursor + 14);
  const summaryTop = cursor + 22;
  drawTableHeader(
    doc,
    layout.left,
    summaryTop,
    summaryWidths,
    [
      'Total checkpoints\nreviewed',
      'No issue',
      'Findings recorded',
      'Corrective actions\ninitiated',
    ],
    36,
  );
  drawTableRow(
    doc,
    layout.left,
    summaryTop + 36,
    summaryWidths,
    [
      String(summary.totalCheckpoints),
      String(summary.noIssue),
      String(summary.findingsRecorded),
      String(summary.correctiveActionsInitiated),
    ],
    26,
  );
  return summaryTop + 62;
}

function weeklySignatureWidths(layout: WeeklyLayout): number[] {
  const widths = [96, 250, 110, layout.contentWidth - 96 - 250 - 110];
  return widths;
}

function weeklySignatureRows(template: QmsFormTemplate, report: PeriodAuditReport): string[][] {
  return [
    ['Prepared by', report.preparedByName, '', ''],
    ['Verified by', template.verifiedBy ?? '', '', ''],
    ['Approved by', template.approvedBy, '', ''],
  ];
}

function weeklySignatureHeight(
  doc: jsPDF,
  layout: WeeklyLayout,
  template: QmsFormTemplate,
  report: PeriodAuditReport,
): number {
  const widths = weeklySignatureWidths(layout);
  return (
    24 +
    weeklySignatureRows(template, report).reduce(
      (sum, row) => sum + weeklySignatureRowHeight(doc, widths, row),
      0,
    )
  );
}

function weeklySignatureRowHeight(doc: jsPDF, widths: number[], values: string[]): number {
  useFont(doc, 'normal', BODY_SIZE);
  let lines = 1;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    lines = Math.max(lines, doc.splitTextToSize(value || ' ', Math.max(width - 8, 8)).length);
  });
  return Math.max(40, 12 + lines * BODY_LINE);
}

function drawWeeklySignatures(
  doc: jsPDF,
  layout: WeeklyLayout,
  template: QmsFormTemplate,
  report: PeriodAuditReport,
  top: number,
): void {
  const widths = weeklySignatureWidths(layout);
  const headerHeight = 24;
  drawTableHeader(
    doc,
    layout.left,
    top,
    widths,
    ['Role', 'Name & Designation', 'Signature', 'Date'],
    headerHeight,
  );
  let rowY = top + headerHeight;
  weeklySignatureRows(template, report).forEach((row) => {
    const height = weeklySignatureRowHeight(doc, widths, row);
    drawWrappedRow(doc, layout.left, rowY, widths, row, height);
    rowY += height;
  });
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
  report: PeriodAuditReport,
  layout: WeeklyLayout,
): number {
  const top = layout.margin + 10;
  const bandHeight = 68;
  const metaHeight = 24;
  const split = layout.left + layout.contentWidth / 2;
  doc.setDrawColor(40);
  doc.setLineWidth(0.6);
  doc.rect(layout.left, top, layout.contentWidth, layout.headerHeight);
  doc.line(layout.left + WEEKLY_LOGO_WIDTH, top, layout.left + WEEKLY_LOGO_WIDTH, top + bandHeight);
  doc.line(layout.left, top + bandHeight, layout.right, top + bandHeight);
  doc.line(layout.left, top + bandHeight + metaHeight, layout.right, top + bandHeight + metaHeight);
  doc.line(
    layout.left,
    top + bandHeight + metaHeight * 2,
    layout.right,
    top + bandHeight + metaHeight * 2,
  );
  if (report.refId !== undefined) {
    doc.line(
      layout.left,
      top + bandHeight + metaHeight * 3,
      layout.right,
      top + bandHeight + metaHeight * 3,
    );
  }
  doc.line(split, top + bandHeight, split, top + layout.headerHeight);
  doc.addImage(logo(), 'PNG', layout.left + 8, top + 18, 102, 28);

  useFont(doc, 'bold', BODY_SIZE);
  doc.text(report.headerTitle, layout.left + WEEKLY_LOGO_WIDTH + 8, top + 22);
  useFont(doc, 'normal', BODY_SIZE);
  const confidential = doc.splitTextToSize(
    'This document contains confidential information and must not be copied or reproduced without prior consent.',
    layout.right - (layout.left + WEEKLY_LOGO_WIDTH + 16),
  );
  doc.text(confidential, layout.left + WEEKLY_LOGO_WIDTH + 8, top + 40);

  const meta = [
    [`Document No.: ${identity.documentId}`, `Version No.: ${template.version}`],
    [`Audit Date: ${formatDisplayDate(report.auditDate)}`, `Document Type: ${report.documentType}`],
    [`Prepared by: ${report.preparedByName}`, `Audit type: ${report.auditType}`],
  ];
  if (report.refId !== undefined) {
    meta.push([`Ref ID: ${report.refId}`, '']);
  }
  meta.forEach((pair, index) => {
    const y = top + bandHeight + metaHeight * index + 16;
    useFont(doc, 'normal', BODY_SIZE);
    doc.text(pair[0]!, layout.left + 6, y);
    if (pair[1]) doc.text(pair[1], split + 6, y);
  });
  return top + layout.headerHeight;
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
  doc.line(layout.left, layout.footerY - 14, layout.right, layout.footerY - 14);
  useFont(doc, 'normal', BODY_SIZE);
  doc.text(`File ID: ${identity.fileNumber}`, layout.left, layout.footerY);
  doc.text(`Page: ${page}/${totalPages}`, layout.right, layout.footerY, { align: 'right' });
}

function weeklyCheckpointRowHeight(doc: jsPDF, widths: number[], values: string[]): number {
  useFont(doc, 'normal', BODY_SIZE);
  let lines = 1;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    lines = Math.max(lines, doc.splitTextToSize(value, Math.max(width - 8, 8)).length);
  });
  return lines <= 1 ? 22 : 8 + lines * BODY_LINE;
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
    doc.rect(cursor, y, width, height, 'FD');
    useFont(doc, 'bold', BODY_SIZE);
    const lines = header.split('\n');
    const block = lines.length * BODY_LINE;
    const start = y + (height - block) / 2 + 11;
    lines.forEach((line, lineIndex) => {
      doc.text(line, cursor + width / 2, start + lineIndex * BODY_LINE, { align: 'center' });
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
  let cursor = x;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    doc.setDrawColor(40);
    doc.rect(cursor, y, width, height);
    useFont(doc, 'normal', BODY_SIZE);
    if (value) doc.text(value, cursor + width / 2, y + height / 2 + 4, { align: 'center' });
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
  let cursor = x;
  values.forEach((value, index) => {
    const width = widths[index] ?? 0;
    doc.setDrawColor(40);
    doc.rect(cursor, y, width, height);
    useFont(doc, 'normal', BODY_SIZE);
    const lines = doc.splitTextToSize(value, Math.max(width - 8, 8));
    const blockHeight = Math.max(lines.length, 1) * BODY_LINE;
    const textY = y + (height - blockHeight) / 2 + 11;
    if (lines.length <= 1) {
      doc.text(lines[0] ?? '', cursor + 4, textY);
    } else {
      doc.text(lines, cursor + 4, textY, { lineHeightFactor: BODY_LINE / BODY_SIZE });
    }
    cursor += width;
  });
}
