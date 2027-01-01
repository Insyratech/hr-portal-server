import type { HrDataClient } from '../db/hr-client';
import { todayInIst } from '../shared/ist-format';
import { currentPeriod, loadActivePolicy } from '../modules/leave/support';
import { computeCarryForward, previousPeriod } from './leave-allocation-helpers';
import {
  calendarQuarter,
  carriesQuarterBalance,
  currentMonthPeriod,
  currentQuarterPeriod,
  periodCredit,
  previousMonthPeriod,
  previousQuarterPeriod,
} from '../modules/leave/leave-period';
import { serviceDays } from '../modules/leave/day-count';

export type AnnualAllocationResult = {
  period: string;
  created: number;
  skippedExisting: number;
  carriedForwardTotal: number;
  expired?: number;
};

type EmployeeRow = {
  id: string;
  joining_date: string | null;
  gender?: string | null;
  status: string;
};

async function loadActiveEmployees(supabase: HrDataClient): Promise<EmployeeRow[]> {
  const withGender = await supabase
    .from('employees')
    .select('id, joining_date, gender, status')
    .eq('status', 'active');
  if (!withGender.error) {
    return (withGender.data ?? []) as EmployeeRow[];
  }
  const fallback = await supabase.from('employees').select('id, joining_date, status').eq('status', 'active');
  if (fallback.error) {
    throw new Error(`Failed to load employees: ${fallback.error.message}`);
  }
  return (fallback.data ?? []) as EmployeeRow[];
}

async function leaveTypeIdByCode(supabase: HrDataClient, code: string): Promise<string | null> {
  const { data } = await supabase.from('leave_types').select('id').eq('code', code).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

async function expireAllocation(
  supabase: HrDataClient,
  allocation: { id: string; employee_id: string; leave_type_id: string; available: number },
  quantity = Number(allocation.available),
  transactionType: 'PERIOD_EXPIRED' | 'COMP_EXPIRED' = 'PERIOD_EXPIRED',
): Promise<number> {
  const expireQty = Number(quantity);
  if (!(expireQty > 0)) return 0;
  const { error } = await supabase.from('leave_ledger').insert({
    employee_id: allocation.employee_id,
    leave_type_id: allocation.leave_type_id,
    allocation_id: allocation.id,
    transaction_type: transactionType,
    quantity: -expireQty,
    reference_type: 'period_lapse',
  });
  if (error) {
    throw new Error(`Failed to expire leave balance: ${error.message}`);
  }
  await supabase.rpc('recompute_leave_allocation', { p_allocation_id: allocation.id });
  return expireQty;
}

async function createAllocation(input: {
  supabase: HrDataClient;
  employeeId: string;
  leaveTypeId: string;
  period: string;
  allocated: number;
  carriedForward?: number;
}): Promise<'created' | 'skipped'> {
  const { data: existing } = await input.supabase
    .from('leave_allocations')
    .select('id')
    .eq('employee_id', input.employeeId)
    .eq('leave_type_id', input.leaveTypeId)
    .eq('period', input.period)
    .maybeSingle();
  if (existing) return 'skipped';

  const carry = input.carriedForward ?? 0;
  const { data: allocation, error } = await input.supabase
    .from('leave_allocations')
    .insert({
      employee_id: input.employeeId,
      leave_type_id: input.leaveTypeId,
      period: input.period,
      allocated: input.allocated,
      carried_forward: carry,
      available: input.allocated + carry,
    })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505') return 'skipped';
    throw new Error(`Failed to create allocation: ${error.message}`);
  }

  const ledgerRows: Record<string, unknown>[] = [];
  if (input.allocated > 0) {
    ledgerRows.push({
      employee_id: input.employeeId,
      leave_type_id: input.leaveTypeId,
      allocation_id: allocation.id,
      transaction_type: 'ALLOCATION',
      quantity: input.allocated,
      reference_type: 'period',
    });
  }
  if (carry > 0) {
    ledgerRows.push({
      employee_id: input.employeeId,
      leave_type_id: input.leaveTypeId,
      allocation_id: allocation.id,
      transaction_type: 'ADMIN_ADJUSTMENT',
      quantity: carry,
      reference_type: 'carry_forward',
    });
  }
  if (ledgerRows.length > 0) {
    const { error: ledgerError } = await input.supabase.from('leave_ledger').insert(ledgerRows);
    if (ledgerError) {
      throw new Error(`Failed to write allocation ledger: ${ledgerError.message}`);
    }
  }
  await input.supabase.rpc('recompute_leave_allocation', { p_allocation_id: allocation.id });
  return 'created';
}

