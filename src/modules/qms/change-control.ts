import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export const CHANGE_CONTROL_CODE = 'CHANGE_CONTROL_FORM';
export const CHANGE_CONTROL_EFFECTIVE_DATE = '02-JAN-2027';
export const CHANGE_CONTROL_MAX_ACTION_ROWS = 10;

export const CHANGE_CONTROL_IMPACT_AREAS = [
  { key: 'productQuality', label: 'Product quality and patient safety' },
  { key: 'laboratory', label: 'Laboratory methods and equipment' },
  { key: 'materials', label: 'Materials, suppliers and stock' },
  { key: 'sops', label: 'SOPs, records, software and training' },
  { key: 'regulatory', label: 'Regulatory or customer requirements' },
] as const;

export const CHANGE_CONTROL_CHECKS = [
  { key: 'obsoleteCopies', label: 'Obsolete copies replaced' },
  { key: 'personnelTrained', label: 'Affected personnel trained' },
  { key: 'validation', label: 'Validation or qualification complete' },
  { key: 'approvals', label: 'Approvals and notifications recorded' },
] as const;

export const CHANGE_CONTROL_YES_NO = ['Yes', 'No'] as const;
export const CHANGE_CONTROL_TYPES = ['Permanent', 'Temporary'] as const;
export const CHANGE_CONTROL_RISK_RATINGS = ['Low', 'Medium', 'High'] as const;
export const CHANGE_CONTROL_DECISIONS = ['Approved', 'Rejected', 'Returned for revision'] as const;
export const CHANGE_CONTROL_CHECK_STATUSES = ['Done', 'N/A'] as const;
export const CHANGE_CONTROL_OUTCOMES = ['Effective', 'Ineffective', 'Further review required'] as const;
export const CHANGE_CONTROL_QA_DECISIONS = ['Closed', 'Remains open'] as const;

export type ChangeControlImpactKey = (typeof CHANGE_CONTROL_IMPACT_AREAS)[number]['key'];
export type ChangeControlCheckKey = (typeof CHANGE_CONTROL_CHECKS)[number]['key'];
export type ChangeControlYesNo = (typeof CHANGE_CONTROL_YES_NO)[number] | '';
export type ChangeControlType = (typeof CHANGE_CONTROL_TYPES)[number] | '';
export type ChangeControlRiskRating = (typeof CHANGE_CONTROL_RISK_RATINGS)[number] | '';
export type ChangeControlDecision = (typeof CHANGE_CONTROL_DECISIONS)[number] | '';
export type ChangeControlCheckStatus = (typeof CHANGE_CONTROL_CHECK_STATUSES)[number] | '';
export type ChangeControlOutcome = (typeof CHANGE_CONTROL_OUTCOMES)[number] | '';
export type ChangeControlQaDecision = (typeof CHANGE_CONTROL_QA_DECISIONS)[number] | '';

export type ChangeControlImpactRow = {
  key: ChangeControlImpactKey;
  impact: ChangeControlYesNo;
  details: string;
};

export type ChangeControlActionRow = {
  action: string;
  owner: string;
  dueDate: string;
  completed: string;
};

export type ChangeControlCheckRow = {
  key: ChangeControlCheckKey;
  status: ChangeControlCheckStatus;
  remarks: string;
};

export type ChangeControlPayload = {
  refId: string;
  requestedBy: string;
  requestDate: string;
  changeTitle: string;
  affectedItem: string;
  changeType: ChangeControlType;
  temporaryUntil: string;
  proposedImplementationDate: string;
  currentPractice: string;
  proposedChange: string;
  reason: string;
  impacts: ChangeControlImpactRow[];
  identifiedRisks: string;
  riskRating: ChangeControlRiskRating;
  riskAssessmentRef: string;
  departmentHeadName: string;
  departmentHeadDate: string;
  qaApproverName: string;
  qaApproverDate: string;
  decision: ChangeControlDecision;
  decisionReason: string;
  actions: ChangeControlActionRow[];
  acceptanceCriteria: string;
  reversalPlan: string;
  checks: ChangeControlCheckRow[];
  implementedBy: string;
  actualImplementationDate: string;
  deviations: string;
  reviewDueDate: string;
  actualReviewDate: string;
  reviewResults: string;
  outcome: ChangeControlOutcome;
  followUp: string;
  verifiedBy: string;
  verifiedDate: string;
  qaDecision: ChangeControlQaDecision;
  nextReviewDate: string;
  qaName: string;
  qaDecisionDate: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function fail(message: string): never {
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, message, 400);
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} is required.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, limit: number, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) fail(`${label} is required.`);
    return '';
  }
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) fail(`${label} is required.`);
  if (trimmed.length > limit) fail(`${label} must be ${limit} characters or fewer.`);
  return trimmed;
}

