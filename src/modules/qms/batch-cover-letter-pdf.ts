import { jsPDF } from 'jspdf';
import {
  BATCH_COVER_LETTER_ASSAYS,
  emptyBatchCoverLetterPayload,
  type BatchCoverLetterPayload,
} from './batch-cover-letter';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type BatchCoverLetterPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: BatchCoverLetterPayload;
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

export function emptyBatchCoverLetterPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): BatchCoverLetterPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyBatchCoverLetterPayload(),
  };
}

export function renderBatchCoverLetterPdf(
  _template: QmsFormTemplate,
  data: BatchCoverLetterPdfData,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  let y = 28;
  const payload = data.payload;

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

  function table(weights: number[], rows: Cell[][], size = 8) {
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

  useFont(doc, 'bold', 11);
  doc.text('Subject: Cover letter for batch processed.', LEFT, y);
  const subjectWidth = doc.getTextWidth('Subject: Cover letter for batch processed.');
  doc.line(LEFT, y + 2, LEFT + subjectWidth, y + 2);
  y += 18;
  useFont(doc, 'bold', 10);
  const note = 'NOTE: THIS IS A TEMPLATE OF COVER LETTER GENERATION.';
  doc.text(note, (LEFT + RIGHT) / 2, y, { align: 'center' });
  const noteWidth = doc.getTextWidth(note);
  doc.line((LEFT + RIGHT) / 2 - noteWidth / 2, y + 2, (LEFT + RIGHT) / 2 + noteWidth / 2, y + 2);
  y += 20;

  useFont(doc, 'normal', 11);
  doc.text('Dear Testing Team,', LEFT, y);
  y += 16;
  const body =
    'This is to confirm that the following samples have been processed and have been allotted into the respective batches. The batch is now closed for all samples received under Pharmacogenomics Testing. The details are as follows:';
  const bodyLines = doc.splitTextToSize(body, WIDTH) as string[];
  bodyLines.forEach((line) => {
    doc.text(line, LEFT, y);
    y += 14;
  });
  y += 8;

  table(
    [0.55, 1.15, 1.9, 1.45, 2.7, 1.05],
    [
      [
        { text: 'S. No.', bold: true, fill: true },
        { text: 'Date', bold: true, fill: true },
        { text: 'Batch ID', bold: true, fill: true },
        { text: 'Name of Employee', bold: true, fill: true },
        { text: 'Test Performed', bold: true, fill: true },
        { text: 'Signature', bold: true, fill: true },
      ],
      ...payload.batches.map((row, index) => [
        { text: `${index + 1}.` },
        { text: displayDate(row.date) },
        { text: dash(row.batchId) },
        { text: dash(row.employeeName) },
        { text: row.testPerformed },
        { text: '' },
      ]),
    ],
    8,
  );

  ensure(28);
  useFont(doc, 'normal', 11);
  doc.text('Result of sample processed:', LEFT, y);
  y += 14;

  table(
    [0.55, 1.35, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7],
    [
      [
        { text: 'S. no.', bold: true, fill: true },
        { text: 'Sample/Test', bold: true, fill: true },
        ...BATCH_COVER_LETTER_ASSAYS.map((assay) => ({ text: assay, bold: true, fill: true })),
      ],
      ...(payload.results.length
        ? payload.results.map((row, index) => [
            { text: `${index + 1}.` },
            { text: dash(row.sampleId) },
            ...BATCH_COVER_LETTER_ASSAYS.map((assay) => ({
              text: row.results[assay] || 'Pass/Fail',
            })),
          ])
        : [
            [
              { text: '1.' },
              { text: '—' },
              ...BATCH_COVER_LETTER_ASSAYS.map(() => ({ text: 'Pass/Fail' })),
            ],
          ]),
    ],
    7,
  );

  ensure(120);
  useFont(doc, 'normal', 11);
  doc.text('Warm regards,', LEFT, y);
  y += 28;
  doc.text('Signature:', LEFT, y);
  y += 16;
  doc.text(dash(payload.signatureName), LEFT, y);
  y += 28;
  useFont(doc, 'bold', 11);
  doc.text('For Record Purpose', LEFT, y);
  y += 36;
  useFont(doc, 'bold', 10);
  doc.text('Verified By', LEFT, y);
  doc.text('Approved By', RIGHT, y, { align: 'right' });
  y += 14;
  useFont(doc, 'normal', 10);
  doc.text('Clinical Genomic Scientist', LEFT, y);
  doc.text('Lab', RIGHT, y, { align: 'right' });
  y += 12;
  doc.text('Director', RIGHT, y, { align: 'right' });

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
