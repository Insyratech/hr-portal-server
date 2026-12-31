import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canManageLots, type RequestMeta } from './access';

export type InventoryInstrument = {
  id: string;
  description: string;
  make: string;
  idNo: string;
  calibrationDue: string | null;
  status: 'active' | 'inactive';
  notes: string;
  createdAt: string;
  updatedAt: string;
};

type InstrumentRow = {
  id: string;
  description: string;
  make: string;
  id_no: string;
  calibration_due: string | null;
  status: 'active' | 'inactive';
  notes: string;
  created_at: string;
  updated_at: string;
};

function mapInstrument(row: InstrumentRow): InventoryInstrument {
  return {
    id: row.id,
    description: row.description,
    make: row.make,
    idNo: row.id_no,
    calibrationDue: row.calibration_due,
    status: row.status,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireText(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string') {
    if (!required && (value === undefined || value === null)) return '';
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
  }
  const result = value.trim().replace(/\s+/g, ' ');
  if (required && !result) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} is required.`, 400);
  }
  if (result.length > max) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, `${label} must be ${max} characters or fewer.`, 400);
  }
  return result;
}

function optionalDate(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Calibration due must be a valid date.', 400);
  }
  return value;
}

export function createInventoryInstrumentsService(supabase: HrDataClient) {
  return {
    async list(actor: RequestUser): Promise<InventoryInstrument[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view instruments.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_instruments')
        .select('*')
        .order('description')
        .order('id_no');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list instruments.', 500);
      }
      return ((data ?? []) as InstrumentRow[]).map(mapInstrument);
    },

    async create(
      actor: RequestUser,
      input: {
        description?: unknown;
        make?: unknown;
        idNo?: unknown;
        calibrationDue?: unknown;
        notes?: unknown;
      },
      meta: RequestMeta,
    ): Promise<InventoryInstrument> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot add instruments.', 403);
      }
      const description = requireText(input.description, 'Description', 160);
      const make = requireText(input.make, 'Make', 120, false);
      const idNo = requireText(input.idNo, 'ID No.', 120);
      const notes = requireText(input.notes, 'Notes', 240, false);
      const calibrationDue = optionalDate(input.calibrationDue);
      const { data, error } = await supabase
        .from('inventory_instruments')
        .insert({
          description,
          make,
          id_no: idNo,
          calibration_due: calibrationDue,
          notes,
          status: 'active',
        })
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'An instrument with this ID No. already exists.', 409);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to add the instrument.', 500);
      }
      const instrument = mapInstrument(data as InstrumentRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_instrument.create',
        entityType: 'inventory_instrument',
        entityId: instrument.id,
        newValues: { idNo: instrument.idNo, description: instrument.description },
        ...meta,
      });
      return instrument;
    },

    async update(
      actor: RequestUser,
      id: string,
      input: {
        description?: unknown;
        make?: unknown;
        idNo?: unknown;
        calibrationDue?: unknown;
        notes?: unknown;
        status?: unknown;
      },
      meta: RequestMeta,
    ): Promise<InventoryInstrument> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot update instruments.', 403);
      }
      const patch: Record<string, string | null> = { updated_at: new Date().toISOString() };
      if (input.description !== undefined) patch.description = requireText(input.description, 'Description', 160);
      if (input.make !== undefined) patch.make = requireText(input.make, 'Make', 120, false);
      if (input.idNo !== undefined) patch.id_no = requireText(input.idNo, 'ID No.', 120);
      if (input.notes !== undefined) patch.notes = requireText(input.notes, 'Notes', 240, false);
      if (input.calibrationDue !== undefined) patch.calibration_due = optionalDate(input.calibrationDue);
      if (input.status !== undefined) {
        if (input.status !== 'active' && input.status !== 'inactive') {
          throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Status must be active or inactive.', 400);
        }
        patch.status = input.status;
      }
      const { data, error } = await supabase
        .from('inventory_instruments')
        .update(patch)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) {
        if (error.code === '23505') {
          throw new AppError(API_ERROR_CODES.CONFLICT, 'An instrument with this ID No. already exists.', 409);
        }
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to update the instrument.', 500);
      }
      if (!data) throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Instrument not found.', 404);
      const instrument = mapInstrument(data as InstrumentRow);
      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_instrument.update',
        entityType: 'inventory_instrument',
        entityId: instrument.id,
        newValues: { idNo: instrument.idNo, status: instrument.status },
        ...meta,
      });
      return instrument;
    },
  };
}
