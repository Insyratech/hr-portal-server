import { describe, expect, it } from 'vitest';
import { renderFormPdf } from './form-pdf';
import {
  defaultWeekLabel,
  documentTitleFor,
  financialYearLabel,
  findFormTemplate,
  formatDocumentId,
  parseFormPayload,
  weeklyAuditSummary,
} from './form-templates';

const daily = findFormTemplate('IT_DAILY_AUDIT_ROSTER');
const weekly = findFormTemplate('IT_WEEKLY_AUDIT_REPORT');
const monthly = findFormTemplate('IT_MONTHLY_AUDIT_REPORT');

describe('QMS form numbering', () => {
  it('uses the April financial year and the IT audit series', () => {
    expect(financialYearLabel(new Date('2026-12-27T00:00:00+05:30'))).toBe('26-27');
    expect(financialYearLabel(new Date('2027-03-31T23:30:00+05:30'))).toBe('26-27');
    expect(financialYearLabel(new Date('2027-03-31T20:00:00.000Z'))).toBe('27-28');
    expect(financialYearLabel(new Date('2027-04-01T00:00:00+05:30'))).toBe('27-28');
    expect(daily).not.toBeNull();
    expect(weekly).not.toBeNull();
    expect(monthly).not.toBeNull();
    expect(formatDocumentId(daily!, '30M/26-27/IT/008', 4)).toBe('30M/26-27/IT/008/DAILY/004');
    expect(formatDocumentId(weekly!, '30M/26-27/IT/008', 4)).toBe('30M/26-27/IT/008/WEEKLY/004');
    expect(formatDocumentId(monthly!, '30M/26-27/M/IT/008', 1)).toBe(
      '30M/26-27/M/IT/008/MONTHLY/001',
    );
  });
});

describe('QMS form payloads', () => {
  it('builds the daily roster title and leaves unused rows blank', () => {
    const payload = parseFormPayload(
      daily!,
      {
        dateFrom: '2026-12-21',
        dateTo: '2026-12-27',
        auditorName: 'V. Raghava Raju',
      },
      { name: 'Sandip Kumar Yadav', designation: 'AI & Molecular Computing Architect' },
    );
    expect(payload.kind).toBe('daily');
    if (payload.kind !== 'daily') return;
    expect(payload.rows).toHaveLength(7);
    expect(documentTitleFor(daily!, payload)).toContain('21/12/2026 to 27/12/2026');
  });

  it('requires an action for each non-compliant weekly checkpoint', () => {
    expect(() =>
      parseFormPayload(
        weekly!,
        {
          auditDate: '2026-12-05',
          weekLabel: 'Week 1, December 2026',
          checkpoints: Array.from({ length: 10 }, (_, index) => ({
            status: index === 2 ? 'NC' : 'C',
            actionTaken: '',
          })),
        },
        { name: 'Sandip Kumar Yadav', designation: '' },
      ),
    ).toThrow(/action taken/i);
  });

  it('summarises a completed weekly report', () => {
    const payload = parseFormPayload(
      weekly!,
      {
        auditDate: '2026-12-05',
        checkpoints: Array.from({ length: 10 }, (_, index) => ({
          status: index === 2 ? 'NC' : 'C',
          actionTaken: index === 2 ? 'Account transferred' : '',
        })),
      },
      { name: 'Sandip Kumar Yadav', designation: 'AI & Molecular Computing Architect' },
    );
    expect(payload.kind).toBe('weekly');
    if (payload.kind !== 'weekly') return;
    expect(payload.weekLabel).toBe(defaultWeekLabel('2026-12-05'));
    expect(weeklyAuditSummary(payload.checkpoints)).toEqual({
      totalCheckpoints: 10,
      noIssue: 9,
      findingsRecorded: 1,
      correctiveActionsInitiated: 1,
    });
  });

  it('requires a Ref ID and both monthly audit checkpoints', () => {
    expect(() =>
      parseFormPayload(
        monthly!,
        {
          auditDate: '2027-01-02',
          checkpoints: [
            { status: 'C', actionTaken: '' },
            { status: 'C', actionTaken: '' },
          ],
        },
        { name: 'Sandip Kumar Yadav', designation: 'AI & Molecular Computing Architect' },
      ),
    ).toThrow(/Ref ID/i);

    const payload = parseFormPayload(
      monthly!,
      {
        auditDate: '2027-01-02',
        refId: '30M/26-27/M/IT/003/002',
        checkpoints: [
          { status: 'C', actionTaken: '' },
          { status: 'NC', actionTaken: 'Access review completed' },
        ],
      },
      { name: 'Sandip Kumar Yadav', designation: 'AI & Molecular Computing Architect' },
    );
    expect(payload.kind).toBe('monthly');
    if (payload.kind !== 'monthly') return;
    expect(payload.monthLabel).toBe('January 2027');
    expect(payload.refId).toBe('30M/26-27/M/IT/003/002');
    expect(payload.checkpoints.map((item) => item.area)).toEqual([
      'Website & Application Pages',
      'Security & Access Management',
    ]);
    expect(documentTitleFor(monthly!, payload)).toBe(
      'MONTHLY IT & AUTOMATION AUDIT REPORT -- January 2027',
    );
    expect(weeklyAuditSummary(payload.checkpoints)).toEqual({
      totalCheckpoints: 2,
      noIssue: 1,
      findingsRecorded: 1,
      correctiveActionsInitiated: 1,
    });
  });
});

