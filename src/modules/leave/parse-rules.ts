import type { PolicyRules } from './types';

type RawRules = Record<string, unknown>;

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === 'string');
}

/** Resolve PL/HR flags; older rules only had requires_approval (both sides). */
function resolveApprovalFlags(source: RawRules): {
  requiresPlApproval: boolean;
  requiresHrApproval: boolean;
  requiresApproval: boolean;
} {
  const legacy = asBoolean(source.requires_approval, true);
  const hasPl = typeof source.requires_pl_approval === 'boolean';
  const hasHr = typeof source.requires_hr_approval === 'boolean';
  const requiresPlApproval = hasPl ? Boolean(source.requires_pl_approval) : legacy;
  const requiresHrApproval = hasHr ? Boolean(source.requires_hr_approval) : legacy;
  return {
    requiresPlApproval,
    requiresHrApproval,
    requiresApproval: requiresPlApproval || requiresHrApproval,
  };
}

export function parsePolicyRules(raw: unknown): PolicyRules {
  const source = (raw && typeof raw === 'object' ? raw : {}) as RawRules;
  const notice = (source.notice_period as RawRules | undefined) ?? {};
  const eligibility = (source.eligibility as RawRules | undefined) ?? {};
  const unit = notice.unit === 'days' ? 'days' : 'hours';
  const approval = resolveApprovalFlags(source);

  return {
    noticePeriod: {
      value: asNumber(notice.value, 0),
      unit,
    },
    requiresApproval: approval.requiresApproval,
    requiresPlApproval: approval.requiresPlApproval,
    requiresHrApproval: approval.requiresHrApproval,
    requiresHandover: asBoolean(source.requires_handover, false),
    requiresAttachment: asBoolean(source.requires_attachment, false),
    allowHalfDay: asBoolean(source.allow_half_day, true),
    allowNegativeBalance: asBoolean(source.allow_negative_balance, false),
    minimumServiceDays: asNumber(
      eligibility.minimum_service_days ?? source.minimum_service_days,
      0,
    ),
    maximumConsecutiveDays:
      source.maximum_consecutive_days === null
        ? null
        : asNumber(source.maximum_consecutive_days, 0) || null,
    annualAllocation: asNumber(source.annual_allocation, 0),
    carryForward: asNumber(source.carry_forward, 0),
    employmentTypes: asStringArray(eligibility.employment_types ?? source.employment_types),
    departmentIds: asStringArray(eligibility.department_ids ?? source.department_ids),
    designationIds: asStringArray(eligibility.designation_ids ?? source.designation_ids),
    sandwich: asBoolean(source.sandwich, false),
    maxPeoplePerDay:
      source.max_people_per_day === null || source.max_people_per_day === undefined
        ? null
        : asNumber(source.max_people_per_day, 0) || null,
    allocationCadence:
      source.allocation_cadence === 'quarterly' || source.allocation_cadence === 'monthly'
        ? source.allocation_cadence
        : 'annual',
    quarterlyAmounts: Array.isArray(source.quarterly_amounts)
      ? source.quarterly_amounts.filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
      : null,
    monthlyAllocation:
      source.monthly_allocation === null || source.monthly_allocation === undefined
        ? null
        : asNumber(source.monthly_allocation, 0),
    maxDaysPerMonth:
      source.max_days_per_month === null || source.max_days_per_month === undefined
        ? null
        : asNumber(source.max_days_per_month, 0) || null,
    attachmentAfterDays:
      source.attachment_after_days === null || source.attachment_after_days === undefined
        ? null
        : asNumber(source.attachment_after_days, 0) || null,
    oneBlockPerYear: asBoolean(source.one_block_per_year, false),
    lapseUnused: asBoolean(source.lapse_unused, false),
    eligibleGender: typeof source.eligible_gender === 'string' ? source.eligible_gender : null,
  };
}

export function serializePolicyRules(rules: PolicyRules): Record<string, unknown> {
  const requiresPlApproval = rules.requiresPlApproval;
  const requiresHrApproval = rules.requiresHrApproval;
  return {
    notice_period: { value: rules.noticePeriod.value, unit: rules.noticePeriod.unit },
    requires_approval: requiresPlApproval || requiresHrApproval,
    requires_pl_approval: requiresPlApproval,
    requires_hr_approval: requiresHrApproval,
    requires_handover: rules.requiresHandover,
    requires_attachment: rules.requiresAttachment,
    allow_half_day: rules.allowHalfDay,
    allow_negative_balance: rules.allowNegativeBalance,
    minimum_service_days: rules.minimumServiceDays,
    maximum_consecutive_days: rules.maximumConsecutiveDays,
    annual_allocation: rules.annualAllocation,
    carry_forward: rules.carryForward,
    sandwich: rules.sandwich,
    max_people_per_day: rules.maxPeoplePerDay,
    allocation_cadence: rules.allocationCadence,
    quarterly_amounts: rules.quarterlyAmounts,
    monthly_allocation: rules.monthlyAllocation,
    max_days_per_month: rules.maxDaysPerMonth,
    attachment_after_days: rules.attachmentAfterDays,
    one_block_per_year: rules.oneBlockPerYear,
    lapse_unused: rules.lapseUnused,
    eligible_gender: rules.eligibleGender,
    eligibility: {
      minimum_service_days: rules.minimumServiceDays,
      employment_types: rules.employmentTypes,
      department_ids: rules.departmentIds,
      designation_ids: rules.designationIds,
    },
  };
}
