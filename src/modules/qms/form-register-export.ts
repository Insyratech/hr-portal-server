import * as XLSX from 'xlsx';
import { formatIstDateTime } from '../../shared/ist-format';
import type { QmsPortalDepartment } from './access';
import type { QmsFormIssue } from './form-service';

const DEPARTMENT_ORDER = ['M', 'QAQC', 'RD', 'PROD', 'TEST'];
const UNIT_PARENTS = new Set(['M', 'QAQC', 'TEST']);

export type RegisterExportScope = {
  parentCode?: string;
  departmentId?: string;
};

type RegisterRow = {
  issue: QmsFormIssue;
  departmentName: string;
  unitName: string;
  parentCode: string;
  unitCode: string;
  unitKey: string;
};

function parentCodeOf(department: QmsPortalDepartment | undefined, fallback: string): string {
  return department?.parentCode || department?.code || fallback;
}

function departmentNameOf(department: QmsPortalDepartment | undefined, fallback: string): string {
  return department?.parentName || department?.name || fallback;
}

function unitNameOf(department: QmsPortalDepartment | undefined): string {
  if (department?.parentCode && UNIT_PARENTS.has(department.parentCode)) return department.name;
  return '';
}

function departmentRank(parentCode: string): number {
  const index = DEPARTMENT_ORDER.indexOf(parentCode);
  return index < 0 ? DEPARTMENT_ORDER.length : index;
}

function downloadedTime(value: string): number {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function sheetName(name: string, used: Set<string>): string {
  const cleaned = name.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim() || 'Register';
  const base = cleaned.slice(0, 31);
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    const ending = ` ${suffix}`;
    candidate = `${base.slice(0, Math.max(1, 31 - ending.length))}${ending}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function registerRows(
  issues: QmsFormIssue[],
  departments: Map<string, QmsPortalDepartment>,
): RegisterRow[] {
  return issues.map((issue) => {
    const department = departments.get(issue.departmentId);
    return {
      issue,
      departmentName: departmentNameOf(department, issue.departmentLabel),
      unitName: unitNameOf(department),
      parentCode: parentCodeOf(department, issue.departmentLabel),
      unitCode: department?.code || issue.departmentLabel,
      unitKey: department?.id ?? issue.departmentId,
    };
  });
}

function sortRows(rows: RegisterRow[], groupByUnit: boolean): RegisterRow[] {
  return [...rows].sort((left, right) => {
    if (groupByUnit) {
      const unit = left.unitName.localeCompare(right.unitName);
      if (unit !== 0) return unit;
    }
    return downloadedTime(right.issue.downloadedAt) - downloadedTime(left.issue.downloadedAt);
  });
}

function sheetRows(rows: RegisterRow[]) {
  return rows.map((row) => ({
    'File ID': row.issue.fileNumber,
    'Document ID': row.issue.documentId,
    'Document Title': row.issue.documentTitle,
    Department: row.departmentName,
    Unit: row.unitName,
    'Document Type': row.issue.documentType,
    Version: row.issue.version,
    'Control Status': row.issue.controlStatus,
    Responsible: row.issue.responsibleName,
    'Downloaded By': row.issue.downloadedByName,
    'Downloaded At': formatIstDateTime(row.issue.downloadedAt),
  }));
}

function addSheet(
  workbook: XLSX.WorkBook,
  used: Set<string>,
  name: string,
  rows: RegisterRow[],
) {
  const sheet = XLSX.utils.json_to_sheet(sheetRows(rows), {
    header: [
      'File ID',
      'Document ID',
      'Document Title',
      'Department',
      'Unit',
      'Document Type',
      'Version',
      'Control Status',
      'Responsible',
      'Downloaded By',
      'Downloaded At',
    ],
  });
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName(name, used));
}

export function buildRegisterWorkbook(
  issues: QmsFormIssue[],
  departments: QmsPortalDepartment[],
  scope: RegisterExportScope,
): Buffer {
  const departmentMap = new Map(departments.map((department) => [department.id, department]));
  let scoped = registerRows(issues, departmentMap);
  let parentCode = scope.parentCode?.trim() || '';

  if (scope.departmentId) {
    const selected = departmentMap.get(scope.departmentId);
    if (selected) parentCode = parentCodeOf(selected, selected.code);
  }

  if (parentCode) {
    scoped = scoped.filter((row) => row.parentCode === parentCode);
  }

  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();

  if (scoped.length === 0) {
    addSheet(workbook, used, parentCode ? 'Department register' : 'Master register', []);
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  if (parentCode) {
    const units = new Map<string, RegisterRow[]>();
    for (const row of scoped) {
      const key = row.unitName || row.departmentName;
      const group = units.get(key);
      if (group) group.push(row);
      else units.set(key, [row]);
    }
    const unitNames = [...units.keys()].sort((left, right) => left.localeCompare(right));
    for (const unit of unitNames) {
      const rows = units.get(unit) ?? [];
      const label = unit.length <= 31 ? unit : rows[0]?.unitCode || unit;
      addSheet(workbook, used, label, sortRows(rows, false));
    }
  } else {
    const groups = new Map<string, RegisterRow[]>();
    for (const row of scoped) {
      const group = groups.get(row.parentCode);
      if (group) group.push(row);
      else groups.set(row.parentCode, [row]);
    }
    const parentCodes = [...groups.keys()].sort(
      (left, right) => departmentRank(left) - departmentRank(right) || left.localeCompare(right),
    );
    for (const code of parentCodes) {
      const rows = groups.get(code) ?? [];
      addSheet(workbook, used, rows[0]?.departmentName || code, sortRows(rows, true));
    }
  }

  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
