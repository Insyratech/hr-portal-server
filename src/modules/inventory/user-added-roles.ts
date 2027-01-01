import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { InventoryUserAddedRole } from './types';

export const USER_ADDED_ROLES: readonly InventoryUserAddedRole[] = [
  'master_mix',
  'nfw',
  'depc',
  'primer',
  'dna',
  'kit',
  'catalog',
  'stock_lot',
  'plastic',
  'storage_guide',
];

export function isUserAddedRole(value: string): value is InventoryUserAddedRole {
  return (USER_ADDED_ROLES as readonly string[]).includes(value);
}

export function isMissingUserAddedTable(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  const message = `${error?.code ?? ''} ${error?.message ?? ''}`.toLowerCase();
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    message.includes('inventory_user_added_items')
  );
}

export async function loadUserAddedLotRoles(
  supabase: HrDataClient,
  lotIds: readonly string[],
): Promise<Map<string, InventoryUserAddedRole>> {
  const ids = [...new Set(lotIds.map((id) => id.trim()).filter(Boolean))];
  const roles = new Map<string, InventoryUserAddedRole>();
  if (!ids.length) return roles;
  const { data, error } = await supabase
    .from('inventory_user_added_items')
    .select('lot_id, added_for_role')
    .in('lot_id', ids);
  if (error) {
    if (isMissingUserAddedTable(error)) return roles;
    throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load user-added stock.', 500);
  }
  for (const row of (data ?? []) as Array<{ lot_id: string | null; added_for_role: string }>) {
    if (row.lot_id && isUserAddedRole(row.added_for_role)) {
      roles.set(row.lot_id, row.added_for_role);
    }
  }
  return roles;
}
