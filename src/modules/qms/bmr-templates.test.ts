import { describe, expect, it } from 'vitest';
import { BMR_CODE, isBmrCode, PRODUCTION_BMR_CODE, TESTING_BMR_CODE } from './bmr';
import { findFormTemplate, formatDocumentId } from './form-templates';

describe('BMR templates', () => {
  it('keeps one BMR for QC/Stores, Testing, and Production with department File IDs', () => {
    const reagent = findFormTemplate(BMR_CODE);
    const testing = findFormTemplate(TESTING_BMR_CODE);
    const production = findFormTemplate(PRODUCTION_BMR_CODE);

    expect(isBmrCode(BMR_CODE)).toBe(true);
    expect(isBmrCode(TESTING_BMR_CODE)).toBe(true);
    expect(isBmrCode(PRODUCTION_BMR_CODE)).toBe(true);
    expect(isBmrCode('ASSAY_SPECIFIC_QC')).toBe(false);

    expect(reagent?.departmentCode).toBe('QC_STORES');
    expect(testing?.departmentCode).toBe('TESTING');
    expect(production?.departmentCode).toBe('PRODUCTION');

    expect(formatDocumentId(reagent!, '30M/26-27/QAQC/REA/003', 1)).toBe(
      '30M/26-27/QAQC/REA/003/BMR/001',
    );
    expect(formatDocumentId(testing!, '30M/26-27/TEST/RPT/017', 1)).toBe(
      '30M/26-27/TEST/RPT/017/BMR/001',
    );
    expect(formatDocumentId(production!, '30M/26-27/PROD/001', 1)).toBe(
      '30M/26-27/PROD/001/BMR/001',
    );
  });
});
