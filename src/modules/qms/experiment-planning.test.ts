import { describe, expect, it } from 'vitest';
import {
  emptyExperimentPlanningPayload,
  parseExperimentPlanningPayload,
  restoreExperimentPlanningPayload,
} from './experiment-planning';
import { emptyExperimentPlanningPdfData, renderExperimentPlanningPdf } from './experiment-planning-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

const person = { name: 'Raghava', designation: 'Scientist', employeeId: '30M-014' };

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

const plastic = {
  stockId: '33333333-3333-4333-8333-333333333333',
  name: 'PCR tubes',
  brandName: 'Tarsons',
  catalogNumber: '500010',
  stockCode: 'PLS-001',
  manufacturer: 'Tarsons',
  sizeLabel: '0.2 ml',
};

describe('Experiment Planning Sheet parsers', () => {
  it('restores a newly started draft with the starter identity', () => {
    const restored = restoreExperimentPlanningPayload(emptyExperimentPlanningPayload(person), person);
    expect(restored.name).toBe('Raghava');
    expect(restored.employeeId).toBe('30M-014');
    expect(parseExperimentPlanningPayload(emptyExperimentPlanningPayload(person), false).project).toBe('');
    expect(() => parseExperimentPlanningPayload(emptyExperimentPlanningPayload(person), true)).toThrow(
      'Project is required.',
    );
  });

  it('accepts a complete protocol sheet with inventory selections', () => {
    const parsed = parseExperimentPlanningPayload(
      {
        ...emptyExperimentPlanningPayload(person),
        project: 'PGx panel',
        expNo: 'EXP-12',
        date: '2027-01-01',
        objective: 'Plan the PCR setup.',
        reagents: [lot],
        instruments: [instrument],
        plastics: [plastic],
        samples: [
          {
            variation: 'Wild type',
            samplePrimerId: '30MOD1727',
            sampleType: 'DNA',
            date: '2027-01-01',
            remarks: '',
          },
        ],
        protocol: 'Follow the approved assay SOP.',
        result: 'Bands as expected.',
        evidence: 'Gel image attached.',
        observation: 'No deviation.',
        performedBy: 'Raghava',
        verifiedBy: 'Shivam',
      },
      true,
    );
    expect(parsed.reagents[0]?.labId).toBe('LAB-000101');
    expect(parsed.samples).toHaveLength(1);
    expect(parsed.protocol).toContain('SOP');
  });
});

describe('Experiment Planning Sheet PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('EXPERIMENT_PLANNING_SHEET');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('Experiment Planning Sheet');
    expect(formatDocumentId(template!, '30M/26-27/RD/005', 1)).toBe('30M/26-27/RD/005/EPS/001');
    const pdf = renderExperimentPlanningPdf(
      template!,
      emptyExperimentPlanningPdfData(
        { documentId: '30M/26-27/RD/005/EPS/001', fileNumber: '30M/26-27/RD/005' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