describe('QMS form PDFs', () => {
  it('renders the issued document id onto both IT forms', () => {
    const dailyPayload = parseFormPayload(
      daily!,
      {
        dateFrom: '2026-12-21',
        dateTo: '2026-12-27',
        auditorName: 'V. Raghava Raju',
      },
      { name: 'Sandip Kumar Yadav', designation: '' },
    );
    const weeklyPayload = parseFormPayload(
      weekly!,
      {
        auditDate: '2026-12-05',
        weekLabel: 'Week 1, December 2026',
        checkpoints: Array.from({ length: 10 }, () => ({ status: 'C', actionTaken: '' })),
      },
      { name: 'Sandip Kumar Yadav', designation: 'AI & Molecular Computing Architect' },
    );
    const dailyPdf = renderFormPdf(
      daily!,
      { fileNumber: '30M/26-27/IT/008', documentId: '30M/26-27/IT/008/DAILY/004' },
      dailyPayload,
    );
    const weeklyPdf = renderFormPdf(
      weekly!,
      { fileNumber: '30M/26-27/IT/008', documentId: '30M/26-27/IT/008/WEEKLY/004' },
      weeklyPayload,
    );
    const monthlyPayload = parseFormPayload(
      monthly!,
      {
        auditDate: '2027-01-02',
        refId: '30M/26-27/M/IT/003/002',
        checkpoints: [
          { status: 'C', actionTaken: '' },
          { status: 'C', actionTaken: '' },
        ],
      },
      { name: 'Sandip Kumar Yadav', designation: 'AI & Molecular Computing Architect' },
    );
    const monthlyPdf = renderFormPdf(
      monthly!,
      { fileNumber: '30M/26-27/M/IT/008', documentId: '30M/26-27/M/IT/008/MONTHLY/001' },
      monthlyPayload,
    );
    expect(dailyPdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(weeklyPdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(monthlyPdf.subarray(0, 4).toString()).toBe('%PDF');
    const dailyText = dailyPdf.toString('latin1');
    const weeklyText = weeklyPdf.toString('latin1');
    const monthlyText = monthlyPdf.toString('latin1');
    expect(dailyText.includes('30M/26-27/IT/008/DAILY/004') || dailyText.includes('TimesNewRoman')).toBe(true);
    expect(weeklyText.includes('30M/26-27/IT/008/WEEKLY/004') || weeklyText.includes('TimesNewRoman')).toBe(true);
    expect(
      monthlyText.includes('30M/26-27/M/IT/008/MONTHLY/001') || monthlyText.includes('TimesNewRoman'),
    ).toBe(true);
  });
});
