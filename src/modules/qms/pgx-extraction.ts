import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const PGX_EXTRACTION_CODE = 'PGX_AUTOMATED_EXTRACTION';
export const PGX_EXTRACTION_EFFECTIVE_DATE = '01st January 2027';
export const PGX_EXTRACTION_TEST_NAME = 'PGx-A0';
export const PGX_EXTRACTION_QC_BATCH_PREFIX = '30M/PGxT/26/';
export const PGX_EXTRACTION_OBJECTIVE =
  'To perform DNA extraction to obtain pure and high-quality DNA from the saliva/ blood sample for downstream pharmacogenetic testing and analysis.';
export const PGX_EXTRACTION_SAMPLE_STARTER = 10;
export const PGX_EXTRACTION_MAX_SAMPLES = 48;
export const PGX_EXTRACTION_PLATE_ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export const PGX_EXTRACTION_PLATE_COLUMNS = 6;
export const PGX_EXTRACTION_PLATE_COUNT = 2;

export const PGX_EXTRACTION_PROTOCOL = [
  {
    title: 'I - Program Setup A',
    text: 'Power ON Extractor → Settings → UV ON (10 min) + Light OFF → UV OFF + Light ON',
  },
  {
    title: 'Program Setup B',
    text: 'Load Reagents into Plate → Place the plate inside extractor → Run → Select Program (Extractor) → Confirm Run → End',
  },
  {
    title: 'III – Program end',
    text: 'Stop Run Dialog Appears → Confirm Stop → Remove Plate from Extractor → Light OFF → UV ON (10 min) → End',
  },
  {
    title: 'IV – Elution',
    text: 'Transfer the extracted DNA from elution well into 1.5 mL centrifuge tubes and label each tube with the Lab ID and date.',
  },
] as const;

export const PGX_EXTRACTION_VOLUMES = [
  'Magnetic beads - 100 µl',
  'Sample - 0.4ml',
  'Proteinase K - 20 µl',
  'Digestion Buffer- 400 µl',
  'Wash Buffer I- 600 µl',
  'Wash Buffer II- 600 µl',
  'Elution buffer-100 µl',
] as const;

export const PGX_EXTRACTION_REAGENTS = [
  { description: 'Digestion Buffer', make: '30MG', catalogNumber: 'RB220', volume: '400 µl' },
  { description: 'Proteinase K', make: 'SRL', catalogNumber: '36331', volume: '20 µl' },
  { description: 'Magnetic Beads', make: '30MG', catalogNumber: 'PGx-T/MB', volume: '100 µl' },
  { description: 'Wash Buffer 1', make: '30MG', catalogNumber: 'PGx-T/WB1', volume: '600 µl' },
  { description: 'Wash Buffer 2', make: '30MG', catalogNumber: 'PGx-T/WB2', volume: '600 µl' },
  { description: 'Elution Buffer', make: '30MG', catalogNumber: 'PGx-T/EB', volume: '100 µl' },
  { description: 'Agarose', make: 'SRL', catalogNumber: '36601', volume: '' },
] as const;

export const PGX_EXTRACTION_INSTRUMENTS = [
  {
    description: 'Automated DNA Extractor',
    make: 'Himedia',
    idNo: '30MG/ER/WB10/EQP/44/ADNA',
  },
  { description: 'pH meter', make: 'Metler Toledo', idNo: '30MG/RR/WB2/EQP/4/pHM' },
  {
    description: 'Micropipettes',
    make: 'Corning; Gilson; Micropet; Gilson',
    idNo: '30MG/ER/WB9/EQP/40/MP-X- 2-20 µl; 30MG/ER/WB9/EQP/41/MP-XI – 20 – 200 µl; 30MG/ER/WB9/EQP/42/MP-XII – 20 – 200 µl; 30MG/ER/WB9/EQP/43/MP-XIII – 100 – 1000 µl',
  },
  {
    description: 'Vortex',
    make: 'BR. Biochem Life Science Pvt Ltd',
    idNo: '30MG/ER/WB11/EQP/47/VTX',
  },
  {
    description: 'Electrophoresis',
    make: 'Bionova',
    idNo: '30MG/GER/WB20/EQP/83/VM(S)-1; 30MG/GER/WB20/EQP/84/VM(S)-2; 30MG/GER/WB20/EQP/85/VM(S)-3',
  },
  { description: 'Power supply', make: 'Endura', idNo: '30MG/GER/WB19/EQP/80/VM(L)' },
  { description: 'UV Transilluminator', make: 'Igne Labserve', idNo: '30MG/GER/WB21/EQP/86/UV-1' },
  { description: 'Weighing balance', make: 'Aczel', idNo: '30MG/RR/WB1/EQP2/WB' },
] as const;

