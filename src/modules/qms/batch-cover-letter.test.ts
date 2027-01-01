import { describe, expect, it } from 'vitest';
import {
  emptyBatchCoverLetterPayload,
  emptyBatchCoverLetterResults,
  parseBatchCoverLetterPayload,
  restoreBatchCoverLetterPayload,
} from './batch-cover-letter';
import { emptyBatchCoverLetterPdfData, renderBatchCoverLetterPdf } from './batch-cover-letter-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('Cover letter for batch processed parsers', () => {
  it('restores a newly started draft with the five template batch rows', () => {
    const restored = restoreBatchCoverLetterPayload(emptyBatchCoverLetterPayload('Shivam'), 'Shivam');
    expect(restored.batches).toHaveLength(5);
    expect(restored.batches[0]?.testPerformed).toContain('DNA extraction');
    expect(restored.signatureName).toBe('Shivam');
    expect(() => parseBatchCoverLetterPayload(emptyBatchCoverLetterPayload('Shivam'), true)).toThrow(
      'Ref ID is required.',
    );
  });

  it('accepts a complete cover letter with typed or selected Ref ID and pass/fail results', () => {
    const parsed = parseBatchCoverLetterPayload(
      {
        ...emptyBatchCoverLetterPayload('Shivam'),
        refId: '30M/26-27/TEST/RPT/001',
        letterDate: '2027-01-01',
        batches: emptyBatchCoverLetterPayload('Shivam').batches.map((row) => ({
          ...row,
          date: '2027-01-01',
          batchId: '30M-GB-27-001',
        })),
        results: [
          {
            sampleId: '30MOD1727',
            results: { ...emptyBatchCoverLetterResults(), A0: 'Pass', A1: 'Fail' },
          },
        ],
        signatureName: 'Shivam',
      },
      true,
    );
    expect(parsed.refId).toBe('30M/26-27/TEST/RPT/001');
    expect(parsed.results[0]?.results.A0).toBe('Pass');
    expect(parsed.batches).toHaveLength(5);
  });
});

describe('Cover letter for batch processed PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('BATCH_COVER_LETTER');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('Cover Letter for Batch Processed');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/011', 1)).toBe(
      '30M/26-27/TEST/RPT/011/CL/001',
    );
    const pdf = renderBatchCoverLetterPdf(
      template!,
      emptyBatchCoverLetterPdfData(
        { documentId: '30M/26-27/TEST/RPT/011/CL/001', fileNumber: '30M/26-27/TEST/RPT/011' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
