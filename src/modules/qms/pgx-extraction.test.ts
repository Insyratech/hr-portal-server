import { describe, expect, it } from 'vitest';
import {
  emptyPgxExtractionPayload,
  parsePgxExtractionPayload,
  restorePgxExtractionPayload,
} from './pgx-extraction';
import { emptyPgxExtractionPdfData, renderPgxExtractionPdf } from './pgx-extraction-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('PGx extraction parsers', () => {
  it('restores a newly started draft with the paper materials and 10 sample rows', () => {
    const restored = restorePgxExtractionPayload(
      emptyPgxExtractionPayload('Shivam', 'Testing head', 'EMP-01'),
      'Shivam',
      'Testing head',
      'EMP-01',
    );
    expect(restored.samples).toHaveLength(10);
    expect(restored.reagents[0]?.catalogNumber).toBe('RB220');
    expect(restored.plastics[0]?.catalogNumber).toBe('521000');
    expect(restored.plates).toHaveLength(2);
    expect(restored.plates[0]).toHaveLength(8);
    expect(restored.plates[0]?.[0]).toHaveLength(6);
    expect(restored.testName).toBe('PGx-A0');
    expect(() => parsePgxExtractionPayload(emptyPgxExtractionPayload('Shivam'), true)).toThrow(
      'Ref ID is required.',
    );
  });

  it('accepts a complete form with typed or selected Ref ID', () => {
    const started = emptyPgxExtractionPayload('Shivam', 'Testing head', 'EMP-01');
    const parsed = parsePgxExtractionPayload(
      {
        ...started,
        refId: '30M/26-27/TEST/RPT/001',
        testNo: 'PGX-001',
        formDate: '2027-01-01',
        qcBatch: '30M/PGxT/26/001',
        reagents: started.reagents,
        plastics: started.plastics.map((item) => ({ ...item, quantity: '2' })),
        samples: [
          {
            sampleId: 'S1',
            labId: 'LAB-000001',
            sampleType: 'Saliva',
            label: 'PGxT/BB',
            wellNo: 'A1',
          },
        ],
        gelStatus: 'fresh',
        bufferStatus: 'OK',
        samplesPassed: '1',
        result: 'Band present',
        performedBy: 'Shivam',
        verifiedBy: 'Testing head',
      },
      true,
    );
    expect(parsed.refId).toBe('30M/26-27/TEST/RPT/001');
    expect(parsed.samples).toHaveLength(1);
    expect(parsed.samples[0]?.labId).toBe('LAB-000001');
    expect(parsed.reagents.find((item) => item.catalogNumber === '36601')?.volume).toBe('');
  });

  it('still requires the extraction reagent volumes on complete', () => {
    const started = emptyPgxExtractionPayload('Shivam', 'Testing head', 'EMP-01');
    expect(() =>
      parsePgxExtractionPayload(
        {
          ...started,
          refId: '30M/26-27/TEST/RPT/001',
          testNo: 'PGX-001',
          formDate: '2027-01-01',
          qcBatch: '30M/PGxT/26/001',
          reagents: started.reagents.map((item, index) =>
            index === 0 ? { ...item, volume: '' } : item,
          ),
          plastics: started.plastics.map((item) => ({ ...item, quantity: '2' })),
          samples: [
            {
              sampleId: 'S1',
              labId: 'LAB-000001',
              sampleType: 'Saliva',
              label: 'PGxT/BB',
              wellNo: 'A1',
            },
          ],
          gelStatus: 'fresh',
          bufferStatus: 'OK',
          samplesPassed: '1',
          result: 'Band present',
          performedBy: 'Shivam',
          verifiedBy: 'Testing head',
        },
        true,
      ),
    ).toThrow('Reagent row 1 volume is required.');
  });
});

describe('PGx extraction PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('PGX_AUTOMATED_EXTRACTION');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('PGx Automated Extraction Form');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/015', 1)).toBe(
      '30M/26-27/TEST/RPT/015/EXT/001',
    );
    const pdf = renderPgxExtractionPdf(
      template!,
      emptyPgxExtractionPdfData(
        { documentId: '30M/26-27/TEST/RPT/015/EXT/001', fileNumber: '30M/26-27/TEST/RPT/015' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
