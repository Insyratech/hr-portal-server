import { describe, expect, it } from 'vitest';
import {
  FACILITY_DAILY_CODE,
  FACILITY_DAILY_COLUMNS,
  FACILITY_WEEKLY_CODE,
  parseFacilityRoster,
} from './facility-rosters';
import { renderFormPdf } from './form-pdf';
import { documentTitleFor, findFormTemplate, parseFormPayload } from './form-templates';

const template = findFormTemplate(FACILITY_DAILY_CODE);

describe('Lab daily audit roster', () => {
  it('uses the lab checklist columns and a remarks column', () => {
    expect(FACILITY_DAILY_COLUMNS.map((column) => column.key)).toEqual([
      'cleanliness',
      'glassware',
      'equipment',
      'reagents',
      'temperature',
      'logBook',
      'safety',
      'remarks',
      'checkedBy',
      'verifiedBy',
    ]);
    expect(FACILITY_DAILY_COLUMNS.find((column) => column.key === 'cleanliness')?.label).toBe(
      'Lab cleanliness / housekeeping',
    );
  });

  it('accepts remarks and renders the daily roster PDF', () => {
    expect(template).not.toBeNull();
    const payload = parseFormPayload(
      template!,
      {
        dateFrom: '2026-12-28',
        auditorName: 'V. Raghavaraju',
        rows: [
          {
            auditDate: '2026-12-28',
            values: {
              cleanliness: 'C',
              glassware: 'C',
              equipment: 'NC',
              reagents: 'C',
              temperature: 'C',
              logBook: 'U',
              safety: 'C',
              remarks: 'Equipment label pending',
              checkedBy: 'Lab',
              verifiedBy: 'QA',
            },
          },
        ],
      },
      { name: 'Sandip Kumar Yadav', designation: '' },
    );
    expect(payload.kind).toBe('facility-roster');
    if (payload.kind !== 'facility-roster') return;
    expect(payload.rows[0]?.values.remarks).toBe('Equipment label pending');
    expect(payload.rows[0]?.values.waste).toBeUndefined();

    const pdf = renderFormPdf(
      template!,
      {
        fileNumber: '30M/26-27/M/LAB/015',
        documentId: '30M/26-27/M/LAB/015/DAILY/002',
        manualReference: '30M/PLAN/LAB/001',
      },
      payload,
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('rejects remarks longer than 120 characters', () => {
    expect(() =>
      parseFacilityRoster(FACILITY_DAILY_CODE, {
        dateFrom: '2026-12-28',
        auditorName: 'V. Raghavaraju',
        rows: [
          {
            auditDate: '2026-12-28',
            values: { remarks: 'x'.repeat(121) },
          },
        ],
      }),
    ).toThrow('Remarks must be 120 characters or fewer.');
  });
});

describe('QC weekly audit report', () => {
  it('publishes the facilities weekly audit under the report name', () => {
    const weekly = findFormTemplate(FACILITY_WEEKLY_CODE);
    expect(weekly).not.toBeNull();
    expect(weekly?.name).toBe('QC – Weekly audit report');
    expect(weekly?.documentType).toBe('REPORT');

    const payload = parseFormPayload(
      weekly!,
      {
        month: '2027-01',
        auditorName: 'V. Raghavaraju',
      },
      { name: 'Sandip Kumar Yadav', designation: '' },
    );
    expect(payload.kind).toBe('facility-roster');
    if (payload.kind !== 'facility-roster') return;
    expect(documentTitleFor(weekly!, payload)).toBe('QC – Weekly audit report -- January 2027');

    const pdf = renderFormPdf(
      weekly!,
      {
        fileNumber: '30M/26-27/M/LAB/016',
        documentId: '30M/26-27/M/LAB/016/WEEKLY/001',
        manualReference: '30M/PLAN/LAB/001',
      },
      payload,
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
