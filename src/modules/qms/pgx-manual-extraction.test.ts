import { describe, expect, it } from 'vitest';
import {
  emptyPgxManualExtractionPayload,
  parsePgxManualExtractionPayload,
  restorePgxManualExtractionPayload,
  resultsForSamples,
} from './pgx-manual-extraction';
import {
  emptyPgxManualExtractionPdfData,
  renderPgxManualExtractionPdf,
} from './pgx-manual-extraction-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('PGx manual extraction parsers', () => {
  it('restores a newly started draft with blank reagent volumes and 10 sample rows', () => {
    const restored = restorePgxManualExtractionPayload(
      emptyPgxManualExtractionPayload('Shivam', 'Testing head', 'EMP-01'),
      'Shivam',
      'Testing head',
      'EMP-01',
    );
    expect(restored.samples).toHaveLength(10);
    expect(restored.reagents[0]?.volume).toBe('');
    expect(restored.instruments.some((item) => item.description === 'Automated DNA Extractor')).toBe(
      false,
    );
    expect(restored.instruments.find((item) => item.description === 'UV Transilluminator')?.idNo).toBe(
      '30MG/GER/WB21/EQP/86/UV-T',
    );
    expect(restored.results).toHaveLength(0);
    expect(() => parsePgxManualExtractionPayload(emptyPgxManualExtractionPayload('Shivam'), true)).toThrow(
      'Ref ID is required.',
    );
  });

  it('creates one result row for each filled sample Lab ID', () => {
    const results = resultsForSamples(
      [
        { sampleId: 'S1', labId: 'LAB-000001', sampleType: 'Saliva', label: 'PGxT/BB' },
        { sampleId: '', labId: '', sampleType: '', label: '' },
      ],
      [{ labId: 'LAB-000001', concentration: '12.4', a260280: '1.85', a260230: '2.10' }],
    );
    expect(results).toEqual([
      { labId: 'LAB-000001', concentration: '12.4', a260280: '1.85', a260230: '2.10' },
    ]);
  });

  it('accepts a complete form with typed or selected Ref ID', () => {
    const started = emptyPgxManualExtractionPayload('Shivam', 'Testing head', 'EMP-01');
    const parsed = parsePgxManualExtractionPayload(
      {
        ...started,
        refId: '30M/26-27/TEST/RPT/001',
        testNo: 'PGX-001',
        formDate: '2027-01-01',
        qcBatch: '30M/PGxT/26/001',
        reagents: started.reagents.map((item) => ({ ...item, volume: '100 µl' })),
        plastics: started.plastics.map((item) => ({ ...item, quantity: '2' })),
        samples: [
          {
            sampleId: 'S1',
            labId: 'LAB-000001',
            sampleType: 'Saliva',
            label: 'PGxT/BB',
          },
        ],
        results: [
          { labId: 'LAB-000001', concentration: '12.4', a260280: '1.85', a260230: '2.10' },
        ],
        performedBy: 'Shivam',
        verifiedBy: 'Testing head',
      },
      true,
    );
    expect(parsed.refId).toBe('30M/26-27/TEST/RPT/001');
    expect(parsed.samples).toHaveLength(1);
    expect(parsed.results[0]?.labId).toBe('LAB-000001');
    expect(parsed.results[0]?.concentration).toBe('12.4');
  });
});

describe('PGx manual extraction PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('PGX_MANUAL_EXTRACTION');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('PGx Manual Extraction Form');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/016', 1)).toBe(
      '30M/26-27/TEST/RPT/016/MEXT/001',
    );
    const pdf = renderPgxManualExtractionPdf(
      template!,
      emptyPgxManualExtractionPdfData(
        { documentId: '30M/26-27/TEST/RPT/016/MEXT/001', fileNumber: '30M/26-27/TEST/RPT/016' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
