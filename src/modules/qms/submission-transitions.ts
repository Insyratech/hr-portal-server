export const QMS_SUBMISSION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'CHANGES_REQUESTED',
  'REJECTED',
  'APPROVED',
  'WITHDRAWN',
] as const;

export type QmsSubmissionStatus = (typeof QMS_SUBMISSION_STATUSES)[number];

/** Allowed forward transitions for submission workflow. */
const ALLOWED: Record<QmsSubmissionStatus, readonly QmsSubmissionStatus[]> = {
  DRAFT: ['SUBMITTED', 'WITHDRAWN'],
  SUBMITTED: ['UNDER_REVIEW', 'WITHDRAWN'],
  UNDER_REVIEW: ['CHANGES_REQUESTED', 'REJECTED', 'APPROVED'],
  CHANGES_REQUESTED: ['SUBMITTED', 'WITHDRAWN'],
  REJECTED: [],
  APPROVED: [],
  WITHDRAWN: [],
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
