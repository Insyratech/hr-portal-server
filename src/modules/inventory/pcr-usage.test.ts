import { describe, expect, it } from 'vitest';
import {
  isDepcName,
  isDnaTemplateName,
  isMasterMixStockName,
  isNfwName,
  isPrimerName,
} from './pcr-usage';

describe('PCR catalog roles', () => {
  it('separates nuclease-free water from DEPC', () => {
    expect(isNfwName('Nuclease-Free Water')).toBe(true);
    expect(isNfwName('DEPC-treated water')).toBe(false);
    expect(isDepcName('DEPC-treated water')).toBe(true);
  });

  it('recognises primers, DNA templates, and master mix stock', () => {
    expect(isPrimerName('TPMT Primers')).toBe(true);
    expect(isDnaTemplateName('Positive Control DNA')).toBe(true);
    expect(isDnaTemplateName('Taq DNA Polymerase')).toBe(false);
    expect(isDnaTemplateName('100bp DNA LADDER')).toBe(false);
    expect(isMasterMixStockName('HRM Master Mix')).toBe(true);
    expect(isMasterMixStockName('HotStart Taq DNA Polymerase (NEB)')).toBe(true);
    expect(isMasterMixStockName('10X TAQ REACTION BUFFER')).toBe(false);
  });
});
