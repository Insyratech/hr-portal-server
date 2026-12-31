import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';

export type IssuedLotQty = {
  lotId: string;
  qty: number;
};

export function labIssueFailureMessage(raw: string | undefined, fallback: string): string {
  const message = (raw ?? '').trim();
  const overIssue = message.match(/OVER_ISSUE:([0-9.]+)/);
  if (overIssue) return `${fallback} Only ${overIssue[1]} remains.`;
  if (message === 'LOT_NOT_FOUND' || message.includes('LOT_NOT_FOUND')) {
    return `${fallback} The lot was not found.`;
  }
  if (message === 'LOT_VOID' || message.includes('LOT_VOID')) {
    return `${fallback} The lot is void.`;
  }
  if (message === 'ISSUE_QTY_INVALID' || message.includes('ISSUE_QTY_INVALID')) {
    return `${fallback} The quantity is invalid.`;
  }
  return message || fallback;
}

export async function restoreIssuedLots(
  supabase: HrDataClient,
  issued: IssuedLotQty[],
  employeeId: string,
  notes: string,
): Promise<string | null> {
  const byLot = new Map<string, number>();
  for (const issue of issued) {
    const qty = Math.round(issue.qty * 10000) / 10000;
    if (!issue.lotId || qty <= 0) continue;
    byLot.set(issue.lotId, Math.round(((byLot.get(issue.lotId) ?? 0) + qty) * 10000) / 10000);
  }

  for (const [lotId, qty] of byLot) {
    const { data, error } = await supabase
      .from('inventory_lots')
      .select('id, remaining_qty, received_qty, unit, status')
      .eq('id', lotId)
      .single();
    if (error || !data) {
      return `Could not restore stock for lot ${lotId}.`;
    }
    const lot = data as {
      remaining_qty: number | string;
      received_qty: number | string;
      unit: string;
      status: string;
    };
    if (lot.status === 'void') {
      return `Could not restore stock for lot ${lotId} because the lot is void.`;
    }
    const before = Number(lot.remaining_qty);
    const received = Number(lot.received_qty);
    const after = Math.round((before + qty) * 10000) / 10000;
    if (!Number.isFinite(before) || !Number.isFinite(after) || after > received + 0.0001) {
      return `Could not restore ${qty} ${lot.unit} to lot ${lotId}.`;
    }
    const { data: updated, error: updateError } = await supabase
      .from('inventory_lots')
      .update({
        remaining_qty: after,
        status: after > 0 ? 'active' : 'depleted',
      })
      .eq('id', lotId)
      .eq('remaining_qty', lot.remaining_qty)
      .select('id')
      .single();
    if (updateError || !updated) {
      return `Could not restore stock for lot ${lotId} because the lot changed.`;
    }
    const { error: movementError } = await supabase.from('inventory_movements').insert({
      lot_id: lotId,
      movement_type: 'adjust',
      qty,
      qty_before: before,
      qty_after: after,
      unit: lot.unit,
      employee_id: employeeId,
      notes,
      created_by: null,
    });
    if (movementError) {
      return movementError.message || `Stock was restored for lot ${lotId}, but the movement log failed.`;
    }
  }
  return null;
}

export async function removeUnrecordedOutputLot(
  supabase: HrDataClient,
  lotId: string,
): Promise<string | null> {
  const { error: movementError } = await supabase.from('inventory_movements').delete().eq('lot_id', lotId);
  if (movementError) {
    return movementError.message || 'Could not remove the unused output lot movements.';
  }
  const { error: lotError } = await supabase.from('inventory_lots').delete().eq('id', lotId);
  if (lotError) {
    return lotError.message || 'Could not remove the unused output lot.';
  }
  return null;
}

export async function abortUnrecordedUsage(
  supabase: HrDataClient,
  input: {
    message: string;
    issued: IssuedLotQty[];
    employeeId: string;
    outputLotId?: string | null;
    statusCode?: number;
  },
): Promise<never> {
  const problems: string[] = [];
  if (input.outputLotId) {
    const removeError = await removeUnrecordedOutputLot(supabase, input.outputLotId);
    if (removeError) problems.push(removeError);
  }
  if (input.issued.length) {
    const restoreError = await restoreIssuedLots(
      supabase,
      input.issued,
      input.employeeId,
      'Lab usage was not recorded. Restored deducted stock.',
    );
    if (restoreError) problems.push(restoreError);
  }
  if (problems.length) {
    throw new AppError(
      API_ERROR_CODES.INTERNAL_ERROR,
      `${input.message} Usage was not recorded. ${problems.join(' ')}`,
      500,
    );
  }
  throw new AppError(
    API_ERROR_CODES.VALIDATION_ERROR,
    `${input.message} Usage was not recorded.`,
    input.statusCode ?? 400,
  );
}
