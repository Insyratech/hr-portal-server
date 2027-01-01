import cors from '@fastify/cors';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Env } from './config/env';
import { isPostgresConfigured } from './db/config';
import { probePostgres } from './db/pool';
import { registerJobRoutes } from './jobs/routes';
import { registerAttendanceRoutes } from './modules/attendance/routes';
import { registerAuthRoutes } from './modules/auth/routes';
import { registerCompanyRoutes } from './modules/companies/routes';
import { registerHrInvoiceRoutes } from './modules/hr-invoices/routes';
import { registerDirectoryEditRequestRoutes } from './modules/employees/edit-request-routes';
import { registerEmployeeRoutes } from './modules/employees/routes';
import { registerGrievanceRoutes } from './modules/grievances/routes';
import { registerLeaveRoutes } from './modules/leave/routes';
import { registerNotificationRoutes } from './modules/notifications/routes';
import { registerWebPushRoutes } from './modules/web-push/routes';
import { registerOrganizationRoutes } from './modules/organization/routes';
import { registerPolicyRoutes } from './modules/policies/routes';
import { registerWorkPermissionRoutes } from './modules/work-permissions/routes';
import { registerCompOffWorkRoutes } from './modules/comp-off-work/routes';
import { registerShiftChangeRoutes } from './modules/shift-changes/routes';
import { registerWorkRoutes } from './modules/work/routes';
import { registerFinanceAccountantRoutes } from './modules/finance/accountant-routes';
import { registerFinanceBankingRoutes } from './modules/finance/banking-routes';
import { registerFinanceExpenseRoutes } from './modules/finance/expense-routes';
import { registerFinanceGstRoutes } from './modules/finance/gst-routes';
import { registerFinanceIntegrationsRoutes } from './modules/finance/integrations-routes';
import { registerFinanceProcurementRoutes } from './modules/finance/procurement-routes';
import { registerFinanceReportsRoutes } from './modules/finance/reports-routes';
import { registerFinanceSalesRoutes } from './modules/finance/sales-routes';
import { registerFinanceVendorRegistrationRoutes } from './modules/finance/vendor-registration-routes';
import { registerFinanceRoutes } from './modules/finance/routes';
import { registerFaqRoutes } from './modules/faq/routes';
import { registerInventoryRoutes } from './modules/inventory/routes';
import { registerPayrollRoutes } from './modules/payroll/routes';
import { registerQmsRoutes } from './modules/qms/routes';
import { registerReportRoutes } from './modules/reports/routes';
import { authPlugin } from './plugins/auth';
import { errorHandlerPlugin } from './plugins/error-handler';
import { postgresPlugin } from './plugins/postgres';
import { dbPlugin } from './plugins/db';
import { uploadRateLimitPlugin } from './plugins/upload-rate-limit';
import { inventoryScanRateLimitPlugin } from './plugins/inventory-scan-rate-limit';

const HEALTH_RESPONSE = Type.Object({
  success: Type.Literal(true),
  data: Type.Object({
    status: Type.Literal('ok'),
    service: Type.String(),
    phase: Type.Integer(),
    postgresConfigured: Type.Boolean(),
    postgresOk: Type.Boolean(),
    postgresDatabase: Type.Union([Type.String(), Type.Null()]),
    postgresUser: Type.Union([Type.String(), Type.Null()]),
    postgresEmployees: Type.Union([Type.Integer(), Type.Null()]),
  }),
  meta: Type.Object({}),
});

export async function buildApp(env: Env): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
  }).withTypeProvider<TypeBoxTypeProvider>();

  await app.register(cors, {
    origin: env.CORS_ORIGIN,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-cron-secret'],
    exposedHeaders: [
      'Content-Disposition',
      'X-Qms-Document-Id',
      'X-Qms-File-Number',
      'X-Qms-Document-Title',
    ],
  });
  await app.register(errorHandlerPlugin);
  await app.register(postgresPlugin, env);
  await app.register(dbPlugin, env);
  await app.register(authPlugin, env);
  await app.register(uploadRateLimitPlugin);
  await app.register(inventoryScanRateLimitPlugin);

  app.get(
    '/health',
    {
      schema: {
        response: {
          200: HEALTH_RESPONSE,
        },
      },
    },
    async () => {
      const postgresConfigured = isPostgresConfigured(env);
      const probe = postgresConfigured
        ? await probePostgres(env)
        : { ok: false, database: null, user: null, employees: null };
      return {
        success: true as const,
        data: {
          status: 'ok' as const,
          service: 'hr-portal-api',
          phase: 8,
          postgresConfigured,
          postgresOk: probe.ok,
          postgresDatabase: probe.database,
          postgresUser: probe.user,
          postgresEmployees: probe.employees,
        },
        meta: {},
      };
    },
  );

  app.route({
    method: ['GET', 'HEAD'],
    url: '/',
    handler: async (request, reply) => {
      if (request.method === 'HEAD') {
        return reply.code(200).send();
      }
      return reply.code(200).send({ success: true, data: { status: 'ok' }, meta: {} });
    },
  });

  await registerAuthRoutes(app, env);
  await registerEmployeeRoutes(app, env);
  await registerDirectoryEditRequestRoutes(app);
  await registerCompanyRoutes(app);
  await registerHrInvoiceRoutes(app);
  await registerOrganizationRoutes(app);
  await registerLeaveRoutes(app);
  await registerWorkPermissionRoutes(app);
  await registerCompOffWorkRoutes(app);
  await registerShiftChangeRoutes(app);
  await registerWorkRoutes(app);
  await registerAttendanceRoutes(app);
  await registerGrievanceRoutes(app);
  await registerPolicyRoutes(app, env);
  await registerNotificationRoutes(app);
  await registerWebPushRoutes(app);
  await registerFaqRoutes(app);
  await registerPayrollRoutes(app);
  await registerFinanceRoutes(app);
  await registerFinanceProcurementRoutes(app);
  await registerFinanceSalesRoutes(app);
  await registerFinanceExpenseRoutes(app);
  await registerFinanceAccountantRoutes(app);
  await registerFinanceBankingRoutes(app);
  await registerFinanceGstRoutes(app);
  await registerFinanceIntegrationsRoutes(app);
  await registerFinanceReportsRoutes(app);
  await registerFinanceVendorRegistrationRoutes(app);
  await registerInventoryRoutes(app);
  await registerQmsRoutes(app, env);
  await registerReportRoutes(app);
  await registerJobRoutes(app, env);

  return app;
}
