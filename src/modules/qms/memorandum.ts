import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { HrDataClient } from '../../db/hr-client';

export const MEMORANDUM_30M_CODE = 'HR_MEMORANDUM_30M';
export const MEMORANDUM_INSYRA_CODE = 'HR_MEMORANDUM_INSYRA';

export type MemorandumCompanyKey = 'thirty_m' | 'insyra';
export type MemorandumDisciplinaryAction = '' | 'WITH_LOP' | 'WITHOUT_LOP';

export type MemorandumLetterhead = {
  companyKey: MemorandumCompanyKey;
  legalName: string;
  fromLine: string;
  registeredOffice: string;
  registeredGst: string | null;
  corporateOffice: string;
  corporateGst: string;
  cin: string;
  website: string;
  phone: string;
  email: string;
  logoMatch: string;
  fallbackLogoFile: string;
  fallbackLogoFormat: 'PNG' | 'JPEG';
};

export type MemorandumLogo = {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
};

export type MemorandumPayload = {
  kind: 'memorandum';
  companyKey: MemorandumCompanyKey;
  memoDate: string;
  employeeName: string;
  employeeId: string;
  designation: string;
  department: string;
  concernDate: string;
  subject: string;
  introduction: string;
  nonComplianceDetails: string;
  correctiveAction: string;
  disciplinaryAction: MemorandumDisciplinaryAction;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ASSET_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets');

export const MEMORANDUM_LETTERHEADS: Record<MemorandumCompanyKey, MemorandumLetterhead> = {
  thirty_m: {
    companyKey: 'thirty_m',
    legalName: '30M Genomics Private Limited',
    fromLine: 'Management, 30M Genomics Private Limited',
    registeredOffice:
      'S-36, Near Church, Pavulurivari Gudem, Tirumalampalem, Dwarakatirumala, West Godavari, Andhra Pradesh - 534426.',
    registeredGst: '37AABCZ4011A1ZW',
    corporateOffice:
      '5-9-262/P-47, Rajiv Gandhi Nagar, Kukatpally, Hyderabad, Medchal Malkajgiri, Telangana, 500037.',
    corporateGst: '36AABCZ4011A1ZY',
    cin: 'U85300AP2019PTC112451',
    website: 'www.30mgenomics.com',
    phone: 'Off.Ph.No: +91-9059647171',
    email: 'info@30mgenomics.com',
    logoMatch: '30m',
    fallbackLogoFile: '30m-company-logo.jpg',
    fallbackLogoFormat: 'JPEG',
  },
  insyra: {
    companyKey: 'insyra',
    legalName: 'INSYRA Private Limited',
    fromLine: 'Management, INSYRA Private Limited',
    registeredOffice:
      'D. No 4-19-2, Near Church, Pavulurivari Gudem, Tirumalampalem, Dwarakatirumala, West Godavari, Andhra Pradesh - 534426.',
    registeredGst: null,
    corporateOffice:
      '5-9-262/P-47, Rajiv Gandhi Nagar, Kukatpally, Hyderabad, Medchal Malkajgiri, Telangana, 500037.',
    corporateGst: '36AAICI4875N1ZT',
    cin: 'U62013AP2025PTC121803',
    website: 'www.insyratech.com',
    phone: '+91-8508406010',
    email: 'director.insyratech.com',
    logoMatch: 'insyra',
    fallbackLogoFile: 'insyra-logo.png',
    fallbackLogoFormat: 'PNG',
  },
};

export function isMemorandum(code: string): boolean {
  return code === MEMORANDUM_30M_CODE || code === MEMORANDUM_INSYRA_CODE;
}

export function memorandumCompanyKey(code: string): MemorandumCompanyKey {
  if (code === MEMORANDUM_30M_CODE) return 'thirty_m';
  if (code === MEMORANDUM_INSYRA_CODE) return 'insyra';
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'This form template is not available.', 400);
}

