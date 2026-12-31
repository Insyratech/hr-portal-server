import { readFileSync } from 'node:fs';
import { jsPDF } from 'jspdf';
import { applyTimesFont, logo, useFont } from './form-pdf';
import {
  resolvePolicyText,
  type PolicyBlock,
  type QmsPolicyDocument,
} from './policy-documents';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const LEFT = 36;
const RIGHT = PAGE_WIDTH - 36;
const CONTENT_WIDTH = RIGHT - LEFT;
const FOOTER_TOP = PAGE_HEIGHT - 46;
const BODY_SIZE = 10;
const BODY_LINE = 13;
const HEADING_SIZE = 11;
const HEADING_BEFORE = 12;
const HEADING_AFTER = 16;
const HEADER_TOP = 28;
const HEADER_LOGO_BOTTOM = 78;
const HEADER_META_BOTTOM = 98;
const HEADER_BOTTOM = 132;
const CONTENT_START = 148;
const LOGO_NATIVE_RATIO = 479 / 128;
const LOGO_HEIGHT = 35;
const LOGO_WIDTH = LOGO_HEIGHT * LOGO_NATIVE_RATIO;
const LOGO_SPLIT = LEFT + 148;
const DEPARTMENT_SPLIT = LEFT + CONTENT_WIDTH / 2;
const AUTHORISATION_HEADING_GAP = 12;
const AUTHORISATION_HEADER_HEIGHT = 20;
const AUTHORISATION_ROW_HEIGHT = 28;
const AUTHORISATION_BOTTOM = PAGE_HEIGHT - 48;

const ITALIC_PATHS = [
  '/System/Library/Fonts/Supplemental/Times New Roman Italic.ttf',
  '/usr/share/fonts/truetype/msttcorefonts/Times_New_Roman_Italic.ttf',
];
const BOLD_ITALIC_PATHS = [
  '/System/Library/Fonts/Supplemental/Times New Roman Bold Italic.ttf',
  '/usr/share/fonts/truetype/msttcorefonts/Times_New_Roman_Bold_Italic.ttf',
];

export type PolicyPdfIdentity = {
  fileNumber: string;
  documentId: string;
  purchasePolicyDocumentId?: string;
};

export function renderPolicyPdf(
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  registerItalicFonts(doc);

  const replacements = {
    PURCHASE_POLICY_DOCUMENT_ID: identity.purchasePolicyDocumentId ?? '',
  };
  let page = 1;
  let cursor = drawPage(doc, policy, identity, page);

  for (const block of policy.blocks) {
    cursor = drawBlock(doc, policy, identity, block, replacements, cursor, () => page, (next) => {
      page = next;
    });
  }

  const authorisationHeight =
    AUTHORISATION_HEADING_GAP + AUTHORISATION_HEADER_HEIGHT + AUTHORISATION_ROW_HEIGHT * 3;
  const signatureTop = AUTHORISATION_BOTTOM - authorisationHeight;
  if (cursor + HEADING_BEFORE > signatureTop) {
    page += 1;
    drawPage(doc, policy, identity, page);
  }
  drawAuthorisation(doc, policy, signatureTop);
  stampPageNumbers(doc, identity.fileNumber, page);
  return Buffer.from(doc.output('arraybuffer'));
}

function registerItalicFonts(doc: jsPDF): void {
  const italic = firstExistingPath(ITALIC_PATHS);
  const boldItalic = firstExistingPath(BOLD_ITALIC_PATHS);
  if (!italic || !boldItalic) return;
  doc.addFileToVFS('TimesNewRoman-Italic.ttf', readFileSync(italic).toString('base64'));
  doc.addFont('TimesNewRoman-Italic.ttf', 'TimesNewRoman', 'italic');
  doc.addFileToVFS('TimesNewRoman-BoldItalic.ttf', readFileSync(boldItalic).toString('base64'));
  doc.addFont('TimesNewRoman-BoldItalic.ttf', 'TimesNewRoman', 'bolditalic');
}

