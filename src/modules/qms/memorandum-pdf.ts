import { jsPDF } from 'jspdf';
import { applyTimesFont, useFont, type IssuedFormIdentity } from './form-pdf';
import {
  formatMemorandumDate,
  MEMORANDUM_LETTERHEADS,
  type MemorandumLetterhead,
  type MemorandumLogo,
  type MemorandumPayload,
} from './memorandum';
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const LEFT = 40;
const RIGHT = PAGE_WIDTH - 40;
const CONTENT_WIDTH = RIGHT - LEFT;
const FOOTER_TOP = PAGE_HEIGHT - 62;
const BODY_SIZE = 11;
const BODY_LINE = 14;

export function renderMemorandumPdf(
  identity: IssuedFormIdentity,
  payload: MemorandumPayload,
  logo: MemorandumLogo,
): Buffer {
  const letterhead = MEMORANDUM_LETTERHEADS[payload.companyKey];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);

  let page = 1;
  let cursor = drawPage(doc, letterhead, logo, identity, page);
  cursor = drawTitleAndTable(doc, identity, payload, letterhead, cursor);
  cursor = drawParagraph(doc, `Subject: ${payload.subject}`, cursor, true);
  cursor += 6;
  cursor = drawParagraph(doc, `Dear ${payload.employeeName},`, cursor, false);
  cursor += 4;
  cursor = drawWrappedBlock(
    doc,
    payload.introduction,
    cursor,
    letterhead,
    logo,
    identity,
    () => page,
    (next) => {
      page = next;
    },
  );
  cursor = drawSection(
    doc,
    'Details of Non-Compliance:',
    payload.nonComplianceDetails,
    cursor,
    letterhead,
    logo,
    identity,
    () => page,
    (next) => {
      page = next;
    },
  );
  cursor = drawSection(
    doc,
    'Corrective Action:',
    payload.correctiveAction,
    cursor,
    letterhead,
    logo,
    identity,
    () => page,
    (next) => {
      page = next;
    },
  );
  cursor = ensureSpace(
    doc,
    cursor,
    78,
    letterhead,
    logo,
    identity,
    () => page,
    (next) => {
      page = next;
    },
  );
  cursor = drawDisciplinary(doc, payload, cursor);
  cursor = ensureSpace(
    doc,
    cursor,
    168,
    letterhead,
    logo,
    identity,
    () => page,
    (next) => {
      page = next;
    },
  );
  drawClosing(doc, letterhead, cursor);
  drawFooter(doc, letterhead, identity);
  return Buffer.from(doc.output('arraybuffer'));
}

function drawPage(
  doc: jsPDF,
  letterhead: MemorandumLetterhead,
  logo: MemorandumLogo,
  identity: IssuedFormIdentity,
  page: number,
): number {
  if (page > 1) doc.addPage();
  const logoWidth = letterhead.companyKey === 'insyra' ? 132 : 148;
  const logoHeight = letterhead.companyKey === 'insyra' ? 42 : 40;
  doc.addImage(logo.dataUrl, logo.format, LEFT, 28, logoWidth, logoHeight);

  const detailRight = RIGHT;
  let detailY = 32;
  detailY = drawRightLabel(
    doc,
    'Registered Office: ',
    letterhead.registeredOffice,
    detailRight,
    detailY,
    250,
  );
  if (letterhead.registeredGst) {
    detailY = drawRightLabel(doc, 'GST: ', letterhead.registeredGst, detailRight, detailY, 250);
  }
  detailY = drawRightLabel(
    doc,
    'Corporate Office: ',
    letterhead.corporateOffice,
    detailRight,
    detailY,
    250,
  );
  detailY = drawRightLabel(doc, 'GST: ', letterhead.corporateGst, detailRight, detailY, 250);
  detailY = drawRightLabel(doc, 'CIN: ', letterhead.cin, detailRight, detailY, 250);

  const ruleY = Math.max(78, detailY + 6);
  doc.setDrawColor(40);
  doc.setLineWidth(0.6);
  doc.line(LEFT, ruleY, RIGHT, ruleY);
  drawFooter(doc, letterhead, identity);
  return ruleY + 28;
}