export const PGX_EXTRACTION_PLASTICS = [
  { description: '10ul Tips', catalogNumber: '521000', make: 'Tarsons' },
  { description: '200ul Tips', catalogNumber: '521010', make: 'Tarsons' },
  { description: '1000ul tips', catalogNumber: '521020', make: 'Tarsons' },
  { description: '1.5ml Tubes', catalogNumber: '500010', make: 'Tarsons' },
] as const;

export type PgxExtractionSample = {
  sampleId: string;
  labId: string;
  sampleType: string;
  label: string;
  wellNo: string;
};

export type PgxExtractionReagent = {
  description: string;
  make: string;
  catalogNumber: string;
  volume: string;
};

export type PgxExtractionInstrument = {
  description: string;
  make: string;
  idNo: string;
};

export type PgxExtractionPlastic = {
  description: string;
  catalogNumber: string;
  make: string;
  quantity: string;
};

export type PgxExtractionPayload = {
  refId: string;
  name: string;
  designation: string;
  employeeId: string;
  testName: string;
  testNo: string;
  formDate: string;
  qcBatch: string;
  reagents: PgxExtractionReagent[];
  instruments: PgxExtractionInstrument[];
  plastics: PgxExtractionPlastic[];
  samples: PgxExtractionSample[];
  plates: string[][][];
  gelPercent: string;
  gelStatus: string;
  bufferStatus: string;
  samplesPassed: string;
  result: string;
  performedBy: string;
  verifiedBy: string;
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

function list(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return fail(`${label} must be a list.`);
  if (value.length > max) return fail(`${label} can contain at most ${max} entries.`);
  return value;
}

export function emptyPgxExtractionPlate(): string[][] {
  return PGX_EXTRACTION_PLATE_ROWS.map(() =>
    Array.from({ length: PGX_EXTRACTION_PLATE_COLUMNS }, () => ''),
  );
}

export function emptyPgxExtractionSample(): PgxExtractionSample {
  return { sampleId: '', labId: '', sampleType: '', label: '', wellNo: '' };
}

export function starterPgxExtractionSamples(): PgxExtractionSample[] {
  return Array.from({ length: PGX_EXTRACTION_SAMPLE_STARTER }, () => emptyPgxExtractionSample());
}

export function starterPgxExtractionReagents(): PgxExtractionReagent[] {
  return PGX_EXTRACTION_REAGENTS.map((item) => ({ ...item }));
}

export function starterPgxExtractionInstruments(): PgxExtractionInstrument[] {
  return PGX_EXTRACTION_INSTRUMENTS.map((item) => ({ ...item }));
}

export function starterPgxExtractionPlastics(): PgxExtractionPlastic[] {
  return PGX_EXTRACTION_PLASTICS.map((item) => ({ ...item, quantity: '' }));
}

export function emptyPgxExtractionPayload(
  personName = '',
  personDesignation = '',
  employeeId = '',
): PgxExtractionPayload {
  return {
    refId: '',
    name: personName,
    designation: personDesignation,
    employeeId,
    testName: PGX_EXTRACTION_TEST_NAME,
    testNo: '',
    formDate: '',
    qcBatch: PGX_EXTRACTION_QC_BATCH_PREFIX,
    reagents: starterPgxExtractionReagents(),
    instruments: starterPgxExtractionInstruments(),
    plastics: starterPgxExtractionPlastics(),
    samples: starterPgxExtractionSamples(),
    plates: [emptyPgxExtractionPlate(), emptyPgxExtractionPlate()],
    gelPercent: '0.8%',
    gelStatus: '',
    bufferStatus: '',
    samplesPassed: '',
    result: '',
    performedBy: personName,
    verifiedBy: '',
  };
}

function sampleFilled(row: PgxExtractionSample): boolean {
  return Boolean(row.sampleId || row.labId || row.sampleType || row.label || row.wellNo);
}

function parseSample(value: unknown, index: number, required: boolean): PgxExtractionSample {
  const raw = object(value, `Sample row ${index + 1}`);
  return {
    sampleId: text(raw.sampleId, `Sample row ${index + 1} sample ID`, 80, required),
    labId: text(raw.labId, `Sample row ${index + 1} Lab ID`, 80, required),
    sampleType: text(raw.sampleType, `Sample row ${index + 1} sample type`, 80, required),
    label: text(raw.label, `Sample row ${index + 1} label`, 120, false),
    wellNo: text(raw.wellNo, `Sample row ${index + 1} well number`, 40, required),
  };
}

function parseReagent(value: unknown, index: number, required: boolean): PgxExtractionReagent {
  const raw = object(value, `Reagent row ${index + 1}`);
  return {
    description: text(raw.description, `Reagent row ${index + 1} description`, 120, true),
    make: text(raw.make, `Reagent row ${index + 1} make`, 80, true),
    catalogNumber: text(raw.catalogNumber, `Reagent row ${index + 1} catalog number`, 80, true),
    volume: text(raw.volume, `Reagent row ${index + 1} volume`, 40, required),
  };
}

function parseInstrument(value: unknown, index: number): PgxExtractionInstrument {
  const raw = object(value, `Instrument row ${index + 1}`);
  return {
    description: text(raw.description, `Instrument row ${index + 1} description`, 120, true),
    make: text(raw.make, `Instrument row ${index + 1} make`, 120, true),
    idNo: text(raw.idNo, `Instrument row ${index + 1} ID number`, 400, true),
  };
}

function parsePlastic(value: unknown, index: number, required: boolean): PgxExtractionPlastic {
  const raw = object(value, `Plasticware row ${index + 1}`);
  return {
    description: text(raw.description, `Plasticware row ${index + 1} description`, 120, true),
    catalogNumber: text(raw.catalogNumber, `Plasticware row ${index + 1} catalogue number`, 80, true),
    make: text(raw.make, `Plasticware row ${index + 1} make`, 80, true),
    quantity: text(raw.quantity, `Plasticware row ${index + 1} quantity`, 40, required),
  };
}

function parsePlate(value: unknown, plateIndex: number): string[][] {
  if (!Array.isArray(value) || value.length !== PGX_EXTRACTION_PLATE_ROWS.length) {
    return fail(`Plate ${plateIndex + 1} must contain rows A to H.`);
  }
  return value.map((row, rowIndex) => {
    if (!Array.isArray(row) || row.length !== PGX_EXTRACTION_PLATE_COLUMNS) {
      return fail(
        `Plate ${plateIndex + 1} row ${PGX_EXTRACTION_PLATE_ROWS[rowIndex]} must contain ${PGX_EXTRACTION_PLATE_COLUMNS} wells.`,
      );
    }
    return row.map((cell, columnIndex) =>
      text(
        cell,
        `Plate ${plateIndex + 1} well ${PGX_EXTRACTION_PLATE_ROWS[rowIndex]}${columnIndex + 1}`,
        40,
        false,
      ),
    );
  });
}

export function parsePgxExtractionPayload(raw: unknown, required: boolean): PgxExtractionPayload {
  const data = object(raw, 'PGx extraction form');
  const refId = text(data.refId, 'Ref ID', 80, required);
  const name = text(data.name, 'Name', 160, required);
  const designation = text(data.designation, 'Designation', 160, required);
  const employeeId = text(data.employeeId, 'Employee ID', 80, required);
  const testName = text(data.testName, 'Test name', 80, required) || PGX_EXTRACTION_TEST_NAME;
  const testNo = text(data.testNo, 'Test No', 80, required);
  const formDate = date(data.formDate, 'Date', required);
  const qcBatch = text(data.qcBatch, 'QC Batch', 80, required);
  const samples = list(data.samples, 'Sample rows', PGX_EXTRACTION_MAX_SAMPLES).map((item, index) =>
    parseSample(item, index, false),
  );
  const keptSamples = required ? samples.filter(sampleFilled) : samples;
  if (required && keptSamples.length === 0) fail('Enter at least one sample.');
  if (required) {
    keptSamples.forEach((item, index) => parseSample(item, index, true));
  }

  const reagents = list(data.reagents, 'Reagent rows', PGX_EXTRACTION_REAGENTS.length).map(
    (item, index) =>
      parseReagent(item, index, required && Boolean(PGX_EXTRACTION_REAGENTS[index]?.volume)),
  );
  if (reagents.length !== PGX_EXTRACTION_REAGENTS.length) {
    fail('Keep the extraction reagent rows.');
  }

  const instruments = list(
    data.instruments,
    'Instrument rows',
    PGX_EXTRACTION_INSTRUMENTS.length,
  ).map((item, index) => parseInstrument(item, index));
  if (instruments.length !== PGX_EXTRACTION_INSTRUMENTS.length) {
    fail('Keep the extraction instrument rows.');
  }

  const plastics = list(data.plastics, 'Plasticware rows', PGX_EXTRACTION_PLASTICS.length).map(
    (item, index) => parsePlastic(item, index, required),
  );
  if (plastics.length !== PGX_EXTRACTION_PLASTICS.length) {
    fail('Keep the extraction plasticware rows.');
  }

  const plates = list(data.plates, 'Plates', PGX_EXTRACTION_PLATE_COUNT).map((plate, index) =>
    parsePlate(plate, index),
  );
  if (plates.length !== PGX_EXTRACTION_PLATE_COUNT) fail('Keep both sample plates.');

  return {
    refId,
    name,
    designation,
    employeeId,
    testName,
    testNo,
    formDate,
    qcBatch,
    reagents,
    instruments,
    plastics,
    samples: keptSamples.length ? keptSamples : starterPgxExtractionSamples(),
    plates,
    gelPercent: text(data.gelPercent, 'Gel percent', 40, required) || '0.8%',
    gelStatus: text(data.gelStatus, 'Gel status', 80, required),
    bufferStatus: text(data.bufferStatus, 'Buffer status', 80, required),
    samplesPassed: text(data.samplesPassed, 'Number of samples passed', 40, required),
    result: text(data.result, 'Result', 2000, required),
    performedBy: text(data.performedBy, 'Performed by', 160, required),
    verifiedBy: text(data.verifiedBy, 'Verified by', 160, required),
  };
}

export function restorePgxExtractionPayload(
  raw: unknown,
  personName: string,
  personDesignation = '',
  employeeId = '',
): PgxExtractionPayload {
  const empty = emptyPgxExtractionPayload(personName, personDesignation, employeeId);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  try {
    const parsed = parsePgxExtractionPayload(raw, false);
    return {
      ...parsed,
      samples:
        parsed.samples.length >= PGX_EXTRACTION_SAMPLE_STARTER
          ? parsed.samples
          : [...parsed.samples, ...starterPgxExtractionSamples().slice(parsed.samples.length)],
      reagents:
        parsed.reagents.length === PGX_EXTRACTION_REAGENTS.length
          ? parsed.reagents
          : starterPgxExtractionReagents(),
      instruments:
        parsed.instruments.length === PGX_EXTRACTION_INSTRUMENTS.length
          ? parsed.instruments
          : starterPgxExtractionInstruments(),
      plastics:
        parsed.plastics.length === PGX_EXTRACTION_PLASTICS.length
          ? parsed.plastics
          : starterPgxExtractionPlastics(),
      plates:
        parsed.plates.length === PGX_EXTRACTION_PLATE_COUNT
          ? parsed.plates
          : [emptyPgxExtractionPlate(), emptyPgxExtractionPlate()],
    };
  } catch {
    return empty;
  }
}
