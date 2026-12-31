import { jsPDF } from 'jspdf';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { BmrInitialData, BmrPerson, BmrQcData } from './bmr';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type BmrPdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  completedAt: string;
  preparedByName: string;
  preparedByDesignation: string;
  initial: BmrInitialData;
  qc: BmrQcData;
};

type Cell = {
  text?: string;
  span?: number;
  bold?: boolean;
  align?: 'left' | 'center';
  fill?: boolean;
  checks?: Array<{ label: string; checked: boolean }>;
};

const LEFT = 28;
const RIGHT = 595.28 - 28;
const WIDTH = RIGHT - LEFT;
const BOTTOM = 841.89 - 58;

class LayoutOverflow extends Error {}

function indiaDate(value: string): string {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function preparationDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00.000Z`);
  const month = date.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  return `${value.slice(8, 10)}-${month}-${value.slice(0, 4)}`;
}

function displayTime(value: string): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return '';
  const [hour, minute] = value.split(':').map(Number) as [number, number];
  return `${String(hour % 12 || 12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function personText(person: BmrPerson): string {
  if (!person.name) return '';
  return `${person.name} / ${person.employeeNumber} / ${person.role} / Date: ${formatDisplayDate(person.date)}`;
}

function render(template: QmsFormTemplate, data: BmrPdfData, size: number): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  const lineHeight = size + 2;
  const padding = size >= 11 ? 5 : 4;
  let y = 28;

  function header() {
    const top = 28;
    const logoWidth = 118;
    const band = 54;
    const row = 22;
    doc.setDrawColor(30);
    doc.setLineWidth(0.7);
    doc.rect(LEFT, top, WIDTH, band + row * 2);
    doc.line(LEFT + logoWidth, top, LEFT + logoWidth, top + band);
    doc.line(LEFT, top + band, RIGHT, top + band);
    doc.line(LEFT + logoWidth, top + 20, RIGHT, top + 20);
    doc.line(LEFT, top + band + row, RIGHT, top + band + row);
    doc.addImage(logo(), 'PNG', LEFT + 8, top + 12, 102, 29);

    useFont(doc, 'bold', 11);
    doc.text(`Title: ${template.name}`, LEFT + logoWidth + 6, top + 14);
    useFont(doc, 'normal', 10);
    doc.text(
      'This document contains confidential information and must not be copied or reproduced without prior consent.',
      LEFT + logoWidth + 6,
      top + 33,
      { maxWidth: WIDTH - logoWidth - 12 },
    );
    useFont(doc, 'bold', 11);
    doc.text('BMR ID:', LEFT + 6, top + band + 15);
    doc.text('Date:', LEFT + 6, top + band + row + 15);
    const split = LEFT + WIDTH * 0.56;
    doc.line(split, top + band + row, split, top + band + row * 2);
    doc.text('Version No.:', split + 6, top + band + row + 15);
    useFont(doc, 'normal', 11);
    doc.text(data.documentId, LEFT + 53, top + band + 15);
    doc.text(indiaDate(data.completedAt), LEFT + 40, top + band + row + 15);
    doc.text(data.version, split + 78, top + band + row + 15);
    y = top + band + row * 2 + 16;
  }

  function table(weights: number[], rows: Cell[][]) {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const widths = weights.map((weight) => (WIDTH * weight) / total);
    for (const row of rows) {
      let column = 0;
      const cells = row.map((cell) => {
        const span = cell.span ?? 1;
        const x = LEFT + widths.slice(0, column).reduce((sum, width) => sum + width, 0);
        const width = widths.slice(column, column + span).reduce((sum, width) => sum + width, 0);
        column += span;
        useFont(doc, cell.bold ? 'bold' : 'normal', size);
        const checks: Array<{
          x: number;
          line: number;
          text: string;
          box?: boolean;
          checked?: boolean;
        }> = [];
        let lines: string[];
        if (cell.checks) {
          let checkX = 5;
          let line = 0;
          if (cell.text) {
            checks.push({ x: checkX, line, text: cell.text });
            checkX += doc.getTextWidth(cell.text) + 12;
          }
          for (const check of cell.checks) {
            const checkWidth = 12 + doc.getTextWidth(check.label);
            if (checkX > 5 && checkX + checkWidth > width - 5) {
              line += 1;
              checkX = 5;
            }
            const parts = doc.splitTextToSize(
              check.label,
              Math.max(10, width - checkX - 17),
            ) as string[];
            parts.forEach((part, index) => {
              checks.push({
                x: checkX,
                line: line + index,
                text: part,
                box: index === 0,
                checked: check.checked,
              });
            });
            line += parts.length - 1;
            checkX += checkWidth + 14;
          }
          lines = Array.from({ length: line + 1 }, () => '');
        } else {
          lines = doc.splitTextToSize(cell.text || ' ', Math.max(10, width - 10)) as string[];
        }
        return { cell, x, width, lines, checks };
      });
      const count = Math.max(1, ...cells.map((cell) => cell.lines.length));
      const height = Math.max(size + 10, count * lineHeight + padding * 2);
      if (y + height > BOTTOM) throw new LayoutOverflow();
      for (const { cell, x, width, lines, checks } of cells) {
        doc.setDrawColor(40);
        doc.setLineWidth(0.6);
        if (cell.fill) {
          doc.setFillColor(245, 245, 245);
          doc.rect(x, y, width, height, 'FD');
        } else {
          doc.rect(x, y, width, height);
        }
        useFont(doc, cell.bold ? 'bold' : 'normal', size);
        const first = y + (height - lines.length * lineHeight) / 2 + size * 0.9;
        if (cell.checks) {
          for (const check of checks) {
            const baseline = first + check.line * lineHeight;
            const isPrefix = Boolean(cell.text) && check === checks[0];
            if (check.box) {
              const boxX = x + check.x;
              const boxY = baseline - 7;
              doc.rect(boxX, boxY, 8, 8);
              if (check.checked) {
                doc.setLineWidth(1.1);
                doc.line(boxX + 1.5, boxY + 4, boxX + 3.3, boxY + 6.5);
                doc.line(boxX + 3.3, boxY + 6.5, boxX + 7, boxY + 1.3);
                doc.setLineWidth(0.6);
              }
            }
            doc.text(check.text, x + check.x + (isPrefix ? 0 : 12), baseline);
          }
        } else if (cell.text) {
          lines.forEach((line, index) => {
            doc.text(
              line,
              cell.align === 'center' ? x + width / 2 : x + 5,
              first + index * lineHeight,
              {
                align: cell.align === 'center' ? 'center' : 'left',
              },
            );
          });
        }
      }
      y += height;
    }
  }

  const section = (text: string, span = 2): Cell[] => [
    { text, span, bold: true, align: 'center', fill: true },
  ];
  const label = (text: string): Cell => ({ text, bold: true, align: 'center' });
  const heading = (text: string): Cell => ({ text, bold: true, align: 'center', fill: true });
  const value = (text: string): Cell => ({ text });
  const yesNo = (selected: string) => [
    { label: 'Yes', checked: selected === 'Yes' },
    { label: 'No', checked: selected === 'No' },
  ];

  const { initial, qc } = data;
  header();
  useFont(doc, 'bold', 14);
  doc.text(template.name.toUpperCase(), (LEFT + RIGHT) / 2, y + 12, { align: 'center' });
  doc.setDrawColor(30);
  doc.line(LEFT, y + 22, RIGHT, y + 22);
  y += 34;

  table(
    [1.45, 4.55],
    [
      section('PRODUCT DESCRIPTION'),
      [label('Reagent Name'), value(initial.reagentName)],
      [label('Document Reference'), value(initial.documentReference)],
      [label('Batch ID'), value(initial.batchId)],
      [
        label('Date of Preparation'),
        value(
          `${preparationDate(initial.preparationDate)}     Start: ${displayTime(initial.startTime)}     End: ${displayTime(qc.endTime)}`,
        ),
      ],
    ],
  );
  y += 12;
  table(
    [1.5, 1.65, 0.95, 1.15, 0.95],
    [
      ['MATERIALS USED', 'Reagent', 'Lot No.', 'Manufacturer', 'Expiry Date'].map(heading),
      ...initial.materials.map((material) => [
        label(material.material),
        value(material.reagent),
        value(material.lotNumber),
        value(material.manufacturer),
        value(formatDisplayDate(material.expiryDate)),
      ]),
    ],
  );
  y += 12;
  table(
    [1.5, 1.65, 1.05, 1.05, 0.95],
    [
      ['CALCULATIONS', 'Reagent', 'Theoretical Amount', 'Actual Amount Used', 'Units'].map(heading),
      ...initial.calculations.map((calculation) => [
        label(calculation.calculation),
        value(calculation.reagent),
        value(calculation.theoreticalAmount),
        value(calculation.actualAmount),
        value(calculation.units),
      ]),
    ],
  );

  doc.addPage();
  header();
  table(
    [1.45, 4.55],
    [
      section('QC RESULTS'),
      [
        label('Measurement Temperature'),
        value(qc.measurementTemperature ? `${qc.measurementTemperature} °C` : ''),
      ],
      [
        label('Appearance'),
        {
          checks: [
            { label: 'Pass', checked: qc.appearance === 'Pass' },
            { label: 'Fail', checked: qc.appearance === 'Fail' },
          ],
        },
      ],
      [
        label('Sterilization'),
        { text: 'Autoclave at 121°C & 15 psi for 15 minutes', checks: yesNo(qc.sterilized) },
      ],
      [label('Autoclave ID'), value(qc.autoclaveId || 'N/A')],
      [
        label('Post-Autoclave pH'),
        value(
          qc.postAutoclavePh
            ? `${qc.postAutoclavePh} (Specification: 8.0 ± 0.05 at 25°C)`
            : '',
        ),
      ],
      [
        label('Prepared Volume'),
        value(qc.preparedVolume ? `${qc.preparedVolume} mL (Specification: 1000 mL ± 2 mL)` : ''),
      ],
      [label('Storage'), value(qc.storage)],
      [label('Label Applied'), { checks: yesNo(qc.labelApplied) }],
      [label('Label Verified By'), value(qc.labelVerifiedBy || 'N/A')],
      [label('Operator'), value(personText(qc.operator))],
      [label('2nd-Person Verification'), value(personText(qc.secondPerson))],
      [label('Reviewer'), value(personText(qc.reviewer))],
      [
        label('Deviation'),
        {
          checks: [
            { label: 'No deviations noted', checked: qc.deviation === 'none' },
            {
              label: `Deviation recorded on NCR No.: ${qc.ncrNumber || '________'}`,
              checked: qc.deviation === 'recorded',
            },
          ],
        },
      ],
    ],
  );

  const signatureHeight = 4 * 28;
  y = Math.max(y + 14, BOTTOM - signatureHeight);
  const prepared = data.preparedByDesignation
    ? `${data.preparedByName}, ${data.preparedByDesignation}`
    : data.preparedByName;
  table(
    [1.1, 2.2, 1.5, 1.2],
    [
      ['Role', 'Name & Designation', 'Signature', 'Date'].map(heading),
      [label('Prepared By'), value(prepared), value(''), value(indiaDate(data.completedAt))],
      [label('Reviewed By'), value(''), value(''), value('')],
      [label('Approved By'), value(''), value(''), value('')],
    ],
  );

  for (let page = 1; page <= 2; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(30);
    doc.setLineWidth(0.8);
    doc.rect(16, 16, 595.28 - 32, 841.89 - 32);
    doc.setLineWidth(0.6);
    doc.line(LEFT, 841.89 - 46, RIGHT, 841.89 - 46);
    useFont(doc, 'normal', 10);
    doc.text(`File ID: ${data.fileNumber}`, LEFT, 841.89 - 31);
    doc.text(template.isoStandard, (LEFT + RIGHT) / 2, 841.89 - 31, { align: 'center' });
    doc.text(`Page ${page} of 2`, RIGHT, 841.89 - 31, { align: 'right' });
  }
  return doc;
}

export function renderBmrPdf(template: QmsFormTemplate, data: BmrPdfData): Buffer {
  for (const size of [12, 11, 10, 9, 8]) {
    try {
      return Buffer.from(render(template, data, size).output('arraybuffer'));
    } catch (error) {
      if (!(error instanceof LayoutOverflow)) throw error;
    }
  }
  throw new AppError(
    API_ERROR_CODES.VALIDATION_ERROR,
    'The BMR contains too much text to fit on two pages. Shorten the entries and try again.',
    400,
  );
}
