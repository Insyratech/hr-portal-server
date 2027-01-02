import { jsPDF } from 'jspdf';
import {
  DAILY_SAMPLE_PROCESSING_EFFECTIVE_DATE,
  DAILY_SAMPLE_PROCESSING_SUMMARY,
  emptyDailySampleProcessingPayload,
  processedOnLabel,
  type DailySampleProcessingPayload,
} from './daily-sample-processing';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type DailySampleProcessingPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: DailySampleProcessingPayload;
};

type Cell = {
  text?: string;
  bold?: boolean;
  fill?: boolean;
};

const LEFT = 28;
const RIGHT = 595.28 - 28;
const WIDTH = RIGHT - LEFT;
const PAGE_HEIGHT = 841.89;
const BOTTOM = PAGE_HEIGHT - 52;
const LOGO_HEIGHT = 26;
const LOGO_WIDTH = LOGO_HEIGHT * (479 / 128);

function dash(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  return text || '—';
}

function displayDate(value: string): string {
  return value ? formatDisplayDate(value) : '—';
}

function summaryLabel(key: string): string {
  return DAILY_SAMPLE_PROCESSING_SUMMARY.find((row) => row.key === key)?.label ?? key;
}

export function emptyDailySampleProcessingPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): DailySampleProcessingPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyDailySampleProcessingPayload(),
  };
}

