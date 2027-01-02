import { describe, expect, it } from 'vitest';
import { normalizeCompensation } from './master';

describe('normalizeCompensation', () => {
  it('stores Basic and derives HRA and Special, with Fuel at 0', () => {
    const saved = normalizeCompensation(
      { basic: 6_000, da: 0, hra: 0, fuel: 0, incentives: 100, effectiveFrom: '2026-11-26' },
      '2027-01-02',
    );
    expect(saved.basic).toBe(6_000);
    expect(saved.hra).toBe(3_000);
    expect(saved.da).toBe(3_000);
    expect(saved.fuel).toBe(0);
    expect(saved.incentives).toBe(100);
    expect(saved.effectiveFrom).toBe('2026-11-26');
  });
});
