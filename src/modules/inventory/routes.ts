import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS } from '../../shared/constants/permissions';
import { AppError } from '../../shared/errors/app-error';
import { ok } from '../../shared/http/ok';
import { portalPublicBase } from '../../shared/portal-public-url';
import { requirePermission } from '../../plugins/permissions';
import { createInventoryAlertsService } from './alerts-service';
import { createInventoryCentralQrsService } from './central-qrs-service';
import { createInventoryLabRecipesService } from './lab-recipes-service';
import { createInventoryLotDocumentsService } from './lot-documents-service';
import { createInventoryInstrumentsService } from './instruments-service';
import { createInventoryLotsService, MAX_RECEIVE_QUANTITY } from './lots-service';
import { createInventoryPlasticService } from './plastic-service';
import { createInventoryPrepService } from './prep-service';
import { createInventoryPreLotsService } from './pre-lots-service';
import { createInventoryLogsService } from './logs-service';
import { createInventoryReportsService } from './reports-service';
import { createInventoryService } from './service';
import { createInventoryStorageService } from './storage-service';
import { createInventorySopsService } from './sops-service';
import { createInventoryUserAddedService } from './user-added-service';
import { createInventoryItemLotsService } from './item-lots';
import { createInventoryDnaSamplesService } from './dna-samples';
import { createInventoryMasterMixService } from './master-mix-lots';
import {
  createInventoryDistilledWaterService,
  getDistilledWaterPublicCard,
  getDistilledWaterPublicStock,
} from './distilled-water-service';

function metaOf(request: { ip: string; headers: { 'user-agent'?: string } }) {
  return { ipAddress: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

function requireDb(app: FastifyInstance, request: { user?: unknown }) {
  if (!app.db || !request.user) {
    throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Database is not configured.', 503);
  }
}

const alertMode = Type.Union([
  Type.Literal('reorder'),
  Type.Literal('velocity'),
  Type.Literal('both'),
]);

const locationType = Type.String({ minLength: 2, maxLength: 40 });

const status = Type.Union([Type.Literal('active'), Type.Literal('inactive')]);

const locationCreateBody = Type.Object({
  code: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  description: Type.Optional(Type.String()),
  locationType: Type.Optional(locationType),
});

const locationPatchBody = Type.Object({
  code: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.Optional(Type.String({ minLength: 1 })),
  description: Type.Optional(Type.String()),
  locationType: Type.Optional(locationType),
  status: Type.Optional(status),
});

const categoryCreateBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 80 }),
  deductionMode: Type.Union([Type.Literal('measured'), Type.Literal('box')]),
  defaultAlertMode: Type.Optional(alertMode),
  defaultReorderQty: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  defaultVelocityDays: Type.Optional(Type.Integer({ minimum: 1, maximum: 365 })),
  defaultExpiryLeadDays: Type.Optional(Type.Integer({ minimum: 0, maximum: 365 })),
});

const categoryPatchBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  defaultAlertMode: Type.Optional(alertMode),
  defaultReorderQty: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  defaultVelocityDays: Type.Optional(Type.Integer({ minimum: 1, maximum: 365 })),
  defaultExpiryLeadDays: Type.Optional(Type.Integer({ minimum: 0, maximum: 365 })),
});

const catalogCreateBody = Type.Object({
  categoryId: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  brandName: Type.Optional(Type.String({ maxLength: 128 })),
  catalogNumber: Type.Optional(Type.String({ maxLength: 128 })),
  casNumber: Type.Optional(Type.String({ maxLength: 64 })),
  unit: Type.String({ minLength: 1 }),
  defaultQtyChips: Type.Optional(Type.Array(Type.Number(), { maxItems: 15 })),
  alertMode: Type.Optional(alertMode),
  reorderQty: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  velocityDays: Type.Optional(
    Type.Union([Type.Integer({ minimum: 1, maximum: 365 }), Type.Null()]),
  ),
  expiryLeadDays: Type.Optional(
    Type.Union([Type.Integer({ minimum: 0, maximum: 365 }), Type.Null()]),
  ),
  notes: Type.Optional(Type.String()),
});

const catalogPatchBody = Type.Object({
  categoryId: Type.Optional(Type.String({ minLength: 1 })),
  name: Type.Optional(Type.String({ minLength: 1 })),
  brandName: Type.Optional(Type.String({ maxLength: 128 })),
  catalogNumber: Type.Optional(Type.String({ maxLength: 128 })),
  casNumber: Type.Optional(Type.String({ maxLength: 64 })),
  unit: Type.Optional(Type.String({ minLength: 1 })),
  defaultQtyChips: Type.Optional(Type.Array(Type.Number(), { maxItems: 15 })),
  alertMode: Type.Optional(alertMode),
  reorderQty: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  velocityDays: Type.Optional(
    Type.Union([Type.Integer({ minimum: 1, maximum: 365 }), Type.Null()]),
  ),
  expiryLeadDays: Type.Optional(
    Type.Union([Type.Integer({ minimum: 0, maximum: 365 }), Type.Null()]),
  ),
  notes: Type.Optional(Type.String()),
  status: Type.Optional(status),
});

function requireDbOnly(app: FastifyInstance) {
  if (!app.db) {
    throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Database is not configured.', 503);
  }
}

const authorizationBody = Type.Object({
  employeeId: Type.String({ minLength: 1 }),
  canUsage: Type.Boolean(),
  canReceipt: Type.Boolean(),
  canPrep: Type.Boolean(),
  notes: Type.Optional(Type.String()),
});

