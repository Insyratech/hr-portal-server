import { describe, expect, it } from 'vitest';
import {
  isMissingManufacturerLot,
  normalizeInternalCode,
  normalizeLabId,
  requireLotOrLabId,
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

describe('requireLotOrLabId', () => {
  it('accepts a lot number with a blank Lab ID', () => {
    expect(requireLotOrLabId('8966561', '')).toEqual({ lotNumber: '8966561', labId: '' });
  });

  it('accepts a Lab ID when the lot number is missing', () => {
    expect(requireLotOrLabId('', ' LAB-0142 ')).toEqual({ lotNumber: 'NA', labId: 'LAB-0142' });
    expect(normalizeLabId('  MM-7 ')).toBe('MM-7');
  });

  it('requires a lot number or a Lab ID', () => {
    expect(() => requireLotOrLabId('', '')).toThrow('Enter the lot number or the Lab ID.');
    expect(() => requireLotOrLabId('NA', '  ')).toThrow('Enter the lot number or the Lab ID.');
  });
});
