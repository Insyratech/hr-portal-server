import { describe, expect, it } from 'vitest';
import { kitMatchesWorkType, workTypeAllowsKit } from './kit-usage';

describe('kit work types', () => {
  it('allows kits only for DNA extraction and PCR reaction', () => {
    expect(workTypeAllowsKit('DNA Extraction', 'method')).toBe(true);
    expect(workTypeAllowsKit('PCR reaction', 'pcr')).toBe(true);
    expect(workTypeAllowsKit('Gel preparation', 'gel')).toBe(false);
    expect(workTypeAllowsKit('Reagent preparation', 'recipe')).toBe(false);
    expect(workTypeAllowsKit('PCR PURIFICATION', 'method')).toBe(false);
  });

  it('keeps extraction kits on extraction and PCR kits on PCR', () => {
    expect(kitMatchesWorkType('QIAamp PowerFecal Pro DNA Kit opened', 'DNA Extraction', 'method')).toBe(
      true,
    );
    expect(kitMatchesWorkType('QuantiNova Probe PCR Kit', 'DNA Extraction', 'method')).toBe(false);
    expect(kitMatchesWorkType('Qubit dsDNA HS Assay kit, 100 Assays', 'DNA Extraction', 'method')).toBe(
      false,
    );
    expect(kitMatchesWorkType('QuantiNova Probe PCR Kit', 'PCR reaction', 'pcr')).toBe(true);
    expect(kitMatchesWorkType('QIAamp PowerFecal Pro DNA Kit opened', 'PCR reaction', 'pcr')).toBe(false);
    expect(kitMatchesWorkType('Qubit dsDNA HS Assay kit, 100 Assays', 'PCR reaction', 'pcr')).toBe(false);
  });
});
