import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS } from '../../shared/constants/permissions';
import { isGmDomainOwner } from '../../shared/domain-owners';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { parsePeriod } from '../attendance/import/period';
import { portalUrl } from '../notifications/mail';
import { loadStaffById, notifyStaff } from '../notifications/notify-staff';
import {
  calculateSlipMoney,
  emptyParticulars,
  mergeCompensation,
  roundMoney,
  snapshotPayment,
  type CompensationParts,
  type LeaveParticulars,
  type PayrollAdjustableKey,
} from './calc';
import { letterheadFromCompany } from './letterhead';
import {
  buildNewRegimeSlipSnapshot,
  mapLeaveAllocationRows,
  parseSlipFormat,
  previewNewRegimeTax,
  reconcileRegimeSlipSnapshot,
  resolveNewRegimeSlipTds,
  type RegimeSlipSnapshot,
  type SalarySlipFormat,
} from './new-regime-slip-snapshot';
import {
  applyNewStructureFromMaster,
  mergeNewRegimeCompensation,
  toLegacyMaster,
} from './new-structure';
import {
  deriveNewRegimeFromLegacyBasic,
  isDualFormatPeriod,
  legacyRowToDualFormatYtdComponents,
  legacySlipRowFromDb,
} from './legacy-dual-format';
import { isEmployedOnDate } from '../employees/employment-window';
import { buildParticulars, loadPayrollInput } from './payroll-input';
import { financialYearForPeriod } from './new-regime-tax';
import {
  mapPreErpDbRow,
  mergeYtdSources,
  preErpRowToYtdComponents,
  shouldMergePreErpIntoYtd,
} from './pre-erp-ytd';
import { filterSlipsForYtd, joiningPeriodFromDate, type YtdSlipComponents } from './playground-ytd';

type RequestMeta = { ipAddress?: string | null; userAgent?: string | null };

export type PayrollAdjustment = {
  employeeId: string;
  workingDays?: number;
} & Partial<Pick<CompensationParts, PayrollAdjustableKey>>;

type CalculateInput = {
  importId: string;
  adjustments?: PayrollAdjustment[];
  /** legacy = current landscape slip; new_regime = portrait + tax section. */
  slipFormat?: SalarySlipFormat;
};

const LOGO_BUCKET = 'company-logos';

function canView(actor: RequestUser): boolean {
  return actor.permissions.includes(PERMISSIONS.PAYROLL_VIEW) || actor.permissions.includes(PERMISSIONS.PAYROLL_MANAGE);
}

function canManage(actor: RequestUser): boolean {
  return isGmDomainOwner(actor) && actor.permissions.includes(PERMISSIONS.PAYROLL_MANAGE);
}

function requireView(actor: RequestUser): void {
  if (!canView(actor)) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view payroll.', 403);
  }
}

function requireManage(actor: RequestUser): void {
  if (!canManage(actor)) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot run payroll.', 403);
  }
}

