import { jsPDF } from 'jspdf';
import {
  PGX_MANUAL_EXTRACTION_EFFECTIVE_DATE,
  PGX_MANUAL_EXTRACTION_NOTE,
  PGX_MANUAL_EXTRACTION_OBJECTIVE,
  PGX_MANUAL_EXTRACTION_PROTOCOL,
  emptyPgxManualExtractionPayload,
  type PgxManualExtractionPayload,
} from './pgx-manual-extraction';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type PgxManualExtractionPdfImage = {
  bytes: Buffer;
  contentType: string;
  fileName: string;
};

export type PgxManualExtractionPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: PgxManualExtractionPayload;
  gelImage: PgxManualExtractionPdfImage | null;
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

function imageFormat(contentType: string): 'PNG' | 'JPEG' {
  return contentType === 'image/png' ? 'PNG' : 'JPEG';
}

export function emptyPgxManualExtractionPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): PgxManualExtractionPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyPgxManualExtractionPayload(),
    gelImage: null,
  };
}

export function renderPgxManualExtractionPdf(
  template: QmsFormTemplate,
  data: PgxManualExtractionPdfData,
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
    doc.text(dash(data.fileNumber), LEFT + 48, top + band + row + 13, {
      maxWidth: split - LEFT - 54,
    });
    doc.text(data.version, split + 70, top + band + 13);
    doc.text(PGX_MANUAL_EXTRACTION_EFFECTIVE_DATE, split + 78, top + band + row + 13);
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
      const lines = doc.splitTextToSize(
        cell.text ?? '',
        Math.max(width - padding * 2, 10),
      ) as string[];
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
    originX: number,
  ) {
    let x = originX;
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
          paintRow(headerRepeat.prepared, headerRepeat.height, size, padding, LEFT);
        }
      }
      paintRow(drawn.prepared, drawn.height, size, padding, LEFT);
    }
    y += 12;
  }

  function sectionTitle(title: string) {
    ensure(22);
    useFont(doc, 'bold', 11);
    doc.text(title, LEFT, y);
    y += 14;
  }

  function paragraph(text: string) {
    useFont(doc, 'normal', 10);
    const lines = doc.splitTextToSize(text, WIDTH) as string[];
    lines.forEach((line) => {
      ensure(14);
      doc.text(line, LEFT, y);
      y += 13;
    });
    y += 4;
  }

  function drawResultsAndGel() {
    const gap = 12;
    const tableWidth = WIDTH * 0.52;
    const imageWidth = WIDTH - tableWidth - gap;
    const imageLeft = LEFT + tableWidth + gap;
    const weights = [1.3, 1.3, 1, 1];
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const widths = weights.map((weight) => (tableWidth * weight) / total);
    const padding = 3;
    const rows: Cell[][] = [
      [
        { text: 'Lab ID', bold: true, fill: true },
        { text: 'Concentration (ng/ul)', bold: true, fill: true },
        { text: 'A260/280', bold: true, fill: true },
        { text: 'A260/230', bold: true, fill: true },
      ],
      ...(payload.results.length
        ? payload.results.map((item) => [
            { text: dash(item.labId) },
            { text: dash(item.concentration) },
            { text: dash(item.a260280) },
            { text: dash(item.a260230) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ];

    const drawnRows = rows.map((row) => drawRow(widths, row, 8, padding));
    const tableHeight = drawnRows.reduce((sum, row) => sum + row.height, 0);
    if (tableHeight > 420) {
      table([1.3, 1.3, 1, 1], rows);
      ensure(196);
      const imageTop = y;
      doc.setDrawColor(30);
      doc.setLineWidth(0.5);
      doc.rect(LEFT, imageTop, WIDTH, 180);
      useFont(doc, 'bold', 10);
      doc.text('Gel Image', LEFT + 6, imageTop + 14);
      if (data.gelImage) {
        const props = doc.getImageProperties(data.gelImage.bytes);
        const maxWidth = WIDTH - 12;
        const maxHeight = 152;
        const scale = Math.min(maxWidth / props.width, maxHeight / props.height);
        const drawWidth = props.width * scale;
        const drawHeight = props.height * scale;
        doc.addImage(
          data.gelImage.bytes,
          imageFormat(data.gelImage.contentType),
          LEFT + (WIDTH - drawWidth) / 2,
          imageTop + 20 + (maxHeight - drawHeight) / 2,
          drawWidth,
          drawHeight,
          undefined,
          'FAST',
        );
      }
      y = imageTop + 194;
      return;
    }
    const boxHeight = Math.max(tableHeight, 180);
    ensure(boxHeight + 16);
    const startY = y;

    let rowY = y;
    drawnRows.forEach((drawn) => {
      y = rowY;
      paintRow(drawn.prepared, drawn.height, 8, padding, LEFT);
      rowY = y;
    });

    doc.setDrawColor(30);
    doc.setLineWidth(0.5);
    doc.rect(imageLeft, startY, imageWidth, boxHeight);
    useFont(doc, 'bold', 10);
    doc.text('Gel Image', imageLeft + 6, startY + 14);
    if (data.gelImage) {
      const props = doc.getImageProperties(data.gelImage.bytes);
      const maxWidth = imageWidth - 12;
      const maxHeight = boxHeight - 28;
      const scale = Math.min(maxWidth / props.width, maxHeight / props.height);
      const drawWidth = props.width * scale;
      const drawHeight = props.height * scale;
      doc.addImage(
        data.gelImage.bytes,
        imageFormat(data.gelImage.contentType),
        imageLeft + (imageWidth - drawWidth) / 2,
        startY + 20 + (maxHeight - drawHeight) / 2,
        drawWidth,
        drawHeight,
        undefined,
        'FAST',
      );
    }
    y = startY + boxHeight + 14;
  }

  header();

  useFont(doc, 'bold', 10);
  doc.text(`Ref ID: ${dash(payload.refId)}`, LEFT, y);
  doc.text(`Date: ${displayDate(payload.formDate)}`, RIGHT, y, { align: 'right' });
  y += 14;
  useFont(doc, 'normal', 10);
  doc.text(`Name: ${dash(payload.name)}`, LEFT, y);
  doc.text(`Designation: ${dash(payload.designation)}`, LEFT + 200, y);
  doc.text(`Employee ID: ${dash(payload.employeeId)}`, RIGHT, y, { align: 'right' });
  y += 14;
  doc.text(`Test name: ${dash(payload.testName)}`, LEFT, y);
  doc.text(`Test No: ${dash(payload.testNo)}`, LEFT + 200, y);
  y += 14;
  doc.text(`QC Batch: ${dash(payload.qcBatch)}`, LEFT, y);
  y += 16;
  paragraph(`Objective: ${PGX_MANUAL_EXTRACTION_OBJECTIVE}`);

  sectionTitle('Materials Required — Reagents');
  table(
    [2.2, 1.1, 1.4, 1],
    [
      [
        { text: 'Description', bold: true, fill: true },
        { text: 'Make', bold: true, fill: true },
        { text: 'Catalog no', bold: true, fill: true },
        { text: 'Vol', bold: true, fill: true },
      ],
      ...payload.reagents.map((item) => [
        { text: dash(item.description) },
        { text: dash(item.make) },
        { text: dash(item.catalogNumber) },
        { text: dash(item.volume) },
      ]),
    ],
  );

  sectionTitle('Instruments');
  table(
    [1.8, 1.6, 2.6],
    [
      [
        { text: 'Description', bold: true, fill: true },
        { text: 'Make', bold: true, fill: true },
        { text: 'ID No.', bold: true, fill: true },
      ],
      ...payload.instruments.map((item) => [
        { text: dash(item.description) },
        { text: dash(item.make) },
        { text: dash(item.idNo) },
      ]),
    ],
  );

  sectionTitle('Plasticwares');
  table(
    [2, 1.2, 1.2, 1],
    [
      [
        { text: 'Description', bold: true, fill: true },
        { text: 'Cat. No', bold: true, fill: true },
        { text: 'Make', bold: true, fill: true },
        { text: 'Quantity', bold: true, fill: true },
      ],
      ...payload.plastics.map((item) => [
        { text: dash(item.description) },
        { text: dash(item.catalogNumber) },
        { text: dash(item.make) },
        { text: dash(item.quantity) },
      ]),
    ],
  );

  sectionTitle('Samples Details');
  table(
    [0.6, 1.4, 1.4, 1.3, 1.8],
    [
      [
        { text: 'S. no', bold: true, fill: true },
        { text: 'Sample ID', bold: true, fill: true },
        { text: 'Lab ID', bold: true, fill: true },
        { text: 'Sample Type', bold: true, fill: true },
        { text: 'Label', bold: true, fill: true },
      ],
      ...payload.samples.map((item, index) => [
        { text: String(index + 1) },
        { text: dash(item.sampleId) },
        { text: dash(item.labId) },
        { text: dash(item.sampleType) },
        { text: dash(item.label) },
      ]),
    ],
  );

  sectionTitle('Protocol');
  PGX_MANUAL_EXTRACTION_PROTOCOL.forEach((step, index) => {
    paragraph(`${index + 1}. ${step}`);
  });
  paragraph(`(${PGX_MANUAL_EXTRACTION_NOTE})`);

  ensure(230);
  sectionTitle('Result: (Observation/Evidence/ Loading order)');
  drawResultsAndGel();

  ensure(36);
  useFont(doc, 'bold', 11);
  doc.text(`Performed By: ${dash(payload.performedBy)}`, LEFT, y);
  doc.text(`Verified By: ${dash(payload.verifiedBy)}`, RIGHT, y, { align: 'right' });
  y += 16;
  useFont(doc, 'normal', 10);
  doc.text('Signature: ____________________', LEFT, y);
  doc.text('Signature: ____________________', RIGHT, y, { align: 'right' });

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
