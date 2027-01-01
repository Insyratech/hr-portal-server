import { describe, expect, it } from 'vitest';
import {
  amountToMl,
  isDistilledWaterName,
  normalizeLabCode,
  parseDistilledWaterUnit,
  parsePreparedAt,
} from './distilled-water-service';

describe('distilled water helpers', () => {
  it('trims the typed lab code', () => {
    expect(normalizeLabCode('  DW  12 ')).toBe('DW 12');
  });

  it('accepts mL and L and converts the amount to mL', () => {
    expect(parseDistilledWaterUnit('ml')).toBe('mL');
    expect(parseDistilledWaterUnit('L')).toBe('L');
    expect(amountToMl(2, 'L')).toBe(2000);
    expect(amountToMl(400, 'mL')).toBe(400);
  });

  it('recognizes the distilled water catalog name', () => {
    expect(isDistilledWaterName(' Distilled water ')).toBe(true);
    expect(isDistilledWaterName('Milli Q water')).toBe(false);
  });

  it('reads a preparation time without a zone as IST', () => {
    expect(parsePreparedAt('2027-01-01T09:24', new Date('2027-01-01T04:00:00.000Z'))).toBe(
      '2027-01-01T03:54:00.000Z',
    );
  });
});
