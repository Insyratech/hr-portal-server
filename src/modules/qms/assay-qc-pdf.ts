import { jsPDF } from 'jspdf';
import {
  ASSAY_QC_CHECKLIST,
  ASSAY_QC_EFFECTIVE_DATE,
  ASSAY_QC_RUN_CONTROLS,
  emptyPhase1,
  emptyPhase2,
  emptyPhase3,
  type AssayQcImage,
  type AssayQcPhase1,
  type AssayQcPhase2,
  type AssayQcPhase3,
} from './assay-qc';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type AssayQcPdfImage = AssayQcImage & {
  bytes: Buffer;
};

export type AssayQcPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  completedAt: string;
  preparedByName: string;
  phase1: AssayQcPhase1;
  phase2: AssayQcPhase2;
  phase3: AssayQcPhase3;
  images: AssayQcPdfImage[];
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

function displayTime(value: string): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return '—';
  const [hour, minute] = value.split(':').map(Number) as [number, number];
  return `${String(hour % 12 || 12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function lotLabel(lot: { name: string; labId: string; batchNo: string; manufacturerLot: string } | null): string {
  if (!lot?.labId) return '—';
  return [lot.name, lot.labId, lot.batchNo || lot.manufacturerLot].filter(Boolean).join(' / ');
}

function imageFormat(contentType: string): 'PNG' | 'JPEG' {
  return contentType === 'image/png' ? 'PNG' : 'JPEG';
}

export function emptyAssayQcPdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): AssayQcPdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    completedAt: '',
    preparedByName: '',
    phase1: emptyPhase1(),
    phase2: emptyPhase2(8),
    phase3: emptyPhase3(),
    images: [],
  };
}

export function renderAssayQcPdf(template: QmsFormTemplate, data: AssayQcPdfData): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  let y = 28;
  let section: 'worksheet' | 'qc-form' | 'image' = 'worksheet';

  function header(title: string) {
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
    doc.text(`Title: ${title}`, LEFT + 124, top + 16, { maxWidth: WIDTH - 132 });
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
    doc.text(ASSAY_QC_EFFECTIVE_DATE, split + 78, top + band + row + 13);
    y = top + band + row * 2 + 14;
  }

  function newPage(nextSection: typeof section, title: string) {
    doc.addPage();
    section = nextSection;
    header(title);
  }

  function ensure(height: number, title: string) {
    if (y + height <= BOTTOM) return;
    newPage(section, title);
  }

  function heading(text: string) {
    ensure(22, section === 'qc-form' ? 'QC Form' : template.name);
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

  function paintRow(prepared: Array<{ cell: Cell; width: number; lines: string[]; height: number }>, height: number, size: number, padding: number) {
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
        newPage(section, section === 'qc-form' ? 'QC Form' : template.name);
        if (headerRow && rowIndex > 0) {
          const header = drawRow(widths, headerRow, size, padding);
          paintRow(header.prepared, header.height, size, padding);
        }
      }
      paintRow(drawn.prepared, drawn.height, size, padding);
    }
    y += 10;
  }

  header(template.name);

  const phase1 = data.phase1;
  heading('ASSAY IDENTIFICATION AND QC ACTIVITY');
  table(
    [1.4, 1.6, 1.4, 1.6],
    [
      [
        { text: 'Assay', bold: true, fill: true },
        { text: phase1.assay ? `Assay ${phase1.assay}` : '—' },
        { text: 'QC type', bold: true, fill: true },
        { text: dash(phase1.qcType) },
      ],
      [
        { text: 'No. of Targets', bold: true, fill: true },
        { text: phase1.targetCount ? String(phase1.targetCount) : '—' },
        { text: 'QC Date & Time', bold: true, fill: true },
        { text: `${displayDate(phase1.qcDate)}  ${displayTime(phase1.qcTime)}` },
      ],
      [
        { text: 'Applicable SOP No. and version', bold: true, fill: true },
        { text: dash(phase1.applicableSop) },
        { text: 'Monitoring period', bold: true, fill: true },
        { text: dash(phase1.monitoringPeriod) },
      ],
      [
        { text: 'Technician', bold: true, fill: true },
        { text: dash(phase1.technician) },
        { text: 'Reviewer', bold: true, fill: true },
        { text: dash(phase1.reviewer) },
      ],
    ],
  );

  heading('SAMPLE IDENTIFICATION AND TRACEABILITY');
  table(
    [2.2, 3.8],
    [
      [
        { text: 'Field', bold: true, fill: true },
        { text: 'Record', bold: true, fill: true },
      ],
      [{ text: 'Patient Lab ID', bold: true }, { text: dash(phase1.patientLabId) }],
      [
        { text: 'Original Test Date & Genotyping Batch', bold: true },
        { text: `${displayDate(phase1.originalTestDate)} & ${dash(phase1.genotypingBatch)}` },
      ],
      [{ text: 'Original reported result(s)', bold: true }, { text: dash(phase1.originalResults) }],
      [
        { text: 'Sample type', bold: true },
        {
          text:
            phase1.sampleType === 'Other'
              ? `Other: ${dash(phase1.sampleTypeOther)}`
              : dash(phase1.sampleType),
        },
      ],
      [{ text: 'Sample storage condition', bold: true }, { text: dash(phase1.storageCondition) }],
      [
        { text: 'Eligibility and sample integrity verified', bold: true },
        {
          text:
            phase1.eligibilityVerified === 'No'
              ? `No. Reason: ${dash(phase1.eligibilityReason)}`
              : dash(phase1.eligibilityVerified),
        },
      ],
    ],
  );

  heading('EQUIPMENT, REAGENTS AND RUN TRACEABILITY');
  table(
    [1.5, 2.2, 1.3, 1.2],
    [
      [
        { text: 'Item', bold: true, fill: true },
        { text: 'ID', bold: true, fill: true },
        { text: 'Batch No.', bold: true, fill: true },
        { text: 'Expiry / calibration due', bold: true, fill: true },
      ],
      ...(phase1.instruments.length > 0
        ? phase1.instruments.map((item) => [
            { text: dash(item.description) },
            { text: dash(item.idNo) },
            { text: dash(item.make) },
            { text: displayDate(item.calibrationDue) },
          ])
        : [[{ text: 'Instrument' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
      [
        { text: 'Master mix' },
        { text: lotLabel(phase1.masterMix) },
        { text: dash(phase1.masterMix?.batchNo || phase1.masterMix?.manufacturerLot) },
        { text: displayDate(phase1.masterMix?.expiryDate ?? '') },
      ],
      [
        { text: 'Primers' },
        { text: lotLabel(phase1.primers) },
        { text: dash(phase1.primers?.batchNo || phase1.primers?.manufacturerLot) },
        { text: displayDate(phase1.primers?.expiryDate ?? '') },
      ],
      [
        { text: 'Other critical reagent' },
        { text: lotLabel(phase1.otherReagent) },
        { text: dash(phase1.otherReagent?.batchNo || phase1.otherReagent?.manufacturerLot) },
        { text: displayDate(phase1.otherReagent?.expiryDate ?? '') },
      ],
    ],
  );

  heading('PRE-RUN AND TEST EXECUTION CHECKLIST');
  table(
    [3.2, 0.7, 0.7, 0.7, 1.7],
    [
      [
        { text: 'Check point', bold: true, fill: true },
        { text: 'Yes', bold: true, fill: true },
        { text: 'No', bold: true, fill: true },
        { text: 'N/A', bold: true, fill: true },
        { text: 'Remarks (if any)', bold: true, fill: true },
      ],
      ...ASSAY_QC_CHECKLIST.map((item) => {
        const row = phase1.checklist[item.key];
        return [
          { text: item.label },
          { text: row.answer === 'Yes' ? 'Yes' : '' },
          { text: row.answer === 'No' ? 'Yes' : '' },
          { text: row.answer === 'N/A' ? 'Yes' : '' },
          { text: dash(row.remarks) === '—' ? '' : row.remarks },
        ];
      }),
    ],
  );

  heading('RUN CONTROLS AND TECHNICAL ACCEPTANCE');
  table(
    [1.6, 1.5, 1.5, 1.2],
    [
      [
        { text: 'Control / parameter', bold: true, fill: true },
        { text: 'Expected / SOP criterion', bold: true, fill: true },
        { text: 'Observed result', bold: true, fill: true },
        { text: 'Acceptable?', bold: true, fill: true },
      ],
      ...ASSAY_QC_RUN_CONTROLS.map((item) => {
        const row = phase1.runControls[item.key];
        return [
          { text: item.label },
          { text: dash(row.expected) },
          { text: dash(row.observed) },
          { text: dash(row.acceptable) },
        ];
      }),
    ],
  );
  ensure(28, template.name);
  useFont(doc, 'normal', 8);
  doc.text(
    'For HRM and Multiplex PCR, record and attach applicable amplification plots, melt curves, and Tm profile review. For Sanger, record or attach sequencing chromatograms and sequence analysis for every target.',
    LEFT,
    y + 8,
    { maxWidth: WIDTH },
  );
  y += 28;

  heading('QC RESULT AND DEVIATION RECORD');
  table(
    [0.7, 1.3, 1.3, 1, 1.7],
    [
      [
        { text: 'Target / SNP', bold: true, fill: true },
        { text: 'Original result', bold: true, fill: true },
        { text: 'QC result', bold: true, fill: true },
        { text: 'Concordant?', bold: true, fill: true },
        { text: 'Raw data / file reference', bold: true, fill: true },
      ],
      ...(data.phase2.rows.length > 0
        ? data.phase2.rows.map((row) => [
            { text: dash(row.target) },
            { text: dash(row.originalResult) },
            { text: dash(row.qcResult) },
            { text: dash(row.concordant) },
            { text: dash(row.rawDataReference) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );
  table(
    [1.4, 4.6],
    [
      [
        { text: 'Deviation record', bold: true, fill: true },
        { text: dash(data.phase2.deviation) },
      ],
    ],
  );

  function authorization() {
    heading('AUTHORIZATION');
    table(
      [1.3, 1.8, 1.4, 1.2, 1],
      [
        [
          { text: 'Role', bold: true, fill: true },
          { text: 'Designation', bold: true, fill: true },
          { text: 'Name', bold: true, fill: true },
          { text: 'Signature', bold: true, fill: true },
          { text: 'Date', bold: true, fill: true },
        ],
        [
          { text: 'Performed By' },
          { text: 'Junior Research Associate' },
          { text: dash(data.preparedByName || phase1.technician) },
          { text: '' },
          { text: '' },
        ],
        [
          { text: 'Reviewed By' },
          { text: 'Testing In-charge' },
          { text: dash(phase1.reviewer) },
          { text: '' },
          { text: '' },
        ],
        [
          { text: 'Approved By' },
          { text: 'QA-QC In-charge' },
          { text: '' },
          { text: '' },
          { text: '' },
        ],
      ],
    );
  }

  authorization();

  newPage('qc-form', 'QC Form');
  heading('SAMPLE DETAILS');
  table(
    [0.6, 1.6, 1.2, 1.1, 1.7],
    [
      [
        { text: 'Sno', bold: true, fill: true },
        { text: 'Sample', bold: true, fill: true },
        { text: 'Sample Type', bold: true, fill: true },
        { text: 'Date', bold: true, fill: true },
        { text: 'Remarks', bold: true, fill: true },
      ],
      ...data.phase3.samples.map((row) => [
        { text: dash(row.sampleNo) },
        { text: dash(row.sample) },
        { text: dash(row.sampleType) },
        { text: displayDate(row.date) },
        { text: dash(row.remarks) },
      ]),
    ],
  );

  heading('PROTOCOL');
  table(
    [1.5, 1.5, 1.5, 1.5],
    [
      [
        { text: 'Protocol duration', bold: true, fill: true },
        { text: dash(data.phase3.protocolDuration) },
        { text: 'Start Time / End Time', bold: true, fill: true },
        { text: `${displayTime(data.phase3.startTime)} / ${displayTime(data.phase3.endTime)}` },
      ],
      [
        { text: 'Protocol', bold: true, fill: true },
        { text: dash(data.phase3.protocolNotes), span: 3 },
      ],
    ],
  );

  heading('MATERIALS REQUIRED');
  table(
    [1.8, 1.3, 1.3, 1.4],
    [
      [
        { text: 'Material', bold: true, fill: true },
        { text: 'Lab ID', bold: true, fill: true },
        { text: 'Batch / Lot', bold: true, fill: true },
        { text: 'Expiry', bold: true, fill: true },
      ],
      ...(data.phase3.materials.length > 0
        ? data.phase3.materials.map((item) => [
            { text: dash(item.name) },
            { text: dash(item.labId) },
            { text: dash(item.batchNo || item.manufacturerLot) },
            { text: displayDate(item.expiryDate) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  heading('PLASTICWARE');
  table(
    [1.8, 1.3, 1.2, 1.5],
    [
      [
        { text: 'Item', bold: true, fill: true },
        { text: 'Stock code', bold: true, fill: true },
        { text: 'Size', bold: true, fill: true },
        { text: 'Manufacturer', bold: true, fill: true },
      ],
      ...(data.phase3.plastics.length > 0
        ? data.phase3.plastics.map((item) => [
            { text: dash(item.name) },
            { text: dash(item.stockCode) },
            { text: dash(item.sizeLabel) },
            { text: dash(item.manufacturer || item.brandName) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  heading('INSTRUMENTS');
  table(
    [2, 1.5, 2.3],
    [
      [
        { text: 'Description', bold: true, fill: true },
        { text: 'Make', bold: true, fill: true },
        { text: 'ID No.', bold: true, fill: true },
      ],
      ...(data.phase3.instruments.length > 0
        ? data.phase3.instruments.map((item) => [
            { text: dash(item.description) },
            { text: dash(item.make) },
            { text: dash(item.idNo) },
          ])
        : [[{ text: '—' }, { text: '—' }, { text: '—' }]]),
    ],
  );

  for (const [index, image] of data.images.entries()) {
    newPage('image', 'QC Form');
    heading(`LABELLED IMAGE ${index + 1} OF ${data.images.length}`);
    useFont(doc, 'normal', 9);
    doc.text(dash(image.fileName), LEFT, y + 8);
    y += 16;
    const maxWidth = WIDTH;
    const maxHeight = BOTTOM - y - 36;
    const props = doc.getImageProperties(image.bytes);
    const scale = Math.min(maxWidth / props.width, maxHeight / props.height);
    const drawWidth = props.width * scale;
    const drawHeight = props.height * scale;
    doc.addImage(
      image.bytes,
      imageFormat(image.contentType),
      LEFT + (maxWidth - drawWidth) / 2,
      y,
      drawWidth,
      drawHeight,
      undefined,
      'FAST',
    );
    y += maxHeight + 12;
    useFont(doc, 'normal', 10);
    doc.text('Performed: ______________________', LEFT, y + 10);
    doc.text('Verified: ______________________', LEFT + WIDTH / 2, y + 10);
  }

  if (data.images.length > 0) {
    newPage('worksheet', template.name);
    authorization();
  }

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
    doc.text(`Document ID: ${data.documentId}`, (LEFT + RIGHT) / 2, PAGE_HEIGHT - 28, { align: 'center' });
    doc.text(`Page ${page} of ${pageCount}`, RIGHT, PAGE_HEIGHT - 28, { align: 'right' });
  }

  return Buffer.from(doc.output('arraybuffer'));
}