async function previousQuarterAvailable(
  supabase: HrDataClient,
  employeeId: string,
  leaveTypeId: string,
  period: string,
): Promise<number> {
  const { data } = await supabase
    .from('leave_allocations')
    .select('available')
    .eq('employee_id', employeeId)
    .eq('leave_type_id', leaveTypeId)
    .eq('period', period)
    .maybeSingle();
  return Math.max(0, Number(data?.available ?? 0));
}

async function expirePeriodForType(
  supabase: HrDataClient,
  leaveTypeId: string,
  period: string,
): Promise<number> {
  const { data } = await supabase
    .from('leave_allocations')
    .select('id, employee_id, leave_type_id, available')
    .eq('leave_type_id', leaveTypeId)
    .eq('period', period);
  let expired = 0;
  for (const row of data ?? []) {
    expired += await expireAllocation(supabase, {
      id: row.id as string,
      employee_id: row.employee_id as string,
      leave_type_id: row.leave_type_id as string,
      available: Number(row.available),
    });
  }
  return expired;
}

/**
 * 2027 calendar: quarterly CL/SL/UL, monthly ML, yearly EL/VC.
 * Unused CL and SL carry into the next quarter of the same year, then lapse at year end.
 * Unused UL lapses at the end of each quarter.
 * Safe to re-run. Does not touch 2026 history rows.
 */
export async function runLeaveCalendarJobs(
  supabase: HrDataClient,
  asOf = todayInIst(),
): Promise<AnnualAllocationResult> {
  const employees = await loadActiveEmployees(supabase);
  let created = 0;
  let skippedExisting = 0;
  let carriedForwardTotal = 0;
  let expired = 0;

  const clId = await leaveTypeIdByCode(supabase, 'CL');
  const slId = await leaveTypeIdByCode(supabase, 'SL');
  const mlId = await leaveTypeIdByCode(supabase, 'ML');
  const elId = await leaveTypeIdByCode(supabase, 'EL');
  const vcId = await leaveTypeIdByCode(supabase, 'VC');
  const ulId = await leaveTypeIdByCode(supabase, 'UL');
  const compId = await leaveTypeIdByCode(supabase, 'COMP');

  if (asOf >= '2027-02-01') {
    const previousMonth = previousMonthPeriod(asOf.slice(0, 7));
    if (mlId && previousMonth >= '2027-01') {
      expired += await expirePeriodForType(supabase, mlId, previousMonth);
    }
    if (compId) {
      const monthStart = `${asOf.slice(0, 7)}-01T00:00:00+05:30`;
      const year = asOf.slice(0, 4);
      const { data: compRows } = await supabase
        .from('leave_allocations')
        .select('id, employee_id, leave_type_id, available, period')
        .eq('leave_type_id', compId)
        .eq('period', year);
      for (const row of compRows ?? []) {
        const { data: earnedRows } = await supabase
          .from('leave_ledger')
          .select('quantity')
          .eq('allocation_id', row.id)
          .eq('transaction_type', 'COMP_EARNED')
          .gte('created_at', monthStart);
        const earnedThisMonth = (earnedRows ?? []).reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
        const expireQty = Math.max(0, Number(row.available) - earnedThisMonth);
        expired += await expireAllocation(
          supabase,
          {
            id: row.id as string,
            employee_id: row.employee_id as string,
            leave_type_id: row.leave_type_id as string,
            available: Number(row.available),
          },
          expireQty,
          'COMP_EXPIRED',
        );
      }
    }
  }

  if (asOf >= '2027-01-01') {
    const quarter = currentQuarterPeriod(new Date(`${asOf}T00:00:00+05:30`));
    const quarterIndex = calendarQuarter(asOf);
    const previousQuarter = previousQuarterPeriod(quarter);
    const canClosePrevious = asOf >= '2027-04-01' && previousQuarter >= '2027-Q1';
    for (const employee of employees) {
      for (const [typeId, code] of [
        [clId, 'CL'],
        [slId, 'SL'],
        [ulId, 'UL'],
      ] as const) {
        if (!typeId) continue;
        const carry =
          canClosePrevious && carriesQuarterBalance(code, asOf)
            ? await previousQuarterAvailable(supabase, employee.id, typeId, previousQuarter)
            : 0;
        const result = await createAllocation({
          supabase,
          employeeId: employee.id,
          leaveTypeId: typeId,
          period: quarter,
          allocated: periodCredit(code, quarterIndex),
          carriedForward: carry,
        });
        if (result === 'created') {
          created += 1;
          carriedForwardTotal += carry;
        } else skippedExisting += 1;
      }
    }
    if (canClosePrevious) {
      if (clId) expired += await expirePeriodForType(supabase, clId, previousQuarter);
      if (slId) expired += await expirePeriodForType(supabase, slId, previousQuarter);
      if (ulId) expired += await expirePeriodForType(supabase, ulId, previousQuarter);
    }
  }

  if (asOf >= '2027-01-01') {
    const month = currentMonthPeriod(new Date(`${asOf}T00:00:00+05:30`));
    if (mlId) {
      for (const employee of employees) {
        if (String(employee.gender ?? '').toLowerCase() !== 'female') continue;
        const result = await createAllocation({
          supabase,
          employeeId: employee.id,
          leaveTypeId: mlId,
          period: month,
          allocated: 1,
        });
        if (result === 'created') created += 1;
        else skippedExisting += 1;
      }
    }
  }

  if (asOf >= '2027-01-01') {
    const year = asOf.slice(0, 4);
    const priorYear = String(Number(year) - 1);
    for (const employee of employees) {
      const joined = employee.joining_date ?? '';
      const eligibleYear = joined ? serviceDays(joined, new Date(`${asOf}T00:00:00+05:30`)) >= 365 : false;
      if (elId && eligibleYear) {
        let carry = 0;
        const { data: prev } = await supabase
          .from('leave_allocations')
          .select('available')
          .eq('employee_id', employee.id)
          .eq('leave_type_id', elId)
          .eq('period', priorYear)
          .maybeSingle();
        if (prev) carry = computeCarryForward(Number(prev.available), 12);
        const result = await createAllocation({
          supabase,
          employeeId: employee.id,
          leaveTypeId: elId,
          period: year,
          allocated: 12,
          carriedForward: carry,
        });
        if (result === 'created') {
          created += 1;
          carriedForwardTotal += carry;
        } else skippedExisting += 1;
      }
      if (vcId && eligibleYear) {
        const result = await createAllocation({
          supabase,
          employeeId: employee.id,
          leaveTypeId: vcId,
          period: year,
          allocated: 6,
        });
        if (result === 'created') created += 1;
        else skippedExisting += 1;
      }
    }
  }

  return { period: asOf, created, skippedExisting, carriedForwardTotal, expired };
}

