import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const PGX_MANUAL_EXTRACTION_CODE = 'PGX_MANUAL_EXTRACTION';
export const PGX_MANUAL_EXTRACTION_EFFECTIVE_DATE = '01st January 2027';
export const PGX_MANUAL_EXTRACTION_TEST_NAME = 'PGx-A0';
export const PGX_MANUAL_EXTRACTION_QC_BATCH_PREFIX = '30M/PGxT/26/';
export const PGX_MANUAL_EXTRACTION_OBJECTIVE =
  'To perform DNA extraction to obtain pure and high-quality DNA from the saliva/ blood sample for downstream pharmacogenetic testing and analysis.';
export const PGX_MANUAL_EXTRACTION_SAMPLE_STARTER = 10;
export const PGX_MANUAL_EXTRACTION_MAX_SAMPLES = 48;
export const PGX_MANUAL_EXTRACTION_NOTE =
  'Note: Elution in two steps may increase the overall yield.';

export const PGX_MANUAL_EXTRACTION_PROTOCOL = [
  'Add 500µl of TE buffer to the saliva samples if the sample volume is low and mildly vortex it.',
  'If the sample is blood, then aliquot 200 µl in a 1.5ml centrifuge tube.',
  'Add 20µl Proteinase K to the sample and heat it at 50-60 °C.',
  'Transfer approx. 500µl of sample from the Saliva Protect tube to a fresh 1.5ml microcentrifuge tube with the help of a Pasteur pipette.',
  'To 500µl of sample, add 500µl of Digestion buffer (200µl for blood) and 100µl bead solution, and mix by vortexing for 15 minutes at medium speed at room temperature. Make sure the beads do not settle down while vortexing.',
  'Place the tube on a magnetic stand and wait 3 minutes for the beads to settle on the tube wall. After settling, remove the solution by pipette aspiration.',
  'Remove the tube from the magnetic stand, add 750µl of Wash buffer 1, and mix by pipetting. Wait for 2 minutes. After the beads settle, discard the clear solution by aspiration.',
  'Repeat step 7 with Wash buffer 2(O) and Wash buffer 2(R). (Total 3 washes)',
  'Remove the liquid completely by pipette aspiration.',
  'Air dry for 5-10 minutes.',
  'Remove the tube from the magnetic stand and add 50µl of elution buffer. Mix by pipetting, vortex the tubes at medium speed for 5 minutes, briefly spin the tubes, place the tube on a magnetic stand for 5 minutes, then transfer it to a fresh 1.5ml microcentrifuge tube.',
  'Again, add 50µL of elution buffer to the bead pellet, mix by pipetting, and vortex for 5 minutes. Transfer to the previously stored tube, store at 4°C.',
  'Check QC for extraction in 0.8% gel by loading 5µl of gDNA + 1µl loading dye and store the samples at 4°C for PCR set up.',
  'After running the gel, place the gel on the UV transilluminator and open the camera app on the available laboratory phone. Select the monochrome filter in the camera and take an image of the gel.',
  'Label the gel image with the sample ID in each well.',
  'Now Invert the image, take a print out, cut and stick the picture in your lab notebook or if it is the DNA QC of patient samples then document the results in protocol sheets and upload results in LIMS.',
] as const;

export const PGX_MANUAL_EXTRACTION_REAGENTS = [
  { description: 'Digestion Buffer', make: '30MG', catalogNumber: 'RB220' },
  { description: 'Proteinase K', make: 'SRL', catalogNumber: '36331' },
  { description: 'Magnetic Beads', make: '30MG', catalogNumber: 'PGx-T/MB' },
  { description: 'Wash Buffer 1', make: '30MG', catalogNumber: 'PGx-T/WB1' },
  { description: 'Wash Buffer 2', make: '30MG', catalogNumber: 'PGx-T/WB2' },
  { description: 'Elution Buffer', make: '30MG', catalogNumber: 'PGx-T/EB' },
  { description: 'Agarose', make: 'SRL', catalogNumber: '36601' },
] as const;