function date(value: unknown, label: string, required: boolean): string {
  const trimmed = text(value, label, 10, required);
  if (!trimmed) return '';
  if (!ISO_DATE.test(trimmed)) fail(`${label} must be a valid date.`);
  return trimmed;
}

function choice<T extends string>(
  value: unknown,
  label: string,
  allowed: readonly T[],
  required: boolean,
): T | '' {
  const trimmed = text(value, label, 40, required);
  if (!trimmed) return '';
  if (!allowed.includes(trimmed as T)) fail(`${label} is not valid.`);
  return trimmed as T;
}

function list(value: unknown, label: string, limit: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`${label} must be a list.`);
  if (value.length > limit) fail(`${label} cannot have more than ${limit} rows.`);
  return value;
}

export function emptyChangeControlActionRow(): ChangeControlActionRow {
  return { action: '', owner: '', dueDate: '', completed: '' };
}

function emptyImpacts(): ChangeControlImpactRow[] {
  return CHANGE_CONTROL_IMPACT_AREAS.map((area) => ({ key: area.key, impact: '', details: '' }));
}

function emptyChecks(): ChangeControlCheckRow[] {
  return CHANGE_CONTROL_CHECKS.map((check) => ({ key: check.key, status: '', remarks: '' }));
}

export function emptyChangeControlPayload(requestedBy = ''): ChangeControlPayload {
  return {
    refId: '',
    requestedBy,
    requestDate: '',
    changeTitle: '',
    affectedItem: '',
    changeType: '',
    temporaryUntil: '',
    proposedImplementationDate: '',
    currentPractice: '',
    proposedChange: '',
    reason: '',
    impacts: emptyImpacts(),
    identifiedRisks: '',
    riskRating: '',
    riskAssessmentRef: '',
    departmentHeadName: '',
    departmentHeadDate: '',
    qaApproverName: '',
    qaApproverDate: '',
    decision: '',
    decisionReason: '',
    actions: [emptyChangeControlActionRow(), emptyChangeControlActionRow(), emptyChangeControlActionRow()],
    acceptanceCriteria: '',
    reversalPlan: '',
    checks: emptyChecks(),
    implementedBy: '',
    actualImplementationDate: '',
    deviations: '',
    reviewDueDate: '',
    actualReviewDate: '',
    reviewResults: '',
    outcome: '',
    followUp: '',
    verifiedBy: '',
    verifiedDate: '',
    qaDecision: '',
    nextReviewDate: '',
    qaName: '',
    qaDecisionDate: '',
  };
}

function actionFilled(row: ChangeControlActionRow): boolean {
  return Boolean(row.action || row.owner || row.dueDate || row.completed);
}

function parseImpacts(value: unknown, required: boolean): ChangeControlImpactRow[] {
  const rows = list(value, 'Impact rows', CHANGE_CONTROL_IMPACT_AREAS.length);
  const byKey = new Map<string, Record<string, unknown>>();
  rows.forEach((row, index) => {
    const raw = object(row, `Impact row ${index + 1}`);
    byKey.set(text(raw.key, `Impact row ${index + 1} area`, 40, true), raw);
  });
  return CHANGE_CONTROL_IMPACT_AREAS.map((area) => {
    const raw = byKey.get(area.key) ?? {};
    return {
      key: area.key,
      impact: choice(raw.impact, `${area.label} impact`, CHANGE_CONTROL_YES_NO, required),
      details: text(raw.details, `${area.label} details`, 300, false),
    };
  });
}

function parseActions(value: unknown, required: boolean): ChangeControlActionRow[] {
  const rows = list(value, 'Implementation actions', CHANGE_CONTROL_MAX_ACTION_ROWS).map(
    (row, index) => {
      const raw = object(row, `Implementation action ${index + 1}`);
      const filled = required && actionFilled({
        action: typeof raw.action === 'string' ? raw.action : '',
        owner: typeof raw.owner === 'string' ? raw.owner : '',
        dueDate: typeof raw.dueDate === 'string' ? raw.dueDate : '',
        completed: typeof raw.completed === 'string' ? raw.completed : '',
      });
      return {
        action: text(raw.action, `Implementation action ${index + 1}`, 240, filled),
        owner: text(raw.owner, `Implementation owner ${index + 1}`, 120, filled),
        dueDate: date(raw.dueDate, `Implementation due date ${index + 1}`, filled),
        completed: text(raw.completed, `Implementation completion ${index + 1}`, 240, false),
      };
    },
  );
  const kept = required ? rows.filter(actionFilled) : rows;
  if (required && kept.length === 0) fail('Add at least one implementation action.');
  if (!required && kept.length === 0) {
    return [emptyChangeControlActionRow(), emptyChangeControlActionRow(), emptyChangeControlActionRow()];
  }
  return kept;
}