/**
 * Creates leave_allocations for the given calendar period from published policy annual_allocation.
 * Unique (employee, leave_type, period) prevents double-allocation on re-run.
 * Carry-forward from the previous period is applied as ADMIN_ADJUSTMENT up to policy.carryForward;
 * excess available balance expires.
 * From 2027 this delegates to the quarterly / monthly calendar so a full-year CL/SL/UL credit cannot be written.
 */
export async function runAnnualLeaveAllocation(
  supabase: HrDataClient,
  period = currentPeriod(),
): Promise<AnnualAllocationResult> {
  if (Number(period) >= 2027) {
    return runLeaveCalendarJobs(supabase, `${period}-01-01`);
  }

  const { data: employees, error: empError } = await supabase
    .from('employees')
    .select('id')
    .eq('status', 'active');
  if (empError) {
    throw new Error(`Failed to load employees: ${empError.message}`);
  }

  const { data: leaveTypes, error: typeError } = await supabase
    .from('leave_types')
    .select('id, code')
    .eq('active', true);
  if (typeError) {
    throw new Error(`Failed to load leave types: ${typeError.message}`);
  }

  let created = 0;
  let skippedExisting = 0;
  let carriedForwardTotal = 0;
  const prior = previousPeriod(period);

  for (const employee of employees ?? []) {
    const employeeId = employee.id as string;
    for (const leaveType of leaveTypes ?? []) {
      const leaveTypeId = leaveType.id as string;
      if (String(leaveType.code ?? '').toUpperCase() === 'COMP') {
        continue;
      }
      let rules;
      try {
        ({ rules } = await loadActivePolicy(supabase, leaveTypeId, `${period}-12-31`));
      } catch {
        continue;
      }

      if (rules.annualAllocation <= 0 && rules.carryForward <= 0) {
        continue;
      }

      const { data: existing } = await supabase
        .from('leave_allocations')
        .select('id')
        .eq('employee_id', employeeId)
        .eq('leave_type_id', leaveTypeId)
        .eq('period', period)
        .maybeSingle();

      if (existing) {
        skippedExisting += 1;
        continue;
      }

      let carry = 0;
      if (rules.carryForward > 0) {
        const { data: prevAlloc } = await supabase
          .from('leave_allocations')
          .select('id, available')
          .eq('employee_id', employeeId)
          .eq('leave_type_id', leaveTypeId)
          .eq('period', prior)
          .maybeSingle();
        if (prevAlloc) {
          carry = computeCarryForward(Number(prevAlloc.available), rules.carryForward);
        }
      }

      const annual = rules.annualAllocation;
      if (annual <= 0 && carry <= 0) {
        continue;
      }

      const { data: allocation, error: insertError } = await supabase
        .from('leave_allocations')
        .insert({
          employee_id: employeeId,
          leave_type_id: leaveTypeId,
          period,
          allocated: annual,
          carried_forward: carry,
          available: annual + carry,
        })
        .select('id')
        .single();

      if (insertError) {
        if (insertError.code === '23505') {
          skippedExisting += 1;
          continue;
        }
        throw new Error(`Failed to create allocation: ${insertError.message}`);
      }

      const ledgerRows: Record<string, unknown>[] = [];
      if (annual > 0) {
        ledgerRows.push({
          employee_id: employeeId,
          leave_type_id: leaveTypeId,
          allocation_id: allocation.id,
          transaction_type: 'ALLOCATION',
          quantity: annual,
          reference_type: 'period',
        });
      }
      if (carry > 0) {
        ledgerRows.push({
          employee_id: employeeId,
          leave_type_id: leaveTypeId,
          allocation_id: allocation.id,
          transaction_type: 'ADMIN_ADJUSTMENT',
          quantity: carry,
          reference_type: 'carry_forward',
          reference_id: null,
        });
        carriedForwardTotal += carry;
      }

      if (ledgerRows.length > 0) {
        const { error: ledgerError } = await supabase.from('leave_ledger').insert(ledgerRows);
        if (ledgerError) {
          throw new Error(`Failed to write allocation ledger: ${ledgerError.message}`);
        }
      }

      await supabase.rpc('recompute_leave_allocation', { p_allocation_id: allocation.id });
      created += 1;
    }
  }

  return { period, created, skippedExisting, carriedForwardTotal };
}

