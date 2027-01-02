import { describe, expect, it } from 'vitest';
import { dnaSampleNotes, parseDnaSampleEntry } from './dna-samples';

describe('DNA sample entry', () => {
  it('keeps volume blank as unrecorded and stores the NanoDrop values', () => {
    const parsed = parseDnaSampleEntry({
      sampleId: ' 1820 ',
      batch: 'OneDNA · Patient samples',
      concentration: '152.3',
      a260a280: '1.62',
      a260a230: '0.15',
      volumeUl: '',
    });
    expect(parsed).toMatchObject({
      sampleId: '1820',
      batch: 'OneDNA · Patient samples',
      volumeUl: null,
    });
    expect(dnaSampleNotes(parsed)).toBe(
      'DNA sample entry. Sample: 1820. Batch: OneDNA · Patient samples. Volume not recorded. Concentration: 152.3. A260/A280: 1.62. A260/A230: 0.15.',
    );
  });

  it('records a measured volume when one is entered', () => {
    const parsed = parseDnaSampleEntry({
      sampleId: 'K1',
      batch: 'Kamineni samples',
      volumeUl: '12.5',
    });
    expect(parsed.volumeUl).toBe(12.5);
    expect(dnaSampleNotes(parsed)).toContain('Volume: 12.5 ul.');
  });

  it('rejects a missing sample ID or batch', () => {
    expect(() => parseDnaSampleEntry({ sampleId: '', batch: 'Validation' })).toThrow('Sample ID is required.');
    expect(() => parseDnaSampleEntry({ sampleId: '1139', batch: '' })).toThrow('Batch is required.');
  });
});
