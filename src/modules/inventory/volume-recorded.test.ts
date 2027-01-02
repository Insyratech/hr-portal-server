import { describe, expect, it } from 'vitest';
import { bottleIsActive, formatBottleVolume, volumeIsRecorded } from './volume-recorded';

describe('volume recorded', () => {
  it('treats a missing flag as a measured volume', () => {
    expect(volumeIsRecorded(undefined)).toBe(true);
    expect(volumeIsRecorded(true)).toBe(true);
    expect(volumeIsRecorded(false)).toBe(false);
  });

  it('keeps an unmeasured tube active', () => {
    expect(bottleIsActive('active', 0, false)).toBe(true);
    expect(bottleIsActive('active', 0, true)).toBe(false);
    expect(bottleIsActive('depleted', 0, false)).toBe(false);
  });

  it('labels an unmeasured tube without showing zero volume', () => {
    expect(formatBottleVolume(0, 0, 'ul', false)).toBe('Volume not recorded');
    expect(formatBottleVolume(0.8, 5, 'ul', true)).toBe('0.8 / 5 ul');
  });
});
