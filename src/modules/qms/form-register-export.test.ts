import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { QmsPortalDepartment } from './access';
import { buildRegisterWorkbook } from './form-register-export';
import type { QmsFormIssue } from './form-service';

const managementHr: QmsPortalDepartment = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'HR',
  name: 'Human Resources (HR)',
  gcsFolderPrefix: 'hr',
  parentCode: 'M',
  parentName: 'Management',
};
const managementIt: QmsPortalDepartment = {
  id: '22222222-2222-4222-8222-222222222222',
  code: 'IT_LIS',
  name: 'IT and Laboratory Information System (IT/LIS)',
  gcsFolderPrefix: 'it',
  parentCode: 'M',
  parentName: 'Management',
};
const managementFacilities: QmsPortalDepartment = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'FACILITIES',
  name: 'Facilities and Laboratory Safety',
  gcsFolderPrefix: 'facilities',
  parentCode: 'M',
  parentName: 'Management',
};
const rnd: QmsPortalDepartment = {
  id: '44444444-4444-4444-8444-444444444444',
  code: 'RD',
  name: 'Research and Development',
  gcsFolderPrefix: 'rd',
  parentCode: null,
  parentName: null,
};

function issue(
  id: string,
  departmentId: string,
  documentId: string,
  downloadedAt: string,
): QmsFormIssue {
  return {
    id,
    templateCode: 'FACILITY_DAILY_AUDIT_ROSTER',
    departmentId,
    fileNumber: '30M/26-27/M/LAB/015',
    documentId,
    documentTitle: documentId,
    departmentLabel: 'Facilities and Laboratory Safety',
    documentType: 'REPORT',
    version: '01',
    controlStatus: 'Issued',
    responsibleName: 'Sandip Kumar Yadav',
    downloadedByName: 'Sandip Kumar Yadav',
    downloadedAt,
  };
}

function sheetNames(buffer: Buffer): string[] {
  return XLSX.read(buffer, { type: 'buffer' }).SheetNames;
}

function sheetRows(buffer: Buffer, name: string): Array<Record<string, string>> {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  return XLSX.utils.sheet_to_json(workbook.Sheets[name]!) as Array<Record<string, string>>;
}

const departments = [managementHr, managementIt, managementFacilities, rnd];
const issues = [
  issue('1', managementFacilities.id, 'LAB-OLD', '2026-12-28T05:44:00.000Z'),
  issue('2', managementIt.id, 'IT-NEW', '2026-12-30T09:06:41.000Z'),
  issue('3', rnd.id, 'RD-ONLY', '2026-12-29T04:00:00.000Z'),
  issue('4', managementFacilities.id, 'LAB-NEW', '2026-12-30T10:19:08.000Z'),
  issue('5', managementHr.id, 'HR-ONLY', '2026-12-30T10:12:52.000Z'),
];

describe('QMS master register export', () => {
  it('exports the whole register on department sheets, latest download first', () => {
    const workbook = buildRegisterWorkbook(issues, departments, {});
    expect(sheetNames(workbook)).toEqual(['Management', 'Research and Development']);
    const management = sheetRows(workbook, 'Management');
    expect(management.map((row) => row['Document ID'])).toEqual([
      'LAB-NEW',
      'LAB-OLD',
      'HR-ONLY',
      'IT-NEW',
    ]);
    expect(management[0]?.['Downloaded At']).toContain('IST');
    expect(management[0]?.Unit).toBe('Facilities and Laboratory Safety');
  });

  it('exports one department as unit sheets when a unit or department is selected', () => {
    const workbook = buildRegisterWorkbook(issues, departments, {
      departmentId: managementFacilities.id,
    });
    expect(sheetNames(workbook)).toEqual(['FACILITIES', 'Human Resources (HR)', 'IT_LIS']);
    expect(sheetRows(workbook, 'FACILITIES').map((row) => row['Document ID'])).toEqual([
      'LAB-NEW',
      'LAB-OLD',
    ]);
  });
});