export function formatMemorandumDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [year, month, day] = isoDate.split('-').map(Number);
  const monthLabel = new Date(Date.UTC(year!, month! - 1, day!)).toLocaleString('en-GB', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${ordinal(day!).padStart(4, '0')} ${monthLabel} ${year}`;
}

export function parseMemorandumPayload(
  templateCode: string,
  raw: Record<string, unknown>,
): MemorandumPayload {
  const disciplinary = optionalText(raw.disciplinaryAction, 20).toUpperCase();
  if (disciplinary && disciplinary !== 'WITH_LOP' && disciplinary !== 'WITHOUT_LOP') {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'Disciplinary action must be With LOP or Without LOP.',
      400,
    );
  }
  return {
    kind: 'memorandum',
    companyKey: memorandumCompanyKey(templateCode),
    memoDate: requiredDate(raw.memoDate, 'Date'),
    employeeName: requiredText(raw.employeeName, 'Employee name', 120),
    employeeId: requiredText(raw.employeeId, 'Employee ID', 40),
    designation: requiredText(raw.designation, 'Designation', 120),
    department: requiredText(raw.department, 'Department', 120),
    concernDate: requiredDate(raw.concernDate, 'Concern date'),
    subject: requiredText(raw.subject, 'Subject', 200),
    introduction: requiredText(raw.introduction, 'Introduction', 2000),
    nonComplianceDetails: requiredText(raw.nonComplianceDetails, 'Details of non-compliance', 4000),
    correctiveAction: requiredText(raw.correctiveAction, 'Corrective action', 4000),
    disciplinaryAction: disciplinary as MemorandumDisciplinaryAction,
  };
}

export async function loadMemorandumLogo(
  supabase: HrDataClient,
  companyKey: MemorandumCompanyKey,
): Promise<MemorandumLogo> {
  const letterhead = MEMORANDUM_LETTERHEADS[companyKey];
  const { data } = await supabase
    .from('companies')
    .select('name, logo_storage_path')
    .eq('status', 'active');
  const company = ((data ?? []) as Array<{ name: string; logo_storage_path: string | null }>).find(
    (row) => row.name.toLowerCase().includes(letterhead.logoMatch),
  );
  if (company?.logo_storage_path) {
    const downloaded = await supabase.storage
      .from('company-logos')
      .download(company.logo_storage_path);
    if (!downloaded.error && downloaded.data) {
      const logo = logoFromBytes(Buffer.from(await downloaded.data.arrayBuffer()));
      if (logo) return logo;
    }
  }
  return fallbackLogo(letterhead);
}

function fallbackLogo(letterhead: MemorandumLetterhead): MemorandumLogo {
  const bytes = readFileSync(path.join(ASSET_DIR, letterhead.fallbackLogoFile));
  return {
    dataUrl: `data:image/${letterhead.fallbackLogoFormat === 'PNG' ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`,
    format: letterhead.fallbackLogoFormat,
  };
}

function logoFromBytes(bytes: Buffer): MemorandumLogo | null {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { dataUrl: `data:image/png;base64,${bytes.toString('base64')}`, format: 'PNG' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { dataUrl: `data:image/jpeg;base64,${bytes.toString('base64')}`, format: 'JPEG' };
  }
  return null;
}

function ordinal(day: number): string {
  const teen = day % 100;
  if (teen >= 11 && teen <= 13) return `${day}th`;
  if (day % 10 === 1) return `${day}st`;
  if (day % 10 === 2) return `${day}nd`;
  if (day % 10 === 3) return `${day}rd`;
  return `${day}th`;
}

function requiredDate(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!ISO_DATE.test(text) || Number.isNaN(new Date(`${text}T00:00:00.000Z`).getTime())) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
  }
  return text;
}

function requiredText(value: unknown, label: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
  }
  if (text.length > max) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is too long.`, 400);
  }
  return text;
}

function optionalText(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) {
    throw new AppError(
      API_ERROR_CODES.VALIDATION_ERROR,
      'One of the form fields is too long.',
      400,
    );
  }
  return text;
}
