import { describe, expect, it } from 'vitest';
import {
  findPolicyDocument,
  policyDocumentId,
  QMS_POLICY_DOCUMENTS,
  resolvePolicyText,
} from './policy-documents';
import { renderPolicyPdf } from './policy-pdf';

describe('QMS policy documents', () => {
  it('keeps a stable document ID for the current version', () => {
    expect(policyDocumentId('30M/26-27/M/HR/013', '001')).toBe('30M/26-27/M/HR/013/001');
    expect(policyDocumentId('30M/26-27/M/FIN/002', '002')).toBe('30M/26-27/M/FIN/002/002');
  });

  it('contains the four controlled policies and their source sections', () => {
    expect(QMS_POLICY_DOCUMENTS.map((document) => document.code)).toEqual([
      'EMPLOYEE_LEAVE_POLICY',
      'SALARY_POLICY',
      'FINANCE_POLICY',
      'PURCHASE_POLICY',
    ]);
    const leave = findPolicyDocument('EMPLOYEE_LEAVE_POLICY');
    const salary = findPolicyDocument('SALARY_POLICY');
    const finance = findPolicyDocument('FINANCE_POLICY');
    const purchase = findPolicyDocument('PURCHASE_POLICY');
    expect(leave?.blocks.some((block) => block.kind === 'heading' && block.text.includes('Half-day'))).toBe(
      true,
    );
    expect(
      leave?.blocks.some(
        (block) =>
          block.kind === 'table' &&
          block.rows.some((row) => row.some((cell) => cell.includes('2 days from January to March'))) &&
          block.rows.some((row) => row.some((cell) => cell.includes('3 days from January to March'))) &&
          block.rows.some((row) => row.some((cell) => cell.includes('carries forward to the next quarter'))),
      ),
    ).toBe(true);
    expect(
      salary?.blocks.some(
        (block) => block.kind === 'note' && block.text.includes('reputations'),
      ),
    ).toBe(true);
    expect(
      finance?.blocks.some(
        (block) =>
          block.kind === 'paragraph' && block.text.includes('{{PURCHASE_POLICY_DOCUMENT_ID}}'),
      ),
    ).toBe(true);
    expect(
      purchase?.blocks.some(
        (block) =>
          block.kind === 'table' &&
          block.rows.some((row) => row.some((cell) => cell.includes('purchase.30m@gmail.com'))),
      ),
    ).toBe(true);
    expect(resolvePolicyText('Purchase Policy ({{PURCHASE_POLICY_DOCUMENT_ID}})', {
      PURCHASE_POLICY_DOCUMENT_ID: '30M/26-27/M/FIN/002/001',
    })).toBe('Purchase Policy (30M/26-27/M/FIN/002/001)');
  });

  it('renders each policy PDF with the mapped File ID and Document ID', () => {
    for (const policy of QMS_POLICY_DOCUMENTS) {
      const fileNumber =
        policy.departmentCode === 'HR' ? '30M/26-27/M/HR/013' : '30M/26-27/M/FIN/001';
      const documentId = policyDocumentId(fileNumber, policy.version);
      const pdf = renderPolicyPdf(policy, {
        fileNumber,
        documentId,
        purchasePolicyDocumentId: '30M/26-27/M/FIN/002/001',
      });
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
      expect(pdf.byteLength).toBeGreaterThan(1000);
    }
  });
});
