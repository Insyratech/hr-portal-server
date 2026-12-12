import { describe, expect, it } from 'vitest';
import {
  classifyShiftFoodKind,
  computeShiftFoodAllowance,
  countShiftFoodDays,
  otherWithShiftFoodAllowance,
} from './shift-food-allowance';

describe('classifyShiftFoodKind', () => {
  it('matches Morning / Evening / Night only', () => {
    expect(classifyShiftFoodKind('Morning')).toBe('morning');
    expect(classifyShiftFoodKind('evening shift')).toBe('evening');
    expect(classifyShiftFoodKind('Night')).toBe('night');
    expect(classifyShiftFoodKind('General')).toBeNull();
    expect(classifyShiftFoodKind('Flexible 9H')).toBeNull();
    expect(classifyShiftFoodKind(null)).toBeNull();
  });
});

describe('countShiftFoodDays / computeShiftFoodAllowance', () => {
  const days = [
    { status: 'PRESENT', shift_name: 'Morning' },
    { status: 'LATE', shift_name: 'Morning' },
    { status: 'HALF_DAY', shift_name: 'Evening' },
    { status: 'ABSENT', shift_name: 'Morning' },
    { status: 'PRESENT', shift_name: 'Night' },
    { status: 'PRESENT', shift_name: 'Night' },
    { status: 'WEEK_OFF', shift_name: 'Night' },
    { status: 'PRESENT', shift_name: 'General' },
  ];

  it('counts only present/worked days on Morning/Evening/Night', () => {
    expect(countShiftFoodDays(days)).toEqual({
      morningDays: 2,
      eveningDays: 1,
      nightDays: 2,
    });
  });

  it('applies ₹50 / ₹100 / 2.5% of basic per night day', () => {
    const result = computeShiftFoodAllowance({ days, basic: 20_000 });
    expect(result.morningAmount).toBe(100);
    expect(result.eveningAmount).toBe(100);
    expect(result.nightAmount).toBe(1_000); // 2 × (20000 × 0.025)
    expect(result.amount).toBe(1_200);
  });

  it('adds onto master Other', () => {
    expect(otherWithShiftFoodAllowance(200, 1_200)).toBe(1_400);
  });
});
