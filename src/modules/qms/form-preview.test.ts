import { describe, expect, it } from 'vitest';
import { findFormTemplate, QMS_FORM_TEMPLATES } from './form-templates';
import { blankFormPayload, renderFormTemplatePreview } from './form-preview';
import { findPolicyDocument, policyDocumentId, QMS_POLICY_DOCUMENTS } from './policy-documents';
import { renderPolicyPdf } from './policy-pdf';

describe('QMS template preview', () => {
  it('builds a blank payload for every fillable form template', () => {
    for (const template of QMS_FORM_TEMPLATES) {
      if (
        template.code === 'REAGENT_BMR' ||
        template.code === 'TESTING_BMR' ||
        template.code === 'PRODUCTION_BMR' ||
        template.code === 'ASSAY_SPECIFIC_QC' ||
        template.code === 'EXPERIMENT_PLANNING_SHEET' ||
        template.code === 'BATCH_COVER_LETTER' ||
        template.code === 'BATCH_ID_GENERATION' ||
        template.code === 'FILE_CLOSURE_CERTIFICATE' ||
        template.code === 'TESTING_CONSUMABLES' ||
        template.code === 'PGX_AUTOMATED_EXTRACTION' ||
        template.code === 'PGX_MANUAL_EXTRACTION' ||
        template.code === 'DAILY_SAMPLE_PROCESSING_REPORT' ||
        template.code === 'CHANGE_CONTROL_FORM'
      ) {
        expect(blankFormPayload(template)).toBeNull();
        continue;
      }
      expect(blankFormPayload(template)?.kind).toBeTruthy();
    }
  });

  it('renders a blank PDF for every form template', async () => {
    const supabase = {
      from() {
        return {
          select() {
            return this;
          },
          eq() {
            return Promise.resolve({ data: [], error: null });
          },
          order() {
            return Promise.resolve({ data: [], error: null });
          },
          maybeSingle() {
            return Promise.resolve({ data: null, error: null });
          },
        };
      },
    };

    for (const template of QMS_FORM_TEMPLATES) {
      const pdf = await renderFormTemplatePreview(
        supabase as never,
        template,
        { fileNumber: '30M/26-27/M/HR/012', documentId: '30M/26-27/M/HR/012/001' },
      );
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
      expect(pdf.byteLength).toBeGreaterThan(500);
    }
  });

  it('renders each policy preview with its mapped document ID', () => {
    for (const policy of QMS_POLICY_DOCUMENTS) {
      const fileNumber =
        policy.departmentCode === 'HR' ? '30M/26-27/M/HR/013' : '30M/26-27/M/FIN/001';
      const documentId = policyDocumentId(fileNumber, policy.version);
      const pdf = renderPolicyPdf(findPolicyDocument(policy.code)!, {
        fileNumber,
        documentId,
        purchasePolicyDocumentId: '30M/26-27/M/FIN/002/001',
      });
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    }
  });

  it('keeps the IT daily template available for preview', () => {
    expect(findFormTemplate('IT_DAILY_AUDIT_ROSTER')?.name).toContain('Daily');
  });
});