async function signedLogo(supabase: HrDataClient, path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage.from(LOGO_BUCKET).createSignedUrl(path, 60 * 60);
  if (error || !data) return null;
  return data.signedUrl;
}

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function createPayrollService(supabase: HrDataClient) {
  return {
    async listRuns(actor: RequestUser) {
      requireView(actor);
      const publishedOnly = !canManage(actor);
      let query = supabase.from('payroll_runs').select('*').order('period', { ascending: false });
      if (publishedOnly) {
        query = query.in('status', ['PUBLISHED', 'PARTIALLY_PUBLISHED']);
      }
      const { data, error } = await query;
      if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load payroll runs.', 500);
      return (data ?? []).map(mapRun);
    },

    async listConfirmedImports(actor: RequestUser) {
      requireManage(actor);
      const { data, error } = await supabase
        .from('attendance_imports')
        .select('id, period, file_name, status, confirmed_at')
        .eq('status', 'CONFIRMED')
        .order('period', { ascending: false });
      if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load confirmed months.', 500);
      const { data: runs } = await supabase.from('payroll_runs').select('period, status, attendance_import_id');
      const byPeriod = new Map((runs ?? []).map((row) => [row.period as string, row]));
      return (data ?? []).map((row) => {
        const run = byPeriod.get(row.period as string);
        return {
          importId: row.id as string,
          period: row.period as string,
          fileName: row.file_name as string,
          confirmedAt: (row.confirmed_at as string | null) ?? null,
          payrollStatus: (run?.status as string | null) ?? null,
          payrollLocked: run?.status === 'PUBLISHED',
        };
      });
    },

    async getRun(actor: RequestUser, id: string) {
      requireView(actor);
      const { data: run, error } = await supabase.from('payroll_runs').select('*').eq('id', id).maybeSingle();
      if (error || !run) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Payroll run not found.', 404);
      if (
        !canManage(actor) &&
        run.status !== 'PUBLISHED' &&
        run.status !== 'PARTIALLY_PUBLISHED'
      ) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Only published payroll is visible.', 403);
      }
      const { data: slips, error: slipError } = await supabase
        .from('salary_slips')
        .select('*')
        .eq('run_id', id)
        .order('company_name')
        .order('employee_name');
      if (slipError) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load salary slips.', 500);
      const visible = canManage(actor)
        ? (slips ?? [])
        : (slips ?? []).filter((row) => Boolean(row.published_at));
      const mapped = await Promise.all(visible.map((row) => mapSlip(supabase, row, run.period as string)));
      const companies = [...new Set(mapped.map((item) => item.companyName))];
      return { run: mapRun(run), companies, slips: mapped };
    },

    async getSlip(actor: RequestUser, id: string) {
      const { data: slip, error } = await supabase.from('salary_slips').select('*').eq('id', id).maybeSingle();
      if (error || !slip) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Salary slip not found.', 404);
      const { data: run } = await supabase.from('payroll_runs').select('*').eq('id', slip.run_id).maybeSingle();
      if (!run) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Payroll run not found.', 404);

      const slipPublished = Boolean(slip.published_at);
      const own = slip.employee_id === actor.employeeId && slipPublished;
      if (!own && !canView(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view this salary slip.', 403);
      }
      if (!canManage(actor) && !slipPublished) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'This slip is not published yet.', 403);
      }

      const period = run.period as string;
      const legacySlip = await mapSlip(supabase, slip, period);
      const dualFormatAvailable =
        isDualFormatPeriod(period) && parseSlipFormat(slip.slip_format) === 'legacy';
      if (!dualFormatAvailable) {
        return { slip: legacySlip, dualFormatAvailable: false, newRegimeSlip: null };
      }

      const newRegimeSlip = await buildDualFormatNewRegimeSlip(supabase, slip, legacySlip, period);
      return { slip: legacySlip, dualFormatAvailable: true, newRegimeSlip };
    },

    async listMine(actor: RequestUser) {
      const { data, error } = await supabase
        .from('salary_slips')
        .select('*, payroll_runs (period, status, published_at)')
        .eq('employee_id', actor.employeeId)
        .not('published_at', 'is', null)
        .order('created_at', { ascending: false });
      if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load payslips.', 500);
      return Promise.all(
        (data ?? []).map(async (row) => {
          const run = firstRel(row.payroll_runs as { period?: string } | { period?: string }[]);
          return mapSlip(supabase, row, run?.period ?? '');
        }),
      );
    },

    async preview(actor: RequestUser, importId: string) {
      requireManage(actor);
      const loaded = await loadPayrollInput(supabase, importId);
      return {
        importId,
        period: loaded.period.key,
        monthLabel: loaded.period.label,
        calendarDays: loaded.calendarDays,
        employees: loaded.employees,
      };
    },

    async calculate(actor: RequestUser, input: CalculateInput, meta: RequestMeta) {
      requireManage(actor);
      const loaded = await loadPayrollInput(supabase, input.importId);
      const { imp, period, existingRun } = loaded;
      const adjustmentMap = new Map((input.adjustments ?? []).map((row) => [row.employeeId, row]));
      const slipFormat = parseSlipFormat(input.slipFormat);

      let runId: string;
      const lockedEmployeeIds = new Set<string>();
      if (existingRun) {
        const { data: publishedSlips } = await supabase
          .from('salary_slips')
          .select('employee_id')
          .eq('run_id', existingRun.id as string)
          .not('published_at', 'is', null);
        for (const row of publishedSlips ?? []) {
          lockedEmployeeIds.add(row.employee_id as string);
        }

        const preservePartial = lockedEmployeeIds.size > 0;
        const { data: updated, error } = await supabase
          .from('payroll_runs')
          .update({
            attendance_import_id: imp.id,
            status: preservePartial ? 'PARTIALLY_PUBLISHED' : 'DRAFT',
            calculated_at: null,
            calculated_by: actor.employeeId,
            slip_format: slipFormat,
          })
          .eq('id', existingRun.id)
          .select('id')
          .single();
        if (error || !updated) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to reset the payroll run.', 500);
        runId = updated.id as string;
        // Never delete already-published slips; only refresh unpublished rows.
        const { error: deleteError } = await supabase
          .from('salary_slips')
          .delete()
          .eq('run_id', runId)
          .is('published_at', null);
        if (deleteError) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to clear unpublished salary slips.', 500);
        }
      } else {
        const { data: created, error } = await supabase
          .from('payroll_runs')
          .insert({
            period: period.key,
            attendance_import_id: imp.id,
            status: 'DRAFT',
            calculated_by: actor.employeeId,
            slip_format: slipFormat,
          })
          .select('id')
          .single();
        if (error || !created) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to create the payroll run.', 500);
        runId = created.id as string;
      }

      const { calendarDays, reviews, typeByName, payByEmployee, compByEmployee } = loaded;
      const skipped: { employeeId: string; name: string; reason: string }[] = [];
      const inserts: Record<string, unknown>[] = [];

      const employeeIds = loaded.employeeRows.map((emp) => emp.id as string);
      const employeeCodes = loaded.employeeRows
        .map((emp) => String(emp.employee_code ?? '').trim())
        .filter(Boolean);
      const priorByEmployee = new Map<string, YtdSlipComponents[]>();
      const preErpByEmployee = new Map<string, YtdSlipComponents[]>();
      const leaveByEmployee = new Map<string, ReturnType<typeof mapLeaveAllocationRows>>();

      if (slipFormat === 'new_regime' && employeeIds.length > 0) {
        const leavePeriod = String(Number(period.key.slice(0, 4)));
        const financialYear = financialYearForPeriod(period.key).label;
        // Sep/Oct published slips stay as-is; pre-ERP history merges from Nov onward.
        const mergePreErp = shouldMergePreErpIntoYtd(period.key);
        const preErpQuery = supabase
          .from('payroll_pre_erp_months')
          .select(
            'employee_code, employee_id, financial_year, period, employer, include_in_ytd, basic, da, hra, fuel, incentives, other_earnings, professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note',
          )
          .eq('financial_year', financialYear)
          .eq('include_in_ytd', true);
        const [{ data: priorRows }, { data: leaveRows }, { data: preErpRows }] = await Promise.all([
          supabase
            .from('salary_slips')
            .select(
              'employee_id, basic, da, hra, fuel, incentives, other_earnings, professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, published_at, payroll_runs (period, status)',
            )
            .in('employee_id', employeeIds),
          supabase
            .from('leave_allocations')
            .select(
              'employee_id, allocated, carried_forward, adjusted, used, earned, expired, available, leave_types (code, name)',
            )
            .in('employee_id', employeeIds)
            .eq('period', leavePeriod),
          mergePreErp && employeeCodes.length > 0
            ? preErpQuery.in('employee_code', employeeCodes)
            : Promise.resolve({ data: [] as Record<string, unknown>[] }),
        ]);

        for (const row of priorRows ?? []) {
          const run = firstRel(
            row.payroll_runs as { period?: string; status?: string } | { period?: string; status?: string }[],
          );
          const slipPublished = Boolean(row.published_at) || run?.status === 'PUBLISHED';
          if (!slipPublished || !run?.period) continue;
          const employeeId = row.employee_id as string;
          const list = priorByEmployee.get(employeeId) ?? [];
          list.push({
            period: run.period,
            basic: Number(row.basic ?? 0),
            da: Number(row.da ?? 0),
            hra: Number(row.hra ?? 0),
            fuel: Number(row.fuel ?? 0),
            incentives: Number(row.incentives ?? 0),
            other: Number(row.other_earnings ?? 0),
            professionalTax: Number(row.professional_tax ?? 0),
            tds: Number(row.tds ?? 0),
            employeeWelfare: Number(row.employee_welfare ?? 0),
            kpi: Number(row.kpi ?? 0),
            otherDeductions: Number(row.other_deductions ?? 0),
            lopAmount: Number(row.lop_amount ?? 0),
            gross: Number(row.gross ?? 0),
          });
          priorByEmployee.set(employeeId, list);
        }

        const codeToId = new Map(
          loaded.employeeRows.map((emp) => [String(emp.employee_code ?? ''), emp.id as string]),
        );
        for (const raw of preErpRows ?? []) {
          const mapped = mapPreErpDbRow(raw as Record<string, unknown>);
          if (!mapped.includeInYtd) continue;
          const employeeId = mapped.employeeId ?? codeToId.get(mapped.employeeCode) ?? null;
          if (!employeeId) continue;
          const list = preErpByEmployee.get(employeeId) ?? [];
          list.push(preErpRowToYtdComponents(mapped));
          preErpByEmployee.set(employeeId, list);
        }

        for (const row of leaveRows ?? []) {
          const employeeId = row.employee_id as string;
          const list = leaveByEmployee.get(employeeId) ?? [];
          list.push(...mapLeaveAllocationRows([row as Record<string, unknown>]));
          leaveByEmployee.set(employeeId, list);
        }
      }

      for (const emp of loaded.employeeRows) {
        if (lockedEmployeeIds.has(emp.id as string)) {
          // Already published — leave the live slip untouched.
          continue;
        }
        const company = firstRel(emp.companies as { name: string; address: string; logo_storage_path: string | null } | { name: string; address: string; logo_storage_path: string | null }[]);
        const baseCompensation = compByEmployee.get(emp.id as string);
        if (!company) {
          skipped.push({ employeeId: emp.id as string, name: emp.full_name as string, reason: 'No company assigned.' });
          continue;
        }
        if (!baseCompensation) {
          skipped.push({ employeeId: emp.id as string, name: emp.full_name as string, reason: 'No compensation on file.' });
          continue;
        }
        const adjustment = adjustmentMap.get(emp.id as string);
        const payrollEmployee = loaded.employees.find((row) => row.employeeId === emp.id);
        const maxWorkingDays = payrollEmployee?.maxWorkingDays ?? calendarDays;
        const days = reviews.filter((row) => {
          if (row.employee_id !== emp.id) return false;
          return isEmployedOnDate(
            String(row.attendance_date).slice(0, 10),
            emp.joining_date as string | null,
            emp.last_working_date as string | null,
          );
        });
        const particulars = buildParticulars(days, typeByName);
        const rawWorkingDays =
          adjustment?.workingDays !== undefined && Number.isFinite(adjustment.workingDays)
            ? Number(adjustment.workingDays)
            : (payrollEmployee?.suggestedWorkingDays ?? maxWorkingDays);
        if (rawWorkingDays < 0 || rawWorkingDays > maxWorkingDays) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            `Working days for ${emp.full_name as string} must be between 0 and ${maxWorkingDays}.`,
            400,
          );
        }

        let compensation: CompensationParts;
        let regimeSnapshot: RegimeSlipSnapshot | null = null;
        let money: ReturnType<typeof calculateSlipMoney>;

        if (slipFormat === 'new_regime') {
          const seeded = applyNewStructureFromMaster({
            ...baseCompensation,
            shiftAllowance: baseCompensation.shiftAllowance ?? 0,
          });
          compensation = mergeNewRegimeCompensation(seeded, {
            basic: adjustment?.basic,
            incentives: adjustment?.incentives,
            other: adjustment?.other,
            professionalTax: adjustment?.professionalTax,
            employeeWelfare: adjustment?.employeeWelfare,
            otherDeductions: adjustment?.otherDeductions,
            tds: 0,
          });

          const joiningRaw = (emp.joining_date as string | null | undefined) ?? null;
          const joiningDate = joiningRaw ? String(joiningRaw).slice(0, 10) : null;
          const joinPeriod = joiningPeriodFromDate(joiningDate);
          // ERP slips respect portal joining date; pre-ERP rows are curated (e.g. Raghav
          // rejoin in Sep still keeps Apr fellowship) so they only filter by FY window.
          const erpPrior = filterSlipsForYtd(
            priorByEmployee.get(emp.id as string) ?? [],
            period.key,
            joinPeriod,
          );
          const preErpPrior = filterSlipsForYtd(
            preErpByEmployee.get(emp.id as string) ?? [],
            period.key,
            null,
          );
          const priorPublishedSlips = mergeYtdSources(erpPrior, preErpPrior);

          const moneyBeforeTds = calculateSlipMoney({
            compensation,
            calendarDays,
            workingDays: rawWorkingDays,
            lopDays: particulars.totalLop,
          });
          const taxPreview = previewNewRegimeTax({
            periodKey: period.key,
            joiningDate,
            compensation,
            lopAmount: moneyBeforeTds.lopAmount,
            priorPublishedSlips,
          });
          // Production new-regime TDS is always rebate-computed (dialog does not override).
          const { tds, source: tdsSource } = resolveNewRegimeSlipTds(taxPreview.tdsThisMonth, null);
          compensation = { ...compensation, tds };
          money = calculateSlipMoney({
            compensation,
            calendarDays,
            workingDays: rawWorkingDays,
            lopDays: particulars.totalLop,
          });
          regimeSnapshot = buildNewRegimeSlipSnapshot({
            periodKey: period.key,
            joiningDate,
            compensation,
            calendarDays,
            workingDays: money.workingDays,
            nonWorkingDays: money.nonWorkingDays,
            lopDays: particulars.totalLop,
            lopAmount: money.lopAmount,
            nonWorkingAmount: money.nonWorkingAmount,
            gross: money.gross,
            net: money.net,
            tds,
            tdsSource,
            priorPublishedSlips,
            leave: leaveByEmployee.get(emp.id as string) ?? [],
          });
        } else {
          compensation = mergeCompensation(toLegacyMaster(baseCompensation), adjustment);
          money = calculateSlipMoney({
            compensation,
            calendarDays,
            workingDays: rawWorkingDays,
            lopDays: particulars.totalLop,
          });
        }

        const payment = snapshotPayment({
          pan: (payByEmployee.get(emp.id as string)?.pan as string | null) ?? null,
          bankAccountNumber: (payByEmployee.get(emp.id as string)?.bank_account_number as string | null) ?? null,
          bankName: (payByEmployee.get(emp.id as string)?.bank_name as string | null) ?? null,
          ifsc: (payByEmployee.get(emp.id as string)?.ifsc as string | null) ?? null,
        });
        const designation = firstRel(emp.designations as { name: string } | { name: string }[]);
        const department = firstRel(emp.departments as { name: string } | { name: string }[]);
        const letterhead = letterheadFromCompany({
          name: company.name,
          address: company.address,
          logoStoragePath: company.logo_storage_path,
        });

        inserts.push({
          run_id: runId,
          employee_id: emp.id,
          employee_code: emp.employee_code,
          employee_name: emp.full_name,
          designation_name: designation?.name ?? null,
          department_name: department?.name ?? null,
          company_name: letterhead.companyName,
          company_address: letterhead.companyAddress,
          company_logo_path: letterhead.companyLogoPath,
          pan_masked: payment.panMasked,
          bank_account_masked: payment.bankAccountMasked,
          bank_name_masked: payment.bankNameMasked,
          ifsc_masked: payment.ifscMasked,
          basic: compensation.basic,
          da: compensation.da,
          hra: compensation.hra,
          fuel: compensation.fuel,
          incentives: compensation.incentives,
          other_earnings: compensation.other,
          professional_tax: compensation.professionalTax,
          tds: compensation.tds,
          employee_welfare: compensation.employeeWelfare,
          kpi: compensation.kpi,
          other_deductions: compensation.otherDeductions,
          calendar_days: calendarDays,
          working_days: money.workingDays,
          gross: money.gross,
          daily_rate: money.dailyRate,
          lop_days: particulars.totalLop,
          lop_amount: money.lopAmount,
          net: money.net,
          particulars,
          slip_format: slipFormat,
          regime_snapshot: regimeSnapshot,
        });
      }

      for (let i = 0; i < inserts.length; i += 200) {
        const { error } = await supabase.from('salary_slips').insert(inserts.slice(i, i + 200));
        if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to save salary slips.', 500);
      }

      const nextCalcStatus = lockedEmployeeIds.size > 0 ? 'PARTIALLY_PUBLISHED' : 'CALCULATED';
      const { data: calculated, error: calcError } = await supabase
        .from('payroll_runs')
        .update({
          status: nextCalcStatus,
          calculated_at: new Date().toISOString(),
          calculated_by: actor.employeeId,
          attendance_import_id: imp.id,
          slip_format: slipFormat,
        })
        .eq('id', runId)
        .select('*')
        .single();
      if (calcError || !calculated) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to mark payroll as calculated.', 500);
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'payroll.calculate',
        entityType: 'payroll_run',
        entityId: runId,
        newValues: {
          period: period.key,
          slips: inserts.length,
          skipped: skipped.length,
          slipFormat,
        },
        ...meta,
      });

      const bundle = await this.getRun(actor, runId);
      return { ...bundle, skipped };
    },

    async publish(
      actor: RequestUser,
      id: string,
      meta: RequestMeta,
      input?: { slipIds?: string[] },
    ) {
      requireManage(actor);
      const { data: run, error } = await supabase.from('payroll_runs').select('*').eq('id', id).maybeSingle();
      if (error || !run) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Payroll run not found.', 404);
      if (run.status === 'PUBLISHED') {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'This payroll run is already fully published.', 409);
      }
      if (run.status !== 'CALCULATED' && run.status !== 'PARTIALLY_PUBLISHED') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Calculate payroll before publishing.', 400);
      }

      const { data: allSlips, error: slipsError } = await supabase
        .from('salary_slips')
        .select('id, employee_id, published_at')
        .eq('run_id', id);
      if (slipsError) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load salary slips.', 500);

      const requested = input?.slipIds?.filter(Boolean) ?? [];
      const unpublished = (allSlips ?? []).filter((row) => !row.published_at);
      if (unpublished.length === 0) {
        throw new AppError(API_ERROR_CODES.CONFLICT, 'All slips in this run are already published.', 409);
      }

      let toPublish = unpublished;
      if (requested.length > 0) {
        const allowed = new Set(unpublished.map((row) => row.id as string));
        const selected = requested.filter((slipId) => allowed.has(slipId));
        if (selected.length === 0) {
          throw new AppError(
            API_ERROR_CODES.VALIDATION_ERROR,
            'Select at least one unpublished slip to publish.',
            400,
          );
        }
        const selectedSet = new Set(selected);
        toPublish = unpublished.filter((row) => selectedSet.has(row.id as string));
      }

      const now = new Date().toISOString();
      const publishIds = toPublish.map((row) => row.id as string);
      const { error: slipPubError } = await supabase
        .from('salary_slips')
        .update({
          published_at: now,
          published_by: actor.employeeId,
        })
        .in('id', publishIds);
      if (slipPubError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to publish salary slips.', 500);
      }

      const remainingUnpublished = unpublished.length - toPublish.length;
      const nextStatus = remainingUnpublished === 0 ? 'PUBLISHED' : 'PARTIALLY_PUBLISHED';
      const { error: runPubError } = await supabase
        .from('payroll_runs')
        .update({
          status: nextStatus,
          published_at: nextStatus === 'PUBLISHED' ? now : (run.published_at as string | null),
          published_by: nextStatus === 'PUBLISHED' ? actor.employeeId : (run.published_by as string | null),
        })
        .eq('id', id);
      if (runPubError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update payroll run status.', 500);
      }

      const period = parsePeriod(run.period as string);
      for (const slip of toPublish) {
        const person = await loadStaffById(supabase, slip.employee_id as string);
        await notifyStaff(supabase, person, {
          type: 'payroll',
          title: `${period.monthName} salary slip`,
          message: `Your ${period.monthName} salary slip is published. Open it to view or print.`,
          referenceType: 'salary_slip',
          referenceId: slip.id as string,
          eyebrow: 'Payroll',
          paragraphs: [
            `HR published salary slips for ${period.label}.`,
            'Sign in and open your slip to view or print it.',
          ],
          ctaLabel: 'Open salary slip',
          ctaHref: portalUrl(`/payslips/${slip.id as string}`),
        });
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'payroll.publish',
        entityType: 'payroll_run',
        entityId: id,
        newValues: {
          period: run.period,
          status: nextStatus,
          publishedSlipIds: publishIds,
          publishedCount: publishIds.length,
          heldUnpublished: remainingUnpublished,
        },
        ...meta,
      });
      return this.getRun(actor, id);
    },

    /** Curated Apr–Aug (pre-ERP) month components for GM review — not published slips. */
    async listPreErpMonths(actor: RequestUser, financialYear?: string) {
      requireView(actor);
      const fy = financialYear?.trim() || NEW_REGIME_FY_DEFAULT;
      const { data, error } = await supabase
        .from('payroll_pre_erp_months')
        .select(
          'id, employee_code, employee_id, financial_year, period, employer, include_in_ytd, basic, da, hra, fuel, incentives, other_earnings, professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note, created_at, updated_at, employees (full_name)',
        )
        .eq('financial_year', fy)
        .order('employee_code', { ascending: true });
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load pre-ERP payroll months.', 500);
      }
      return (data ?? [])
        .map((row) => {
          const mapped = mapPreErpDbRow(row as Record<string, unknown>);
          const emp = firstRel(
            row.employees as { full_name?: string } | { full_name?: string }[] | null,
          );
          return {
            id: row.id as string,
            ...mapped,
            employeeName: emp?.full_name ?? null,
            createdAt: row.created_at as string,
            updatedAt: row.updated_at as string,
          };
        })
        .sort((a, b) =>
          a.employeeCode === b.employeeCode
            ? a.period.localeCompare(b.period)
            : a.employeeCode.localeCompare(b.employeeCode),
        );
    },
  };
}

