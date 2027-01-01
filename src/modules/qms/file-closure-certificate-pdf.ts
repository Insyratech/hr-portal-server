import { jsPDF } from 'jspdf';
import {
  FILE_CLOSURE_CERTIFICATE_EFFECTIVE_DATE,
  FILE_CLOSURE_CERTIFICATE_REASON,
  emptyFileClosureCertificatePayload,
  fileClosureMonthLabel,
  type FileClosureCertificatePayload,
} from './file-closure-certificate';
import { applyTimesFont, logo, useFont } from './form-pdf';
import { formatDisplayDate, type QmsFormTemplate } from './form-templates';

export type FileClosureCertificatePdfData = {
  documentId: string;
  fileNumber: string;
  version: string;
  payload: FileClosureCertificatePayload;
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

export function emptyFileClosureCertificatePdfData(
  identity: { documentId: string; fileNumber: string },
  version: string,
): FileClosureCertificatePdfData {
  return {
    documentId: identity.documentId,
    fileNumber: identity.fileNumber,
    version,
    payload: emptyFileClosureCertificatePayload(),
  };
}

export function renderFileClosureCertificatePdf(
  template: QmsFormTemplate,
  data: FileClosureCertificatePdfData,
): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  applyTimesFont(doc);
  let y = 28;
  const payload = data.payload;
  const monthLabel = fileClosureMonthLabel(payload.closureMonth) || '____________';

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
    doc.text(FILE_CLOSURE_CERTIFICATE_EFFECTIVE_DATE, split + 78, top + band + row + 13);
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

  function line(label: string, value: string) {
    ensure(16);
    useFont(doc, 'bold', 11);
    doc.text(label, LEFT, y);
    const labelWidth = doc.getTextWidth(label);
    useFont(doc, 'normal', 11);
    doc.text(value, LEFT + labelWidth + 4, y, { maxWidth: WIDTH - labelWidth - 4 });
    y += 16;
  }

  function paragraph(text: string) {
    useFont(doc, 'normal', 11);
    const lines = doc.splitTextToSize(text, WIDTH) as string[];
    ensure(lines.length * 14 + 6);
    lines.forEach((item) => {
      doc.text(item, LEFT, y);
      y += 14;
    });
  }

  header();

  useFont(doc, 'bold', 11);
  doc.text(`Ref ID: ${dash(payload.refId)}`, LEFT, y);
  doc.text(`Date: ${displayDate(payload.certificateDate)}`, RIGHT, y, { align: 'right' });
  y += 16;
  line('File Name:', dash(payload.closedFileName));
  line('Department:', dash(payload.closedDepartment));
  y += 8;

  useFont(doc, 'bold', 12);
  const title = 'FILE CLOSURE CERTIFICATE – TEMPLATE';
  doc.text(title, (LEFT + RIGHT) / 2, y, { align: 'center' });
  const titleWidth = doc.getTextWidth(title);
  doc.line((LEFT + RIGHT) / 2 - titleWidth / 2, y + 2, (LEFT + RIGHT) / 2 + titleWidth / 2, y + 2);
  y += 20;

  paragraph('Dear Team,');
  y += 4;
  paragraph(
    `This is to confirm that the contents of the file, ${dash(payload.closedFileName)} for the month of ${monthLabel}, have been processed, and the file is now closed for all documents present inside. The contents of the file are as follows:`,
  );
  y += 6;
  paragraph(
    `1. Documentation of Testing Batches from Sample ID ${dash(payload.sampleIdFrom)} to ${dash(payload.sampleIdTo)}.`,
  );
  paragraph(`2. The total number of samples processed - ${dash(payload.totalSamples)}.`);
  paragraph(
    `3. The total number of Comprehensive Panel samples processed - ${dash(payload.comprehensivePanelSamples)}.`,
  );
  paragraph(
    `4. The total number of Speciality Samples processed - ${dash(payload.specialitySamples)}.`,
  );
  paragraph(
    `5. The total number of Single Drug samples processed - ${dash(payload.singleDrugSamples)}.`,
  );
  paragraph(
    `6. The total number of rejected/failed samples processed - ${dash(payload.rejectedFailedSamples)}.`,
  );
  y += 8;
  line('Reason for Closure of the File:', FILE_CLOSURE_CERTIFICATE_REASON);
  line('Retention Period:', dash(payload.retentionPeriod));
  line('Maintained By:', dash(payload.maintainedBy));
  y += 10;

  ensure(92);
  useFont(doc, 'bold', 11);
  doc.text('Closure Authorized By:', LEFT, y);
  y += 16;
  useFont(doc, 'normal', 11);
  doc.text(`Name: ${dash(payload.authorizedName)}`, LEFT, y);
  doc.text(`Designation: ${dash(payload.authorizedDesignation)}`, LEFT + 260, y);
  y += 16;
  doc.text('Signature: ____________________', LEFT, y);
  doc.text(`Date: ${displayDate(payload.authorizedDate)}`, LEFT + 260, y);
  y += 22;

  ensure(92);
  useFont(doc, 'bold', 11);
  doc.text('Quality Assurance Review / Approval:', LEFT, y);
  y += 16;
  useFont(doc, 'normal', 11);
  doc.text(`Name: ${dash(payload.qaName)}`, LEFT, y);
  doc.text(`Designation: ${dash(payload.qaDesignation)}`, LEFT + 260, y);
  y += 16;
  doc.text('Signature: ____________________', LEFT, y);
  doc.text(`Date: ${displayDate(payload.qaDate)}`, LEFT + 260, y);
  y += 28;

  ensure(36);
  useFont(doc, 'bold', 10);
  doc.text('Verified By:', LEFT, y);
  doc.text('Approved By:', RIGHT, y, { align: 'right' });
  y += 14;
  useFont(doc, 'normal', 10);
  doc.text('QA QC Incharge', LEFT, y);
  doc.text('Lab Director', RIGHT, y, { align: 'right' });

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
