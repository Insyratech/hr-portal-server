import { describe, expect, it } from 'vitest';
import {
  isDepcName,
  isDnaTemplateName,
  isMasterMixStockName,
  isNfwName,
  isPrimerName,
  pcrPrimerAssayNote,
  resolvePcrPrimerAssay,
} from './pcr-usage';

describe('PCR catalog roles', () => {
  it('separates nuclease-free water from DEPC', () => {
    expect(isNfwName('Nuclease-Free Water')).toBe(true);
    expect(isNfwName('DEPC-treated water')).toBe(false);
    expect(isDepcName('DEPC-treated water')).toBe(true);
  });

  it('recognises primers, DNA templates, and master mix stock', () => {
    expect(isPrimerName('TPMT Primers')).toBe(true);
    expect(isDnaTemplateName('Positive Control DNA')).toBe(true);
    expect(isDnaTemplateName('GCC BIOTECH control DNA template')).toBe(true);
    expect(isDnaTemplateName('Taq DNA Polymerase')).toBe(false);
    expect(isDnaTemplateName('100bp DNA LADDER')).toBe(false);
    expect(isDnaTemplateName('SYBR Safe DNA gel stain')).toBe(false);
    expect(isDnaTemplateName('Qubit dsDNA HS Buffer')).toBe(false);
    expect(isMasterMixStockName('HRM Master Mix')).toBe(true);
    expect(isMasterMixStockName('HotStart Taq DNA Polymerase (NEB)')).toBe(true);
    expect(isMasterMixStockName('10X TAQ REACTION BUFFER')).toBe(false);
    expect(isMasterMixStockName('HEMOKLENTAQ DNA POLYMERASE KIT')).toBe(false);
    expect(isMasterMixStockName('BLUNT/TA LIGASE MASTERMIX')).toBe(false);
    expect(isMasterMixStockName('LEO MASTERMIX 2X HIGH GC')).toBe(true);
  });
});

describe('PCR primer assay', () => {
  const primer = { lotId: 'lot-1', volumePerReaction: 1 };

  it('skips assay fields when no primer was used', () => {
    expect(resolvePcrPrimerAssay({ primerUsed: false })).toEqual({
      assay: null,
      targetCount: 0,
      primers: [],
      targets: [],
    });
  });

  it('requires one primer for singleplex', () => {
    expect(
      resolvePcrPrimerAssay({
        primerUsed: true,
        primerAssay: 'singleplex',
        primers: [primer],
      }),
    ).toEqual({ assay: 'singleplex', targetCount: 1, primers: [primer], targets: [] });
    expect(() =>
      resolvePcrPrimerAssay({
        primerUsed: true,
        primerAssay: 'singleplex',
        primers: [primer, { lotId: 'lot-2', volumePerReaction: 1 }],
      }),
    ).toThrow('Singleplex uses one primer.');
  });

  it('requires one primer per selected multiplex target', () => {
    const resolved = resolvePcrPrimerAssay({
      primerUsed: true,
      primerAssay: 'multiplex',
      primerTargetCount: 2,
      primers: [
        { lotId: 'lot-2', volumePerReaction: 0.5, target: 'IC 225bp' },
        { lotId: 'lot-1', volumePerReaction: 1, target: 'Target 5' },
      ],
    });
    expect(resolved.targetCount).toBe(2);
    expect(resolved.targets).toEqual(['Target 5', 'IC 225bp']);
    expect(resolved.primers.map((row) => row.lotId)).toEqual(['lot-1', 'lot-2']);
    expect(() =>
      resolvePcrPrimerAssay({
        primerUsed: true,
        primerAssay: 'multiplex',
        primerTargetCount: 1,
        primers: [{ ...primer, target: 'Target 1' }],
      }),
    ).toThrow('Multiplex needs 2 to 20 targets.');
    expect(() =>
      resolvePcrPrimerAssay({
        primerUsed: true,
        primerAssay: 'multiplex',
        primerTargetCount: 2,
        primers: [
          { ...primer, target: 'Target 1' },
          { lotId: 'lot-2', volumePerReaction: 0.5, target: 'Target 1' },
        ],
      }),
    ).toThrow('Target 1 is selected more than once.');
    expect(pcrPrimerAssayNote('multiplex', 2, ['Target 5', 'IC 225bp'])).toBe(
      'Multiplex · 2 targets · Target 5, IC 225bp',
    );
  });
});
