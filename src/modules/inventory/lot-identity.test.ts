import { describe, expect, it } from 'vitest';
import {
  isMissingManufacturerLot,
  normalizeInternalCode,
  storedManufacturerLot,
} from './lot-identity';

describe('storedManufacturerLot', () => {
  it('stores NA when no lot or batch number is recorded', () => {
    expect(storedManufacturerLot('')).toBe('NA');
    expect(storedManufacturerLot('  ')).toBe('NA');
    expect(storedManufacturerLot('NA')).toBe('NA');
    expect(storedManufacturerLot('n/a')).toBe('NA');
    expect(storedManufacturerLot('INTERNAL')).toBe('NA');
    expect(storedManufacturerLot('INTERNAL-2')).toBe('NA');
  });

  it('keeps a real manufacturer lot', () => {
    expect(storedManufacturerLot(' 8966561 ')).toBe('8966561');
    expect(isMissingManufacturerLot('8966561')).toBe(false);
  });
});

describe('normalizeInternalCode', () => {
  it('keeps a lab-made code and trims spaces', () => {
    expect(normalizeInternalCode(' 30MGAROB1 ')).toBe('30MGAROB1');
    expect(normalizeInternalCode('')).toBe('');
  });
});
