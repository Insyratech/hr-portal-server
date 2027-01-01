import { describe, expect, it } from 'vitest';
import { isMasterMixLotName } from './master-mix-lots';

describe('isMasterMixLotName', () => {
  it('matches master mix products and leaves polymerase and buffers out', () => {
    expect(isMasterMixLotName('LEO PRIME 2X MASTERMIX')).toBe(true);
    expect(isMasterMixLotName('HRM Master Mix')).toBe(true);
    expect(isMasterMixLotName('Taq DNA Polymerase')).toBe(false);
    expect(isMasterMixLotName('10X TAQ REACTION BUFFER')).toBe(false);
  });
});
