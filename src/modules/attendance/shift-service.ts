import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS } from '../../shared/constants/permissions';
import { assertHrDomainOwner } from '../../shared/domain-owners';
import { AppError } from '../../shared/errors/app-error';
import { todayInIst } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { canWriteDirectoryShiftAssignments } from '../employees/access';
import { assertCanStaffDirectoryTarget } from '../employees/staff-target';
import { writeAuditLog } from '../audit/write-audit-log';
import { loadStaffById, notifyStaff } from '../notifications/notify-staff';
import { rowsToClose } from './shift-assignment-utils';
import { mapShift, normalizeFlexibleShiftFields, FLEXIBLE_SHIFT_END, FLEXIBLE_SHIFT_START, type ShiftRow } from './support';

type RequestMeta = { ipAddress?: string | null; userAgent?: string | null };

export function createShiftService(supabase: HrDataClient) {
  return {
    async list() {
      const { data, error } = await supabase.from('shifts').select('*').order('name');
      if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load shifts.', 500);
      return ((data ?? []) as ShiftRow[]).map(mapShift);
    },

    async create(
      actor: RequestUser,
      input: {
        name: string;
        startTime: string;
        endTime: string;
        minimumDurationMinutes: number;
        gracePeriodMinutes?: number;
        lateThresholdMinutes?: number;
        earlyExitThresholdMinutes?: number;
        flexible?: boolean;
      },
      meta: RequestMeta,
    ) {
      assertHrDomainOwner(actor, 'manage shifts');
      if (!actor.permissions.includes(PERMISSIONS.SHIFTS_MANAGE)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage shifts.', 403);
      }
      const payload = normalizeFlexibleShiftFields({
        name: input.name,
        startTime: input.startTime,
        endTime: input.endTime,
        minimumDurationMinutes: input.minimumDurationMinutes,
        gracePeriodMinutes: input.gracePeriodMinutes ?? 0,
        lateThresholdMinutes: input.lateThresholdMinutes ?? 0,
        earlyExitThresholdMinutes: input.earlyExitThresholdMinutes ?? 0,
        flexible: input.flexible ?? false,
      });
      const { data, error } = await supabase
        .from('shifts')
        .insert({
          name: payload.name,
          start_time: payload.startTime,
          end_time: payload.endTime,
          minimum_duration_minutes: payload.minimumDurationMinutes,
          grace_period_minutes: payload.gracePeriodMinutes ?? 0,
          late_threshold_minutes: payload.lateThresholdMinutes ?? 0,
          early_exit_threshold_minutes: payload.earlyExitThresholdMinutes ?? 0,
          flexible: payload.flexible ?? false,
        })
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') throw new AppError(API_ERROR_CODES.CONFLICT, 'Shift name already exists.', 409);
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to create shift.', 500);
      }
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'shift.create',
        entityType: 'shift',
        entityId: data.id as string,
        newValues: mapShift(data as ShiftRow),
        ...meta,
      });
      return mapShift(data as ShiftRow);
    },

    async update(actor: RequestUser, id: string, input: Record<string, unknown>, meta: RequestMeta) {
      assertHrDomainOwner(actor, 'manage shifts');
      if (!actor.permissions.includes(PERMISSIONS.SHIFTS_MANAGE)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot manage shifts.', 403);
      }
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.startTime !== undefined) patch.start_time = input.startTime;
      if (input.endTime !== undefined) patch.end_time = input.endTime;
      if (input.minimumDurationMinutes !== undefined) patch.minimum_duration_minutes = input.minimumDurationMinutes;
      if (input.gracePeriodMinutes !== undefined) patch.grace_period_minutes = input.gracePeriodMinutes;
      if (input.lateThresholdMinutes !== undefined) patch.late_threshold_minutes = input.lateThresholdMinutes;
      if (input.earlyExitThresholdMinutes !== undefined) {
        patch.early_exit_threshold_minutes = input.earlyExitThresholdMinutes;
      }
      if (input.flexible !== undefined) patch.flexible = input.flexible;
      if (input.active !== undefined) patch.active = input.active;

      if (patch.flexible === true) {
        patch.start_time = FLEXIBLE_SHIFT_START;
        patch.end_time = FLEXIBLE_SHIFT_END;
        patch.grace_period_minutes = 0;
        patch.late_threshold_minutes = 0;
        patch.early_exit_threshold_minutes = 0;
      }

      const { data, error } = await supabase.from('shifts').update(patch).eq('id', id).select('*').maybeSingle();
      if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update shift.', 500);
      if (!data) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Shift not found.', 404);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'shift.update',
        entityType: 'shift',
        entityId: id,
        newValues: mapShift(data as ShiftRow),
        ...meta,
      });
      return mapShift(data as ShiftRow);
    },

    async assign(actor: RequestUser, input: { employeeId: string; shiftId: string; effectiveFrom?: string }, meta: RequestMeta) {
      assertHrDomainOwner(actor, 'assign shifts');
      if (!canWriteDirectoryShiftAssignments(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot assign shifts.', 403);
      }
      await assertCanStaffDirectoryTarget(supabase, actor, input.employeeId);
      const effectiveFrom = (input.effectiveFrom ?? todayInIst()).slice(0, 10);

      const { data: existing } = await supabase
        .from('shift_assignments')
        .select('id, employee_id, shift_id, effective_from, effective_to')
        .eq('employee_id', input.employeeId)
        .eq('effective_from', effectiveFrom)
        .maybeSingle();

      const { data: openRows, error: openError } = await supabase
        .from('shift_assignments')
        .select('id, effective_from')
        .eq('employee_id', input.employeeId)
        .is('effective_to', null);
      if (openError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load shift assignments.', 500);
      }

      for (const close of rowsToClose(openRows ?? [], effectiveFrom, existing?.id as string | undefined)) {
        const { error } = await supabase
          .from('shift_assignments')
          .update({ effective_to: close.effectiveTo })
          .eq('id', close.id);
        if (error) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to close the previous shift.', 500);
        }
      }

      let data: { id: string; employee_id: string; shift_id: string; effective_from: string };
      if (existing) {
        const { data: updated, error } = await supabase
          .from('shift_assignments')
          .update({ shift_id: input.shiftId, effective_to: null })
          .eq('id', existing.id)
          .select('id, employee_id, shift_id, effective_from')
          .single();
        if (error || !updated) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update shift.', 500);
        }
        data = updated as typeof data;
      } else {
        const { data: inserted, error } = await supabase
          .from('shift_assignments')
          .insert({
            employee_id: input.employeeId,
            shift_id: input.shiftId,
            effective_from: effectiveFrom,
          })
          .select('id, employee_id, shift_id, effective_from')
          .single();
        if (error || !inserted) {
          throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to assign shift.', 500);
        }
        data = inserted as typeof data;
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: existing ? 'shift.update' : 'shift.assign',
        entityType: 'shift_assignment',
        entityId: data.id,
        newValues: data as Record<string, unknown>,
        ...meta,
      });
      const { data: shift } = await supabase.from('shifts').select('name').eq('id', data.shift_id).maybeSingle();
      const shiftName = (shift?.name as string | undefined) ?? 'a shift';
      await notifyStaff(supabase, await loadStaffById(supabase, data.employee_id as string), {
        type: 'attendance',
        title: 'Shift assigned',
        message: `${shiftName} is effective from ${data.effective_from as string}.`,
        referenceType: 'shift_assignment',
        referenceId: data.id as string,
        eyebrow: 'Attendance',
        paragraphs: [
          `An administrator assigned you to ${shiftName}, effective ${data.effective_from as string}.`,
        ],
        details: [
          { label: 'Shift', value: shiftName },
          { label: 'Effective from', value: data.effective_from as string },
        ],
        ctaLabel: 'Open ERP Portal',
      });
      return {
        id: data.id as string,
        employeeId: data.employee_id as string,
        shiftId: data.shift_id as string,
        effectiveFrom: data.effective_from as string,
      };
    },

    async deleteAssignment(actor: RequestUser, assignmentId: string, meta: RequestMeta) {
      assertHrDomainOwner(actor, 'assign shifts');
      if (!canWriteDirectoryShiftAssignments(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot assign shifts.', 403);
      }

      const { data: row, error } = await supabase
        .from('shift_assignments')
        .select('id, employee_id, shift_id, effective_from, effective_to')
        .eq('id', assignmentId)
        .maybeSingle();
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load shift assignment.', 500);
      }
      if (!row) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Shift assignment not found.', 404);
      }

      const employeeId = row.employee_id as string;
      await assertCanStaffDirectoryTarget(supabase, actor, employeeId);

      const effectiveFrom = String(row.effective_from).slice(0, 10);
      const effectiveTo = row.effective_to ? String(row.effective_to).slice(0, 10) : null;

      let attendanceQuery = supabase
        .from('attendance_records')
        .select('id', { count: 'exact', head: true })
        .eq('employee_id', employeeId)
        .gte('attendance_date', effectiveFrom);
      if (effectiveTo) {
        attendanceQuery = attendanceQuery.lte('attendance_date', effectiveTo);
      }
      const { count: attendanceCount, error: attendanceError } = await attendanceQuery;
      if (attendanceError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to check attendance for this shift.', 500);
      }
      if ((attendanceCount ?? 0) > 0) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'This shift covers published attendance days and cannot be removed. Assign a new shift instead.',
          409,
        );
      }

      const { error: deleteError } = await supabase.from('shift_assignments').delete().eq('id', assignmentId);
      if (deleteError) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to remove shift assignment.', 500);
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'shift_assignment.delete',
        entityType: 'shift_assignment',
        entityId: assignmentId,
        oldValues: {
          employeeId,
          shiftId: row.shift_id,
          effectiveFrom,
          effectiveTo,
        },
        ...meta,
      });

      const { data: shift } = await supabase.from('shifts').select('name').eq('id', row.shift_id).maybeSingle();
      const shiftName = (shift?.name as string | undefined) ?? 'a shift';
      await notifyStaff(supabase, await loadStaffById(supabase, employeeId), {
        type: 'attendance',
        title: 'Shift assignment removed',
        message: `${shiftName} (from ${effectiveFrom}) was removed from your shift history.`,
        referenceType: 'shift_assignment',
        referenceId: assignmentId,
        eyebrow: 'Attendance',
        paragraphs: [
          `An administrator removed ${shiftName} effective from ${effectiveFrom} from your shift history.`,
        ],
        details: [
          { label: 'Shift', value: shiftName },
          { label: 'Effective from', value: effectiveFrom },
        ],
        ctaLabel: 'Open ERP Portal',
      });

      return { id: assignmentId };
    },

    async listAssignments() {
      const { data, error } = await supabase
        .from('shift_assignments')
        .select('id, employee_id, shift_id, effective_from, effective_to, employees (full_name), shifts (name)')
        .order('effective_from', { ascending: false });
      if (error) throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load shift assignments.', 500);
      return (data ?? []).map((row) => {
        const employee = row.employees as { full_name: string } | { full_name: string }[] | null;
        const shift = row.shifts as { name: string } | { name: string }[] | null;
        return {
          id: row.id as string,
          employeeId: row.employee_id as string,
          employeeName: (Array.isArray(employee) ? employee[0]?.full_name : employee?.full_name) ?? null,
          shiftId: row.shift_id as string,
          shiftName: (Array.isArray(shift) ? shift[0]?.name : shift?.name) ?? null,
          effectiveFrom: row.effective_from as string,
          effectiveTo: (row.effective_to as string | null) ?? null,
        };
      });
    },
  };
}