const lotReceiveBody = Type.Object({
  catalogItemId: Type.String({ minLength: 1 }),
  locationId: Type.String({ minLength: 1 }),
  centralQrId: Type.String({ minLength: 1 }),
  supplierName: Type.Optional(Type.String()),
  supplierType: Type.Optional(Type.Union([Type.Literal('external'), Type.Literal('internal')])),
  purchaseDate: Type.String({ minLength: 1 }),
  qty: Type.Number({ exclusiveMinimum: 0 }),
  quantity: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_RECEIVE_QUANTITY })),
  unit: Type.Optional(Type.String()),
  totalCost: Type.Optional(Type.Number({ minimum: 0 })),
  expiryDate: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  openedOn: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  qtyChips: Type.Optional(Type.Array(Type.Number(), { maxItems: 15 })),
  notes: Type.Optional(Type.String()),
  manufacturerLot: Type.Optional(Type.String({ maxLength: 64 })),
  internalCode: Type.Optional(Type.String({ maxLength: 64 })),
  batchNumber: Type.Optional(Type.String({ maxLength: 64 })),
  manufacturedOn: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  packedOn: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  molecularFormula: Type.Optional(Type.String({ maxLength: 120 })),
  molecularWeight: Type.Optional(Type.String({ maxLength: 40 })),
  purity: Type.Optional(Type.String({ maxLength: 40 })),
  physicalState: Type.Optional(Type.String({ maxLength: 40 })),
  packingBox: Type.Optional(Type.String({ maxLength: 80 })),
  storageCondition: Type.Optional(Type.String({ maxLength: 160 })),
  storageLocation: Type.Optional(Type.String({ maxLength: 160 })),
  storageGuideline: Type.Optional(Type.String({ maxLength: 500 })),
  sdsUrl: Type.Optional(Type.String({ maxLength: 1000 })),
  coaUrl: Type.Optional(Type.String({ maxLength: 1000 })),
  tdsUrl: Type.Optional(Type.String({ maxLength: 1000 })),
  kitComponents: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String({ minLength: 1, maxLength: 160 }),
        mkuId: Type.Optional(Type.String({ maxLength: 64 })),
        refId: Type.Optional(Type.String({ maxLength: 64 })),
        catalogueId: Type.Optional(Type.String({ maxLength: 64 })),
        lotNumber: Type.Optional(Type.String({ maxLength: 64 })),
        batchNumber: Type.Optional(Type.String({ maxLength: 64 })),
      }),
      { maxItems: 40 },
    ),
  ),
});

const lotAdjustBody = Type.Object({
  remainingQty: Type.Number({ minimum: 0 }),
  notes: Type.String({ minLength: 3 }),
  unit: Type.Optional(Type.String({ minLength: 1 })),
});

const publicIssueBody = Type.Object({
  employeeId: Type.String({ minLength: 1 }),
  qty: Type.Number({ exclusiveMinimum: 0 }),
  /** Required when issuing from a central usage area. */
  lotId: Type.Optional(Type.String({ minLength: 1 })),
  notes: Type.Optional(Type.String()),
});

const publicTransferBody = Type.Object({
  employeeId: Type.String({ minLength: 1 }),
  lotId: Type.String({ minLength: 1 }),
  notes: Type.Optional(Type.String()),
});

const lotTransferBody = Type.Object({
  notes: Type.Optional(Type.String()),
  employeeId: Type.Optional(Type.String({ minLength: 1 })),
});

const prepCreateBody = Type.Object({
  catalogItemId: Type.String({ minLength: 1 }),
  locationId: Type.String({ minLength: 1 }),
  targetQty: Type.Number({ exclusiveMinimum: 0 }),
  unit: Type.Optional(Type.String()),
  qtyChips: Type.Optional(Type.Array(Type.Number(), { maxItems: 15 })),
  notes: Type.Optional(Type.String()),
});

const prepInputBody = Type.Object({
  sourceLotId: Type.String({ minLength: 1 }),
  qty: Type.Number({ exclusiveMinimum: 0 }),
  notes: Type.Optional(Type.String()),
});

const prepCompleteBody = Type.Object({
  expiryDate: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  notes: Type.Optional(Type.String()),
});

const stationCreateBody = Type.Object({
  locationId: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 1 }),
  notes: Type.Optional(Type.String()),
  categoryId: Type.Optional(Type.String({ minLength: 1 })),
});

const stationPatchBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1 })),
  notes: Type.Optional(Type.String()),
  status: Type.Optional(Type.Union([Type.Literal('active'), Type.Literal('inactive')])),
});

const plasticReceiveBody = Type.Object({
  catalogItemId: Type.String({ minLength: 1 }),
  locationId: Type.String({ minLength: 1 }),
  centralQrId: Type.String({ minLength: 1 }),
  manufacturer: Type.Optional(Type.String()),
  sizeLabel: Type.String({ minLength: 1 }),
  attributes: Type.Optional(Type.Record(Type.String(), Type.String())),
  boxes: Type.Integer({ minimum: 1 }),
  totalCost: Type.Optional(Type.Number({ minimum: 0 })),
  supplierName: Type.Optional(Type.String()),
  supplierType: Type.Optional(Type.Union([Type.Literal('external'), Type.Literal('internal')])),
  purchaseDate: Type.String({ minLength: 1 }),
  qtyChips: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 15 })),
  notes: Type.Optional(Type.String()),
});

const plasticAdjustBody = Type.Object({
  boxesOnHand: Type.Integer({ minimum: 0 }),
  notes: Type.String({ minLength: 3 }),
});

const publicPlasticIssueBody = Type.Object({
  employeeId: Type.String({ minLength: 1 }),
  plasticStockId: Type.String({ minLength: 1 }),
  boxes: Type.Integer({ minimum: 1 }),
  notes: Type.Optional(Type.String()),
});

const publicPlasticIssueBatchBody = Type.Object({
  employeeId: Type.String({ minLength: 1 }),
  lines: Type.Array(
    Type.Object({
      plasticStockId: Type.String({ minLength: 1 }),
      boxes: Type.Integer({ minimum: 1 }),
      notes: Type.Optional(Type.String()),
    }),
    { minItems: 1, maxItems: 12 },
  ),
});