const NEW_REGIME_FY_DEFAULT = '2026-27';

type MappedSalarySlip = Awaited<ReturnType<typeof mapSlip>>;

/**
 * Read-only new-regime presentation for Jun–Oct legacy slips.
 * Does not write salary_slips / regime_snapshot.
 */
async function buildDualFormatNewRegimeSlip(
  supabase: HrDataClient,
  dbRow: Record<string, unknown>,
  legacySlip: MappedSalarySlip,
  period: string,
): Promise<MappedSalarySlip> {
  const moneyRow = legacySlipRowFromDb(dbRow);
  const derived = deriveNewRegimeFromLegacyBasic(moneyRow, {
    period,
    employeeCode: legacySlip.employeeCode,
  });
  const c = derived.compensation;
  const m = derived.money;
  const employeeId = legacySlip.employeeId;
  const employeeCode = legacySlip.employeeCode;
  const leavePeriod = String(Number(period.slice(0, 4)));
  const financialYear = financialYearForPeriod(period).label;

  const [{ data: priorRows }, { data: leaveRows }, { data: preErpRows }] = await Promise.all([
    supabase
      .from('salary_slips')
      .select(
        'id, basic, da, hra, fuel, incentives, other_earnings, shift_allowance, professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, lop_days, calendar_days, working_days, gross, published_at, payroll_runs (period, status, slip_format)',
      )
      .eq('employee_id', employeeId),
    supabase
      .from('leave_allocations')
      .select(
        'employee_id, allocated, carried_forward, adjusted, used, earned, expired, available, leave_types (code, name)',
      )
      .eq('employee_id', employeeId)
      .eq('period', leavePeriod),
    supabase
      .from('payroll_pre_erp_months')
      .select(
        'employee_code, employee_id, financial_year, period, employer, include_in_ytd, basic, da, hra, fuel, incentives, other_earnings, professional_tax, tds, employee_welfare, kpi, other_deductions, lop_amount, gross, source_note',
      )
      .eq('financial_year', financialYear)
      .eq('include_in_ytd', true)
      .eq('employee_code', employeeCode),
  ]);

  const erpPriors: YtdSlipComponents[] = [];
  for (const row of priorRows ?? []) {
    if ((row.id as string) === legacySlip.id) continue;
    const run = firstRel(
      row.payroll_runs as
        | { period?: string; status?: string; slip_format?: string }
        | { period?: string; status?: string; slip_format?: string }[],
    );
    const slipPublished = Boolean(row.published_at) || run?.status === 'PUBLISHED';
    if (!slipPublished || !run?.period) continue;
    if (isDualFormatPeriod(run.period) && parseSlipFormat(run.slip_format) === 'legacy') {
      erpPriors.push(
        legacyRowToDualFormatYtdComponents(run.period, legacySlipRowFromDb(row), employeeCode),
      );
    } else {
      erpPriors.push({
        period: run.period,
        basic: Number(row.basic ?? 0),
        da: Number(row.da ?? 0),
        hra: Number(row.hra ?? 0),
        fuel: Number(row.fuel ?? 0),
        incentives: Number(row.incentives ?? 0),
        other: Number(row.other_earnings ?? 0),
        professionalTax: Number(row.professional_tax ?? 0),
        tds: Number(row.tds ?? 0),
        employeeWelfare: Number(row.employee_welfare ?? 0),
        kpi: Number(row.kpi ?? 0),
        otherDeductions: Number(row.other_deductions ?? 0),
        lopAmount: Number(row.lop_amount ?? 0),
        gross: Number(row.gross ?? 0),
      });
    }
  }

  const preErpPriors: YtdSlipComponents[] = [];
  for (const raw of preErpRows ?? []) {
    const mapped = mapPreErpDbRow(raw as Record<string, unknown>);
    if (!mapped.includeInYtd) continue;
    preErpPriors.push(preErpRowToYtdComponents(mapped));
  }

  const priorPublishedSlips = mergeYtdSources(erpPriors, preErpPriors);
  const leave = mapLeaveAllocationRows((leaveRows ?? []) as Record<string, unknown>[]);
  const regimeSnapshot = buildNewRegimeSlipSnapshot({
    periodKey: period,
    joiningDate: legacySlip.joiningDate,
    compensation: c,
    calendarDays: moneyRow.calendarDays,
    workingDays: m.workingDays,
    nonWorkingDays: m.nonWorkingDays,
    lopDays: moneyRow.lopDays,
    lopAmount: m.lopAmount,
    nonWorkingAmount: m.nonWorkingAmount,
    gross: m.gross,
    net: m.net,
    tds: c.tds,
    tdsSource: 'manual',
    priorPublishedSlips,
    leave,
  });

  return {
    ...legacySlip,
    basic: c.basic,
    da: c.da,
    hra: c.hra,
    fuel: 0,
    incentives: c.incentives,
    other: c.other,
    professionalTax: c.professionalTax,
    tds: c.tds,
    employeeWelfare: c.employeeWelfare,
    kpi: c.kpi,
    otherDeductions: c.otherDeductions,
    calendarDays: moneyRow.calendarDays,
    workingDays: m.workingDays,
    gross: m.gross,
    dailyRate: m.dailyRate,
    nonWorkingDays: m.nonWorkingDays,
    nonWorkingAmount: m.nonWorkingAmount,
    lopDays: moneyRow.lopDays,
    lopAmount: m.lopAmount,
    net: m.net,
    slipFormat: 'new_regime',
    regimeSnapshot,
  };
}

