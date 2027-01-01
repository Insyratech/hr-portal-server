import { describe, expect, it } from 'vitest';
import {
  formatReorderDetail,
  isBelowReorderLevel,
  remainingPercent,
  reorderPriority,
  reorderUsageNote,
  usageWindowDays,
} from './alert-reorder';

describe('isBelowReorderLevel', () => {
  it('alerts a 50 g box with 5 g left and not with 30 g left', () => {
    expect(isBelowReorderLevel(5, 50)).toBe(true);
    expect(isBelowReorderLevel(30, 50)).toBe(false);
  });

  it('alerts a 500 g box below 150 g and not at 150 g', () => {
    expect(isBelowReorderLevel(149, 500)).toBe(true);
    expect(isBelowReorderLevel(150, 500)).toBe(false);
    expect(isBelowReorderLevel(99, 500)).toBe(true);
  });

  it('does not alert at exactly 30 percent', () => {
    expect(isBelowReorderLevel(15, 50)).toBe(false);
    expect(isBelowReorderLevel(14.9999, 50)).toBe(true);
  });

  it('does not alert a full small bottle', () => {
    expect(isBelowReorderLevel(3, 3)).toBe(false);
    expect(isBelowReorderLevel(10, 10)).toBe(false);
  });

  it('uses pack counts the same way', () => {
    expect(isBelowReorderLevel(2, 10)).toBe(true);
    expect(isBelowReorderLevel(3, 10)).toBe(false);
    expect(isBelowReorderLevel(5, 15)).toBe(false);
  });

  it('alerts when the lot or pack is empty', () => {
    expect(isBelowReorderLevel(0, 10)).toBe(true);
    expect(isBelowReorderLevel(0, 50)).toBe(true);
  });

  it('skips invalid quantities', () => {
    expect(isBelowReorderLevel(-1, 50)).toBe(false);
    expect(isBelowReorderLevel(5, 0)).toBe(false);
    expect(isBelowReorderLevel(Number.NaN, 50)).toBe(false);
  });
});

describe('reorderPriority', () => {
  it('is less urgent when there is no recent use', () => {
    expect(
      reorderPriority({
        remaining: 5,
        issuedInWindow: 0,
        windowDays: 15,
        velocityDays: 15,
      }),
    ).toBe('low');
  });

  it('is high when recent use would empty the stock inside the velocity window', () => {
    expect(
      reorderPriority({
        remaining: 5,
        issuedInWindow: 15,
        windowDays: 15,
        velocityDays: 15,
      }),
    ).toBe('high');
  });

  it('is less urgent when recent use is slow', () => {
    expect(
      reorderPriority({
        remaining: 5,
        issuedInWindow: 1,
        windowDays: 15,
        velocityDays: 15,
      }),
    ).toBe('low');
  });

  it('is high when the stock is empty after recent use', () => {
    expect(
      reorderPriority({
        remaining: 0,
        issuedInWindow: 4,
        windowDays: 50,
        velocityDays: 50,
      }),
    ).toBe('high');
  });
});

describe('usageWindowDays', () => {
  it('uses the catalog velocity window and falls back to 15 days', () => {
    expect(usageWindowDays(50)).toBe(50);
    expect(usageWindowDays(7)).toBe(7);
    expect(usageWindowDays(null)).toBe(15);
  });
});

describe('formatReorderDetail', () => {
  it('shows remaining against received quantity and the usage note', () => {
    expect(remainingPercent(5, 50)).toBe(10);
    expect(
      formatReorderDetail({
        subjectCode: 'LAB-000007',
        remaining: 5,
        received: 50,
        unit: 'g',
        locationName: 'Inside lab',
        usageNote: reorderUsageNote({
          remaining: 5,
          issuedInWindow: 0,
          windowDays: 15,
          projectedDays: null,
          priority: 'low',
        }),
      }),
    ).toBe(
      'LAB-000007 has 5 g left of 50 g received (10%) · reorder below 30% · No recent use in the last 15 days — less urgent. · Inside lab',
    );
  });
});
