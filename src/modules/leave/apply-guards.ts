import type { HrDataClient } from '../../db/hr-client';
import { eachIsoDate } from './day-count';
import { monthPeriod } from './leave-period';

export const COMPANY_DAILY_LEAVE_CAP = 2;

export async function approvedLeavePeopleOnDate(
  supabase: HrDataClient,
  isoDate: string,
  excludeApplicationId?: string,
): Promise<Set<string>> {
  const { data } = await supabase
    .from('leave_applications')
    .select('id, employee_id')
    .eq('status', 'APPROVED')
    .lte('start_date', isoDate)
    .gte('end_date', isoDate);
  const people = new Set<string>();
  for (const row of data ?? []) {
    if (excludeApplicationId && row.id === excludeApplicationId) continue;
    people.add(row.employee_id as string);
  }
  return people;
}

export async function dailyCapReached(input: {
  supabase: HrDataClient;
  employeeId: string;
  startDate: string;
  endDate: string;
  excludeApplicationId?: string;
  cap?: number;
}): Promise<boolean> {
  const cap = input.cap ?? COMPANY_DAILY_LEAVE_CAP;
  for (const isoDate of eachIsoDate(input.startDate, input.endDate)) {
    const people = await approvedLeavePeopleOnDate(input.supabase, isoDate, input.excludeApplicationId);
    people.delete(input.employeeId);
    if (people.size >= cap) {
      return true;
    }
  }
  return false;
}

export async function monthlyLeaveUsed(input: {
  supabase: HrDataClient;
  employeeId: string;
  leaveTypeId: string;
  startDate: string;
  excludeApplicationId?: string;
}): Promise<number> {
  const month = monthPeriod(input.startDate);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;
  const { data } = await input.supabase
    .from('leave_applications')
    .select('id, quantity, start_date, status')
    .eq('employee_id', input.employeeId)
    .eq('leave_type_id', input.leaveTypeId)
    .in('status', ['PENDING', 'APPROVED'])
    .gte('start_date', monthStart)
    .lte('start_date', monthEnd);
  return (data ?? []).reduce((sum, row) => {
    if (input.excludeApplicationId && row.id === input.excludeApplicationId) return sum;
    return sum + Number(row.quantity ?? 0);
  }, 0);
}

export async function vacationAlreadyTaken(input: {
  supabase: HrDataClient;
  employeeId: string;
  leaveTypeId: string;
  year: string;
  excludeApplicationId?: string;
}): Promise<boolean> {
  const { data } = await input.supabase
    .from('leave_applications')
    .select('id')
    .eq('employee_id', input.employeeId)
    .eq('leave_type_id', input.leaveTypeId)
    .in('status', ['PENDING', 'APPROVED'])
    .gte('start_date', `${input.year}-01-01`)
    .lte('start_date', `${input.year}-12-31`);
  return (data ?? []).some((row) => row.id !== input.excludeApplicationId);
}
