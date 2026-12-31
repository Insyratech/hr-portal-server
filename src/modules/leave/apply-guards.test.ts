import { describe, expect, it } from 'vitest';
import { COMPANY_DAILY_LEAVE_CAP } from './apply-guards';

describe('apply guards', () => {
  it('caps approved leave at two people per day', () => {
    expect(COMPANY_DAILY_LEAVE_CAP).toBe(2);
  });
});
