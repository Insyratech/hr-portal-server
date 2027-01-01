import { jsPDF } from 'jspdf';
import {
  emptyBatchIdGenerationPayload,
  type BatchIdGenerationPayload,
} from './batch-id-generation';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type BatchIdGenerationPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: BatchIdGenerationPayload;
};

type Cell = {
  text?: string;
  span?: number;
  bold?: boolean;
  fill?: boolean;
};

const LEFT = 36;
const RIGHT = 595.28 - 36;
const WIDTH = RIGHT - LEFT;
const PAGE_HEIGHT = 841.89;
const BOTTOM = PAGE_HEIGHT - 48;
const LOGO_HEIGHT = 28;
const LOGO_WIDTH = LOGO_HEIGHT * (479 / 128);

function dash(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  return text || '—';
}

function displayDate(value: string): string {
  return value ? formatDisplayDate(value) : 'DD/MM/YYYY';
}

function shortDate(value: string, separator: '/' | '-'): string {
  if (!value) return separator === '/' ? 'DD/MM/YY' : 'DD-MM-YY';
  const [year, month, day] = value.split('-');
  return `${day}${separator}${month}${separator}${year?.slice(2) ?? ''}`;
}

export function emptyBatchIdGenerationPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): BatchIdGenerationPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyBatchIdGenerationPayload(),
  };
}

