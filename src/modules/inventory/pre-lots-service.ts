import { randomBytes } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { todayInIst } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { writeAuditLog } from '../audit/write-audit-log';
import { canManageLots, type RequestMeta } from './access';
import { createInventoryLotsService } from './lots-service';
import { ensureItemLabId } from './item-lots';
import { allocateLabIds, MISSING_MANUFACTURER_LOT, nextLotSeq } from './lot-identity';
import type { InventoryLot, InventoryPreLot, InventoryPreLotComponent } from './types';

const LIST_LIMIT = 500;

function newQrToken(): string {
  return randomBytes(24).toString('base64url');
}

function asNumberOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function mapComponents(snapshot: unknown): InventoryPreLotComponent[] {
  if (!Array.isArray(snapshot)) return [];
  return snapshot.map((line) => {
    const item = line as Record<string, unknown>;
    return {
      name: String(item.name ?? ''),
      quantityValue: asNumberOrNull(item.quantityValue as number | string | null),
      quantityUnit: String(item.quantityUnit ?? ''),
      notes: String(item.notes ?? ''),
      catalogItemName: String(item.catalogItemName ?? ''),
      qtyDeducted: asNumberOrNull(item.qtyDeducted as number | string | null),
    };
  });
}

function assertCanManage(actor: RequestUser): void {
  if (!canManageLots(actor)) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'Lots manage permission required.', 403);
  }
}