function firstExistingPath(paths: string[]): string | null {
  for (const candidate of paths) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

function drawPage(
  doc: jsPDF,
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
  page: number,
): number {
  if (page > 1) doc.addPage();
  doc.setDrawColor(30);
  doc.setLineWidth(0.8);
  doc.rect(LEFT, HEADER_TOP, CONTENT_WIDTH, HEADER_BOTTOM - HEADER_TOP);

  const logoX = LEFT + (LOGO_SPLIT - LEFT - LOGO_WIDTH) / 2;
  const logoY = HEADER_TOP + (HEADER_LOGO_BOTTOM - HEADER_TOP - LOGO_HEIGHT) / 2;
  doc.addImage(logo(), 'PNG', logoX, logoY, LOGO_WIDTH, LOGO_HEIGHT);
  doc.line(LOGO_SPLIT, HEADER_TOP, LOGO_SPLIT, HEADER_LOGO_BOTTOM);
  useFont(doc, 'bold', 11);
  doc.text(`Title: ${policy.title}`, LOGO_SPLIT + 8, 44);
  useFont(doc, 'normal', 8);
  const notice = doc.splitTextToSize(
    'This document contains confidential information and must not be copied or reproduced without prior consent.',
    RIGHT - LOGO_SPLIT - 16,
  ) as string[];
  doc.text(notice, LOGO_SPLIT + 8, 58);

  doc.line(LEFT, HEADER_LOGO_BOTTOM, RIGHT, HEADER_LOGO_BOTTOM);
  doc.line(LEFT, HEADER_META_BOTTOM, RIGHT, HEADER_META_BOTTOM);
  doc.line(LEFT + 250, HEADER_LOGO_BOTTOM, LEFT + 250, HEADER_META_BOTTOM);
  doc.line(LEFT + 390, HEADER_LOGO_BOTTOM, LEFT + 390, HEADER_META_BOTTOM);
  doc.line(DEPARTMENT_SPLIT, HEADER_META_BOTTOM, DEPARTMENT_SPLIT, HEADER_BOTTOM);
  useFont(doc, 'bold', 8);
  doc.text('Document ID:', LEFT + 6, 91);
  useFont(doc, 'normal', 8);
  doc.text(identity.documentId, LEFT + 68, 91);
  useFont(doc, 'bold', 8);
  doc.text('Version No.:', LEFT + 256, 91);
  useFont(doc, 'normal', 8);
  doc.text(policy.version, LEFT + 318, 91);
  useFont(doc, 'bold', 8);
  doc.text('Effective Date:', LEFT + 396, 91);
  useFont(doc, 'normal', 8);
  doc.text(policy.effectiveDate, LEFT + 462, 91);

  useFont(doc, 'bold', 8);
  doc.text('Department:', LEFT + 6, 116);
  useFont(doc, 'normal', 8);
  doc.text(policy.printedDepartment, LEFT + 64, 116);
  useFont(doc, 'bold', 8);
  doc.text('Prepared by:', DEPARTMENT_SPLIT + 6, 116);
  useFont(doc, 'normal', 8);
  doc.text(policy.preparedBy, DEPARTMENT_SPLIT + 62, 116);

  drawFooter(doc, identity.fileNumber);
  return CONTENT_START;
}

function drawFooter(doc: jsPDF, fileNumber: string): void {
  useFont(doc, 'normal', 9);
  doc.text(`File ID: ${fileNumber}`, LEFT, PAGE_HEIGHT - 24);
}

function stampPageNumbers(doc: jsPDF, fileNumber: string, totalPages: number): void {
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    drawFooter(doc, fileNumber);
    useFont(doc, 'normal', 9);
    doc.text(`${page} | ${totalPages}`, RIGHT, PAGE_HEIGHT - 24, { align: 'right' });
  }
}