export const PGX_MANUAL_EXTRACTION_INSTRUMENTS = [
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
  { description: 'UV Transilluminator', make: 'Igne Labserve', idNo: '30MG/GER/WB21/EQP/86/UV-T' },
  { description: 'Weighing balance', make: 'Aczel', idNo: '30MG/RR/WB1/EQP2/WB' },
] as const;

export const PGX_MANUAL_EXTRACTION_PLASTICS = [
  { description: '10ul Tips', catalogNumber: '521000', make: 'Tarsons' },
  { description: '200ul Tips', catalogNumber: '521010', make: 'Tarsons' },
  { description: '1000ul tips', catalogNumber: '521020', make: 'Tarsons' },
  { description: '1.5ml Tubes', catalogNumber: '500010', make: 'Tarsons' },
] as const;

export type PgxManualExtractionSample = {
  sampleId: string;
  labId: string;
  sampleType: string;
  label: string;
};

export type PgxManualExtractionResult = {
  labId: string;
  concentration: string;
  a260280: string;
  a260230: string;
};

export type PgxManualExtractionReagent = {
  description: string;
  make: string;
  catalogNumber: string;
  volume: string;
};

export type PgxManualExtractionInstrument = {
  description: string;
  make: string;
  idNo: string;
};

export type PgxManualExtractionPlastic = {
  description: string;
  catalogNumber: string;
  make: string;
  quantity: string;
};

