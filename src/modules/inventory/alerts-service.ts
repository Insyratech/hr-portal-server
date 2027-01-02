import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { ROLE_CODES } from '../../shared/constants/permissions';
import { AppError } from '../../shared/errors/app-error';
import { todayInIst } from '../../shared/ist-format';
import type { RequestUser } from '../../shared/types/request-user';
import { portalUrl, sendPortalMail } from '../notifications/mail';
import { listStaffByRole } from '../notifications/notify-staff';
import { notifyUser } from '../notifications/notify-user';
import { canViewAlerts } from './access';
import {
  formatReorderDetail,
  isBelowReorderLevel,
  projectedDaysRemaining,
  reorderPriority,
  reorderUsageNote,
  usageWindowDays,
  type ReorderPriority,
} from './alert-reorder';
import { displayLabId } from './lot-identity';
import type {
  InventoryAlert,
  InventoryAlertKind,
  InventoryAlertLogEntry,
  InventoryAlertMode,
  InventoryAlertPriority,
  InventoryAlertRunResult,
  InventoryAlertSubjectType,
} from './types';

type CatalogPolicy = {
  id: string;
  name: string;
  catalogNumber: string;
  unit: string;
  alertMode: InventoryAlertMode;
  velocityDays: number | null;
  expiryLeadDays: number | null;
  categoryName: string;
};

type CatalogJoin = {
  id: string;
  name: string;
  catalog_number?: string | null;
  unit: string;
  alert_mode: InventoryAlertMode;
  velocity_days: number | null;
  expiry_lead_days: number | null;
  inventory_categories?: { name: string } | { name: string }[] | null;
};

type LotEvalRow = {
  id: string;
  lot_code: string;
  lab_id?: string | null;
  received_qty: number | string;
  remaining_qty: number | string;
  volume_recorded?: boolean | null;
  expiry_date: string | null;
  status: string;
  unit: string;
  catalog_item_id: string;
  location_id: string;
  inventory_catalog_items?: CatalogJoin | CatalogJoin[] | null;
  inventory_locations?: { name: string } | { name: string }[] | null;
};

type PlasticEvalRow = {
  id: string;
  stock_code: string;
  boxes_received: number | string;
  boxes_on_hand: number | string;
  status: string;
  unit: string;
  size_label: string;
  catalog_item_id: string;
  location_id: string;
  inventory_catalog_items?: CatalogJoin | CatalogJoin[] | null;
  inventory_locations?: { name: string } | { name: string }[] | null;
};

type IssueRow = {
  lot_id?: string;
  plastic_stock_id?: string;
  qty?: number | string;
  boxes?: number | string;
  created_at: string;
};

type LogRow = {
  id: string;
  alert_date: string;
  subject_type: InventoryAlertSubjectType;
  subject_id: string;
  alert_kind: InventoryAlertKind;
  catalog_item_id: string | null;
  title: string;
  detail: string;
  deep_link: string;
  metric_value: number | string | null;
  created_at: string;
};

const CATALOG_ALERT_SELECT =
  'id, name, catalog_number, unit, alert_mode, velocity_days, expiry_lead_days, inventory_categories(name)';

function asNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

function asNullableNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function todayIso(now = new Date()): string {
  return todayInIst(now);
}