function drawBlock(
  doc: jsPDF,
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
  block: PolicyBlock,
  replacements: Record<string, string>,
  cursor: number,
  getPage: () => number,
  setPage: (page: number) => void,
): number {
  if (block.kind === 'heading' || block.kind === 'subheading') {
    if (cursor > CONTENT_START) cursor += HEADING_BEFORE;
    cursor = ensureSpace(doc, policy, identity, cursor, HEADING_SIZE + HEADING_AFTER, getPage, setPage);
    useFont(doc, 'bold', block.kind === 'heading' ? HEADING_SIZE : BODY_SIZE);
    doc.text(printable(resolvePolicyText(block.text, replacements)), LEFT, cursor);
    return cursor + HEADING_AFTER;
  }

  if (block.kind === 'paragraph') {
    return drawWrapped(
      doc,
      policy,
      identity,
      printable(resolvePolicyText(block.text, replacements)),
      cursor,
      'normal',
      getPage,
      setPage,
    );
  }

  if (block.kind === 'note') {
    cursor = ensureSpace(doc, policy, identity, cursor, 28, getPage, setPage);
    const style = italicAvailable(doc) ? 'bolditalic' : 'bold';
    return drawWrapped(
      doc,
      policy,
      identity,
      printable(resolvePolicyText(block.text, replacements)),
      cursor,
      style,
      getPage,
      setPage,
    );
  }

  if (block.kind === 'bullets') {
    for (const item of block.items) {
      cursor = drawBullet(
        doc,
        policy,
        identity,
        printable(resolvePolicyText(item, replacements)),
        cursor,
        getPage,
        setPage,
      );
    }
    return cursor + 4;
  }

  return drawTable(doc, policy, identity, block, replacements, cursor, getPage, setPage);
}

function drawWrapped(
  doc: jsPDF,
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
  text: string,
  cursor: number,
  style: 'normal' | 'bold' | 'bolditalic',
  getPage: () => number,
  setPage: (page: number) => void,
): number {
  setTextStyle(doc, style, BODY_SIZE);
  const lines = doc.splitTextToSize(text, CONTENT_WIDTH) as string[];
  for (const line of lines) {
    cursor = ensureSpace(doc, policy, identity, cursor, BODY_LINE, getPage, setPage);
    setTextStyle(doc, style, BODY_SIZE);
    doc.text(line, LEFT, cursor);
    cursor += BODY_LINE;
  }
  return cursor + 6;
}

function drawBullet(
  doc: jsPDF,
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
  text: string,
  cursor: number,
  getPage: () => number,
  setPage: (page: number) => void,
): number {
  useFont(doc, 'normal', BODY_SIZE);
  const lines = doc.splitTextToSize(text, CONTENT_WIDTH - 14) as string[];
  for (const [index, line] of lines.entries()) {
    cursor = ensureSpace(doc, policy, identity, cursor, BODY_LINE, getPage, setPage);
    useFont(doc, 'normal', BODY_SIZE);
    if (index === 0) doc.text('•', LEFT, cursor);
    doc.text(line, LEFT + 14, cursor);
    cursor += BODY_LINE;
  }
  return cursor + 3;
}

function drawTable(
  doc: jsPDF,
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
  block: Extract<PolicyBlock, { kind: 'table' }>,
  replacements: Record<string, string>,
  cursor: number,
  getPage: () => number,
  setPage: (page: number) => void,
): number {
  const widths = (block.widths ?? block.headers.map(() => 1 / block.headers.length)).map(
    (share) => share * CONTENT_WIDTH,
  );
  const headerHeight = rowHeight(doc, block.headers, widths, true);
  cursor = ensureSpace(doc, policy, identity, cursor, headerHeight + 8, getPage, setPage);
  drawTableRow(doc, LEFT, cursor, widths, block.headers, headerHeight, true);
  cursor += headerHeight;

  for (const row of block.rows) {
    const cells = row.map((cell) => printable(resolvePolicyText(cell, replacements)));
    const height = rowHeight(doc, cells, widths, false);
    if (cursor + height > FOOTER_TOP) {
      const next = getPage() + 1;
      setPage(next);
      cursor = drawPage(doc, policy, identity, next);
      drawTableRow(doc, LEFT, cursor, widths, block.headers, headerHeight, true);
      cursor += headerHeight;
    }
    drawTableRow(doc, LEFT, cursor, widths, cells, height, false);
    cursor += height;
  }
  return cursor + 10;
}