export type PgxManualExtractionPayload = {
  refId: string;
  name: string;
  designation: string;
  employeeId: string;
  testName: string;
  testNo: string;
  formDate: string;
  qcBatch: string;
  reagents: PgxManualExtractionReagent[];
  instruments: PgxManualExtractionInstrument[];
  plastics: PgxManualExtractionPlastic[];
  samples: PgxManualExtractionSample[];
  results: PgxManualExtractionResult[];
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

export function emptyPgxManualExtractionSample(): PgxManualExtractionSample {
  return { sampleId: '', labId: '', sampleType: '', label: '' };
}

export function starterPgxManualExtractionSamples(): PgxManualExtractionSample[] {
  return Array.from({ length: PGX_MANUAL_EXTRACTION_SAMPLE_STARTER }, () =>
    emptyPgxManualExtractionSample(),
  );
}

export function starterPgxManualExtractionReagents(): PgxManualExtractionReagent[] {
  return PGX_MANUAL_EXTRACTION_REAGENTS.map((item) => ({ ...item, volume: '' }));
}

export function starterPgxManualExtractionInstruments(): PgxManualExtractionInstrument[] {
  return PGX_MANUAL_EXTRACTION_INSTRUMENTS.map((item) => ({ ...item }));
}

export function starterPgxManualExtractionPlastics(): PgxManualExtractionPlastic[] {
  return PGX_MANUAL_EXTRACTION_PLASTICS.map((item) => ({ ...item, quantity: '' }));
}

export function sampleFilled(row: PgxManualExtractionSample): boolean {
  return Boolean(row.sampleId || row.labId || row.sampleType || row.label);
}

export function resultsForSamples(
  samples: PgxManualExtractionSample[],
  previous: PgxManualExtractionResult[],
): PgxManualExtractionResult[] {
  const unused = [...previous];
  const filled = samples.filter((sample) => sample.labId);
  return filled.map((sample, index) => {
    const matchIndex = unused.findIndex((row) => row.labId === sample.labId);
    const indexed = previous[index];
    const match =
      matchIndex >= 0
        ? unused.splice(matchIndex, 1)[0]
        : indexed && !filled.some((item) => item.labId === indexed.labId)
          ? indexed
          : null;
    return {
      labId: sample.labId,
      concentration: match?.concentration ?? '',
      a260280: match?.a260280 ?? '',
      a260230: match?.a260230 ?? '',
    };
  });
}

export function emptyPgxManualExtractionPayload(
  personName = '',
  personDesignation = '',
  employeeId = '',
): PgxManualExtractionPayload {
  return {
    refId: '',
    name: personName,
    designation: personDesignation,
    employeeId,
    testName: PGX_MANUAL_EXTRACTION_TEST_NAME,
    testNo: '',
    formDate: '',
    qcBatch: PGX_MANUAL_EXTRACTION_QC_BATCH_PREFIX,
    reagents: starterPgxManualExtractionReagents(),
    instruments: starterPgxManualExtractionInstruments(),
    plastics: starterPgxManualExtractionPlastics(),
    samples: starterPgxManualExtractionSamples(),
    results: [],
    performedBy: personName,
    verifiedBy: '',
  };
}

function parseSample(
  value: unknown,
  index: number,
  required: boolean,
): PgxManualExtractionSample {
  const raw = object(value, `Sample row ${index + 1}`);
  return {
    sampleId: text(raw.sampleId, `Sample row ${index + 1} sample ID`, 80, required),
    labId: text(raw.labId, `Sample row ${index + 1} Lab ID`, 80, required),
    sampleType: text(raw.sampleType, `Sample row ${index + 1} sample type`, 80, required),
    label: text(raw.label, `Sample row ${index + 1} label`, 120, required),
  };
}

function parseResult(value: unknown, index: number): PgxManualExtractionResult {
  const raw = object(value, `Result row ${index + 1}`);
  return {
    labId: text(raw.labId, `Result row ${index + 1} Lab ID`, 80, false),
    concentration: text(raw.concentration, `Result row ${index + 1} concentration`, 40, false),
    a260280: text(raw.a260280, `Result row ${index + 1} A260/280`, 40, false),
    a260230: text(raw.a260230, `Result row ${index + 1} A260/230`, 40, false),
  };
}

function parseReagent(value: unknown, index: number, required: boolean): PgxManualExtractionReagent {
  const raw = object(value, `Reagent row ${index + 1}`);
  return {
    description: text(raw.description, `Reagent row ${index + 1} description`, 120, true),
    make: text(raw.make, `Reagent row ${index + 1} make`, 80, true),
    catalogNumber: text(raw.catalogNumber, `Reagent row ${index + 1} catalog number`, 80, true),
    volume: text(raw.volume, `Reagent row ${index + 1} volume`, 40, required),
  };
}

function parseInstrument(value: unknown, index: number): PgxManualExtractionInstrument {
  const raw = object(value, `Instrument row ${index + 1}`);
  return {
    description: text(raw.description, `Instrument row ${index + 1} description`, 120, true),
    make: text(raw.make, `Instrument row ${index + 1} make`, 120, true),
    idNo: text(raw.idNo, `Instrument row ${index + 1} ID number`, 400, true),
  };
}

function parsePlastic(value: unknown, index: number, required: boolean): PgxManualExtractionPlastic {
  const raw = object(value, `Plasticware row ${index + 1}`);
  return {
    description: text(raw.description, `Plasticware row ${index + 1} description`, 120, true),
    catalogNumber: text(raw.catalogNumber, `Plasticware row ${index + 1} catalogue number`, 80, true),
    make: text(raw.make, `Plasticware row ${index + 1} make`, 80, true),
    quantity: text(raw.quantity, `Plasticware row ${index + 1} quantity`, 40, required),
  };
}

export function parsePgxManualExtractionPayload(
  raw: unknown,
  required: boolean,
): PgxManualExtractionPayload {
  const data = object(raw, 'PGx manual extraction form');
  const refId = text(data.refId, 'Ref ID', 80, required);
  const name = text(data.name, 'Name', 160, required);
  const designation = text(data.designation, 'Designation', 160, required);
  const employeeId = text(data.employeeId, 'Employee ID', 80, required);
  const testName =
    text(data.testName, 'Test name', 80, required) || PGX_MANUAL_EXTRACTION_TEST_NAME;
  const testNo = text(data.testNo, 'Test No', 80, required);
  const formDate = date(data.formDate, 'Date', required);
  const qcBatch = text(data.qcBatch, 'QC Batch', 80, required);
  const samples = list(data.samples, 'Sample rows', PGX_MANUAL_EXTRACTION_MAX_SAMPLES).map(
    (item, index) => parseSample(item, index, false),
  );
  const keptSamples = required ? samples.filter(sampleFilled) : samples;
  if (required && keptSamples.length === 0) fail('Enter at least one sample.');
  if (required) {
    keptSamples.forEach((item, index) => parseSample(item, index, true));
  }

  const submittedResults = list(data.results, 'Result rows', PGX_MANUAL_EXTRACTION_MAX_SAMPLES).map(
    (item, index) => parseResult(item, index),
  );
  const results = resultsForSamples(keptSamples.length ? keptSamples : samples, submittedResults);
  if (required) {
    results.forEach((row, index) => {
      text(row.concentration, `Result row ${index + 1} concentration`, 40, true);
      text(row.a260280, `Result row ${index + 1} A260/280`, 40, true);
      text(row.a260230, `Result row ${index + 1} A260/230`, 40, true);
    });
  }

  const reagents = list(data.reagents, 'Reagent rows', PGX_MANUAL_EXTRACTION_REAGENTS.length).map(
    (item, index) => parseReagent(item, index, required),
  );
  if (reagents.length !== PGX_MANUAL_EXTRACTION_REAGENTS.length) {
    fail('Keep the extraction reagent rows.');
  }

  const instruments = list(
    data.instruments,
    'Instrument rows',
    PGX_MANUAL_EXTRACTION_INSTRUMENTS.length,
  ).map((item, index) => parseInstrument(item, index));
  if (instruments.length !== PGX_MANUAL_EXTRACTION_INSTRUMENTS.length) {
    fail('Keep the extraction instrument rows.');
  }

  const plastics = list(data.plastics, 'Plasticware rows', PGX_MANUAL_EXTRACTION_PLASTICS.length).map(
    (item, index) => parsePlastic(item, index, required),
  );
  if (plastics.length !== PGX_MANUAL_EXTRACTION_PLASTICS.length) {
    fail('Keep the extraction plasticware rows.');
  }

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
    samples: keptSamples.length ? keptSamples : starterPgxManualExtractionSamples(),
    results,
    performedBy: text(data.performedBy, 'Performed by', 160, required),
    verifiedBy: text(data.verifiedBy, 'Verified by', 160, required),
  };
}

