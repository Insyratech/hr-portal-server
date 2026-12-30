import { describe, expect, it } from 'vitest';
import { isGlasswareCategory, isKitCategory, normalizeKitComponents } from './lot-receipt';

describe('lot receipt helpers', () => {
  it('recognises kit and glassware categories', () => {
    expect(isKitCategory('KITS', 'Kits')).toBe(true);
    expect(isKitCategory('REAGENTS', 'Reagents')).toBe(false);
    expect(isGlasswareCategory('GLASSWARE', 'Glassware')).toBe(true);
  });

  it('requires a name on every kit component', () => {
    expect(() => normalizeKitComponents([{ name: '  ' }])).toThrow(/component 1/i);
    expect(normalizeKitComponents([{ name: 'Master mix', mkuId: 'MKU-1', refId: 'REF-9' }])).toEqual([
      {
        sort_order: 1,
        name: 'Master mix',
        mku_id: 'MKU-1',
        ref_id: 'REF-9',
        catalogue_id: '',
        lot_number: '',
        batch_number: '',
      },
    ]);
  });
});