export async function registerInventoryRoutes(app: FastifyInstance): Promise<void> {
  const svc = () => createInventoryService(app.db!);
  const lots = () => createInventoryLotsService(app.db!);
  const instruments = () => createInventoryInstrumentsService(app.db!);
  const lotDocuments = () => createInventoryLotDocumentsService(app.db!);
  const preLots = () => createInventoryPreLotsService(app.db!);
  const prep = () => createInventoryPrepService(app.db!);
  const plastic = () => createInventoryPlasticService(app.db!);
  const centralQrs = () => createInventoryCentralQrsService(app.db!);
  const lab = () => createInventoryLabRecipesService(app.db!);
  const storage = () => createInventoryStorageService(app.db!);
  const sops = () => createInventorySopsService(app.db!);
  const userAdded = () => createInventoryUserAddedService(app.db!);
  const masterMix = () => createInventoryMasterMixService(app.db!);
  const itemLots = () => createInventoryItemLotsService(app.db!);
  const dnaSamples = () => createInventoryDnaSamplesService(app.db!);
  const distilledWater = () => createInventoryDistilledWaterService(app.db!);
  const alerts = () => createInventoryAlertsService(app.db!);
  const reports = () => createInventoryReportsService(app.db!);
  const logs = () => createInventoryLogsService(app.db!);

  const labManagePerms = [
    requirePermission(
      PERMISSIONS.INVENTORY_LAB_MANAGE,
      PERMISSIONS.INVENTORY_LOTS_MANAGE,
      PERMISSIONS.INVENTORY_PREP_MANAGE,
    ),
  ];

  const sopManagePerms = [
    requirePermission(
      PERMISSIONS.INVENTORY_SOPS_MANAGE,
      PERMISSIONS.INVENTORY_LAB_MANAGE,
      PERMISSIONS.INVENTORY_LOTS_MANAGE,
    ),
  ];

  app.get(
    '/api/v1/inventory/overview',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_OVERVIEW_VIEW)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().getOverview(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/admin-overview',
    { preHandler: [requirePermission(PERMISSIONS.SYSTEM_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().getAdminOverview(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/admin-dashboard',
    { preHandler: [requirePermission(PERMISSIONS.SYSTEM_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const query = request.query as { period?: string; from?: string; to?: string };
      return ok(await reports().getAdminDashboard(request.user!, query));
    },
  );

  app.get(
    '/api/v1/inventory/locations',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOCATIONS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listLocations(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/locations',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOCATIONS_MANAGE)],
      schema: { body: locationCreateBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await svc().createLocation(
          request.user!,
          request.body as {
            code: string;
            name: string;
            description?: string;
            locationType?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/locations/:id',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOCATIONS_MANAGE)],
      schema: { body: locationPatchBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await svc().updateLocation(
          request.user!,
          id,
          request.body as {
            code?: string;
            name?: string;
            description?: string;
            locationType?: string;
            status?: 'active' | 'inactive';
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/categories',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_CATEGORIES_MANAGE,
          PERMISSIONS.INVENTORY_CATALOG_MANAGE,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listCategories(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/categories',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_CATEGORIES_MANAGE)],
      schema: { body: categoryCreateBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await svc().createCategory(
          request.user!,
          request.body as {
            name: string;
            deductionMode: 'measured' | 'box';
            defaultAlertMode?: 'reorder' | 'velocity' | 'both';
            defaultReorderQty?: number | null;
            defaultVelocityDays?: number;
            defaultExpiryLeadDays?: number;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/categories/:id',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_CATEGORIES_MANAGE)],
      schema: { body: categoryPatchBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await svc().updateCategoryDefaults(
          request.user!,
          id,
          request.body as {
            name?: string;
            defaultAlertMode?: 'reorder' | 'velocity' | 'both';
            defaultReorderQty?: number | null;
            defaultVelocityDays?: number;
            defaultExpiryLeadDays?: number;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/catalog',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_CATALOG_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listCatalogItems(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/catalog',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_CATALOG_MANAGE)],
      schema: { body: catalogCreateBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await svc().createCatalogItem(
          request.user!,
          request.body as {
            categoryId: string;
            name: string;
            brandName?: string;
            catalogNumber?: string;
            casNumber?: string;
            unit: string;
            defaultQtyChips?: number[];
            alertMode?: 'reorder' | 'velocity' | 'both';
            reorderQty?: number | null;
            velocityDays?: number | null;
            expiryLeadDays?: number | null;
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/catalog/:id',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_CATALOG_MANAGE)],
      schema: { body: catalogPatchBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await svc().updateCatalogItem(
          request.user!,
          id,
          request.body as {
            categoryId?: string;
            name?: string;
            brandName?: string;
            catalogNumber?: string;
            casNumber?: string;
            unit?: string;
            defaultQtyChips?: number[];
            alertMode?: 'reorder' | 'velocity' | 'both';
            reorderQty?: number | null;
            velocityDays?: number | null;
            expiryLeadDays?: number | null;
            notes?: string;
            status?: 'active' | 'inactive';
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/employee-options',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_AUTHORIZATIONS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listEmployeeOptions(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/authorizations',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_AUTHORIZATIONS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await svc().listAuthorizations(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/authorizations',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_AUTHORIZATIONS_MANAGE)],
      schema: { body: authorizationBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await svc().upsertAuthorization(
          request.user!,
          request.body as {
            employeeId: string;
            canUsage: boolean;
            canReceipt: boolean;
            canPrep: boolean;
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/inventory/authorizations/:id',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_AUTHORIZATIONS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await svc().deleteAuthorization(request.user!, id, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/inventory/lots',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await lots().listLots(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/pre-lots',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await preLots().listPreLots(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/user-added',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await userAdded().list(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/distilled-water',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await distilledWater().list(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/pre-lots/:id/promote',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        body: Type.Object({
          catalogItemId: Type.String({ minLength: 1 }),
          locationId: Type.String({ minLength: 1 }),
          qty: Type.Number({ exclusiveMinimum: 0 }),
          unit: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      const body = request.body as {
        catalogItemId: string;
        locationId: string;
        qty: number;
        unit?: string;
        notes?: string;
      };
      return ok(await preLots().promotePreLot(request.user!, id, body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/inventory/lots',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: { body: lotReceiveBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await lots().receiveLot(
          request.user!,
          request.body as {
            catalogItemId: string;
            locationId: string;
            centralQrId: string;
            supplierName?: string;
            supplierType?: 'external' | 'internal';
            purchaseDate: string;
            qty: number;
            quantity?: number;
            unit?: string;
            totalCost?: number;
            expiryDate?: string | null;
            openedOn?: string | null;
            qtyChips?: number[];
            notes?: string;
            manufacturerLot?: string;
            batchNumber?: string;
            manufacturedOn?: string | null;
            packedOn?: string | null;
            molecularFormula?: string;
            molecularWeight?: string;
            purity?: string;
            physicalState?: string;
            packingBox?: string;
            storageCondition?: string;
            storageLocation?: string;
            storageGuideline?: string;
            sdsUrl?: string;
            coaUrl?: string;
            tdsUrl?: string;
            kitComponents?: Array<{
              name: string;
              mkuId?: string;
              refId?: string;
              catalogueId?: string;
              lotNumber?: string;
              batchNumber?: string;
            }>;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/dna-samples/lookups',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await dnaSamples().lookups(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/dna-samples',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await dnaSamples().list(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/dna-samples',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        body: Type.Object({
          sampleId: Type.String({ minLength: 1, maxLength: 64 }),
          batch: Type.String({ minLength: 1, maxLength: 64 }),
          concentration: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          a260a280: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          a260a230: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          volumeUl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          locationId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await dnaSamples().create(
          request.user!,
          request.body as {
            sampleId: string;
            batch: string;
            concentration?: string | null;
            a260a280?: string | null;
            a260a230?: string | null;
            volumeUl?: string | null;
            locationId?: string | null;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/item-lots',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await itemLots().listItems(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/item-lots/:catalogItemId',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: { params: Type.Object({ catalogItemId: Type.String({ format: 'uuid' }) }) },
    },
    async (request) => {
      requireDb(app, request);
      const { catalogItemId } = request.params as { catalogItemId: string };
      return ok(await itemLots().getItem(request.user!, catalogItemId));
    },
  );

  app.get(
    '/api/v1/inventory/item-lots/:catalogItemId/batch',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        params: Type.Object({ catalogItemId: Type.String({ format: 'uuid' }) }),
        querystring: Type.Object({ lot: Type.String({ minLength: 1, maxLength: 64 }) }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { catalogItemId } = request.params as { catalogItemId: string };
      const { lot } = request.query as { lot: string };
      return ok(await itemLots().getBatch(request.user!, catalogItemId, lot));
    },
  );

  app.get(
    '/api/v1/inventory/master-mix',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await masterMix().listLots(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/master-mix/employee-options',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await masterMix().listEmployeeOptions(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/master-mix/:id',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await masterMix().getLot(request.user!, id));
    },
  );

  app.post(
    '/api/v1/inventory/master-mix/:id/allot',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        body: Type.Object({
          vialId: Type.String({ minLength: 1 }),
          employeeId: Type.String({ minLength: 1 }),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await masterMix().allotVial(
          request.user!,
          id,
          request.body as { vialId: string; employeeId: string },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/lots/:id',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await lots().getLot(request.user!, id));
    },
  );

  app.get(
    '/api/v1/inventory/lots/:id/print',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await lots().getLotPrint(request.user!, id, portalPublicBase()));
    },
  );

  app.get(
    '/api/v1/inventory/lots/:id/expense',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await lots().getLotExpense(request.user!, id));
    },
  );

  app.get(
    '/api/v1/inventory/lots/:id/movements',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await lots().listMovements(request.user!, id));
    },
  );

  app.post(
    '/api/v1/inventory/lots/:id/identity',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        body: Type.Object({
          manufacturerLot: Type.Optional(Type.String({ maxLength: 64 })),
          internalCode: Type.Optional(Type.String({ maxLength: 64 })),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await lots().updateLotIdentity(
          request.user!,
          id,
          request.body as { manufacturerLot?: string; internalCode?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/lots/:id/kit-reactions',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        body: Type.Object({
          reactions: Type.Number({ exclusiveMinimum: 0 }),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await lots().recordKitReactions(
          request.user!,
          id,
          request.body as { reactions: number },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/lots/documents',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      bodyLimit: 15_000_000,
      schema: {
        body: Type.Object({
          lotIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 100 }),
          kind: Type.Union([Type.Literal('sds'), Type.Literal('coa'), Type.Literal('tds')]),
          fileName: Type.String({ minLength: 1 }),
          contentBase64: Type.String({ minLength: 8 }),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await lotDocuments().uploadDocument(
          request.user!,
          request.body as {
            lotIds: string[];
            kind: 'sds' | 'coa' | 'tds';
            fileName: string;
            contentBase64: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/lots/:id/documents/:kind/pdf',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      const { id, kind } = request.params as { id: string; kind: string };
      return ok(await lotDocuments().getDocumentPdf(request.user!, id, kind));
    },
  );

  app.post(
    '/api/v1/inventory/lots/:id/adjust',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_ADJUST)],
      schema: { body: lotAdjustBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await lots().adjustLot(
          request.user!,
          id,
          request.body as { remainingQty: number; notes: string; unit?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/lots/:id/transfer-inside-lab',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: { body: lotTransferBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await lots().transferLotToInsideLab(
          request.user!,
          id,
          request.body as { notes?: string; employeeId?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/storage/:kind',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE, PERMISSIONS.INVENTORY_PLASTIC_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { kind } = request.params as { kind: string };
      if (kind !== 'stock_room' && kind !== 'inside_lab' && kind !== 'stationery') {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Unknown storage area.', 400);
      }
      return ok(await storage().getArea(request.user!, kind));
    },
  );

  app.get(
    '/api/v1/inventory/prep-sessions',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PREP_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      return ok(await prep().listPrepSessions(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/prep-sessions',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PREP_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
      schema: { body: prepCreateBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await prep().createPrepSession(
          request.user!,
          request.body as {
            catalogItemId: string;
            locationId: string;
            targetQty: number;
            unit?: string;
            qtyChips?: number[];
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/prep-sessions/:id',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PREP_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await prep().getPrepSession(request.user!, id));
    },
  );

  app.post(
    '/api/v1/inventory/prep-sessions/:id/inputs',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PREP_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
      schema: { body: prepInputBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await prep().addPrepInput(
          request.user!,
          id,
          request.body as { sourceLotId: string; qty: number; notes?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/prep-sessions/:id/complete',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PREP_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
      schema: { body: prepCompleteBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await prep().completePrepSession(
          request.user!,
          id,
          request.body as { expiryDate?: string | null; notes?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/prep-sessions/:id/cancel',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PREP_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await prep().cancelPrepSession(request.user!, id, metaOf(request)));
    },
  );

  app.get('/api/v1/inventory/lab/activities', { preHandler: labManagePerms }, async (request) => {
    requireDb(app, request);
    return ok(await lab().listActivities(request.user!));
  });

  const usageModeSchema = Type.Union([
    Type.Literal('method'),
    Type.Literal('pcr'),
    Type.Literal('recipe'),
    Type.Literal('gel'),
  ]);

  app.post(
    '/api/v1/inventory/lab/activities',
    {
      preHandler: labManagePerms,
      schema: {
        body: Type.Object({
          name: Type.String({ minLength: 1 }),
          description: Type.Optional(Type.String()),
          sortOrder: Type.Optional(Type.Integer()),
          usageMode: Type.Optional(usageModeSchema),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await lab().createActivity(
          request.user!,
          request.body as {
            name: string;
            description?: string;
            sortOrder?: number;
            usageMode?: 'method' | 'pcr' | 'recipe' | 'gel';
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/lab/activities/:id',
    {
      preHandler: labManagePerms,
      schema: {
        body: Type.Object({
          name: Type.Optional(Type.String({ minLength: 1 })),
          description: Type.Optional(Type.String()),
          sortOrder: Type.Optional(Type.Integer()),
          status: Type.Optional(status),
          usageMode: Type.Optional(usageModeSchema),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await lab().updateActivity(
          request.user!,
          id,
          request.body as {
            name?: string;
            description?: string;
            sortOrder?: number;
            status?: 'active' | 'inactive';
            usageMode?: 'method' | 'pcr' | 'recipe' | 'gel';
          },
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/inventory/lab/activities/:id',
    { preHandler: labManagePerms },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await lab().deleteActivity(request.user!, id, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/inventory/lab/activities/:activityId/gel',
    { preHandler: labManagePerms },
    async (request) => {
      requireDb(app, request);
      const { activityId } = request.params as { activityId: string };
      return ok(await lab().getManagedGelChart(request.user!, activityId));
    },
  );

  app.put(
    '/api/v1/inventory/lab/activities/:activityId/gel/components',
    {
      preHandler: labManagePerms,
      schema: {
        body: Type.Object({
          components: Type.Array(
            Type.Object({
              componentKey: Type.Union([
                Type.Literal('agarose'),
                Type.Literal('buffer'),
                Type.Literal('stain'),
              ]),
              name: Type.Optional(Type.String()),
              catalogItemId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
            }),
            { minItems: 1, maxItems: 3 },
          ),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { activityId } = request.params as { activityId: string };
      return ok(
        await lab().updateGelComponentLinks(
          request.user!,
          activityId,
          request.body as {
            components: Array<{
              componentKey: 'agarose' | 'buffer' | 'stain';
              name?: string;
              catalogItemId?: string | null;
            }>;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get('/api/v1/inventory/lab/recipes', { preHandler: labManagePerms }, async (request) => {
    requireDb(app, request);
    const query = request.query as { activityId?: string };
    return ok(await lab().listRecipes(request.user!, query.activityId));
  });

  app.get('/api/v1/inventory/lab/recipes/:id', { preHandler: labManagePerms }, async (request) => {
    requireDb(app, request);
    const { id } = request.params as { id: string };
    return ok(await lab().getRecipe(request.user!, id));
  });

  const recipeComponentBody = Type.Object({
    id: Type.Optional(Type.String()),
    name: Type.String({ minLength: 1 }),
    quantityValue: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
    quantityUnit: Type.Optional(Type.String()),
    notes: Type.Optional(Type.String()),
    sortOrder: Type.Optional(Type.Integer()),
    catalogItemId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  });

  app.post(
    '/api/v1/inventory/lab/recipes',
    {
      preHandler: labManagePerms,
      schema: {
        body: Type.Object({
          activityId: Type.String({ minLength: 1 }),
          name: Type.String({ minLength: 1 }),
          finalVolumeValue: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          finalVolumeUnit: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String()),
          sortOrder: Type.Optional(Type.Integer()),
          createsOutputLot: Type.Optional(Type.Boolean()),
          outputCatalogItemId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          sopFileId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          components: Type.Optional(Type.Array(recipeComponentBody, { maxItems: 40 })),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await lab().createRecipe(
          request.user!,
          request.body as {
            activityId: string;
            name: string;
            finalVolumeValue?: number | null;
            finalVolumeUnit?: string;
            notes?: string;
            sortOrder?: number;
            createsOutputLot?: boolean;
            outputCatalogItemId?: string | null;
            sopFileId?: string | null;
            components?: Array<{
              name: string;
              quantityValue?: number | null;
              quantityUnit?: string;
              notes?: string;
              sortOrder?: number;
              catalogItemId?: string | null;
            }>;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/lab/recipes/:id',
    {
      preHandler: labManagePerms,
      schema: {
        body: Type.Object({
          name: Type.Optional(Type.String({ minLength: 1 })),
          finalVolumeValue: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          finalVolumeUnit: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String()),
          sortOrder: Type.Optional(Type.Integer()),
          status: Type.Optional(status),
          createsOutputLot: Type.Optional(Type.Boolean()),
          outputCatalogItemId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          sopFileId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          components: Type.Optional(Type.Array(recipeComponentBody, { maxItems: 40 })),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await lab().updateRecipe(
          request.user!,
          id,
          request.body as {
            name?: string;
            finalVolumeValue?: number | null;
            finalVolumeUnit?: string;
            notes?: string;
            sortOrder?: number;
            status?: 'active' | 'inactive';
            createsOutputLot?: boolean;
            outputCatalogItemId?: string | null;
            sopFileId?: string | null;
            components?: Array<{
              id?: string;
              name: string;
              quantityValue?: number | null;
              quantityUnit?: string;
              notes?: string;
              sortOrder?: number;
              catalogItemId?: string | null;
            }>;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/inventory/lab/recipes/:id',
    { preHandler: labManagePerms },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await lab().deleteRecipe(request.user!, id, metaOf(request)));
    },
  );

  app.get('/api/v1/inventory/sops/folders', { preHandler: sopManagePerms }, async (request) => {
    requireDb(app, request);
    const query = request.query as { parentId?: string };
    const parentId = query.parentId === undefined ? undefined : query.parentId || null;
    return ok(await sops().listFolders(request.user!, parentId));
  });

  app.post(
    '/api/v1/inventory/sops/folders',
    {
      preHandler: sopManagePerms,
      schema: {
        body: Type.Object({
          name: Type.String({ minLength: 1 }),
          parentId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          sortOrder: Type.Optional(Type.Integer()),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await sops().createFolder(
          request.user!,
          request.body as { name: string; parentId?: string | null; sortOrder?: number },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/sops/folders/:id',
    {
      preHandler: sopManagePerms,
      schema: {
        body: Type.Object({
          name: Type.Optional(Type.String({ minLength: 1 })),
          sortOrder: Type.Optional(Type.Integer()),
          status: Type.Optional(status),
          parentId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await sops().updateFolder(
          request.user!,
          id,
          request.body as {
            name?: string;
            sortOrder?: number;
            status?: 'active' | 'inactive';
            parentId?: string | null;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/inventory/sops/folders/:id',
    { preHandler: sopManagePerms },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await sops().deleteFolder(request.user!, id, metaOf(request)));
    },
  );

  app.get('/api/v1/inventory/sops/files', { preHandler: sopManagePerms }, async (request) => {
    requireDb(app, request);
    const query = request.query as { folderId?: string };
    if (query.folderId) {
      return ok(await sops().listFiles(request.user!, query.folderId));
    }
    return ok(await sops().listAllFiles(request.user!));
  });

  app.post(
    '/api/v1/inventory/sops/folders/:id/files',
    {
      preHandler: sopManagePerms,
      bodyLimit: 20_000_000,
      schema: {
        body: Type.Object({
          title: Type.Optional(Type.String()),
          fileName: Type.String({ minLength: 1 }),
          contentBase64: Type.String({ minLength: 8 }),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await sops().uploadFile(
          request.user!,
          id,
          request.body as { title?: string; fileName: string; contentBase64: string },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/sops/files/:id',
    {
      preHandler: sopManagePerms,
      schema: {
        body: Type.Object({
          title: Type.Optional(Type.String({ minLength: 1 })),
          folderId: Type.Optional(Type.String({ minLength: 1 })),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await sops().updateFile(
          request.user!,
          id,
          request.body as { title?: string; folderId?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.delete(
    '/api/v1/inventory/sops/files/:id',
    { preHandler: sopManagePerms },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await sops().deleteFile(request.user!, id, metaOf(request)));
    },
  );

  app.get(
    '/api/v1/inventory/sops/files/:id/pdf',
    { preHandler: sopManagePerms },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await sops().getFilePdf(request.user!, id));
    },
  );

  app.get(
    '/api/v1/inventory/central-qrs',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      return ok(await centralQrs().list(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/central-qrs/:id/print',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await centralQrs().getPrint(request.user!, id, portalPublicBase()));
    },
  );

  app.get(
    '/api/v1/inventory/stations',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      return ok(await plastic().listStations(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/stations',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
      schema: { body: stationCreateBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await plastic().createStation(
          request.user!,
          request.body as { locationId: string; name: string; notes?: string; categoryId?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/stations/:id',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await plastic().getStation(request.user!, id));
    },
  );

  app.get(
    '/api/v1/inventory/stations/:id/print',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await plastic().getStationPrint(request.user!, id, portalPublicBase()));
    },
  );

  app.patch(
    '/api/v1/inventory/stations/:id',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
      schema: { body: stationPatchBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await plastic().updateStation(
          request.user!,
          id,
          request.body as { name?: string; notes?: string; status?: 'active' | 'inactive' },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/plastic-stock',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      return ok(await plastic().listPlasticStock(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/plastic-stock',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
      schema: { body: plasticReceiveBody },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await plastic().receivePlasticStock(
          request.user!,
          request.body as {
            catalogItemId: string;
            locationId: string;
            centralQrId: string;
            manufacturer?: string;
            sizeLabel: string;
            attributes?: Record<string, string>;
            boxes: number;
            totalCost?: number;
            supplierName?: string;
            supplierType?: 'external' | 'internal';
            purchaseDate: string;
            qtyChips?: number[];
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/plastic-stock/:id',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await plastic().getPlasticStock(request.user!, id));
    },
  );

  app.get(
    '/api/v1/inventory/plastic-stock/:id/movements',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_MANAGE, PERMISSIONS.INVENTORY_LOTS_MANAGE),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(await plastic().listPlasticMovements(request.user!, id));
    },
  );

  app.post(
    '/api/v1/inventory/plastic-stock/:id/adjust',
    {
      preHandler: [
        requirePermission(PERMISSIONS.INVENTORY_PLASTIC_ADJUST, PERMISSIONS.INVENTORY_LOTS_ADJUST),
      ],
      schema: { body: plasticAdjustBody },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await plastic().adjustPlasticStock(
          request.user!,
          id,
          request.body as { boxesOnHand: number; notes: string },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/alerts',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_ALERTS_VIEW,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
          PERMISSIONS.INVENTORY_LOTS_MANAGE,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      return ok(await alerts().listActiveAlerts(request.user!));
    },
  );

  app.get(
    '/api/v1/inventory/alerts/log',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_ALERTS_VIEW,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
          PERMISSIONS.INVENTORY_LOTS_MANAGE,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as { days?: string };
      const days = query.days ? Number(query.days) : 14;
      return ok(await alerts().listAlertLog(request.user!, Number.isFinite(days) ? days : 14));
    },
  );

  app.get(
    '/api/v1/inventory/reports',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_REPORTS_VIEW,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
          PERMISSIONS.INVENTORY_LOTS_MANAGE,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as { period?: string; from?: string; to?: string };
      return ok(await reports().getReports(request.user!, query));
    },
  );

  app.get(
    '/api/v1/inventory/audit-export',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_REPORTS_VIEW,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
          PERMISSIONS.INVENTORY_LOTS_MANAGE,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as { from?: string; to?: string };
      return ok(await reports().exportAuditCsv(request.user!, query));
    },
  );

  app.get(
    '/api/v1/inventory/logs',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_REPORTS_VIEW,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
          PERMISSIONS.INVENTORY_LOTS_MANAGE,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as { period?: string; from?: string; to?: string };
      return ok(await logs().getLogs(request.user!, query));
    },
  );

  app.get(
    '/api/v1/inventory/logs/export',
    {
      preHandler: [
        requirePermission(
          PERMISSIONS.INVENTORY_REPORTS_VIEW,
          PERMISSIONS.INVENTORY_OVERVIEW_VIEW,
          PERMISSIONS.INVENTORY_LOTS_MANAGE,
        ),
      ],
    },
    async (request) => {
      requireDb(app, request);
      const query = request.query as { period?: string; from?: string; to?: string };
      return ok(await logs().exportExcel(request.user!, query));
    },
  );

  // Public kiosk — no JWT. Prefer central usage areas; legacy station / bottle tokens still resolve.
  app.get('/api/v1/inventory/public/scan/:token', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    const central = await centralQrs().getByToken(token);
    if (central?.kind === 'distilled_water') {
      return ok(await getDistilledWaterPublicCard(app.db!, token));
    }
    const centralCard = await centralQrs().getPublicCard(token);
    if (centralCard) {
      return ok(centralCard);
    }
    try {
      return ok(await lots().getPublicScanCard(token));
    } catch (lotError) {
      if (!(lotError instanceof AppError) || lotError.statusCode !== 404) {
        throw lotError;
      }
      const stationCard = await plastic().getPublicStationCard(token);
      if (!stationCard) {
        throw lotError;
      }
      return ok(stationCard);
    }
  });

  app.post(
    '/api/v1/inventory/public/scan/:token/issue',
    { schema: { body: publicIssueBody } },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await lots().publicIssue(
          token,
          request.body as { employeeId: string; qty: number; lotId?: string; notes?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/public/scan/:token/transfer-inside-lab',
    { schema: { body: publicTransferBody } },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await lots().publicTransferToInsideLab(
          token,
          request.body as { employeeId: string; lotId: string; notes?: string },
          metaOf(request),
        ),
      );
    },
  );

  app.get('/api/v1/inventory/public/scan/:token/kits', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    const query = request.query as { activityId?: string };
    return ok(await lab().listPublicKits(token, query.activityId ?? ''));
  });

  app.get('/api/v1/inventory/public/scan/:token/pcr-stock', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    const query = request.query as { employeeId?: string };
    return ok(await lab().listPublicPcrStock(token, query.employeeId ?? ''));
  });

  app.get('/api/v1/inventory/public/scan/:token/lab-catalog', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    return ok(await lab().listPublicLabCatalog(token));
  });

  app.get('/api/v1/inventory/public/scan/:token/distilled-water-stock', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    return ok(await getDistilledWaterPublicStock(app.db!, token));
  });

  app.get('/api/v1/inventory/public/scan/:token/add-item/options', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    return ok(await userAdded().listOptions(token));
  });

  app.get('/api/v1/inventory/public/scan/:token/add-item/lookup', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    const query = request.query as { catalogNumber?: string; name?: string };
    return ok(
      await userAdded().lookup(token, {
        catalogNumber: query.catalogNumber ?? '',
        name: query.name ?? '',
      }),
    );
  });

  app.post(
    '/api/v1/inventory/public/scan/:token/add-item',
    {
      schema: {
        body: Type.Object({
          employeeId: Type.String({ minLength: 1 }),
          role: Type.String({ minLength: 1 }),
          catalogItemId: Type.Optional(Type.String()),
          catalogNumber: Type.Optional(Type.String()),
          name: Type.Optional(Type.String()),
          casNumber: Type.Optional(Type.String()),
          categoryId: Type.Optional(Type.String()),
          lotNumber: Type.Optional(Type.String({ maxLength: 64 })),
          labId: Type.Optional(Type.String({ maxLength: 64 })),
          remainingQty: Type.Number(),
          unit: Type.Optional(Type.String()),
          locationId: Type.String({ minLength: 1 }),
          sizeLabel: Type.Optional(Type.String()),
          activityName: Type.Optional(Type.String()),
          usageMode: Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await userAdded().create(
          token,
          request.body as {
            employeeId: string;
            role: string;
            catalogItemId?: string;
            catalogNumber?: string;
            name?: string;
            casNumber?: string;
            categoryId?: string;
            lotNumber?: string;
            labId?: string;
            remainingQty: number;
            unit?: string;
            locationId: string;
            sizeLabel?: string;
            activityName?: string;
            usageMode?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/public/scan/:token/distilled-water',
    {
      schema: {
        body: Type.Object({
          employeeId: Type.String({ minLength: 1 }),
          labCode: Type.String({ minLength: 1, maxLength: 64 }),
          amount: Type.Number({ exclusiveMinimum: 0 }),
          unit: Type.String({ minLength: 1 }),
          ph: Type.Number(),
          tds: Type.Number(),
          preparedAt: Type.String({ minLength: 1 }),
        }),
      },
    },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await distilledWater().submit(
          token,
          request.body as {
            employeeId: string;
            labCode: string;
            amount: number;
            unit: string;
            ph: number;
            tds: number;
            preparedAt: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get('/api/v1/inventory/public/scan/:token/storage-guide/catalog', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    return ok(await centralQrs().listStorageGuideCatalog(token));
  });

  app.get('/api/v1/inventory/public/scan/:token/storage-guide/locations', async (request) => {
    requireDbOnly(app);
    const { token } = request.params as { token: string };
    const query = request.query as { catalogItemId?: string };
    return ok(await centralQrs().lookupStorageGuideLocations(token, query.catalogItemId ?? ''));
  });

  app.get('/api/v1/inventory/public/lab/activities/:activityId/recipes', async (request) => {
    requireDbOnly(app);
    const { activityId } = request.params as { activityId: string };
    return ok(await lab().listPublicRecipes(activityId));
  });

  app.get('/api/v1/inventory/public/lab/activities/:activityId/gel', async (request) => {
    requireDbOnly(app);
    const { activityId } = request.params as { activityId: string };
    return ok(await lab().getGelChart(activityId));
  });

  app.get('/api/v1/inventory/public/lab/activities/:activityId/pcr-tests', async (request) => {
    requireDbOnly(app);
    const { activityId } = request.params as { activityId: string };
    return ok(await lab().listPublicPcrTestingTypes(activityId));
  });

  app.get('/api/v1/inventory/public/lab/recipes/:id', async (request) => {
    requireDbOnly(app);
    const { id } = request.params as { id: string };
    return ok(await lab().getPublicRecipe(id));
  });

  app.get('/api/v1/inventory/public/scan/:token/lab-recipes/:recipeId/sop', async (request) => {
    requireDbOnly(app);
    const { token, recipeId } = request.params as { token: string; recipeId: string };
    return ok(await sops().getPublicRecipeSop(token, recipeId));
  });

  app.post(
    '/api/v1/inventory/public/scan/:token/lab-usage',
    {
      schema: {
        body: Type.Object({
          employeeId: Type.String({ minLength: 1 }),
          activityId: Type.String({ minLength: 1 }),
          recipeId: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
          notes: Type.Optional(Type.String()),
          outputQty: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          quantityMultiplier: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          gelPercent: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          gelVolumeMl: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          masterMixVolumePerReaction: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          masterMixUnit: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          pcrTestingTypeId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          masterMixCatalogItemId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          masterMixLotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          nfwUsed: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
          nfwKind: Type.Optional(
            Type.Union([Type.Literal('nfw'), Type.Literal('depc'), Type.Null()]),
          ),
          nfwLotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          nfwVolumePerReaction: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          nfwUnit: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          primerUsed: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
          primerAssay: Type.Optional(
            Type.Union([Type.Literal('singleplex'), Type.Literal('multiplex'), Type.Null()]),
          ),
          primerTargetCount: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
          primers: Type.Optional(
            Type.Union([
              Type.Array(
                Type.Object({
                  lotId: Type.String({ minLength: 1 }),
                  volumePerReaction: Type.Number(),
                  unit: Type.Optional(Type.Union([Type.String(), Type.Null()])),
                  target: Type.Optional(Type.Union([Type.String(), Type.Null()])),
                }),
                { maxItems: 20 },
              ),
              Type.Null(),
            ]),
          ),
          dnaSource: Type.Optional(
            Type.Union([Type.Literal('inventory'), Type.Literal('manual'), Type.Null()]),
          ),
          dnaLotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          dnaSampleName: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          dnaVolumePerReaction: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          dnaUnit: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          usingKit: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
          kitLotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          kitReactions: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          mixtureComponents: Type.Optional(
            Type.Array(
              Type.Object({
                name: Type.String({ minLength: 1 }),
                quantityValue: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
                quantityUnit: Type.Optional(Type.String()),
              }),
              { maxItems: 40 },
            ),
          ),
          components: Type.Optional(
            Type.Array(
              Type.Object({
                name: Type.String({ minLength: 1 }),
                quantityValue: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
                quantityUnit: Type.Optional(Type.String()),
                notes: Type.Optional(Type.String()),
                catalogItemId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
                lotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
              }),
              { maxItems: 40 },
            ),
          ),
        }),
      },
    },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await lab().submitPublicUsage(
          token,
          request.body as {
            employeeId: string;
            activityId: string;
            recipeId?: string | null;
            notes?: string;
            outputQty?: number | null;
            quantityMultiplier?: number | null;
            gelPercent?: number | null;
            gelVolumeMl?: number | null;
            masterMixVolumePerReaction?: number | null;
            masterMixUnit?: string | null;
            pcrTestingTypeId?: string | null;
            masterMixCatalogItemId?: string | null;
            masterMixLotId?: string | null;
            nfwUsed?: boolean | null;
            nfwKind?: 'nfw' | 'depc' | null;
            nfwLotId?: string | null;
            nfwVolumePerReaction?: number | null;
            nfwUnit?: string | null;
            primerUsed?: boolean | null;
            primerAssay?: 'singleplex' | 'multiplex' | null;
            primerTargetCount?: number | null;
            primers?: Array<{
              lotId: string;
              volumePerReaction: number;
              unit?: string | null;
              target?: string | null;
            }> | null;
            dnaSource?: 'inventory' | 'manual' | null;
            dnaLotId?: string | null;
            dnaSampleName?: string | null;
            dnaVolumePerReaction?: number | null;
            dnaUnit?: string | null;
            usingKit?: boolean | null;
            kitLotId?: string | null;
            kitReactions?: number | null;
            mixtureComponents?: Array<{
              name: string;
              quantityValue?: number | null;
              quantityUnit?: string;
            }>;
            components?: Array<{
              name: string;
              quantityValue?: number | null;
              quantityUnit?: string;
              notes?: string;
              catalogItemId?: string | null;
              lotId?: string | null;
            }>;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/public/scan/:token/lab-manual-usage',
    {
      schema: {
        body: Type.Object({
          employeeId: Type.String({ minLength: 1 }),
          protocolName: Type.String({ minLength: 1, maxLength: 120 }),
          notes: Type.Optional(Type.String()),
          components: Type.Array(
            Type.Object({
              catalogItemId: Type.String({ minLength: 1 }),
              quantityValue: Type.Number({ minimum: 0.0001 }),
              quantityUnit: Type.Union([
                Type.Literal('mg'),
                Type.Literal('g'),
                Type.Literal('ul'),
                Type.Literal('ml'),
                Type.Literal('l'),
              ]),
              lotId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
            }),
            { minItems: 1, maxItems: 40 },
          ),
        }),
      },
    },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await lab().submitManualProtocol(
          token,
          request.body as {
            employeeId: string;
            protocolName: string;
            notes?: string;
            components: Array<{
              catalogItemId: string;
              quantityValue: number;
              quantityUnit: 'mg' | 'g' | 'ul' | 'ml' | 'l';
              lotId?: string | null;
            }>;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/public/scan/:token/plastic-issue-batch',
    { schema: { body: publicPlasticIssueBatchBody } },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await plastic().publicIssuePlasticBatch(
          token,
          request.body as {
            employeeId: string;
            lines: { plasticStockId: string; boxes: number; notes?: string }[];
          },
          metaOf(request),
        ),
      );
    },
  );

  app.post(
    '/api/v1/inventory/public/scan/:token/plastic-issue',
    { schema: { body: publicPlasticIssueBody } },
    async (request) => {
      requireDbOnly(app);
      const { token } = request.params as { token: string };
      return ok(
        await plastic().publicIssuePlastic(
          token,
          request.body as {
            employeeId: string;
            plasticStockId: string;
            boxes: number;
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.get(
    '/api/v1/inventory/instruments',
    { preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)] },
    async (request) => {
      requireDb(app, request);
      return ok(await instruments().list(request.user!));
    },
  );

  app.post(
    '/api/v1/inventory/instruments',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        body: Type.Object({
          description: Type.String({ minLength: 1, maxLength: 160 }),
          make: Type.Optional(Type.String({ maxLength: 120 })),
          idNo: Type.String({ minLength: 1, maxLength: 120 }),
          calibrationDue: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String({ maxLength: 240 })),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      return ok(
        await instruments().create(
          request.user!,
          request.body as {
            description: string;
            make?: string;
            idNo: string;
            calibrationDue?: string;
            notes?: string;
          },
          metaOf(request),
        ),
      );
    },
  );

  app.patch(
    '/api/v1/inventory/instruments/:id',
    {
      preHandler: [requirePermission(PERMISSIONS.INVENTORY_LOTS_MANAGE)],
      schema: {
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          description: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
          make: Type.Optional(Type.String({ maxLength: 120 })),
          idNo: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
          calibrationDue: Type.Optional(Type.String()),
          notes: Type.Optional(Type.String({ maxLength: 240 })),
          status: Type.Optional(Type.Union([Type.Literal('active'), Type.Literal('inactive')])),
        }),
      },
    },
    async (request) => {
      requireDb(app, request);
      const { id } = request.params as { id: string };
      return ok(
        await instruments().update(
          request.user!,
          id,
          request.body as {
            description?: string;
            make?: string;
            idNo?: string;
            calibrationDue?: string;
            notes?: string;
            status?: 'active' | 'inactive';
          },
          metaOf(request),
        ),
      );
    },
  );
}
