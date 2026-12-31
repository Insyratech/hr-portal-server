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
    expect(isDnaTemplateName('GCC BIOTECH control DNA template')).toBe(true);
    expect(isDnaTemplateName('Taq DNA Polymerase')).toBe(false);
    expect(isDnaTemplateName('100bp DNA LADDER')).toBe(false);
    expect(isDnaTemplateName('SYBR Safe DNA gel stain')).toBe(false);
    expect(isDnaTemplateName('Qubit dsDNA HS Buffer')).toBe(false);
    expect(isMasterMixStockName('HRM Master Mix')).toBe(true);
    expect(isMasterMixStockName('HotStart Taq DNA Polymerase (NEB)')).toBe(true);
    expect(isMasterMixStockName('10X TAQ REACTION BUFFER')).toBe(false);
    expect(isMasterMixStockName('HEMOKLENTAQ DNA POLYMERASE KIT')).toBe(false);
    expect(isMasterMixStockName('BLUNT/TA LIGASE MASTERMIX')).toBe(false);
    expect(isMasterMixStockName('LEO MASTERMIX 2X HIGH GC')).toBe(true);
  });
});