function drawTitleAndTable(
  doc: jsPDF,
  identity: IssuedFormIdentity,
  payload: MemorandumPayload,
  letterhead: MemorandumLetterhead,
  top: number,
): number {
  useFont(doc, 'bold', 14);
  doc.text('EMPLOYEE MEMORANDUM', PAGE_WIDTH / 2, top, { align: 'center' });
  const tableTop = top + 16;
  const rowHeight = 22;
  const split = LEFT + CONTENT_WIDTH / 2;
  const rows = [
    [`Memo No.: ${identity.documentId}`, `Date: ${formatMemorandumDate(payload.memoDate)}`],
    [`Employee Name: ${payload.employeeName}`, `Employee ID: ${payload.employeeId}`],
    [`Designation: ${payload.designation}`, `Department: ${payload.department}`],
    [`From: ${letterhead.fromLine}`, `Concern Date: ${formatMemorandumDate(payload.concernDate)}`],
  ];
  doc.setDrawColor(30);
  doc.setLineWidth(0.6);
  doc.rect(LEFT, tableTop, CONTENT_WIDTH, rowHeight * rows.length);
  doc.line(split, tableTop, split, tableTop + rowHeight * rows.length);
  rows.forEach((pair, index) => {
    const y = tableTop + rowHeight * index;
    if (index > 0) doc.line(LEFT, y, RIGHT, y);
    drawTableCell(doc, pair[0]!, LEFT + 6, y + 15, split - LEFT - 12);
    drawTableCell(doc, pair[1]!, split + 6, y + 15, RIGHT - split - 12);
  });
  return tableTop + rowHeight * rows.length + 20;
}

function drawTableCell(doc: jsPDF, text: string, x: number, y: number, width: number): void {
  const separator = text.indexOf(':');
  const label = separator >= 0 ? text.slice(0, separator + 1) : text;
  const value = separator >= 0 ? text.slice(separator + 1).trim() : '';
  useFont(doc, 'bold', 10);
  doc.text(label, x, y);
  const labelWidth = doc.getTextWidth(`${label} `);
  useFont(doc, 'normal', 10);
  const fitted = doc.splitTextToSize(value, Math.max(24, width - labelWidth)) as string[];
  doc.text(fitted[0] ?? '', x + labelWidth, y);
}

function drawSection(
  doc: jsPDF,
  heading: string,
  body: string,
  cursor: number,
  letterhead: MemorandumLetterhead,
  logo: MemorandumLogo,
  identity: IssuedFormIdentity,
  pageOf: () => number,
  setPage: (page: number) => void,
): number {
  let y = ensureSpace(doc, cursor, 36, letterhead, logo, identity, pageOf, setPage);
  y = drawParagraph(doc, heading, y, true);
  y += 2;
  return drawWrappedBlock(doc, body, y, letterhead, logo, identity, pageOf, setPage);
}

function drawWrappedBlock(
  doc: jsPDF,
  text: string,
  cursor: number,
  letterhead: MemorandumLetterhead,
  logo: MemorandumLogo,
  identity: IssuedFormIdentity,
  pageOf: () => number,
  setPage: (page: number) => void,
): number {
  useFont(doc, 'normal', BODY_SIZE);
  const lines = doc.splitTextToSize(text, CONTENT_WIDTH) as string[];
  let y = cursor;
  for (const line of lines) {
    y = ensureSpace(doc, y, BODY_LINE, letterhead, logo, identity, pageOf, setPage);
    useFont(doc, 'normal', BODY_SIZE);
    doc.text(line, LEFT, y);
    y += BODY_LINE;
  }
  return y + 8;
}

function drawParagraph(doc: jsPDF, text: string, cursor: number, bold: boolean): number {
  useFont(doc, bold ? 'bold' : 'normal', BODY_SIZE);
  doc.text(text, LEFT, cursor);
  return cursor + BODY_LINE;
}

function drawDisciplinary(doc: jsPDF, payload: MemorandumPayload, cursor: number): number {
  let y = drawParagraph(doc, 'Disciplinary Action:', cursor, true);
  y += 6;
  y = drawCheckbox(doc, 'With LOP', payload.disciplinaryAction === 'WITH_LOP', y);
  y = drawCheckbox(doc, 'Without LOP', payload.disciplinaryAction === 'WITHOUT_LOP', y);
  return y + 8;
}

