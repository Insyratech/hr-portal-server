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
  { id: 'agarose', name: 'Agarose Special, Low EEO, for Molecular Biology', lotUnits: ['mg'] },
  { id: 'etbr', name: 'Ethidium bromide', lotUnits: ['g'] },
  { id: 'etbr-stock', name: 'Ethidium Bromide (10 mg/mL)', lotUnits: ['ml'] },
  { id: 'tae', name: '50X TAE', lotUnits: ['ml'] },
  { id: 'tae1x', name: '1X TAE', lotUnits: ['ml'] },
  { id: 'glycerol', name: 'Glycerol', lotUnits: ['ml'] },
  { id: 'glycerol-acs', name: 'Glycerol (Glycerine Anhydrous ACS)', lotUnits: ['ml'] },
  { id: 'glycerol-prep', name: 'Glycerol prepared', lotUnits: ['ml'] },
  { id: 'milli', name: 'Milli Q water', lotUnits: ['ml'] },
  { id: 'nfw', name: 'Nuclease-Free Water', lotUnits: ['ml'] },
  { id: 'kcl', name: 'Potassium Chloride', lotUnits: ['g'] },
  { id: 'kcl-q', name: 'Potassium chloride Qualikems', lotUnits: ['g'] },
  { id: 'nacl-acs', name: 'Sodium Chloride ACS, 99.9%', lotUnits: ['g'] },
  { id: 'nacl-exi', name: 'Sodium Chloride ExiPlus, Multi-Compendial, 99.9%', lotUnits: ['g'] },
  { id: 'orange', name: 'Orange G', lotUnits: ['g'] },
  { id: 'orange-dye', name: 'Orange G loading dye', lotUnits: ['ml'] },
  { id: 'tbe', name: '10X TBE', lotUnits: ['ml'] },
  { id: 'tween5', name: '5% Tween 20', lotUnits: ['ml'] },
  { id: 'tween', name: 'Polysorbate 20 (Tween 20) extrapure', lotUnits: ['ml'] },
  { id: 'sds10', name: '10% SDS', lotUnits: ['ml'] },
  { id: 'sds', name: 'Sodium Lauryl Sulphate (SDS, SLS) for molecular biology, 99%', lotUnits: ['g'] },
  { id: 'edta05', name: '0.5 M EDTA', lotUnits: ['ml'] },
  { id: 'tris2m', name: '2M Tris HCl buffer pH 8', lotUnits: ['ml'] },
  { id: 'aps', name: 'Ammonium persulphate', lotUnits: ['g'] },
  { id: 'bis', name: 'N,N-Methylene bisacrylamide', lotUnits: ['g'] },
  { id: 'acetic', name: 'Acetic Acid Glacial ACS, 99.9%', lotUnits: ['ml'] },
  { id: 'naoh', name: 'Sodium Hydroxide Pellets, ExiPlus, Multi-Compendial, 97%', lotUnits: ['g'] },
  { id: 'depc', name: 'DEPC', lotUnits: ['ml'] },
  { id: 'xc', name: '3% Xylene Cyanol', lotUnits: ['ml'] },
  { id: 'pbs', name: '1X PBS', lotUnits: ['ml'] },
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

  it('matches gel agarose, 1X TAE, and EtBr stock to the prepared Inside lab items', () => {
    expect(matchLabCatalogItem('Agarose', 'g', stock)).toBe('agarose');
    expect(matchLabCatalogItem('Agarose powder', 'g', stock)).toBe('agarose');
    expect(matchLabCatalogItem('EtBr', 'µL', stock)).toBe('etbr-stock');
    expect(matchLabCatalogItem('Ethidium Bromide powder', 'mg', stock)).toBe('etbr');
    expect(matchLabCatalogItem('1X TAE Buffer', 'mL', stock)).toBe('tae1x');
    expect(matchLabCatalogItem('1X TAE', 'mL', stock)).toBe('tae1x');
  });

  it('prefers the exact catalog name when sibling names also start with it', () => {
    expect(matchLabCatalogItem('Glycerol', 'mL', stock)).toBe('glycerol');
    expect(matchLabCatalogItem('Potassium Chloride', 'g', stock)).toBe('kcl');
    expect(matchLabCatalogItem('Orange G', 'mg', stock)).toBe('orange');
  });

  it('matches recipe wording to the Inside lab catalog name', () => {
    expect(matchLabCatalogItem('Milli-Q Water', 'mL', stock)).toBe('milli');
    expect(matchLabCatalogItem('Autoclaved Milli-Q Water', 'L', stock)).toBe('milli');
    expect(matchLabCatalogItem('NFW (Nuclease-Free Water)', 'mL', stock)).toBe('nfw');
    expect(matchLabCatalogItem('Nuclease-free Water', 'L', stock)).toBe('nfw');
    expect(matchLabCatalogItem('10X TBE Buffer', 'mL', stock)).toBe('tbe');
    expect(matchLabCatalogItem('5% Tween-20', 'mL', stock)).toBe('tween5');
    expect(matchLabCatalogItem('Tween 20', 'mL', stock)).toBe('tween');
    expect(matchLabCatalogItem('10% SDS solution', 'µL', stock)).toBe('sds10');
    expect(matchLabCatalogItem('SDS powder', 'g', stock)).toBe('sds');
    expect(matchLabCatalogItem('0.5M EDTA', 'µL', stock)).toBe('edta05');
    expect(matchLabCatalogItem('2M Tris HCl (pH 8)', 'mL', stock)).toBe('tris2m');
    expect(matchLabCatalogItem('Ammonium Persulfate (APS)', 'g', stock)).toBe('aps');
    expect(matchLabCatalogItem('Bisacrylamide', 'g', stock)).toBe('bis');
    expect(matchLabCatalogItem('Glacial Acetic Acid', 'mL', stock)).toBe('acetic');
    expect(matchLabCatalogItem('Sodium Hydroxide (NaOH) pellets', 'g', stock)).toBe('naoh');
    expect(matchLabCatalogItem('Concentrated DEPC', 'mL', stock)).toBe('depc');
    expect(matchLabCatalogItem('3% Xylene Cyanol solution', 'µL', stock)).toBe('xc');
    expect(matchLabCatalogItem('1X PBS', 'mL', stock)).toBe('pbs');
  });

  it('does not guess when two convertible items fit', () => {
    const both = [
      ...stock,
      { id: 'agarose-low', name: 'Agarose Low Melting for molecular biology', lotUnits: ['g'] },
    ];
    expect(matchLabCatalogItem('Agarose', 'g', both)).toBeNull();
    expect(matchLabCatalogItem('Sodium Chloride', 'g', stock)).toBeNull();
    expect(matchLabCatalogItem('EDTA', 'g', stock)).toBeNull();
    expect(matchLabCatalogItem('2M Tris HCl pH 8.5', 'mL', stock)).toBeNull();
    expect(matchLabCatalogItem('Ethanol', 'mL', stock)).toBeNull();
    expect(
      matchLabCatalogItem('HotStart Taq DNA Polymerase (TaKaRa)', 'µL', [
        ...stock,
        { id: 'takara-dntp', name: 'TAKARA dNTP Mixture SD6889', lotUnits: ['ul'] },
      ]),
    ).toBeNull();
  });
});
