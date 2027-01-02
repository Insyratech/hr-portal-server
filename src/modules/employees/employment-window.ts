function dateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const iso = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

/** True when the employee was on rolls on this calendar date. */
export function isEmployedOnDate(
  iso: string,
  joiningDate: string | null | undefined,
  lastWorkingDate: string | null | undefined,
): boolean {
  const join = dateOnly(joiningDate);
  const last = dateOnly(lastWorkingDate);
  if (join && iso < join) return false;
  if (last && iso > last) return false;
  return true;
}

export function employedDatesInPeriod(
  dates: readonly string[],
  joiningDate: string | null | undefined,
  lastWorkingDate: string | null | undefined,
): string[] {
  return dates.filter((iso) => isEmployedOnDate(iso, joiningDate, lastWorkingDate));
}

/**
 * Active employees stay on attendance imports.
 * Inactive employees stay only when last working date is on or after the month start.
 */
export function employeeEligibleForAttendancePeriod(
  employee: {
    status?: string | null;
    deletedAt?: string | null;
    lastWorkingDate?: string | null;
  },
  periodStart: string,
): boolean {
  if (employee.deletedAt) return false;
  if (employee.status === 'active') return true;
  const last = dateOnly(employee.lastWorkingDate);
  return Boolean(last && last >= periodStart);
}
