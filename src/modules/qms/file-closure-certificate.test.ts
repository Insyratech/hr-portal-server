import { describe, expect, it } from 'vitest';
import {
  emptyFileClosureCertificatePayload,
  fileClosureMonthLabel,
  parseFileClosureCertificatePayload,
  restoreFileClosureCertificatePayload,
} from './file-closure-certificate';
import {
  emptyFileClosureCertificatePdfData,
  renderFileClosureCertificatePdf,
} from './file-closure-certificate-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('File closure certificate parsers', () => {
  it('restores a newly started draft and requires a Ref ID to complete', () => {
    const restored = restoreFileClosureCertificatePayload(
      emptyFileClosureCertificatePayload('Shivam', 'Lab Director'),
      'Shivam',
      'Lab Director',
    );
    expect(restored.closedFileName).toBe('PGx Testing');
    expect(restored.authorizedName).toBe('Shivam');
    expect(fileClosureMonthLabel('2026-11')).toBe('November 2026');
    expect(() =>
      parseFileClosureCertificatePayload(emptyFileClosureCertificatePayload('Shivam'), true),
    ).toThrow('Ref ID is required.');
  });

  it('accepts a complete certificate with typed or selected Ref ID and sample counts', () => {
    const parsed = parseFileClosureCertificatePayload(
      {
        ...emptyFileClosureCertificatePayload('Shivam', 'Clinical Genomic Scientist'),
        refId: '30M/26-27/TEST/RPT/001',
        certificateDate: '2027-01-01',
        closedFileName: 'PGx Testing',
        closedDepartment: 'Testing and Reporting',
        closureMonth: '2026-11',
        sampleIdFrom: 'OD2026001',
        sampleIdTo: 'OD2026040',
        totalSamples: '40',
        comprehensivePanelSamples: '18',
        specialitySamples: '10',
        singleDrugSamples: '8',
        rejectedFailedSamples: '4',
        retentionPeriod: '5 years',
        maintainedBy: 'Shivam',
        authorizedName: 'Shivam',
        authorizedDesignation: 'Clinical Genomic Scientist',
        authorizedDate: '2027-01-01',
        qaName: 'Pavani',
        qaDesignation: 'QA QC Incharge',
        qaDate: '2027-01-01',
      },
      true,
    );
    expect(parsed.refId).toBe('30M/26-27/TEST/RPT/001');
    expect(parsed.closureMonth).toBe('2026-11');
    expect(parsed.totalSamples).toBe('40');
  });
});

describe('File closure certificate PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('FILE_CLOSURE_CERTIFICATE');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('File Closure Certificate');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/013', 1)).toBe(
      '30M/26-27/TEST/RPT/013/FCC/001',
    );
    const pdf = renderFileClosureCertificatePdf(
      template!,
      emptyFileClosureCertificatePdfData(
        { documentId: '30M/26-27/TEST/RPT/013/FCC/001', fileNumber: '30M/26-27/TEST/RPT/013' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
