import { describe, expect, it } from 'vitest';
import { canRelabelLotUnit, lotAdjustUnitChoices } from './lab-units';

describe('lot unit correction', () => {
  it('lets a measured lot move between mg, g, ul, ml, and l', () => {
    expect(lotAdjustUnitChoices('ml')).toEqual(['mg', 'g', 'ul', 'ml', 'l']);
    expect(canRelabelLotUnit('ml', 'ul')).toBe(true);
    expect(canRelabelLotUnit('mL', 'ul')).toBe(true);
  });

  it('keeps a counted lot on its current unit', () => {
    expect(lotAdjustUnitChoices('pcs (Pieces)')).toEqual(['pcs (Pieces)']);
    expect(canRelabelLotUnit('pcs (Pieces)', 'ml')).toBe(false);
    expect(canRelabelLotUnit('pcs (Pieces)', 'pcs (Pieces)')).toBe(true);
  });
});