function rowHeight(doc: jsPDF, cells: string[], widths: number[], header: boolean): number {
  useFont(doc, header ? 'bold' : 'normal', 8.5);
  const lineCounts = cells.map((cell, index) => {
    const lines = doc.splitTextToSize(cell, widths[index]! - 8) as string[];
    return Math.max(1, lines.length);
  });
  return Math.max(18, Math.max(...lineCounts) * 11 + 8);
}

function drawTableRow(
  doc: jsPDF,
  left: number,
  top: number,
  widths: number[],
  cells: string[],
  height: number,
  header: boolean,
): void {
  let x = left;
  doc.setDrawColor(40);
  doc.setLineWidth(0.6);
  cells.forEach((cell, index) => {
    const width = widths[index]!;
    doc.rect(x, top, width, height);
    useFont(doc, header ? 'bold' : 'normal', 8.5);
    const lines = doc.splitTextToSize(cell, width - 8) as string[];
    lines.forEach((line, lineIndex) => {
      doc.text(line, x + 4, top + 12 + lineIndex * 11);
    });
    x += width;
  });
}

function drawAuthorisation(doc: jsPDF, policy: QmsPolicyDocument, cursor: number): void {
  useFont(doc, 'bold', HEADING_SIZE);
  doc.text(policy.authorisation.heading, LEFT, cursor);
  cursor += AUTHORISATION_HEADING_GAP;
  const headers = ['Role', 'Designation', 'Name', 'Signature & Date'];
  const widths = [0.18, 0.34, 0.22, 0.26].map((share) => share * CONTENT_WIDTH);
  const rows = [
    ['Prepared by', policy.authorisation.preparedBy, '', ''],
    ['Verified by', policy.authorisation.verifiedBy, '', ''],
    ['Approved by', policy.authorisation.approvedBy, '', ''],
  ];
  drawTableRow(doc, LEFT, cursor, widths, headers, AUTHORISATION_HEADER_HEIGHT, true);
  cursor += AUTHORISATION_HEADER_HEIGHT;
  for (const row of rows) {
    drawTableRow(doc, LEFT, cursor, widths, row, AUTHORISATION_ROW_HEIGHT, false);
    cursor += AUTHORISATION_ROW_HEIGHT;
  }
}

function ensureSpace(
  doc: jsPDF,
  policy: QmsPolicyDocument,
  identity: PolicyPdfIdentity,
  cursor: number,
  needed: number,
  getPage: () => number,
  setPage: (page: number) => void,
): number {
  if (cursor + needed <= FOOTER_TOP) return cursor;
  const next = getPage() + 1;
  setPage(next);
  return drawPage(doc, policy, identity, next);
}

function setTextStyle(
  doc: jsPDF,
  style: 'normal' | 'bold' | 'bolditalic',
  size: number,
): void {
  if (style === 'bolditalic' && italicAvailable(doc)) {
    doc.setFont('TimesNewRoman', 'bolditalic');
    doc.setFontSize(size);
    doc.setTextColor(20);
    return;
  }
  useFont(doc, style === 'normal' ? 'normal' : 'bold', size);
}

function italicAvailable(doc: jsPDF): boolean {
  return doc.getFontList()['TimesNewRoman']?.includes('bolditalic') ?? false;
}

function printable(text: string): string {
  return text.replaceAll('₹', 'Rs. ');
}