export type ReminderResult = {
  leaveReminders: number;
  policyReminders: number;
  date: string;
};

export async function runDailyReminders(supabase: HrDataClient, now = new Date()): Promise<ReminderResult> {
  const today = todayInIst(now);
  const dayStart = `${today}T00:00:00.000Z`;
  const dayEnd = `${today}T23:59:59.999Z`;

  const leaveReminders = 0;
  let policyReminders = 0;

  const { data: policies } = await supabase.from('hr_policies').select('id, title');
  for (const policy of policies ?? []) {
    const { data: version } = await supabase
      .from('hr_policy_versions')
      .select('id, acknowledgement_required, version_label')
      .eq('policy_id', policy.id)
      .eq('status', 'published')
      .order('published_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!version?.acknowledgement_required) continue;

    const { data: acks } = await supabase
      .from('policy_acknowledgements')
      .select('employee_id')
      .eq('version_id', version.id);
    const acknowledged = new Set((acks ?? []).map((row) => row.employee_id as string));

    const { data: activeEmployees } = await supabase
      .from('employees')
      .select('id, user_id')
      .eq('status', 'active')
      .not('user_id', 'is', null);

    for (const emp of activeEmployees ?? []) {
      if (acknowledged.has(emp.id as string)) continue;
      const userId = emp.user_id as string;

      const { count } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('type', 'policy_reminder')
        .eq('reference_id', version.id)
        .gte('created_at', dayStart)
        .lte('created_at', dayEnd);
      if ((count ?? 0) > 0) continue;

      await supabase.from('notifications').insert({
        user_id: userId,
        type: 'policy_reminder',
        title: 'Policy acknowledgement required',
        message: `Please acknowledge ${(policy as { title: string }).title} (${version.version_label as string}).`,
        reference_type: 'hr_policy_version',
        reference_id: version.id,
      });
      policyReminders += 1;
    }
  }

  return { leaveReminders, policyReminders, date: today };
}
