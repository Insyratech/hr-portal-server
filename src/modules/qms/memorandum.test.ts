import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findFormTemplate,
  formatDocumentId,
  parseFormPayload,
  documentTitleFor,
} from './form-templates';
import { formatMemorandumDate, MEMORANDUM_30M_CODE, MEMORANDUM_INSYRA_CODE } from './memorandum';
import { renderMemorandumPdf } from './memorandum-pdf';

const thirtyM = findFormTemplate(MEMORANDUM_30M_CODE);
const insyra = findFormTemplate(MEMORANDUM_INSYRA_CODE);
const preparedBy = { name: 'HR', designation: 'HR' };

const sample = {
  memoDate: '2026-12-17',
  employeeName: 'Shivam Shekhar',
  employeeId: '20250014',
  designation: 'Clinical Genome Scientist',
  department: 'R & D',
  concernDate: '2026-12-08',
  subject: 'Repeated Violation of Laboratory Safety Procedures',
  introduction:
    'This memorandum is issued to formally notify you of the following concern observed during the course of your employment.',
  nonComplianceDetails:
    'Despite repeated warnings, the SDS-PAGE gel was stored on an electrical socket board.',
  correctiveAction:
    'Follow laboratory safety procedures and acknowledge receipt of this memorandum.',
  disciplinaryAction: 'WITH_LOP',
};

function logo(file: string, format: 'PNG' | 'JPEG') {
  const bytes = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets', file),
  );
  return {
    dataUrl: `data:image/${format === 'PNG' ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`,
    format,
  };
}

describe('HR memorandum forms', () => {
  it('numbers each company memorandum from its own file', () => {
    expect(thirtyM).not.toBeNull();
    expect(insyra).not.toBeNull();
    expect(formatDocumentId(thirtyM!, '30M/26-27/M/HR/012', 1)).toBe('30M/26-27/M/HR/012/001');
    expect(formatDocumentId(insyra!, 'INSYRA/26-27/HR/012', 1)).toBe('INSYRA/26-27/HR/012/001');
    expect(formatMemorandumDate('2026-12-17')).toBe('17th Dec 2026');
    expect(formatMemorandumDate('2026-12-08')).toBe('08th Dec 2026');
  });

  it('keeps employee details and the typed non-compliance text', () => {
    const payload = parseFormPayload(thirtyM!, sample, preparedBy);
    expect(payload.kind).toBe('memorandum');
    if (payload.kind !== 'memorandum') return;
    expect(payload.companyKey).toBe('thirty_m');
    expect(payload.nonComplianceDetails).toContain('SDS-PAGE');
    expect(payload.correctiveAction).toContain('laboratory safety');
    expect(documentTitleFor(thirtyM!, payload)).toContain('Shivam Shekhar');
  });

  it('requires the non-compliance and corrective action details', () => {
    expect(() =>
      parseFormPayload(insyra!, { ...sample, nonComplianceDetails: '  ' }, preparedBy),
    ).toThrow(/non-compliance/i);
    expect(() =>
      parseFormPayload(insyra!, { ...sample, correctiveAction: '' }, preparedBy),
    ).toThrow(/corrective action/i);
  });

  it('renders both company letterheads onto the memorandum PDF', () => {
    const thirtyPayload = parseFormPayload(thirtyM!, sample, preparedBy);
    const insyraPayload = parseFormPayload(insyra!, sample, preparedBy);
    if (thirtyPayload.kind !== 'memorandum' || insyraPayload.kind !== 'memorandum') {
      throw new Error('Expected memorandum payloads.');
    }
    const thirtyPdf = renderMemorandumPdf(
      { fileNumber: '30M/26-27/M/HR/012', documentId: '30M/26-27/M/HR/012/001' },
      thirtyPayload,
      logo('30m-company-logo.jpg', 'JPEG'),
    );
    const insyraPdf = renderMemorandumPdf(
      { fileNumber: 'INSYRA/26-27/HR/012', documentId: 'INSYRA/26-27/HR/012/001' },
      insyraPayload,
      logo('insyra-logo.png', 'PNG'),
    );
    expect(thirtyPdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(insyraPdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(thirtyPdf.length).toBeGreaterThan(1000);
    expect(insyraPdf.length).toBeGreaterThan(1000);
  });
});