function addDaysIso(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Calendar days from today to expiry (negative = already expired). */
function daysUntilExpiry(expiryIso: string, today: string): number {
  const exp = Date.parse(`${expiryIso}T00:00:00.000Z`);
  const now = Date.parse(`${today}T00:00:00.000Z`);
  return Math.round((exp - now) / (24 * 60 * 60 * 1000));
}

function catalogPolicyFrom(catalog: CatalogJoin | null): CatalogPolicy | null {
  if (!catalog) return null;
  const category = one(catalog.inventory_categories ?? null);
  return {
    id: catalog.id,
    name: catalog.name,
    catalogNumber: (catalog.catalog_number ?? '').trim(),
    unit: catalog.unit,
    alertMode: catalog.alert_mode,
    velocityDays: catalog.velocity_days,
    expiryLeadDays: catalog.expiry_lead_days,
    categoryName: category?.name ?? '',
  };
}

function wantsReorder(mode: InventoryAlertMode): boolean {
  return mode === 'reorder' || mode === 'both';
}

function wantsVelocity(mode: InventoryAlertMode): boolean {
  return mode === 'velocity' || mode === 'both';
}

function issuedSince(
  issues: IssueRow[],
  subjectId: string,
  idKey: 'lot_id' | 'plastic_stock_id',
  qtyKey: 'qty' | 'boxes',
  sinceIso: string,
): number {
  const sinceMs = Date.parse(`${sinceIso}T00:00:00.000Z`);
  let total = 0;
  for (const row of issues) {
    if (row[idKey] !== subjectId) continue;
    const createdMs = Date.parse(row.created_at);
    if (!Number.isFinite(createdMs) || createdMs < sinceMs) continue;
    total += asNumber(row[qtyKey]);
  }
  return total;
}

function maxUsageWindow(rows: Array<{ inventory_catalog_items?: CatalogJoin | CatalogJoin[] | null }>): number {
  let maxDays = usageWindowDays(null);
  for (const row of rows) {
    const catalog = one(row.inventory_catalog_items);
    maxDays = Math.max(maxDays, usageWindowDays(catalog?.velocity_days ?? null));
  }
  return maxDays;
}

function alertSortRank(alert: InventoryAlert): number {
  if (alert.alertKind === 'reorder' && alert.priority === 'high') return 0;
  if (alert.alertKind === 'reorder') return 1;
  if (alert.alertKind === 'expiry') return 2;
  return 3;
}

function sortAlerts(alerts: InventoryAlert[]): InventoryAlert[] {
  return [...alerts].sort((left, right) => {
    const rank = alertSortRank(left) - alertSortRank(right);
    if (rank !== 0) return rank;
    return left.title.localeCompare(right.title);
  });
}

export function createInventoryAlertsService(supabase: HrDataClient) {
  async function loadLotIssues(sinceIso: string): Promise<IssueRow[]> {
    const { data, error } = await supabase
      .from('inventory_movements')
      .select('lot_id, qty, created_at')
      .eq('movement_type', 'issue')
      .gte('created_at', `${sinceIso}T00:00:00.000Z`);
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load lot usage for alerts.', 500);
    }
    return (data ?? []) as IssueRow[];
  }

  async function loadPlasticIssues(sinceIso: string): Promise<IssueRow[]> {
    const { data, error } = await supabase
      .from('inventory_plastic_movements')
      .select('plastic_stock_id, boxes, created_at')
      .eq('movement_type', 'issue')
      .gte('created_at', `${sinceIso}T00:00:00.000Z`);
    if (error) {
      throw new AppError(
        API_ERROR_CODES.INTERNAL_ERROR,
        'Failed to load plastic usage for alerts.',
        500,
      );
    }
    return (data ?? []) as IssueRow[];
  }

  function reorderAlert(input: {
    base: Omit<InventoryAlert, 'alertKind' | 'title' | 'detail' | 'metricValue' | 'priority'>;
    title: string;
    subjectCode: string;
    remaining: number;
    received: number;
    unit: string;
    issuedInWindow: number;
    windowDays: number;
    velocityDays: number | null;
  }): InventoryAlert {
    const priority: ReorderPriority = reorderPriority({
      remaining: input.remaining,
      issuedInWindow: input.issuedInWindow,
      windowDays: input.windowDays,
      velocityDays: input.velocityDays,
    });
    const projected = projectedDaysRemaining(
      input.remaining,
      input.issuedInWindow,
      input.windowDays,
    );
    return {
      ...input.base,
      alertKind: 'reorder',
      title: input.title,
      detail: formatReorderDetail({
        subjectCode: input.subjectCode,
        remaining: input.remaining,
        received: input.received,
        unit: input.unit,
        locationName: input.base.locationName,
        usageNote: reorderUsageNote({
          remaining: input.remaining,
          issuedInWindow: input.issuedInWindow,
          windowDays: input.windowDays,
          projectedDays: projected,
          priority,
        }),
      }),
      metricValue: input.remaining,
      priority,
    };
  }

  async function evaluateLotAlerts(today: string): Promise<InventoryAlert[]> {
    const alertSelect = (withVolume: boolean) =>
      `id, lot_code, lab_id, received_qty, remaining_qty, ${withVolume ? 'volume_recorded, ' : ''}expiry_date, status, unit, catalog_item_id, location_id,
         inventory_catalog_items(${CATALOG_ALERT_SELECT}),
         inventory_locations(name)`;
    let { data, error } = await supabase
      .from('inventory_lots')
      .select(alertSelect(true))
      .in('status', ['active', 'depleted']);
    if (error?.message?.includes('volume_recorded')) {
      ({ data, error } = await supabase
        .from('inventory_lots')
        .select(alertSelect(false))
        .in('status', ['active', 'depleted']));
    }
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load lots for alerts.', 500);
    }

    const rows = (data ?? []) as LotEvalRow[];
    const issues = await loadLotIssues(addDaysIso(today, -maxUsageWindow(rows)));
    const alerts: InventoryAlert[] = [];

    for (const row of rows) {
      if (row.volume_recorded === false) continue;
      const catalog = one(row.inventory_catalog_items);
      const policy = catalogPolicyFrom(catalog ?? null);
      if (!policy) continue;
      const location = one(row.inventory_locations);
      const remaining = asNumber(row.remaining_qty);
      const received = asNumber(row.received_qty);
      const unit = row.unit || policy.unit;
      const deepLink = `/inventory/lots/${row.id}`;
      const subjectCode = displayLabId(row.lab_id, row.lot_code);
      const base = {
        subjectType: 'lot' as const,
        subjectId: row.id,
        catalogItemId: policy.id,
        catalogItemName: policy.name,
        catalogNumber: policy.catalogNumber,
        categoryName: policy.categoryName,
        locationName: location?.name ?? '',
        unit,
        subjectCode,
        deepLink,
      };

      const lead = policy.expiryLeadDays;
      if (remaining > 0 && row.expiry_date && lead != null && lead >= 0) {
        const until = daysUntilExpiry(row.expiry_date, today);
        if (until <= lead) {
          alerts.push({
            ...base,
            alertKind: 'expiry',
            title: until < 0 ? `Expired: ${policy.name}` : `Near expiry: ${policy.name}`,
            detail:
              until < 0
                ? `${row.lot_code} expired ${Math.abs(until)} day(s) ago · ${remaining} ${unit} left · ${base.locationName}`
                : `${row.lot_code} expires in ${until} day(s) (lead ${lead}) · ${remaining} ${unit} left · ${base.locationName}`,
            metricValue: until,
            priority: null,
          });
        }
      }

      if (wantsReorder(policy.alertMode) && isBelowReorderLevel(remaining, received)) {
        const windowDays = usageWindowDays(policy.velocityDays);
        const issued = issuedSince(
          issues,
          row.id,
          'lot_id',
          'qty',
          addDaysIso(today, -windowDays),
        );
        alerts.push(
          reorderAlert({
            base,
            title: `Low stock: ${policy.name}`,
            subjectCode,
            remaining,
            received,
            unit,
            issuedInWindow: issued,
            windowDays,
            velocityDays: policy.velocityDays,
          }),
        );
      }

      if (
        remaining > 0 &&
        wantsVelocity(policy.alertMode) &&
        policy.velocityDays != null &&
        policy.velocityDays > 0
      ) {
        const lookback = Math.max(7, policy.velocityDays);
        const issued = issuedSince(issues, row.id, 'lot_id', 'qty', addDaysIso(today, -lookback));
        const projected = projectedDaysRemaining(remaining, issued, lookback);
        if (projected != null && projected <= policy.velocityDays) {
          alerts.push({
            ...base,
            alertKind: 'velocity',
            title: `Velocity warning: ${policy.name}`,
            detail: `${row.lot_code} ≈ ${projected.toFixed(1)} days left at recent use (threshold ${policy.velocityDays}) · ${remaining} ${unit} · ${base.locationName}`,
            metricValue: Math.round(projected * 100) / 100,
            priority: null,
          });
        }
      }
    }
    return alerts;
  }

  async function evaluatePlasticAlerts(today: string): Promise<InventoryAlert[]> {
    const { data, error } = await supabase
      .from('inventory_plastic_stock')
      .select(
        `id, stock_code, boxes_received, boxes_on_hand, status, unit, size_label, catalog_item_id, location_id,
         inventory_catalog_items(${CATALOG_ALERT_SELECT}),
         inventory_locations(name)`,
      )
      .in('status', ['active', 'depleted']);
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load plastic stock for alerts.', 500);
    }

    const rows = (data ?? []) as PlasticEvalRow[];
    const issues = await loadPlasticIssues(addDaysIso(today, -maxUsageWindow(rows)));
    const alerts: InventoryAlert[] = [];

    for (const row of rows) {
      const catalog = one(row.inventory_catalog_items);
      const policy = catalogPolicyFrom(catalog ?? null);
      if (!policy) continue;
      const location = one(row.inventory_locations);
      const onHand = asNumber(row.boxes_on_hand);
      const received = asNumber(row.boxes_received);
      const unit =
        !row.unit || ['box', 'boxes'].includes(String(row.unit).trim().toLowerCase())
          ? 'pack'
          : row.unit;
      const label = `${policy.name} · ${row.size_label}`;
      const deepLink = `/inventory/plastic/${row.id}`;
      const base = {
        subjectType: 'plastic_stock' as const,
        subjectId: row.id,
        catalogItemId: policy.id,
        catalogItemName: policy.name,
        catalogNumber: policy.catalogNumber,
        categoryName: policy.categoryName,
        locationName: location?.name ?? '',
        unit,
        subjectCode: row.stock_code,
        deepLink,
      };

      if (wantsReorder(policy.alertMode) && isBelowReorderLevel(onHand, received)) {
        const windowDays = usageWindowDays(policy.velocityDays);
        const issued = issuedSince(
          issues,
          row.id,
          'plastic_stock_id',
          'boxes',
          addDaysIso(today, -windowDays),
        );
        alerts.push(
          reorderAlert({
            base,
            title: `Low plastic stock: ${label}`,
            subjectCode: row.stock_code,
            remaining: onHand,
            received,
            unit,
            issuedInWindow: issued,
            windowDays,
            velocityDays: policy.velocityDays,
          }),
        );
      }

      if (
        onHand > 0 &&
        wantsVelocity(policy.alertMode) &&
        policy.velocityDays != null &&
        policy.velocityDays > 0
      ) {
        const lookback = Math.max(7, policy.velocityDays);
        const issued = issuedSince(
          issues,
          row.id,
          'plastic_stock_id',
          'boxes',
          addDaysIso(today, -lookback),
        );
        const projected = projectedDaysRemaining(onHand, issued, lookback);
        if (projected != null && projected <= policy.velocityDays) {
          alerts.push({
            ...base,
            alertKind: 'velocity',
            title: `Plastic velocity: ${label}`,
            detail: `${row.stock_code} ≈ ${projected.toFixed(1)} days left (threshold ${policy.velocityDays}) · ${onHand} ${unit} · ${base.locationName}`,
            metricValue: Math.round(projected * 100) / 100,
            priority: null,
          });
        }
      }
    }
    return alerts;
  }

  async function claimAlert(
    today: string,
    alert: InventoryAlert,
  ): Promise<'claimed' | 'duplicate' | 'error'> {
    const { error } = await supabase.from('inventory_alert_log').insert({
      alert_date: today,
      subject_type: alert.subjectType,
      subject_id: alert.subjectId,
      alert_kind: alert.alertKind,
      catalog_item_id: alert.catalogItemId || null,
      title: alert.title,
      detail: alert.detail,
      deep_link: alert.deepLink,
      metric_value: alert.metricValue,
    });
    if (!error) return 'claimed';
    if (error.code === '23505') return 'duplicate';
    console.error('Inventory alert claim failed', error);
    return 'error';
  }

  async function evaluateAlerts(today = todayIso()): Promise<InventoryAlert[]> {
    const [lots, plastic] = await Promise.all([
      evaluateLotAlerts(today),
      evaluatePlasticAlerts(today),
    ]);
    return sortAlerts([...lots, ...plastic]);
  }

  async function listAlertLogInternal(days = 14): Promise<InventoryAlertLogEntry[]> {
    const window = Math.min(Math.max(days, 1), 90);
    const since = addDaysIso(todayIso(), -window);
    const { data, error } = await supabase
      .from('inventory_alert_log')
      .select('*')
      .gte('alert_date', since)
      .order('alert_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load alert history.', 500);
    }

    const subjectIds = {
      lot: new Set<string>(),
      plastic_stock: new Set<string>(),
    };
    const catalogIds = new Set<string>();
    for (const row of (data ?? []) as LogRow[]) {
      subjectIds[row.subject_type].add(row.subject_id);
      if (row.catalog_item_id) catalogIds.add(row.catalog_item_id);
    }

    const lotCodes = new Map<string, string>();
    const plasticCodes = new Map<string, string>();
    const catalogById = new Map<string, { name: string; catalogNumber: string }>();
    if (subjectIds.lot.size) {
      const { data: lots } = await supabase
        .from('inventory_lots')
        .select('id, lot_code, lab_id')
        .in('id', [...subjectIds.lot]);
      for (const lot of lots ?? []) {
        lotCodes.set(String(lot.id), displayLabId(lot.lab_id as string | null, String(lot.lot_code)));
      }
    }
    if (subjectIds.plastic_stock.size) {
      const { data: stocks } = await supabase
        .from('inventory_plastic_stock')
        .select('id, stock_code')
        .in('id', [...subjectIds.plastic_stock]);
      for (const stock of stocks ?? []) {
        plasticCodes.set(String(stock.id), String(stock.stock_code));
      }
    }
    if (catalogIds.size) {
      const { data: catalogs } = await supabase
        .from('inventory_catalog_items')
        .select('id, name, catalog_number')
        .in('id', [...catalogIds]);
      for (const catalog of catalogs ?? []) {
        catalogById.set(String(catalog.id), {
          name: String(catalog.name ?? ''),
          catalogNumber: String(catalog.catalog_number ?? '').trim(),
        });
      }
    }

    return ((data ?? []) as LogRow[]).map((row) => {
      const catalog = row.catalog_item_id ? catalogById.get(row.catalog_item_id) : undefined;
      const priority: InventoryAlertPriority | null =
        row.alert_kind === 'reorder' && /order priority is high/i.test(row.detail)
          ? 'high'
          : row.alert_kind === 'reorder'
            ? 'low'
            : null;
      return {
        id: row.id,
        alertDate: row.alert_date,
        subjectType: row.subject_type,
        subjectId: row.subject_id,
        alertKind: row.alert_kind,
        catalogItemId: row.catalog_item_id ?? '',
        catalogItemName: catalog?.name ?? '',
        catalogNumber: catalog?.catalogNumber ?? '',
        categoryName: '',
        locationName: '',
        title: row.title,
        detail: row.detail,
        deepLink: row.deep_link,
        metricValue: asNullableNumber(row.metric_value),
        unit: '',
        subjectCode:
          row.subject_type === 'lot'
            ? (lotCodes.get(row.subject_id) ?? '')
            : (plasticCodes.get(row.subject_id) ?? ''),
        priority,
        createdAt: row.created_at,
      };
    });
  }

  return {
    evaluateAlerts,

    async listActiveAlerts(actor: RequestUser): Promise<InventoryAlert[]> {
      if (!canViewAlerts(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view inventory alerts.', 403);
      }
      return evaluateAlerts();
    },

    async listAlertLog(actor: RequestUser, days = 14): Promise<InventoryAlertLogEntry[]> {
      if (!canViewAlerts(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view inventory alerts.', 403);
      }
      return listAlertLogInternal(days);
    },

    listAlertLogInternal,

    async runDailyAlerts(today = todayIso()): Promise<InventoryAlertRunResult> {
      const evaluated = await evaluateAlerts(today);
      const claimed: InventoryAlert[] = [];
      let skippedDuplicate = 0;

      for (const alert of evaluated) {
        const result = await claimAlert(today, alert);
        if (result === 'claimed') claimed.push(alert);
        else if (result === 'duplicate') skippedDuplicate += 1;
      }

      const managers = await listStaffByRole(supabase, ROLE_CODES.INVENTORY_MANAGER);
      let managersNotified = 0;
      let mailed = 0;

      if (claimed.length > 0 && managers.length > 0) {
        for (const alert of claimed) {
          for (const manager of managers) {
            try {
              await notifyUser(supabase, {
                userId: manager.userId,
                type: `inventory_alert_${alert.alertKind}`,
                title: alert.title,
                message: alert.detail,
                referenceType:
                  alert.subjectType === 'lot' ? 'inventory_lot' : 'inventory_plastic_stock',
                referenceId: alert.subjectId,
              });
              managersNotified += 1;
            } catch (error) {
              console.error('Inventory alert in-app notify failed', manager.id, error);
            }
          }
        }

        const summaryLines = claimed.map(
          (alert) => `• ${alert.title} — ${alert.detail}`,
        );
        const digestHref = portalUrl('/inventory/alerts');
        for (const manager of managers) {
          if (!manager.email.includes('@')) continue;
          try {
            const mail = await sendPortalMail({
              to: [manager.email],
              subject: `Inventory alerts (${claimed.length}) — ${today}`,
              eyebrow: 'Inventory',
              title: 'Stock & expiry alerts',
              greeting: `Hi ${manager.fullName},`,
              paragraphs: [
                `${claimed.length} new inventory alert(s) for ${today}. Each subject is emailed at most once per day.`,
                ...summaryLines.slice(0, 40),
                ...(summaryLines.length > 40
                  ? [`…and ${summaryLines.length - 40} more. Open the portal for the full list.`]
                  : []),
              ],
              cta: { label: 'Open inventory alerts', href: digestHref },
            });
            if (mail.sent) mailed += 1;
          } catch (error) {
            console.error('Inventory alert digest mail failed', manager.id, error);
          }
        }
      }

      return {
        alertDate: today,
        evaluated: evaluated.length,
        newlyClaimed: claimed.length,
        skippedDuplicate,
        managersNotified,
        mailed,
        alerts: claimed,
      };
    },
  };
}