function mapRun(row: Record<string, unknown>) {
  return {
    id: row.id as string,
    period: row.period as string,
    attendanceImportId: (row.attendance_import_id as string | null) ?? null,
    status: row.status as string,
    slipFormat: parseSlipFormat(row.slip_format),
    calculatedAt: (row.calculated_at as string | null) ?? null,
    publishedAt: (row.published_at as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

async function mapSlip(supabase: HrDataClient, row: Record<string, unknown>, period: string) {
  const bounds = period ? parsePeriod(period) : null;
  const employeeId = row.employee_id as string;
  const [{ data: payment }, { data: employee }] = await Promise.all([
    supabase
      .from('employee_payment')
      .select('pan, bank_account_number, bank_name, ifsc')
      .eq('employee_id', employeeId)
      .maybeSingle(),
    supabase.from('employees').select('joining_date').eq('id', employeeId).maybeSingle(),
  ]);
  const visible = (live: string | null | undefined, stored: string | null) => {
    const value = live?.trim() || stored?.trim() || '';
    return value || null;
  };
  const joiningRaw = (employee?.joining_date as string | null | undefined) ?? null;
  const joiningDate = joiningRaw ? String(joiningRaw).slice(0, 10) : null;
  const calendarDays = Number(row.calendar_days);
  const workingDays = Number(row.working_days ?? row.calendar_days);
  const nonWorkingDays = roundMoney(calendarDays - workingDays);
  const gross = Number(row.gross);
  const dailyRate = Number(row.daily_rate);
  const lopAmount = Number(row.lop_amount);
  const professionalTax = Number(row.professional_tax);
  const tds = Number(row.tds);
  const employeeWelfare = Number(row.employee_welfare);
  const kpi = Number(row.kpi);
  const otherDeductions = Number(row.other_deductions);
  const nonWorkingAmount =
    nonWorkingDays === 0 ? 0 : roundMoney(gross - roundMoney(dailyRate * workingDays));
  const particulars = (row.particulars as LeaveParticulars & { trainingSupport?: number }) ?? emptyParticulars();
  const trainingSupport = roundMoney(Number(particulars.trainingSupport ?? 0));
  const statutory = professionalTax + tds + employeeWelfare + kpi + otherDeductions;
  const net = roundMoney(gross - nonWorkingAmount - statutory - lopAmount - trainingSupport);
  const basic = Number(row.basic);
  const da = Number(row.da);
  const hra = Number(row.hra);
  const fuel = Number(row.fuel);
  const incentives = Number(row.incentives);
  const other = Number(row.other_earnings);
  const lopDays = Number(row.lop_days);
  const rawSnapshot = (row.regime_snapshot as RegimeSlipSnapshot | null) ?? null;
  const regimeSnapshot = rawSnapshot
    ? reconcileRegimeSlipSnapshot(rawSnapshot, {
        basic,
        da,
        hra,
        fuel,
        incentives,
        other,
        professionalTax,
        tds,
        employeeWelfare,
        otherDeductions,
        lopDays,
        lopAmount,
        nonWorkingAmount,
        gross,
        net,
      })
    : null;
  return {
    id: row.id as string,
    runId: row.run_id as string,
    employeeId,
    period,
    monthLabel: bounds?.label ?? period,
    employeeCode: row.employee_code as string,
    employeeName: row.employee_name as string,
    designationName: (row.designation_name as string | null) ?? null,
    joiningDate,
    departmentName: (row.department_name as string | null) ?? null,
    companyName: row.company_name as string,
    companyAddress: row.company_address as string,
    companyLogoPath: (row.company_logo_path as string | null) ?? null,
    companyLogoUrl: await signedLogo(supabase, (row.company_logo_path as string | null) ?? null),
    panMasked: visible(payment?.pan as string | null, (row.pan_masked as string | null) ?? null),
    bankAccountMasked: visible(
      payment?.bank_account_number as string | null,
      (row.bank_account_masked as string | null) ?? null,
    ),
    bankNameMasked: visible(payment?.bank_name as string | null, (row.bank_name_masked as string | null) ?? null),
    ifscMasked: visible(payment?.ifsc as string | null, (row.ifsc_masked as string | null) ?? null),
    basic,
    da,
    hra,
    fuel,
    incentives,
    other,
    professionalTax,
    tds,
    employeeWelfare,
    kpi,
    otherDeductions,
    calendarDays,
    workingDays,
    gross,
    dailyRate,
    nonWorkingDays,
    nonWorkingAmount,
    lopDays,
    lopAmount,
    net,
    trainingSupport,
    particulars,
    slipFormat: parseSlipFormat(row.slip_format),
    regimeSnapshot,
    publishedAt: (row.published_at as string | null) ?? null,
    published: Boolean(row.published_at),
  };
}