export function restorePgxManualExtractionPayload(
  raw: unknown,
  personName: string,
  personDesignation = '',
  employeeId = '',
): PgxManualExtractionPayload {
  const empty = emptyPgxManualExtractionPayload(personName, personDesignation, employeeId);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  try {
    const parsed = parsePgxManualExtractionPayload(raw, false);
    const samples =
      parsed.samples.length >= PGX_MANUAL_EXTRACTION_SAMPLE_STARTER
        ? parsed.samples
        : [...parsed.samples, ...starterPgxManualExtractionSamples().slice(parsed.samples.length)];
    return {
      ...parsed,
      samples,
      results: resultsForSamples(samples, parsed.results),
      reagents:
        parsed.reagents.length === PGX_MANUAL_EXTRACTION_REAGENTS.length
          ? parsed.reagents
          : starterPgxManualExtractionReagents(),
      instruments:
        parsed.instruments.length === PGX_MANUAL_EXTRACTION_INSTRUMENTS.length
          ? parsed.instruments
          : starterPgxManualExtractionInstruments(),
      plastics:
        parsed.plastics.length === PGX_MANUAL_EXTRACTION_PLASTICS.length
          ? parsed.plastics
          : starterPgxManualExtractionPlastics(),
    };
  } catch {
    return empty;
  }
}
