import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { PERMISSIONS } from '../../shared/constants/permissions';
import { AppError } from '../../shared/errors/app-error';
import { ok } from '../../shared/http/ok';
import { requireAuth, requirePermission } from '../../plugins/permissions';
import { requireSupabase } from '../leave/support';
import { createPayrollPlaygroundService, type PlaygroundPreviewInput } from './playground';
import { createPayrollService, type PayrollAdjustment } from './service';

const compensationAdjustment = Type.Object({
  employeeId: Type.String({ minLength: 1 }),
  workingDays: Type.Optional(Type.Number({ minimum: 0 })),
  basic: Type.Optional(Type.Number()),
  da: Type.Optional(Type.Number()),
  hra: Type.Optional(Type.Number()),
  fuel: Type.Optional(Type.Number()),
  incentives: Type.Optional(Type.Number()),
  shiftAllowance: Type.Optional(Type.Number()),
  other: Type.Optional(Type.Number()),
  professionalTax: Type.Optional(Type.Number()),
  tds: Type.Optional(Type.Number()),
  employeeWelfare: Type.Optional(Type.Number()),
  kpi: Type.Optional(Type.Number()),
  otherDeductions: Type.Optional(Type.Number()),
});

function metaOf(request: { ip: string; headers: { 'user-agent'?: string } }) {
  return { ipAddress: request.ip, userAgent: request.headers['user-agent'] ?? null };
}

export async function registerPayrollRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/v1/payroll/runs',
    { preHandler: [requirePermission(PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE)] },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      return ok(await createPayrollService(requireSupabase(app.supabase)).listRuns(request.user));
    },
  );

  app.get(
    '/api/v1/payroll/pre-erp-months',
    {
      preHandler: [requirePermission(PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE)],
      schema: {
        querystring: Type.Object({
          financialYear: Type.Optional(Type.String({ minLength: 4, maxLength: 16 })),
        }),
      },
    },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      const { financialYear } = request.query as { financialYear?: string };
      return ok(
        await createPayrollService(requireSupabase(app.supabase)).listPreErpMonths(
          request.user,
          financialYear,
        ),
      );
    },
  );

  app.get(
    '/api/v1/payroll/imports',
    { preHandler: [requirePermission(PERMISSIONS.PAYROLL_MANAGE)] },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      return ok(await createPayrollService(requireSupabase(app.supabase)).listConfirmedImports(request.user));
    },
  );

  app.get(
    '/api/v1/payroll/runs/:id',
    { preHandler: [requirePermission(PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE)] },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      const { id } = request.params as { id: string };
      return ok(await createPayrollService(requireSupabase(app.supabase)).getRun(request.user, id));
    },
  );

  app.get(
    '/api/v1/payroll/preview',
    {
      preHandler: [requirePermission(PERMISSIONS.PAYROLL_MANAGE)],
      schema: { querystring: Type.Object({ importId: Type.String({ minLength: 1 }) }) },
    },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      const { importId } = request.query as { importId: string };
      return ok(await createPayrollService(requireSupabase(app.supabase)).preview(request.user, importId));
    },
  );

  app.post(
    '/api/v1/payroll/calculate',
    {
      preHandler: [requirePermission(PERMISSIONS.PAYROLL_MANAGE)],
      schema: {
        body: Type.Object({
          importId: Type.String({ minLength: 1 }),
          slipFormat: Type.Optional(
            Type.Union([Type.Literal('legacy'), Type.Literal('new_regime')]),
          ),
          adjustments: Type.Optional(Type.Array(compensationAdjustment)),
        }),
      },
    },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      const body = request.body as {
        importId: string;
        slipFormat?: 'legacy' | 'new_regime';
        adjustments?: PayrollAdjustment[];
      };
      return ok(await createPayrollService(requireSupabase(app.supabase)).calculate(request.user, body, metaOf(request)));
    },
  );

  app.post(
    '/api/v1/payroll/runs/:id/publish',
    {
      preHandler: [requirePermission(PERMISSIONS.PAYROLL_MANAGE)],
      schema: {
        body: Type.Optional(
          Type.Object({
            slipIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
          }),
        ),
      },
    },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { slipIds?: string[] };
      return ok(
        await createPayrollService(requireSupabase(app.supabase)).publish(
          request.user,
          id,
          metaOf(request),
          body,
        ),
      );
    },
  );

  app.get('/api/v1/payroll/slips/me', { preHandler: [requireAuth()] }, async (request) => {
    if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
    return ok(await createPayrollService(requireSupabase(app.supabase)).listMine(request.user));
  });

  app.get('/api/v1/payroll/slips/:id', { preHandler: [requireAuth()] }, async (request) => {
    if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
    const { id } = request.params as { id: string };
    return ok(await createPayrollService(requireSupabase(app.supabase)).getSlip(request.user, id));
  });

  /** Sandip-only ephemeral new-regime payslip playground — no DB writes. */
  app.get('/api/v1/payroll/playground/seed', { preHandler: [requireAuth()] }, async (request) => {
    if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
    return ok(await createPayrollPlaygroundService(requireSupabase(app.supabase)).seed(request.user));
  });

  app.post(
    '/api/v1/payroll/playground/preview',
    {
      preHandler: [requireAuth()],
      schema: {
        body: Type.Object({
          period: Type.String({ pattern: '^\\d{4}-\\d{2}$' }),
          calendarDays: Type.Optional(Type.Number({ minimum: 1, maximum: 31 })),
          workingDays: Type.Number({ minimum: 0 }),
          lopDays: Type.Number({ minimum: 0 }),
          basic: Type.Number(),
          da: Type.Number(),
          hra: Type.Number(),
          fuel: Type.Number(),
          incentives: Type.Number(),
          other: Type.Number(),
          professionalTax: Type.Number(),
          employeeWelfare: Type.Number(),
          otherDeductions: Type.Number(),
          tdsOverride: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
          otherIncomeAnnual: Type.Optional(Type.Number({ minimum: 0 })),
          relief89: Type.Optional(Type.Number({ minimum: 0 })),
        }),
      },
    },
    async (request) => {
      if (!request.user) throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      return ok(
        await createPayrollPlaygroundService(requireSupabase(app.supabase)).preview(
          request.user,
          request.body as PlaygroundPreviewInput,
        ),
      );
    },
  );
}
