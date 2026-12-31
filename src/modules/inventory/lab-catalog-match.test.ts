import { describe, expect, it } from 'vitest';
import { matchLabCatalogItem, type LabCatalogMatchCandidate } from './lab-catalog-match';

const stock: LabCatalogMatchCandidate[] = [
  { id: 'pk', name: 'Proteinase K', lotUnits: ['g'] },
  { id: 'pks', name: 'Proteinase K solution', lotUnits: ['ml'] },
  { id: 'digest', name: 'Digestion buffer', lotUnits: ['ml'] },
  { id: 'beads', name: 'Magnetic beads Himedia', lotUnits: ['ml'] },
  { id: 'strep', name: 'Hydrophilic streptavidin magnetic beads', lotUnits: ['mg'] },
  { id: 'wash1', name: 'Wash buffer 1', lotUnits: ['ml'] },
  { id: 'wash-new', name: 'New Wash Buffer-1', lotUnits: ['ml'] },
  { id: 'wash2', name: 'Wash Buffer II', lotUnits: ['ml'] },
  { id: 'elution', name: 'Elution buffer', lotUnits: ['ul'] },
  { id: 'agarose', name: 'Agarose Special, Low EEO, for Molecular Biology', lotUnits: ['g'] },
  { id: 'etbr', name: 'Ethidium bromide', lotUnits: ['ml'] },
  { id: 'tae', name: '50X TAE', lotUnits: ['ml'] },
];

describe('matchLabCatalogItem', () => {
  it('matches extraction components that have one convertible Inside lab item', () => {
    expect(matchLabCatalogItem('Proteinase K', 'µL', stock)).toBe('pks');
    expect(matchLabCatalogItem('Digestion Buffer', 'µL', stock)).toBe('digest');
    expect(matchLabCatalogItem('Magnetic beads', 'µL', stock)).toBe('beads');
    expect(matchLabCatalogItem('Wash buffer 1', 'µL', stock)).toBe('wash1');
    expect(matchLabCatalogItem('Wash buffer 2', 'µL', stock)).toBe('wash2');
    expect(matchLabCatalogItem('Elution buffer', 'µL', stock)).toBe('elution');
  });

  it('matches gel agarose and EtBr, and leaves 1X TAE unmatched', () => {
    expect(matchLabCatalogItem('Agarose', 'g', stock)).toBe('agarose');
    expect(matchLabCatalogItem('EtBr', 'µL', stock)).toBe('etbr');
    expect(matchLabCatalogItem('1X TAE Buffer', 'mL', stock)).toBeNull();
  });

  it('does not guess when two convertible items fit', () => {
    const both = [
      ...stock,
      { id: 'agarose-low', name: 'Agarose Low Melting for molecular biology', lotUnits: ['g'] },
    ];
    expect(matchLabCatalogItem('Agarose', 'g', both)).toBeNull();
  });
});
