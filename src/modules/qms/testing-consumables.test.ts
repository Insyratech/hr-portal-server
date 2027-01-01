import { describe, expect, it } from 'vitest';
import {
  emptyTestingConsumablesPayload,
  parseTestingConsumablesPayload,
  restoreTestingConsumablesPayload,
} from './testing-consumables';
import {
  emptyTestingConsumablesPdfData,
  renderTestingConsumablesPdf,
} from './testing-consumables-pdf';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('Testing consumables parsers', () => {
  it('restores a newly started draft with the 14 paper rows', () => {
    const restored = restoreTestingConsumablesPayload(
      emptyTestingConsumablesPayload('Shivam', 'Testing head'),
      'Shivam',
      'Testing head',
    );
    expect(restored.items).toHaveLength(14);
    expect(restored.items[0]?.catalogNumber).toBe('521000');
    expect(restored.verifiedDesignation).toBe('Testing head');
    expect(() => parseTestingConsumablesPayload(emptyTestingConsumablesPayload('Shivam'), true)).toThrow(
      'Ref ID is required.',
    );
  });

  it('accepts a complete form with typed or selected Ref ID and quantities', () => {
    const started = emptyTestingConsumablesPayload('Shivam', 'Testing head');
    const parsed = parseTestingConsumablesPayload(
      {
        ...started,
        refId: '30M/26-27/TEST/RPT/001',
        batchId: '30M-GB-27-001',
        formDate: '2027-01-01',
        items: started.items.map((item) => ({ ...item, quantity: '2' })),
        verifiedName: 'Shivam',
        verifiedDesignation: 'Testing head',
      },
      true,
    );
    expect(parsed.refId).toBe('30M/26-27/TEST/RPT/001');
    expect(parsed.items).toHaveLength(14);
    expect(parsed.items[13]?.quantity).toBe('2');
  });
});

describe('Testing consumables PDF', () => {
  it('maps the controlled File ID and Document ID format', () => {
    const template = findFormTemplate('TESTING_CONSUMABLES');
    expect(template).toBeTruthy();
    expect(template?.name).toBe('Testing Consumables');
    expect(formatDocumentId(template!, '30M/26-27/TEST/RPT/014', 1)).toBe(
      '30M/26-27/TEST/RPT/014/TC/001',
    );
    const pdf = renderTestingConsumablesPdf(
      template!,
      emptyTestingConsumablesPdfData(
        { documentId: '30M/26-27/TEST/RPT/014/TC/001', fileNumber: '30M/26-27/TEST/RPT/014' },
        '01',
      ),
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.byteLength).toBeGreaterThan(500);
  });
});