export function renderBatchIdGenerationPdf(
  _template: QmsFormTemplate,
  data: BatchIdGenerationPdfData,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  let y = 28;
  const payload = data.payload;
  const batchLabel = payload.batchId.trim() || '30M-GB-YY-Genotyping Batch ID';

  function header() {
    doc.addImage(logo(), 'PNG', LEFT, 24, LOGO_WIDTH, LOGO_HEIGHT);
    useFont(doc, 'bold', 9);
    doc.text(`Ref ID: ${dash(payload.refId)}`, RIGHT, 32, { align: 'right' });
    doc.text(`File ID: ${dash(data.fileNumber)}`, RIGHT, 44, { align: 'right' });
    doc.text(`Doc ID: ${dash(data.documentId)}`, RIGHT, 56, { align: 'right' });
    y = 86;
    useFont(doc, 'bold', 13);
    const company = '30M Genomics Pvt. Ltd.';
    doc.text(company, (LEFT + RIGHT) / 2, y, { align: 'center' });
    const companyWidth = doc.getTextWidth(company);
    doc.setDrawColor(20);
    doc.setLineWidth(0.6);
    doc.line((LEFT + RIGHT) / 2 - companyWidth / 2, y + 2, (LEFT + RIGHT) / 2 + companyWidth / 2, y + 2);
    y += 20;
    useFont(doc, 'normal', 11);
    doc.text(`Date: ${displayDate(payload.letterDate)}`, RIGHT, y, { align: 'right' });
    y += 18;
  }

  function newPage() {
    doc.addPage();
    header();
  }

  function ensure(height: number) {
    if (y + height <= BOTTOM) return;
    newPage();
  }

  function drawRow(widths: number[], row: Cell[], size: number, padding: number) {
    let column = 0;
    const prepared = row.map((cell) => {
      const span = cell.span ?? 1;
      const width = widths.slice(column, column + span).reduce((sum, item) => sum + item, 0);
      column += span;
      useFont(doc, cell.bold ? 'bold' : 'normal', size);
      const lines = doc.splitTextToSize(cell.text ?? '', Math.max(width - padding * 2, 10)) as string[];
      return { cell, width, lines, height: Math.max(16, lines.length * 9 + padding * 2) };
    });
    const height = Math.max(...prepared.map((item) => item.height));
    return { prepared, height };
  }

  function paintRow(
    prepared: Array<{ cell: Cell; width: number; lines: string[]; height: number }>,
    height: number,
    size: number,
    padding: number,
  ) {
    let x = LEFT;
    for (const item of prepared) {
      doc.setDrawColor(30);
      doc.setLineWidth(0.5);
      if (item.cell.fill) {
        doc.setFillColor(242, 242, 242);
        doc.rect(x, y, item.width, height, 'FD');
      } else {
        doc.rect(x, y, item.width, height);
      }
      useFont(doc, item.cell.bold ? 'bold' : 'normal', size);
      item.lines.forEach((line, lineIndex) => {
        doc.text(line, x + padding, y + padding + 8 + lineIndex * 9);
      });
      x += item.width;
    }
    y += height;
  }

  function table(weights: number[], rows: Cell[][], size = 7) {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const widths = weights.map((weight) => (WIDTH * weight) / total);
    const padding = 3;
    const headerRow = rows[0]?.some((cell) => cell.fill) ? rows[0] : null;
    for (const [rowIndex, row] of rows.entries()) {
      const drawn = drawRow(widths, row, size, padding);
      if (y + drawn.height > BOTTOM) {
        newPage();
        if (headerRow && rowIndex > 0) {
          const headerRepeat = drawRow(widths, headerRow, size, padding);
          paintRow(headerRepeat.prepared, headerRepeat.height, size, padding);
        }
      }
      paintRow(drawn.prepared, drawn.height, size, padding);
    }
    y += 12;
  }

  header();

  useFont(doc, 'bold', 10);
  const note = 'NOTE: THIS IS A TEMPLATE OF BATCH ID GENERATION.';
  doc.text(note, (LEFT + RIGHT) / 2, y, { align: 'center' });
  const noteWidth = doc.getTextWidth(note);
  doc.line((LEFT + RIGHT) / 2 - noteWidth / 2, y + 2, (LEFT + RIGHT) / 2 + noteWidth / 2, y + 2);
  y += 22;

  useFont(doc, 'bold', 11);
  doc.text('Subject: Confirmation of Batch ID Generation', LEFT, y);
  const subjectWidth = doc.getTextWidth('Subject: Confirmation of Batch ID Generation');
  doc.line(LEFT, y + 2, LEFT + subjectWidth, y + 2);
  y += 20;

  useFont(doc, 'normal', 11);
  doc.text('Dear Testing Team,', LEFT, y);
  y += 16;
  const body = `This is to confirm that ${batchLabel} has been generated for the samples received for processing under the Pharmacogenomics Testing. The details are as follows:`;
  const bodyLines = doc.splitTextToSize(body, WIDTH) as string[];
  bodyLines.forEach((line) => {
    doc.text(line, LEFT, y);
    y += 14;
  });
  y += 8;

  table(
    [0.55, 0.9, 0.95, 1.05, 1.2, 0.9, 0.9, 0.85, 0.8],
    [
      [
        { text: 'Sr. no.', bold: true, fill: true },
        { text: 'Date', bold: true, fill: true },
        { text: 'Sample ID', bold: true, fill: true },
        { text: 'Lab ID', bold: true, fill: true },
        { text: 'PGx Test', bold: true, fill: true },
        { text: 'Received on', bold: true, fill: true },
        { text: 'Isolated on', bold: true, fill: true },
        { text: 'Remarks', bold: true, fill: true },
        { text: 'Test Result', bold: true, fill: true },
      ],
      ...payload.samples.map((row, index) => [
        { text: `${index + 1}.` },
        { text: shortDate(row.date, '/') },
        { text: dash(row.sampleId) },
        { text: dash(row.labId) },
        { text: dash(row.pgxTest) },
        { text: shortDate(row.receivedOn, '-') },
        { text: shortDate(row.isolatedOn, '-') },
        { text: row.remarks || 'Passed/Failed' },
        { text: row.testResult.trim() || 'A1 – A9' },
      ]),
    ],
  );

  ensure(130);
  useFont(doc, 'normal', 11);
  const closing =
    'All samples under the above Batch ID have been recorded in the Sample Request Form and further processed as per the standard operating procedure (SOP).';
  const closingLines = doc.splitTextToSize(closing, WIDTH) as string[];
  closingLines.forEach((line) => {
    doc.text(line, LEFT, y);
    y += 14;
  });
  y += 12;
  doc.text('Warm regards,', LEFT, y);
  y += 24;
  useFont(doc, 'bold', 11);
  doc.text('Signature:', LEFT, y);
  y += 16;
  useFont(doc, 'normal', 11);
  doc.text(`Name: ${dash(payload.signatureName)}`, LEFT, y);
  y += 14;
  doc.text(`Designation: ${dash(payload.signatureDesignation)}`, LEFT, y);
  y += 28;
  useFont(doc, 'bold', 11);
  doc.text('For Record Purpose', LEFT, y);

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    useFont(doc, 'normal', 8);
    doc.text(`File ID: ${data.fileNumber}`, LEFT, PAGE_HEIGHT - 24);
    doc.text(`Doc ID: ${data.documentId}`, (LEFT + RIGHT) / 2, PAGE_HEIGHT - 24, { align: 'center' });
    doc.text(`Page ${page} of ${pageCount}`, RIGHT, PAGE_HEIGHT - 24, { align: 'right' });
  }

  return Buffer.from(doc.output('arraybuffer'));
}