function drawCheckbox(doc: jsPDF, label: string, checked: boolean, cursor: number): number {
  doc.setDrawColor(30);
  doc.setLineWidth(0.7);
  doc.rect(LEFT + 8, cursor - 9, 9, 9);
  if (checked) {
    doc.line(LEFT + 10, cursor - 5, LEFT + 12, cursor - 2);
    doc.line(LEFT + 12, cursor - 2, LEFT + 16, cursor - 8);
  }
  useFont(doc, 'bold', BODY_SIZE);
  doc.text(label, LEFT + 24, cursor);
  return cursor + 16;
}

function drawClosing(doc: jsPDF, letterhead: MemorandumLetterhead, cursor: number): void {
  let y = drawParagraph(doc, `For ${letterhead.legalName}`, cursor, true);
  y += 16;
  useFont(doc, 'bold', BODY_SIZE);
  doc.text('Authorized Signatory:', LEFT, y);
  doc.line(LEFT + 108, y + 1, LEFT + 250, y + 1);
  y += 20;
  doc.text('Company Seal:', LEFT, y);
  doc.line(LEFT + 78, y + 1, LEFT + 250, y + 1);
  y += 24;
  y = drawParagraph(doc, 'EMPLOYEE ACKNOWLEDGEMENT', y, true);
  y += 2;
  useFont(doc, 'normal', BODY_SIZE);
  const acknowledgement =
    'I hereby acknowledge that I have received and read this memorandum. I understand the concerns raised and the corrective action expected of me. My acknowledgement confirms receipt of this memorandum.';
  const lines = doc.splitTextToSize(acknowledgement, CONTENT_WIDTH) as string[];
  doc.text(lines, LEFT, y);
  y += lines.length * BODY_LINE + 16;
  useFont(doc, 'bold', BODY_SIZE);
  doc.text('Employee Signature:', LEFT, y);
  doc.line(LEFT + 108, y + 1, LEFT + 250, y + 1);
  y += 20;
  doc.text('Date:', LEFT, y);
  doc.line(LEFT + 32, y + 1, LEFT + 160, y + 1);
}

function ensureSpace(
  doc: jsPDF,
  cursor: number,
  needed: number,
  letterhead: MemorandumLetterhead,
  logo: MemorandumLogo,
  identity: IssuedFormIdentity,
  pageOf: () => number,
  setPage: (page: number) => void,
): number {
  if (cursor + needed <= FOOTER_TOP - 8) return cursor;
  const next = pageOf() + 1;
  setPage(next);
  return drawPage(doc, letterhead, logo, identity, next);
}

function drawFooter(
  doc: jsPDF,
  letterhead: MemorandumLetterhead,
  identity: IssuedFormIdentity,
): void {
  doc.setDrawColor(40);
  doc.setLineWidth(0.5);
  doc.line(LEFT, FOOTER_TOP, RIGHT, FOOTER_TOP);
  useFont(doc, 'normal', 9);
  doc.text(letterhead.website, LEFT, FOOTER_TOP + 16);
  doc.text(letterhead.phone, PAGE_WIDTH / 2, FOOTER_TOP + 16, { align: 'center' });
  doc.text(letterhead.email, RIGHT, FOOTER_TOP + 16, { align: 'right' });
  doc.text(`File ID: ${identity.fileNumber}`, LEFT, FOOTER_TOP + 30);
}

function drawRightLabel(
  doc: jsPDF,
  label: string,
  value: string,
  right: number,
  top: number,
  width: number,
): number {
  useFont(doc, 'normal', 8);
  const lines = doc.splitTextToSize(value, width - doc.getTextWidth(label)) as string[];
  useFont(doc, 'bold', 8);
  doc.text(label, right - doc.getTextWidth(label) - doc.getTextWidth(lines[0] ?? ''), top);
  useFont(doc, 'normal', 8);
  doc.text(lines[0] ?? '', right, top, { align: 'right' });
  let y = top + 10;
  for (const line of lines.slice(1)) {
    doc.text(line, right, y, { align: 'right' });
    y += 10;
  }
  return y + 1;
}
