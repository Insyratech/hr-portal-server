import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import type { Env } from '../../config/env';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { ok } from '../../shared/http/ok';
import { requireAuth } from '../../plugins/permissions';
import { requireSupabase } from '../leave/support';
import { createPasswordResetService } from './password-reset';
import { createSessionService } from './session-service';

export async function registerAuthRoutes(app: FastifyInstance, env: Env): Promise<void> {
  const sessions = createSessionService(env);

  app.get('/api/v1/me', { preHandler: [requireAuth()] }, async (request) => {
    if (!request.user) {
      throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
    }

    return ok({
      employeeId: request.user.employeeId,
      authUserId: request.user.authUserId,
      email: request.user.email,
      fullName: request.user.fullName,
      roles: request.user.roles,
      permissions: request.user.permissions,
    });
  });

  app.post(
    '/api/v1/auth/login',
    {
      schema: {
        body: Type.Object({
          email: Type.String({ minLength: 5, maxLength: 254 }),
          password: Type.String({ minLength: 1, maxLength: 200 }),
        }),
      },
    },
    async (request) => {
      const body = request.body as { email: string; password: string };
      return ok(await sessions.login({ email: body.email, password: body.password, ipAddress: request.ip }));
    },
  );

  app.post(
    '/api/v1/auth/refresh',
    {
      schema: {
        body: Type.Object({
          refreshToken: Type.String({ minLength: 1, maxLength: 500 }),
        }),
      },
    },
    async (request) => {
      const body = request.body as { refreshToken: string };
      return ok(await sessions.refresh(body.refreshToken));
    },
  );

  app.post(
    '/api/v1/auth/logout',
    {
      schema: {
        body: Type.Optional(
          Type.Object({
            refreshToken: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
          }),
        ),
      },
    },
    async (request) => {
      const body = (request.body ?? {}) as { refreshToken?: string };
      return ok(await sessions.logout(body.refreshToken ?? null));
    },
  );

  app.post(
    '/api/v1/auth/change-password',
    {
      preHandler: [requireAuth()],
      schema: {
        body: Type.Object({
          currentPassword: Type.String({ minLength: 1, maxLength: 200 }),
          newPassword: Type.String({ minLength: 8, maxLength: 200 }),
        }),
      },
    },
    async (request) => {
      if (!request.user) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Authentication is required.', 401);
      }
      const body = request.body as { currentPassword: string; newPassword: string };
      return ok(
        await sessions.changePassword(request.user.authUserId, {
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
        }),
      );
    },
  );

  app.post(
    '/api/v1/auth/reset-password',
    {
      schema: {
        body: Type.Object({
          token: Type.String({ minLength: 1, maxLength: 500 }),
          newPassword: Type.String({ minLength: 8, maxLength: 200 }),
        }),
      },
    },
    async (request) => {
      const body = request.body as { token: string; newPassword: string };
      return ok(await sessions.resetPassword({ token: body.token, newPassword: body.newPassword }));
    },
  );

  app.post(
    '/api/v1/auth/forgot-password',
    {
      schema: {
        body: Type.Object({
          email: Type.String({ minLength: 5, maxLength: 254 }),
        }),
      },
    },
    async (request) => {
      const body = request.body as { email: string };
      const result = await createPasswordResetService(requireSupabase(app.supabase), env).requestReset({
        email: body.email,
        ipAddress: request.ip,
      });
      return ok(result);
    },
  );
}
