import { jsPDF } from 'jspdf';
import {
  EXPERIMENT_PLANNING_EFFECTIVE_DATE,
  emptyExperimentPlanningPayload,
  type ExperimentPlanningPayload,
} from './experiment-planning';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type ExperimentPlanningPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: ExperimentPlanningPayload;
};

type Cell = {
  text?: string;
  span?: number;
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

function lotBatch(lot: { batchNo: string; manufacturerLot: string }): string {
  return lot.batchNo || lot.manufacturerLot;
}

export function emptyExperimentPlanningPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): ExperimentPlanningPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyExperimentPlanningPayload({ name: '', designation: '', employeeId: '' }),
  };
}

export function renderExperimentPlanningPdf(
  template: QmsFormTemplate,
  data: ExperimentPlanningPdfData,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  let y = 28;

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
    doc.text(`Title: ${template.name}`, LEFT + 124, top + 16, { maxWidth: WIDTH - 132 });
    useFont(doc, 'normal', 8);
    doc.text(
      'This document contains confidential information and must not be copied or reproduced without prior consent.',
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
    doc.text(EXPERIMENT_PLANNING_EFFECTIVE_DATE, split + 78, top + band + row + 13);
    y = top + band + row * 2 + 14;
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
    ensure(22);
    useFont(doc, 'bold', 11);
    doc.text(text, LEFT, y + 10);
    y += 16;
  }

  function drawRow(widths: number[], row: Cell[], size: number, padding: number) {
    let column = 0;
    const prepared = row.map((cell) => {
      const span = cell.span ?? 1;
      const width = widths.slice(column, column + span).reduce((sum, item) => sum + item, 0);
      column += span;
      useFont(doc, cell.bold ? 'bold' : 'normal', size);
      const lines = doc.splitTextToSize(cell.text ?? '', Math.max(width - padding * 2, 12)) as string[];
      return { cell, width, lines, height: Math.max(16, lines.length * 10 + padding * 2) };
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
        doc.text(line, x + padding, y + padding + 8 + lineIndex * 10);
      });
      x += item.width;
    }
    y += height;
  }

  function table(weights: number[], rows: Cell[][]) {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const widths = weights.map((weight) => (WIDTH * weight) / total);
    const size = 8.5;
    const padding = 3;
    const headerRow = rows[0]?.every((cell) => cell.fill) ? rows[0] : null;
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
    y += 10;
  }

  function textBlock(label: string, value: string, minHeight: number) {
    heading(label);
    const padding = 4;
    const lineHeight = 11;
    const lines = doc.splitTextToSize(dash(value), WIDTH - padding * 2) as string[];
    let remaining = lines.length ? [...lines] : ['—'];
    let first = true;
    while (remaining.length > 0 || first) {
      const available = BOTTOM - y;
      const minChunkHeight = first ? minHeight : 16;
      if (available < minChunkHeight + 4) {
        newPage();
        continue;
      }
      const maxLines = Math.max(1, Math.floor((available - padding * 2 - 10) / lineHeight));
      const chunk = remaining.slice(0, maxLines);
      const height = Math.max(minChunkHeight, chunk.length * lineHeight + padding * 2);
      remaining = remaining.slice(maxLines);
      doc.setDrawColor(30);
      doc.setLineWidth(0.5);
      doc.rect(LEFT, y, WIDTH, height);
      useFont(doc, 'normal', 9);
      chunk.forEach((line, index) => {
        doc.text(line, LEFT + padding, y + padding + 9 + index * lineHeight);
      });
      y += height + 10;
      first = false;
      if (remaining.length > 0) newPage();
    }
  }

  const payload = data.payload;
  header();

  heading('PROJECT IDENTIFICATION');
  table(
    [1.4, 1.8, 1.4, 1.8],
    [
      [
        { text: 'Name', bold: true, fill: true },
        { text: dash(payload.name) },
        { text: 'Designation', bold: true, fill: true },
        { text: dash(payload.designation) },
      ],
      [
        { text: 'Employee ID', bold: true, fill: true },
        { text: dash(payload.employeeId) },
        { text: 'Date', bold: true, fill: true },
        { text: displayDate(payload.date) },
      ],
      [
        { text: 'Project', bold: true, fill: true },
        { text: dash(payload.project) },
        { text: 'Exp No.', bold: true, fill: true },
        { text: dash(payload.expNo) },
      ],
    ],
  );

  textBlock('OBJECTIVE', payload.objective, 36);

  heading('MATERIALS REQUIRED');
  heading('Reagents');
  table(
    [2.2, 1.4, 1.6, 1.2],
    [
      [
        { text: 'Reagent', bold: true, fill: true },
        { text: 'Lab ID', bold: true, fill: true },
        { text: 'Batch / Lot', bold: true, fill: true },
        { text: 'Expiry', bold: true, fill: true },
      ],
      ...(payload.reagents.length > 0
        ? payload.reagents.map((item) => [
            { text: dash(item.name) },
            { text: dash(item.labId) },
            { text: dash(lotBatch(item)) },
            { text: displayDate(item.expiryDate) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  heading('Instruments');
  table(
    [2.2, 1.6, 1.8, 1.2],
    [
      [
        { text: 'Description', bold: true, fill: true },
        { text: 'Make', bold: true, fill: true },
        { text: 'ID No.', bold: true, fill: true },
        { text: 'Calibration due', bold: true, fill: true },
      ],
      ...(payload.instruments.length > 0
        ? payload.instruments.map((item) => [
            { text: dash(item.description) },
            { text: dash(item.make) },
            { text: dash(item.idNo) },
            { text: displayDate(item.calibrationDue) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  heading('Plasticwares');
  table(
    [2.2, 1.4, 1.2, 1.6],
    [
      [
        { text: 'Item', bold: true, fill: true },
        { text: 'Stock code', bold: true, fill: true },
        { text: 'Size', bold: true, fill: true },
        { text: 'Manufacturer', bold: true, fill: true },
      ],
      ...(payload.plastics.length > 0
        ? payload.plastics.map((item) => [
            { text: dash(item.name) },
            { text: dash(item.stockCode) },
            { text: dash(item.sizeLabel) },
            { text: dash(item.manufacturer || item.brandName) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  heading('SAMPLES DETAILS');
  table(
    [0.6, 1.4, 1.8, 1.4, 1.1, 1.5],
    [
      [
        { text: 'Sno', bold: true, fill: true },
        { text: 'Variation', bold: true, fill: true },
        { text: 'Sample/Primer ID', bold: true, fill: true },
        { text: 'Sample Type', bold: true, fill: true },
        { text: 'Date', bold: true, fill: true },
        { text: 'Remarks', bold: true, fill: true },
      ],
      ...(payload.samples.some((item) => item.samplePrimerId || item.sampleType || item.variation)
        ? payload.samples.map((item, index) => [
            { text: String(index + 1) },
            { text: dash(item.variation) },
            { text: dash(item.samplePrimerId) },
            { text: dash(item.sampleType) },
            { text: displayDate(item.date) },
            { text: dash(item.remarks) },
          ])
        : [[{ text: '1' }, { text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  textBlock('PROTOCOL', payload.protocol, 96);
  textBlock('RESULT', payload.result, 48);
  textBlock('EVIDENCE', payload.evidence, 48);
  textBlock('OBSERVATION', payload.observation, 48);

  heading('AUTHORISATION');
  table(
    [3, 3],
    [
      [
        { text: 'Performed By', bold: true, fill: true },
        { text: 'Verified By', bold: true, fill: true },
      ],
      [{ text: dash(payload.performedBy) }, { text: dash(payload.verifiedBy) }],
      [{ text: 'Signature / Date' }, { text: 'Signature / Date' }],
    ],
  );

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
