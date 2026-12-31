import { describe, expect, it } from 'vitest';
import {
  emptyPhase1,
  emptyPhase2,
  emptyPhase3,
  parseAssayQcPhase1,
  parseAssayQcPhase2,
  parseAssayQcPhase3,
  restoreAssayQcPhase1,
} from './assay-qc';
import { emptyAssayQcPdfData, renderAssayQcPdf } from './assay-qc-pdf';
import { findFormTemplate } from './form-templates';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const lot = {
  lotId: '11111111-1111-4111-8111-111111111111',
  name: 'Master mix',
  brandName: 'Qiagen',
  catalogNumber: 'R8220',
  labId: 'LAB-000101',
  manufacturerLot: 'R8220',
  batchNo: 'A1/001',
  expiryDate: '2027-01-31',
};

const instrument = {
  instrumentId: '22222222-2222-4222-8222-222222222222',
  description: 'Thermocycler',
  make: 'Rocgene',
  idNo: '30MG/PCR/WB5/EQP/13/RGPCR',
  calibrationDue: '',
};

describe('Assay Specific QC parsers', () => {
  it('restores a newly started draft before targets are entered', () => {
    const restored = restoreAssayQcPhase1(emptyPhase1('Amogh'), 'Amogh');
    expect(restored.technician).toBe('Amogh');
    expect(restored.targetCount).toBe(0);
    expect(parseAssayQcPhase1(emptyPhase1('Amogh'), false).targetCount).toBe(0);
    expect(() => parseAssayQcPhase1({ ...emptyPhase1('Amogh'), assay: '1' }, true)).toThrow(
      'No. of Targets must be a whole number from 1 to 20.',
    );
  });

  it('accepts a complete phase 1 worksheet', () => {
    const parsed = parseAssayQcPhase1(
      {
        ...emptyPhase1('Amogh'),
        assay: '1',
        targetCount: 8,
        applicableSop: 'SOP/PGx/QC/001',
        qcDate: '2026-12-07',
        qcTime: '10:30',
        reviewer: 'Shivam',
        patientLabId: '30MOD1727',
        originalTestDate: '2026-12-02',
        genotypingBatch: '30MGB26195',
        originalResults: 'Attached',
        sampleType: 'Retained DNA',
        storageCondition: '4 °C',
        eligibilityVerified: 'Yes',
        instruments: [instrument],
        masterMix: lot,
        primers: { ...lot, name: 'Primers', labId: 'LAB-000102' },
        checklist: {
          sopAvailable: { answer: 'Yes', remarks: '' },
          sampleIdentity: { answer: 'Yes', remarks: '' },
          reagentsExpiry: { answer: 'Yes', remarks: '' },
          instrumentCalibration: { answer: 'Yes', remarks: '' },
          controlsIncluded: { answer: 'Yes', remarks: '' },
          testingPerSop: { answer: 'Yes', remarks: '' },
          rawDataSaved: { answer: 'Yes', remarks: '' },
        },
        runControls: {
          positive: { expected: 'NA', observed: 'NA', acceptable: 'N/A' },
          negative: { expected: 'No Bands', observed: 'No Bands', acceptable: 'Yes' },
          assaySpecific: { expected: '8 Targets', observed: '8 Targets', acceptable: 'Yes' },
          other: { expected: '', observed: '', acceptable: 'N/A' },
        },
      },
      true,
    );
    expect(parsed.assay).toBe('1');
    expect(parsed.targetCount).toBe(8);
    expect(parsed.instruments[0]?.idNo).toBe(instrument.idNo);
  });

  it('requires a result row for every target in phase 2', () => {
    expect(() => parseAssayQcPhase2(emptyPhase2(2), 3, true)).toThrow(
      'Enter QC results for all 3 targets.',
    );
    const parsed = parseAssayQcPhase2(
      {
        rows: [
          {
            target: '1',
            originalResult: 'Hetero',
            qcResult: 'Hetero',
            concordant: 'Yes',
            rawDataReference: 'Attached',
          },
        ],
        deviation: '',
      },
      1,
      true,
    );
    expect(parsed.rows).toHaveLength(1);
  });

  it('requires sample, lot, plasticware, and instrument details in phase 3', () => {
    expect(() => parseAssayQcPhase3(emptyPhase3(), true)).toThrow('Enter at least one sample detail.');
    const parsed = parseAssayQcPhase3(
      {
        ...emptyPhase3(),
        samples: [{ sampleNo: '1', sample: '30MOD1727', sampleType: 'DNA', date: '2026-12-07', remarks: '' }],
        protocolDuration: '2 hr',
        startTime: '09:00',
        endTime: '11:00',
        protocolNotes: 'Standard reaction conditions as per assay SOP.',
        materials: [lot],
        plastics: [
          {
            stockId: '33333333-3333-4333-8333-333333333333',
            name: 'PCR tubes',
            brandName: 'Tarsons',
            catalogNumber: '500010',
            stockCode: 'PLS-001',
            manufacturer: 'Tarsons',
            sizeLabel: '0.2 ml',
          },
        ],
        instruments: [instrument],
      },
      true,
    );
    expect(parsed.materials[0]?.labId).toBe('LAB-000101');
    expect(parsed.plastics[0]?.stockCode).toBe('PLS-001');
  });
});

describe('Assay Specific QC PDF', () => {
  it('adds the signature table after labelled images', () => {
    const template = findFormTemplate('ASSAY_SPECIFIC_QC');
    expect(template).toBeTruthy();
    const blank = emptyAssayQcPdfData(
      { documentId: '30M/26-27/TEST/RPT/010/AQC/001', fileNumber: '30M/26-27/TEST/RPT/010' },
      '01',
    );
    const withoutImages = renderAssayQcPdf(template!, blank);
    const withImages = renderAssayQcPdf(template!, {
      ...blank,
      images: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          fileName: 'gel.png',
          contentType: 'image/png',
          sizeBytes: ONE_PIXEL_PNG.length,
          sortOrder: 1,
          bytes: ONE_PIXEL_PNG,
        },
      ],
    });
    expect(withoutImages.subarray(0, 4).toString()).toBe('%PDF');
    expect(withImages.subarray(0, 4).toString()).toBe('%PDF');
    expect(withImages.byteLength).toBeGreaterThan(withoutImages.byteLength);
    const withoutPages = withoutImages.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0;
    const withPages = withImages.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0;
    expect(withPages).toBe(withoutPages + 2);
  });
});