export function createInventoryPreLotsService(supabase: HrDataClient) {
  const lots = () => createInventoryLotsService(supabase);

  return {
    async listPreLots(actor: RequestUser): Promise<InventoryPreLot[]> {
      assertCanManage(actor);

      const { data: activityRows, error: activityError } = await supabase
        .from('inventory_lab_activities')
        .select('id')
        .eq('usage_mode', 'recipe');
      if (activityError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          activityError.message ?? 'Failed to load reagent activities.',
          500,
        );
      }
      const recipeActivityIds = (activityRows ?? []).map((row) => String(row.id));
      if (!recipeActivityIds.length) return [];

      const { data: rows, error } = await supabase
        .from('inventory_lab_usage_submissions')
        .select(
          `
          id, created_at, activity_id, activity_name, recipe_id, recipe_name, notes,
          components_snapshot, central_qr_id,
          employees!employee_id ( full_name, employee_code ),
          inventory_central_qrs!central_qr_id ( id, name ),
          inventory_lab_recipes!recipe_id (
            id, name, final_volume_value, final_volume_unit, output_catalog_item_id
          )
        `,
        )
        .in('activity_id', recipeActivityIds)
        .is('output_lot_id', null)
        .order('created_at', { ascending: false })
        .limit(LIST_LIMIT);
      if (error) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          error.message ?? 'Failed to load pre-lot reagents.',
          500,
        );
      }

      const catalogIds = new Set<string>();
      for (const row of (rows ?? []) as Array<Record<string, unknown>>) {
        const recipe = one(
          row.inventory_lab_recipes as { output_catalog_item_id: string | null } | null,
        );
        if (recipe?.output_catalog_item_id) catalogIds.add(recipe.output_catalog_item_id);
      }

      const catalogNameById = new Map<string, string>();
      if (catalogIds.size) {
        const { data: catalogRows } = await supabase
          .from('inventory_catalog_items')
          .select('id, name')
          .in('id', [...catalogIds]);
        for (const item of catalogRows ?? []) {
          catalogNameById.set(String(item.id), String(item.name ?? ''));
        }
      }

      return ((rows ?? []) as Array<Record<string, unknown>>).map((row) => {
        const employee = one(row.employees as { full_name: string; employee_code: string } | null);
        const central = one(row.inventory_central_qrs as { id: string; name: string } | null);
        const recipe = one(
          row.inventory_lab_recipes as
            | {
                id: string;
                name: string;
                final_volume_value: number | string | null;
                final_volume_unit: string | null;
                output_catalog_item_id: string | null;
              }
            | null,
        );
        const suggestedCatalogItemId = recipe?.output_catalog_item_id ?? null;

        return {
          id: String(row.id),
          createdAt: String(row.created_at),
          employeeName: employee?.full_name ?? '',
          employeeCode: employee?.employee_code ?? '',
          activityId: String(row.activity_id ?? ''),
          activityName: String(row.activity_name ?? ''),
          recipeId: recipe?.id ?? (row.recipe_id ? String(row.recipe_id) : null),
          recipeName: String(row.recipe_name || recipe?.name || ''),
          suggestedCatalogItemId,
          suggestedCatalogItemName: suggestedCatalogItemId
            ? (catalogNameById.get(suggestedCatalogItemId) ?? '')
            : '',
          suggestedQty: asNumberOrNull(recipe?.final_volume_value ?? null),
          suggestedUnit: (recipe?.final_volume_unit ?? '').trim(),
          centralQrId: String(row.central_qr_id ?? central?.id ?? ''),
          centralQrName: central?.name ?? '',
          notes: String(row.notes ?? ''),
          components: mapComponents(row.components_snapshot),
        };
      });
    },

    async promotePreLot(
      actor: RequestUser,
      submissionId: string,
      input: {
        catalogItemId: string;
        locationId: string;
        qty: number;
        unit?: string;
        notes?: string;
      },
      meta: RequestMeta,
    ): Promise<{ lot: InventoryLot; preLotId: string }> {
      assertCanManage(actor);

      const catalogItemId = input.catalogItemId.trim();
      const locationId = input.locationId.trim();
      const qty = Number(input.qty);
      if (!catalogItemId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select a catalog item for the lot.', 400);
      }
      if (!locationId) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select a storage location.', 400);
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Quantity must be a positive number.', 400);
      }

      const { data: submission, error: submissionError } = await supabase
        .from('inventory_lab_usage_submissions')
        .select(
          `
          id, output_lot_id, central_qr_id, recipe_id, recipe_name, activity_id, employee_id, notes,
          inventory_lab_activities!activity_id ( id, usage_mode ),
          inventory_lab_recipes!recipe_id (
            id, name, final_volume_unit, output_catalog_item_id
          ),
          employees!employee_id ( full_name )
        `,
        )
        .eq('id', submissionId)
        .maybeSingle();
      if (submissionError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          submissionError.message ?? 'Failed to load pre-lot submission.',
          500,
        );
      }
      if (!submission) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Pre-lot submission not found.', 404);
      }
      if (submission.output_lot_id) {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'This preparation already has an output lot.',
          400,
        );
      }

      const activity = one(
        submission.inventory_lab_activities as
          | { id: string; usage_mode: string | null }
          | { id: string; usage_mode: string | null }[]
          | null,
      );
      if (activity?.usage_mode !== 'recipe') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Only reagent preparation submissions can be promoted to a lot.',
          400,
        );
      }

      const recipe = one(
        submission.inventory_lab_recipes as
          | {
              id: string;
              name: string;
              final_volume_unit: string | null;
              output_catalog_item_id: string | null;
            }
          | {
              id: string;
              name: string;
              final_volume_unit: string | null;
              output_catalog_item_id: string | null;
            }[]
          | null,
      );
      const employee = one(
        submission.employees as { full_name: string } | { full_name: string }[] | null,
      );

      const { data: catalog, error: catalogError } = await supabase
        .from('inventory_catalog_items')
        .select('id, unit, default_qty_chips, status, name')
        .eq('id', catalogItemId)
        .single();
      if (catalogError || !catalog || catalog.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Catalog item is invalid or inactive.', 400);
      }

      const { data: location, error: locationError } = await supabase
        .from('inventory_locations')
        .select('id, status')
        .eq('id', locationId)
        .single();
      if (locationError || !location || location.status !== 'active') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Location is invalid or inactive.', 400);
      }

      const { data: central, error: centralError } = await supabase
        .from('inventory_central_qrs')
        .select('id, status')
        .eq('id', submission.central_qr_id)
        .single();
      if (centralError || !central || central.status !== 'active') {
        throw new AppError(
          API_ERROR_CODES.VALIDATION_ERROR,
          'Usage area for this preparation is invalid.',
          400,
        );
      }

      const unit = (input.unit ?? recipe?.final_volume_unit ?? catalog.unit ?? 'mL').trim() || 'mL';
      const chips = Array.isArray(catalog.default_qty_chips) ? catalog.default_qty_chips : [];
      const recipeLabel = String(submission.recipe_name || recipe?.name || 'Reagent prep');
      const employeeName = employee?.full_name ?? 'Lab';
      const noteExtra = (input.notes ?? '').trim();
      const lotNotes = [
        `Inside lab · ${recipeLabel} · ${employeeName}`,
        noteExtra,
        (submission.notes ?? '').trim(),
      ]
        .filter(Boolean)
        .join(' · ');

      const [labId] = await allocateLabIds(supabase, 1);
      const lotSeq = await nextLotSeq(supabase, catalogItemId, MISSING_MANUFACTURER_LOT);
      const { data: insertedLot, error: lotInsertError } = await supabase
        .from('inventory_lots')
        .insert({
          lot_code: labId,
          lab_id: labId,
          manufacturer_lot: MISSING_MANUFACTURER_LOT,
          lot_seq: lotSeq,
          qr_token: newQrToken(),
          catalog_item_id: catalogItemId,
          location_id: locationId,
          central_qr_id: central.id,
          supplier_name: 'Lab prep',
          supplier_type: 'internal',
          purchase_date: todayInIst(),
          received_qty: qty,
          remaining_qty: qty,
          unit,
          total_cost: 0,
          component_cost_total: 0,
          origin: 'prep',
          counts_toward_purchase_expense: false,
          qty_chips: chips,
          notes: lotNotes,
          received_by: submission.employee_id,
          status: 'active',
        })
        .select('id')
        .single();
      if (lotInsertError || !insertedLot) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          lotInsertError?.message ?? 'Failed to create output reagent lot.',
          500,
        );
      }

      await supabase.from('inventory_movements').insert({
        lot_id: insertedLot.id,
        movement_type: 'receive',
        qty,
        qty_before: 0,
        qty_after: qty,
        unit,
        employee_id: submission.employee_id,
        notes: `Pre-lot promote · ${recipeLabel}`,
        created_by: actor.employeeId,
      });
      await ensureItemLabId(supabase, catalogItemId);

      const { error: linkError } = await supabase
        .from('inventory_lab_usage_submissions')
        .update({ output_lot_id: insertedLot.id })
        .eq('id', submissionId)
        .is('output_lot_id', null);
      if (linkError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          linkError.message ?? 'Lot created but failed to link to the preparation log.',
          500,
        );
      }

      // Confirm the row was linked (guards against a concurrent promote).
      const { data: linked } = await supabase
        .from('inventory_lab_usage_submissions')
        .select('output_lot_id')
        .eq('id', submissionId)
        .single();
      if (linked?.output_lot_id !== insertedLot.id) {
        throw new AppError(
          API_ERROR_CODES.CONFLICT,
          'This preparation was linked to another lot at the same time. Review Lots.',
          409,
        );
      }

      await writeAuditLog(supabase, {
        actorId: actor.employeeId,
        action: 'inventory_pre_lot.promote',
        entityType: 'inventory_lab_usage_submission',
        entityId: submissionId,
        newValues: {
          lotId: insertedLot.id,
          catalogItemId,
          locationId,
          qty,
          unit,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      const lot = await lots().getLot(actor, insertedLot.id);
      return { lot, preLotId: submissionId };
    },
  };
}