export function renderDailySampleProcessingPdf(
  template: QmsFormTemplate,
  data: DailySampleProcessingPdfData,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  let y = 28;
  const payload = data.payload;

  function header() {
    const top = 24;
    const band = 48;
    const row = 18;
    doc.setDrawColor(30);
    doc.setLineWidth(0.7);
    doc.rect(LEFT, top, WIDTH, band + row * 2);
    doc.line(LEFT + 118, top, LEFT + 118, top + band);
    doc.line(LEFT, top + band, RIGHT, top + band);
    doc.line(LEFT, top + band + row, RIGHT, top + band + row);
    doc.addImage(logo(), 'PNG', LEFT + 6, top + 11, LOGO_WIDTH, LOGO_HEIGHT);
    useFont(doc, 'bold', 11);
    doc.text(template.name, LEFT + 124, top + 16, { maxWidth: WIDTH - 132 });
    useFont(doc, 'normal', 8);
    const processed = processedOnLabel(payload.processedOn);
    doc.text(
      processed ? `for Samples processed on ${processed}` : 'for Samples processed on —',
      LEFT + 124,
      top + 32,
      { maxWidth: WIDTH - 132 },
    );
    useFont(doc, 'bold', 9);
    doc.text('Document ID:', LEFT + 6, top + band + 13);
    doc.text('File ID:', LEFT + 6, top + band + row + 13);
    const split = LEFT + WIDTH * 0.62;
    doc.line(split, top + band, split, top + band + row * 2);
    doc.text('Version No.:', split + 6, top + band + 13);
    doc.text('Effective Date:', split + 6, top + band + row + 13);
    useFont(doc, 'normal', 9);
    doc.text(dash(data.documentId), LEFT + 72, top + band + 13, { maxWidth: split - LEFT - 78 });
    doc.text(dash(data.fileNumber), LEFT + 48, top + band + row + 13, { maxWidth: split - LEFT - 54 });
    doc.text(data.version, split + 70, top + band + 13);
    doc.text(DAILY_SAMPLE_PROCESSING_EFFECTIVE_DATE, split + 78, top + band + row + 13);
    y = top + band + row * 2 + 16;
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
      const width = widths[column] ?? 0;
      column += 1;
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

  function sectionTitle(title: string) {
    ensure(22);
    useFont(doc, 'bold', 11);
    doc.text(title, LEFT, y);
    y += 16;
  }

  header();

  useFont(doc, 'bold', 10);
  doc.text(`Ref ID: ${dash(payload.refId)}`, LEFT, y);
  doc.text(`Date: ${displayDate(payload.reportDate)}`, RIGHT, y, { align: 'right' });
  y += 18;

  sectionTitle('BATCH WISE SAMPLE DETAILS');
  table(
    [1.3, 1.3, 1.1, 1.4, 1],
    [
      [
        { text: 'DNA Extraction Batch', bold: true, fill: true },
        { text: 'Genotyping Batch', bold: true, fill: true },
        { text: 'Sample ID', bold: true, fill: true },
        { text: 'Test Requested', bold: true, fill: true },
        { text: 'Assay', bold: true, fill: true },
      ],
      ...(payload.batchRows.length
        ? payload.batchRows.map((row) => [
            { text: dash(row.dnaExtractionBatch) },
            { text: dash(row.genotypingBatch) },
            { text: dash(row.sampleId) },
            { text: dash(row.testRequested) },
            { text: dash(row.assay) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  sectionTitle('SUMMARY');
  table(
    [0.5, 3.2, 1.2, 1.6],
    [
      [
        { text: 'S. No.', bold: true, fill: true },
        { text: 'Sample Status', bold: true, fill: true },
        { text: 'Number of Samples', bold: true, fill: true },
        { text: 'Remarks (if any)', bold: true, fill: true },
      ],
      ...payload.summaryRows.map((row, index) => [
        { text: String(index + 1) },
        { text: summaryLabel(row.key) },
        { text: dash(row.count) },
        { text: dash(row.remarks) },
      ]),
    ],
  );

  sectionTitle('SAMPLE WISE DETAILS');
  table(
    [0.6, 1.6, 2.2, 1.4],
    [
      [
        { text: 'Sl. No.', bold: true, fill: true },
        { text: 'Sample ID', bold: true, fill: true },
        { text: 'Assay Processed', bold: true, fill: true },
        { text: 'Status', bold: true, fill: true },
      ],
      ...(payload.sampleRows.length
        ? payload.sampleRows.map((row, index) => [
            { text: String(index + 1) },
            { text: dash(row.sampleId) },
            { text: dash(row.assayProcessed) },
            { text: dash(row.status) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  newPage();

  sectionTitle('ASSAY WISE PROCESSING DETAILS');
  table(
    [1, 1.4, 1.4, 1.4, 1.4],
    [
      [
        { text: 'Assay Name', bold: true, fill: true },
        { text: 'No. of Samples Processed', bold: true, fill: true },
        { text: 'No. of Samples Successful', bold: true, fill: true },
        { text: 'No. of Samples Failed', bold: true, fill: true },
        { text: 'No. of Samples Repeated', bold: true, fill: true },
      ],
      ...payload.assayRows.map((row) => [
        { text: row.assay },
        { text: dash(row.processed) },
        { text: dash(row.successful) },
        { text: dash(row.failed) },
        { text: dash(row.repeated) },
      ]),
    ],
  );

  sectionTitle('FAILURE / REPEAT DETAILS');
  table(
    [1.2, 0.8, 2.2, 2.2],
    [
      [
        { text: 'Sample ID', bold: true, fill: true },
        { text: 'Assay', bold: true, fill: true },
        { text: 'Reason for Failure / Repeat', bold: true, fill: true },
        { text: 'Action Taken', bold: true, fill: true },
      ],
      ...(payload.failureRows.length
        ? payload.failureRows.map((row) => [
            { text: dash(row.sampleId) },
            { text: dash(row.assay) },
            { text: dash(row.reason) },
            { text: dash(row.actionTaken) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  sectionTitle('REMARKS (if any)');
  useFont(doc, 'normal', 10);
  const remarkLines = doc.splitTextToSize(payload.remarks.trim() || '—', WIDTH) as string[];
  remarkLines.forEach((line) => {
    ensure(14);
    doc.text(line, LEFT, y);
    y += 13;
  });
  y += 16;

  ensure(70);
  useFont(doc, 'bold', 11);
  doc.text('Prepared and Verified by', LEFT, y);
  y += 16;
  useFont(doc, 'normal', 11);
  doc.text(`Name: ${dash(payload.preparedName)}`, LEFT, y);
  y += 14;
  doc.text(`Designation: ${dash(payload.preparedDesignation)}`, LEFT, y);
  y += 14;
  doc.text('Signature: ____________________', LEFT, y);

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(30);
    doc.setLineWidth(0.8);
    doc.rect(16, 16, 595.28 - 32, PAGE_HEIGHT - 32);
    doc.setLineWidth(0.6);
    doc.line(LEFT, PAGE_HEIGHT - 42, RIGHT, PAGE_HEIGHT - 42);
    useFont(doc, 'normal', 9);
    doc.text(`File ID: ${data.fileNumber}`, LEFT, PAGE_HEIGHT - 28);
    doc.text(`Document ID: ${data.documentId}`, (LEFT + RIGHT) / 2, PAGE_HEIGHT - 28, {
      align: 'center',
    });
    doc.text(`Page ${page} of ${pageCount}`, RIGHT, PAGE_HEIGHT - 28, { align: 'right' });
  }

  return Buffer.from(doc.output('arraybuffer'));
}
