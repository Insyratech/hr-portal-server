import { describe, expect, it } from 'vitest';
import {
  emptyBatchIdGenerationPayload,
  parseBatchIdGenerationPayload,
  restoreBatchIdGenerationPayload,
} from './batch-id-generation';
import { emptyBatchIdGenerationPdfData, renderBatchIdGenerationPdf } from './batch-id-generation-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('Batch ID generation parsers', () => {
  it('restores a newly started draft with four sample rows', () => {
    const restored = restoreBatchIdGenerationPayload(
      emptyBatchIdGenerationPayload('Shivam', 'Lab Director'),
      'Shivam',
      'Lab Director',
    );
    expect(restored.samples).toHaveLength(4);
    expect(restored.signatureName).toBe('Shivam');
    expect(restored.signatureDesignation).toBe('Lab Director');
    expect(() => parseBatchIdGenerationPayload(emptyBatchIdGenerationPayload('Shivam'), true)).toThrow(
      'Ref ID is required.',
    );
  });

  it('accepts a complete letter with typed or selected Ref ID and sample rows', () => {
    const parsed = parseBatchIdGenerationPayload(
      {
        ...emptyBatchIdGenerationPayload('Shivam', 'Clinical Genomic Scientist'),
        refId: '30M/26-27/TEST/RPT/001',
        letterDate: '2027-01-01',
        batchId: '30M-GB-27-001',
        samples: [
          {
            date: '2027-01-01',
            sampleId: 'OD2027001',
            labId: '30MOD1727',
            pgxTest: 'PGx Cardio',
            receivedOn: '2026-12-30',
            isolatedOn: '2026-12-31',
            remarks: 'Passed',
            testResult: 'A1 – A9',
          },
        ],
        signatureName: 'Shivam',
        signatureDesignation: 'Clinical Genomic Scientist',
      },
      true,
    );
    expect(parsed.refId).toBe('30M/26-27/TEST/RPT/001');
    expect(parsed.batchId).toBe('30M-GB-27-001');
    expect(parsed.samples).toHaveLength(1);
    expect(parsed.samples[0]?.pgxTest).toBe('PGx Cardio');
  });
});

describe('Batch ID generation PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('BATCH_ID_GENERATION');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('Batch ID Generation');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/012', 1)).toBe(
      '30M/26-27/TEST/RPT/012/BIG/001',
    );
    const pdf = renderBatchIdGenerationPdf(
      template!,
      emptyBatchIdGenerationPdfData(
        { documentId: '30M/26-27/TEST/RPT/012/BIG/001', fileNumber: '30M/26-27/TEST/RPT/012' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