function parseChecks(value: unknown, required: boolean): ChangeControlCheckRow[] {
  const rows = list(value, 'Verification checks', CHANGE_CONTROL_CHECKS.length);
  const byKey = new Map<string, Record<string, unknown>>();
  rows.forEach((row, index) => {
    const raw = object(row, `Verification check ${index + 1}`);
    byKey.set(text(raw.key, `Verification check ${index + 1} name`, 40, true), raw);
  });
  return CHANGE_CONTROL_CHECKS.map((check) => {
    const raw = byKey.get(check.key) ?? {};
    return {
      key: check.key,
      status: choice(raw.status, check.label, CHANGE_CONTROL_CHECK_STATUSES, required),
      remarks: text(raw.remarks, `${check.label} remarks`, 240, false),
    };
  });
}

export function parseChangeControlPayload(raw: unknown, required: boolean): ChangeControlPayload {
  const data = object(raw, 'Change control form');
  const changeType = choice(data.changeType, 'Change type', CHANGE_CONTROL_TYPES, required);
  const qaDecision = choice(data.qaDecision, 'QA decision', CHANGE_CONTROL_QA_DECISIONS, required);
  return {
    refId: text(data.refId, 'Ref ID', 80, required),
    requestedBy: text(data.requestedBy, 'Requested by', 120, required),
    requestDate: date(data.requestDate, 'Request date', required),
    changeTitle: text(data.changeTitle, 'Change title', 200, required),
    affectedItem: text(data.affectedItem, 'Affected item', 240, required),
    changeType,
    temporaryUntil: date(
      data.temporaryUntil,
      'Temporary until',
      required && changeType === 'Temporary',
    ),
    proposedImplementationDate: date(
      data.proposedImplementationDate,
      'Proposed implementation date',
      required,
    ),
    currentPractice: text(data.currentPractice, 'Current practice', 2000, required),
    proposedChange: text(data.proposedChange, 'Proposed change', 2000, required),
    reason: text(data.reason, 'Reason for change', 2000, required),
    impacts: parseImpacts(data.impacts, required),
    identifiedRisks: text(data.identifiedRisks, 'Identified risks', 2000, required),
    riskRating: choice(data.riskRating, 'Risk rating', CHANGE_CONTROL_RISK_RATINGS, required),
    riskAssessmentRef: text(data.riskAssessmentRef, 'Risk assessment ref.', 80, false),
    departmentHeadName: text(data.departmentHeadName, 'Department head name', 120, required),
    departmentHeadDate: date(data.departmentHeadDate, 'Department head date', required),
    qaApproverName: text(data.qaApproverName, 'QA approver name', 120, required),
    qaApproverDate: date(data.qaApproverDate, 'QA approver date', required),
    decision: choice(data.decision, 'Decision', CHANGE_CONTROL_DECISIONS, required),
    decisionReason: text(data.decisionReason, 'Conditions or reason for decision', 1000, required),
    actions: parseActions(data.actions, required),
    acceptanceCriteria: text(data.acceptanceCriteria, 'Acceptance criteria', 1000, required),
    reversalPlan: text(data.reversalPlan, 'Reversal plan', 1000, required),
    checks: parseChecks(data.checks, required),
    implementedBy: text(data.implementedBy, 'Implemented by', 120, required),
    actualImplementationDate: date(
      data.actualImplementationDate,
      'Actual implementation date',
      required,
    ),
    deviations: text(data.deviations, 'Deviations or corrective action No.', 1000, false),
    reviewDueDate: date(data.reviewDueDate, 'Review due date', required),
    actualReviewDate: date(data.actualReviewDate, 'Actual review date', required),
    reviewResults: text(data.reviewResults, 'Results against acceptance criteria', 1000, required),
    outcome: choice(data.outcome, 'Outcome', CHANGE_CONTROL_OUTCOMES, required),
    followUp: text(data.followUp, 'Follow-up action', 1000, false),
    verifiedBy: text(data.verifiedBy, 'Verified by', 120, required),
    verifiedDate: date(data.verifiedDate, 'Verification date', required),
    qaDecision,
    nextReviewDate: date(
      data.nextReviewDate,
      'Next review date',
      required && qaDecision === 'Remains open',
    ),
    qaName: text(data.qaName, 'QA name', 120, required),
    qaDecisionDate: date(data.qaDecisionDate, 'QA decision date', required),
  };
}

export function restoreChangeControlPayload(raw: unknown, requestedBy = ''): ChangeControlPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyChangeControlPayload(requestedBy);
  }
  try {
    return parseChangeControlPayload(raw, false);
  } catch {
    return emptyChangeControlPayload(requestedBy);
  }
}
