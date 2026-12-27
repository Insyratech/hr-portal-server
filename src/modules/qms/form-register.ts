import { loadEnv } from '../../config/env';
import type { HrDataClient } from '../../db/hr-client';
import { query } from '../../db/pool';

export type QmsFormControlStatus = 'Issued' | 'Under Review' | 'Effective' | 'Rejected';

/** Keep the issued-form register aligned with the signed-copy submission. */
export async function syncFormIssueControlStatus(
  _supabase: HrDataClient,
  documentCode: string | null | undefined,
  controlStatus: QmsFormControlStatus,
): Promise<void> {
  const code = documentCode?.trim();
  if (!code) return;
  try {
    await query(
      loadEnv(),
      `update public.qms_form_issues
          set control_status = $1,
              updated_at = now()
        where document_id = $2`,
      [controlStatus, code],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/qms_form_issues|does not exist/i.test(message)) return;
    throw error;
  }
}
