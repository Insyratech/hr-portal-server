import { describe, expect, it } from 'vitest';
import {
  emptyDailySampleProcessingPayload,
  parseDailySampleProcessingPayload,
  processedOnLabel,
  restoreDailySampleProcessingPayload,
} from './daily-sample-processing';
import {
  emptyDailySampleProcessingPdfData,
  renderDailySampleProcessingPdf,
} from './daily-sample-processing-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

function completePayload() {
  const started = emptyDailySampleProcessingPayload('Shivam Shekhar', 'Clinical Genome Scientist');
  return {
    ...started,
    refId: '30M/26-27/TEST/SMP/008',
    reportDate: '2026-12-31',
    processedOn: '2026-12-31',
    batchRows: [
      {
        dnaExtractionBatch: '30M-B-26-117',
        genotypingBatch: '30M-GB-26-253',
        sampleId: '30MOD1820',
        testRequested: 'Cardiology panel',
        assay: 'A1 - A6',
      },
      {
        dnaExtractionBatch: '30M-B-26-117',
        genotypingBatch: '30M-GB-26-253',
        sampleId: '30MOD1821',
        testRequested: 'Cardiology panel',
        assay: 'A1 - A6',
      },
    ],
    summaryRows: started.summaryRows.map((row) => ({
      ...row,
      count:
        row.key === 'processedDnaExtraction' ||
        row.key === 'passedExtractionQc' ||
        row.key === 'processedA1A6'
          ? '2'
          : row.key === 'samplesRepeated'
            ? '1'
            : '0',
    })),
    sampleRows: [
      { sampleId: '30MOD1820', assayProcessed: 'A1 - A6', status: 'Pass' as const },
      { sampleId: '30MOD1821', assayProcessed: 'A1 - A6', status: 'Pass' as const },
    ],
    assayRows: started.assayRows.map((row) => ({
      ...row,
      processed: row.assay === 'A6' ? '3' : row.assay <= 'A6' ? '2' : '0',
      successful: row.assay <= 'A6' ? '2' : '0',
      failed: row.assay === 'A6' ? '1' : '0',
      repeated: '0',
    })),
    failureRows: [
      {
        sampleId: '30MOD1818',
        assay: 'A6',
        reason: 'No Amplification was observed',
        actionTaken: 'Sample will be repeated with next batch after purification',
      },
    ],
    preparedName: 'Shivam Shekhar',
    preparedDesignation: 'Clinical Genome Scientist',
  };
}

describe('Daily sample processing parsers', () => {
  it('keeps a started draft with the paper sections and blank Ref ID', () => {
    const restored = restoreDailySampleProcessingPayload(
      emptyDailySampleProcessingPayload('Shivam Shekhar', 'Clinical Genome Scientist'),
      'Shivam Shekhar',
      'Clinical Genome Scientist',
    );
    expect(restored.batchRows).toHaveLength(2);
    expect(restored.summaryRows).toHaveLength(12);
    expect(restored.assayRows.map((row) => row.assay)).toEqual([
      'A1',
      'A2',
      'A3',
      'A4',
      'A5',
      'A6',
      'A7',
      'A8',
      'A9',
    ]);
    expect(() => parseDailySampleProcessingPayload(restored, true)).toThrow(
      'Add at least one batch-wise sample row.',
    );
    expect(() =>
      parseDailySampleProcessingPayload({ ...completePayload(), refId: '' }, true),
    ).toThrow('Ref ID is required.');
  });

  it('accepts a complete report with a typed or selected Ref ID', () => {
    const parsed = parseDailySampleProcessingPayload(completePayload(), true);
    expect(parsed.refId).toBe('30M/26-27/TEST/SMP/008');
    expect(parsed.batchRows).toHaveLength(2);
    expect(parsed.failureRows[0]?.sampleId).toBe('30MOD1818');
    expect(processedOnLabel(parsed.processedOn)).toBe('31/12/2026 (Thursday)');
  });
});

describe('Daily sample processing PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('DAILY_SAMPLE_PROCESSING_REPORT');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('Daily Sample Processing Report');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/018', 1)).toBe(
      '30M/26-27/TEST/RPT/018/DSP/001',
    );
    const pdf = renderDailySampleProcessingPdf(
      template!,
      emptyDailySampleProcessingPdfData(
        {
          documentId: '30M/26-27/TEST/RPT/018/DSP/001',
          fileNumber: '30M/26-27/TEST/RPT/018',
        },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
