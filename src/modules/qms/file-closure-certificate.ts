import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const FILE_CLOSURE_CERTIFICATE_CODE = 'FILE_CLOSURE_CERTIFICATE';
export const FILE_CLOSURE_CERTIFICATE_EFFECTIVE_DATE = '01st January 2027';
export const FILE_CLOSURE_CERTIFICATE_REASON =
  'Testing for the month has been documented and reviewed.';

export type FileClosureCertificatePayload = {
  refId: string;
  certificateDate: string;
  closedFileName: string;
  closedDepartment: string;
  closureMonth: string;
  sampleIdFrom: string;
  sampleIdTo: string;
  totalSamples: string;
  comprehensivePanelSamples: string;
  specialitySamples: string;
  singleDrugSamples: string;
  rejectedFailedSamples: string;
  retentionPeriod: string;
  maintainedBy: string;
  authorizedName: string;
  authorizedDesignation: string;
  authorizedDate: string;
  qaName: string;
  qaDesignation: string;
  qaDate: string;
};

function fail(message: string): never {
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, message, 400);
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fail(`${label} is required.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, max: number, required: boolean): string {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) return fail(`${label} is required.`);
  if (result.length > max) return fail(`${label} must be at most ${max} characters.`);
  return result;
}

function date(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 10, required);
  if (!result) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) return fail(`${label} must be a date.`);
  return result;
}

function month(value: unknown, label: string, required: boolean): string {
  const result = text(value, label, 7, required);
  if (!result) return '';
  if (!/^\d{4}-\d{2}$/.test(result)) return fail(`${label} must be a month.`);
  const monthNumber = Number(result.slice(5, 7));
  if (monthNumber < 1 || monthNumber > 12) return fail(`${label} must be a month.`);
  return result;
}

function count(value: unknown, label: string, required: boolean): string {
  const result =
    typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value, label, 8, required);
  if (!result) return '';
  if (!/^\d+$/.test(result)) return fail(`${label} must be a whole number.`);
  return result;
}

export function emptyFileClosureCertificatePayload(
  personName = '',
  personDesignation = '',
): FileClosureCertificatePayload {
  return {
    refId: '',
    certificateDate: '',
    closedFileName: 'PGx Testing',
    closedDepartment: 'Testing and Reporting',
    closureMonth: '',
    sampleIdFrom: '',
    sampleIdTo: '',
    totalSamples: '',
    comprehensivePanelSamples: '',
    specialitySamples: '',
    singleDrugSamples: '',
    rejectedFailedSamples: '',
    retentionPeriod: '',
    maintainedBy: personName,
    authorizedName: personName,
    authorizedDesignation: personDesignation,
    authorizedDate: '',
    qaName: '',
    qaDesignation: '',
    qaDate: '',
  };
}

export function fileClosureMonthLabel(closureMonth: string): string {
  if (!/^\d{4}-\d{2}$/.test(closureMonth)) return '';
  const [year, monthNumber] = closureMonth.split('-');
  const date = new Date(Date.UTC(Number(year), Number(monthNumber) - 1, 1));
  return date.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function parseFileClosureCertificatePayload(
  raw: unknown,
  required: boolean,
): FileClosureCertificatePayload {
  const data = object(raw, 'File closure certificate');
  return {
    refId: text(data.refId, 'Ref ID', 80, required),
    certificateDate: date(data.certificateDate, 'Date', required),
    closedFileName: text(data.closedFileName, 'File Name', 160, required),
    closedDepartment: text(data.closedDepartment, 'Department', 160, required),
    closureMonth: month(data.closureMonth, 'Month', required),
    sampleIdFrom: text(data.sampleIdFrom, 'Sample ID from', 80, required),
    sampleIdTo: text(data.sampleIdTo, 'Sample ID to', 80, required),
    totalSamples: count(data.totalSamples, 'Total samples processed', required),
    comprehensivePanelSamples: count(
      data.comprehensivePanelSamples,
      'Comprehensive Panel samples processed',
      required,
    ),
    specialitySamples: count(data.specialitySamples, 'Speciality samples processed', required),
    singleDrugSamples: count(data.singleDrugSamples, 'Single Drug samples processed', required),
    rejectedFailedSamples: count(
      data.rejectedFailedSamples,
      'Rejected or failed samples processed',
      required,
    ),
    retentionPeriod: text(data.retentionPeriod, 'Retention Period', 80, required),
    maintainedBy: text(data.maintainedBy, 'Maintained By', 160, required),
    authorizedName: text(data.authorizedName, 'Closure authorized name', 160, required),
    authorizedDesignation: text(
      data.authorizedDesignation,
      'Closure authorized designation',
      160,
      required,
    ),
    authorizedDate: date(data.authorizedDate, 'Closure authorized date', required),
    qaName: text(data.qaName, 'Quality assurance name', 160, required),
    qaDesignation: text(data.qaDesignation, 'Quality assurance designation', 160, required),
    qaDate: date(data.qaDate, 'Quality assurance date', required),
  };
}

export function restoreFileClosureCertificatePayload(
  raw: unknown,
  personName: string,
  personDesignation = '',
): FileClosureCertificatePayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyFileClosureCertificatePayload(personName, personDesignation);
  }
  try {
    return parseFileClosureCertificatePayload(raw, false);
  } catch {
    return emptyFileClosureCertificatePayload(personName, personDesignation);
  }
}
