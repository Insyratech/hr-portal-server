export const QMS_SUBMISSION_STATUSES = [
  'UPLOADED',
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
] as const;

export type QmsSubmissionStatus = (typeof QMS_SUBMISSION_STATUSES)[number];

/**
 * Allowed forward transitions.
 * Submit lands in UNDER_REVIEW. Approve also publishes the revision as effective.
 * SUBMITTED remains only for legacy rows until migrated.
 */
const ALLOWED: Record<QmsSubmissionStatus, readonly QmsSubmissionStatus[]> = {
  UPLOADED: ['UNDER_REVIEW'],
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED'],
  APPROVED: [],
  REJECTED: [],
};

export function canTransitionSubmission(from: QmsSubmissionStatus, to: QmsSubmissionStatus): boolean {
  if (from === to) return false;
  return ALLOWED[from].includes(to);
}

export function assertSubmissionTransition(
  from: string,
  to: string,
): { from: QmsSubmissionStatus; to: QmsSubmissionStatus } {
  if (!QMS_SUBMISSION_STATUSES.includes(from as QmsSubmissionStatus)) {
    throw new Error('INVALID_STATUS');
  }
  if (!QMS_SUBMISSION_STATUSES.includes(to as QmsSubmissionStatus)) {
    throw new Error('INVALID_STATUS');
  }
  const typedFrom = from as QmsSubmissionStatus;
  const typedTo = to as QmsSubmissionStatus;
  if (!canTransitionSubmission(typedFrom, typedTo)) {
    throw new Error('INVALID_STATUS_TRANSITION');
  }
  return { from: typedFrom, to: typedTo };
}

export function formatRevisionLabel(revisionNumber: number): string {
  return `REV-${String(revisionNumber).padStart(2, '0')}`;
}

export function formatSubmissionStatusLabel(status: QmsSubmissionStatus): string {
  switch (status) {
    case 'UPLOADED':
      return 'Uploaded';
    case 'SUBMITTED':
      return 'Submitted';
    case 'UNDER_REVIEW':
      return 'Under review';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    default:
      return status;
  }
}
