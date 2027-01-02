import { describe, expect, it } from 'vitest';
import { combineLotVolumes } from './item-lots';

describe('combineLotVolumes', () => {
  it('adds gram and milligram bottles in the catalog gram unit', () => {
    expect(
      combineLotVolumes(
        [
          { unit: 'g', remainingQty: 0.4, receivedQty: 1 },
          { unit: 'mg', remainingQty: 346120, receivedQty: 349600 },
        ],
        'grams',
      ),
    ).toEqual({
      volumeLabel: '346.52 / 350.6 g',
      unit: 'g',
      remainingQty: 346.52,
      receivedQty: 350.6,
    });
  });

  it('adds millilitre spellings into one catalog volume', () => {
    expect(
      combineLotVolumes(
        [
          { unit: 'ml', remainingQty: 10, receivedQty: 10 },
          { unit: 'mL', remainingQty: 2.5, receivedQty: 5 },
        ],
        'ml',
      ),
    ).toEqual({
      volumeLabel: '12.5 / 15 ml',
      unit: 'ml',
      remainingQty: 12.5,
      receivedQty: 15,
    });
  });

  it('keeps units that cannot convert on separate totals', () => {
    expect(
      combineLotVolumes(
        [
          { unit: 'kit', remainingQty: 1, receivedQty: 1 },
          { unit: 'mL', remainingQty: 4, receivedQty: 4 },
        ],
        'kit',
      ),
    ).toEqual({
      volumeLabel: '1 / 1 kit, 4 / 4 ml',
      unit: '',
      remainingQty: 0,
      receivedQty: 0,
    });
  });
});
