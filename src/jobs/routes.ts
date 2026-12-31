import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Env } from '../config/env';
import { API_ERROR_CODES } from '../shared/constants/error-codes';
import { AppError } from '../shared/errors/app-error';
import { ok } from '../shared/http/ok';
import { requireDb } from '../modules/leave/support';
import {
  previousIsoDate,
  runCloseMissingDays,
  runMondayPriorityReminders,
  runWeeklyPptCsoDigest,
  runWeeklyPptReminders,
  workTodayIso,
} from '../modules/work/work-jobs';
import { runWorkRetentionPurge } from '../modules/work/retention-purge';
import { runWorkReminderJobs } from './scheduler';
import { runAnnualLeaveAllocation, runDailyReminders, runLeaveCalendarJobs } from './leave-jobs';
import { runLeaveApprovalReminders } from './leave-approval-reminders';
import { createInventoryAlertsService } from '../modules/inventory/alerts-service';

function requireCronSecret(env: Env) {
  return async (request: FastifyRequest): Promise<void> => {
    if (!env.CRON_SECRET) {
      throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Cron secret is not configured.', 503);
    }
    const header = request.headers['x-cron-secret'];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided || provided !== env.CRON_SECRET) {
      throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Invalid cron secret.', 401);
    }
  };
}

export async function registerJobRoutes(app: FastifyInstance, env: Env): Promise<void> {
  const cronAuth = requireCronSecret(env);

  app.post('/api/v1/jobs/reminders/daily', { preHandler: [cronAuth] }, async () => {
    const supabase = requireDb(app.db);
    const today = workTodayIso();
    const leave = await runDailyReminders(supabase);
    const monday = await runMondayPriorityReminders(supabase);
    const missing = await runCloseMissingDays(supabase, previousIsoDate(today));
    return ok({ ...leave, mondayPriorities: monday, closedMissing: missing });
  });

  app.post('/api/v1/jobs/work/monday-priorities', { preHandler: [cronAuth] }, async () => {
    const supabase = requireDb(app.db);
    return ok(await runMondayPriorityReminders(supabase));
  });

  app.post('/api/v1/jobs/work/daily-reminders', { preHandler: [cronAuth] }, async () => {
    const supabase = requireDb(app.db);
    const { dailyUpdates, mondayPriorities, weeklyPpt, weeklyPptDigest } = await runWorkReminderJobs(supabase);
    return ok({ ...dailyUpdates, mondayPriorities, weeklyPpt, weeklyPptDigest });
  });

  app.post('/api/v1/jobs/work/weekly-ppt-reminders', { preHandler: [cronAuth] }, async () => {
    const supabase = requireDb(app.db);
    const weeklyPpt = await runWeeklyPptReminders(supabase);
    const weeklyPptDigest = await runWeeklyPptCsoDigest(supabase);
    return ok({ weeklyPpt, weeklyPptDigest });
  });

  app.post('/api/v1/jobs/work/close-days', { preHandler: [cronAuth] }, async (request) => {
    const supabase = requireDb(app.db);
    const body = (request.body ?? {}) as { date?: string };
    const today = workTodayIso();
    const date = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : previousIsoDate(today);
    return ok(await runCloseMissingDays(supabase, date));
  });

  app.post('/api/v1/jobs/work/retention-purge', { preHandler: [cronAuth] }, async () => {
    const supabase = requireDb(app.db);
    return ok(await runWorkRetentionPurge(supabase));
  });

  app.post('/api/v1/jobs/leave/approval-reminders', { preHandler: [cronAuth] }, async () => {
    const supabase = requireDb(app.db);
    return ok(await runLeaveApprovalReminders(supabase));
  });

  app.post('/api/v1/jobs/leave/annual-allocation', { preHandler: [cronAuth] }, async (request) => {
    const supabase = requireDb(app.db);
    const body = (request.body ?? {}) as { period?: string };
    const period = body.period && /^\d{4}$/.test(body.period) ? body.period : undefined;
    return ok(await runAnnualLeaveAllocation(supabase, period));
  });

  app.post('/api/v1/jobs/leave/calendar', { preHandler: [cronAuth] }, async (request) => {
    const supabase = requireDb(app.db);
    const body = (request.body ?? {}) as { date?: string };
    const date = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined;
    return ok(await runLeaveCalendarJobs(supabase, date));
  });

  app.post('/api/v1/jobs/leave/carry-forward', { preHandler: [cronAuth] }, async (request) => {
    const supabase = requireDb(app.db);
    const body = (request.body ?? {}) as { period?: string };
    const period = body.period && /^\d{4}$/.test(body.period) ? body.period : undefined;
    return ok(await runAnnualLeaveAllocation(supabase, period));
  });

  app.post('/api/v1/jobs/inventory/alerts/daily', { preHandler: [cronAuth] }, async (request) => {
    const supabase = requireDb(app.db);
    const body = (request.body ?? {}) as { date?: string };
    const date = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined;
    return ok(await createInventoryAlertsService(supabase).runDailyAlerts(date));
  });
}
