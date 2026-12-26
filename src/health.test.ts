import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadEnv } from './config/env';
import { signHrAccessToken, verifyHrAccessToken } from './modules/auth/hr-tokens';
import { API_ERROR_CODES } from './shared/constants/error-codes';
import { AppError } from './shared/errors/app-error';
import type { FastifyInstance } from 'fastify';

describe('Phase 8 API', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it('GET /health returns phase 8', async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test' }));
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.phase).toBe(8);
    expect(response.json().data.postgresConfigured).toBe(false);
    expect(response.json().data.postgresOk).toBe(false);
    expect(response.json().data.supabaseConfigured).toBeUndefined();
  });

  it('POST job routes reject missing cron secret', async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test', CRON_SECRET: 'test-cron' }));
    const leave = await app.inject({
      method: 'POST',
      url: '/api/v1/jobs/reminders/daily',
      payload: {},
    });
    expect(leave.statusCode).toBe(401);
    const work = await app.inject({
      method: 'POST',
      url: '/api/v1/jobs/work/daily-reminders',
      payload: {},
    });
    expect(work.statusCode).toBe(401);
    const purge = await app.inject({
      method: 'POST',
      url: '/api/v1/jobs/work/retention-purge',
      payload: {},
    });
    expect(purge.statusCode).toBe(401);
  });

  it('POST /api/v1/auth/login is unavailable until HR auth is configured', async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test' }));
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'person@example.com', password: 'password1' },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
  });

  it('GET /api/v1/me without a token returns 401', async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test' }));
    const response = await app.inject({ method: 'GET', url: '/api/v1/me' });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe(API_ERROR_CODES.UNAUTHORIZED);
  });

  it('POST /api/v1/employees without users.manage returns 401 when unauthenticated', async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test' }));
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      payload: {
        employeeCode: 'X-1',
        fullName: 'Test',
        email: 'test@example.com',
        joiningDate: '2026-01-01',
        employmentType: 'full_time',
        roleId: '00000000-0000-4000-8000-000000000003',
        password: 'password1',
      },
    });
    expect(response.statusCode).toBe(401);
  });

  it('error handler still returns AppError as a failure envelope', async () => {
    app = await buildApp(loadEnv({ NODE_ENV: 'test' }));
    app.get('/boom', async () => {
      throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Invalid payload', 400);
    });

    const response = await app.inject({ method: 'GET', url: '/boom' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      error: {
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: 'Invalid payload',
      },
    });
  });
});

describe('verifyHrAccessToken', () => {
  const secret = 'test-jwt-secret-value-32chars!!';

  it('accepts a valid HR access token', async () => {
    const token = await signHrAccessToken({ sub: 'user-1', email: 'person@example.com' }, secret);
    await expect(verifyHrAccessToken(token, secret)).resolves.toEqual({
      sub: 'user-1',
      email: 'person@example.com',
    });
  });

  it('rejects a token signed with the wrong secret', async () => {
    const token = await signHrAccessToken({ sub: 'user-1', email: 'person@example.com' }, 'other-secret-value-32chars!!');
    await expect(verifyHrAccessToken(token, secret)).rejects.toMatchObject({
      code: API_ERROR_CODES.UNAUTHORIZED,
      statusCode: 401,
    });
  });
});
