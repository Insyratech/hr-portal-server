import { describe, expect, it } from 'vitest';
import {
  defaultUserAddedMeasuredUnit,
  normalizeCatalogName,
  normalizeCatalogNumber,
} from './user-added-service';
import { isMissingUserAddedTable, isUserAddedRole } from './user-added-roles';

describe('user-added inventory helpers', () => {
  it('defaults primer and DNA adds to ul', () => {
    expect(defaultUserAddedMeasuredUnit('primer')).toBe('ul');
    expect(defaultUserAddedMeasuredUnit('dna')).toBe('ul');
    expect(defaultUserAddedMeasuredUnit('depc')).toBe('ml');
    expect(defaultUserAddedMeasuredUnit('catalog')).toBe('ml');
  });

  it('normalizes catalogue numbers for lookup', () => {
    expect(normalizeCatalogNumber('  1840  21473 ')).toBe('1840 21473');
    expect(normalizeCatalogNumber('')).toBe('');
  });

  it('normalizes item names for lookup', () => {
    expect(normalizeCatalogName('  1X   TAE ')).toBe('1X TAE');
    expect(normalizeCatalogName('')).toBe('');
  });

  it('accepts only known add-item roles', () => {
    expect(isUserAddedRole('master_mix')).toBe(true);
    expect(isUserAddedRole('employee')).toBe(false);
  });

  it('detects a missing tracking table', () => {
    expect(isMissingUserAddedTable({ code: '42P01', message: 'relation does not exist' })).toBe(true);
    expect(
      isMissingUserAddedTable({
        message: "Could not find the table 'public.inventory_user_added_items' in the schema cache",
      }),
    ).toBe(true);
    expect(isMissingUserAddedTable({ message: 'duplicate key' })).toBe(false);
  });
});
