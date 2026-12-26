import type { Env } from '../../config/env';
import { isHrAuthConfigured } from '../../config/env';
import { query, queryOne } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { isValidEmail, normalizeEmail } from '../../shared/email';
import { AppError } from '../../shared/errors/app-error';
import { hitRateLimit, type RateWindow } from '../../shared/rate-limit';
import { hashPassword, verifyPassword } from './password';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
  createRawToken,
  hashToken,
  signHrAccessToken,
} from './hr-tokens';

const LOGIN_EMAIL_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_EMAIL_MAX = 10;
const LOGIN_IP_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_IP_MAX = 30;
const MIN_PASSWORD_LENGTH = 8;

const loginEmailHits = new Map<string, RateWindow>();
const loginIpHits = new Map<string, RateWindow>();

type AuthUserRow = {
  id: string;
  email: string | null;
  encrypted_password: string | null;
};

type EmployeeLoginRow = {
  id: string;
  status: string;
  deleted_at: string | null;
};

export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
  user: {
    authUserId: string;
    employeeId: string;
    email: string;
  };
};

function requireHrAuth(env: Env): void {
  if (!isHrAuthConfigured(env)) {
    throw new AppError(API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Sign-in is not configured.', 503);
  }
}

function assertPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Password must be at least 8 characters.', 400);
  }
}

async function loadActiveEmployee(env: Env, authUserId: string): Promise<EmployeeLoginRow> {
  const employee = await queryOne<EmployeeLoginRow>(
    env,
    `select id, status, deleted_at
     from public.employees
     where user_id = $1
     limit 1`,
    [authUserId],
  );
  if (!employee) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'No employee profile is linked to this account.', 403);
  }
  if (employee.status !== 'active' || employee.deleted_at) {
    throw new AppError(API_ERROR_CODES.FORBIDDEN, 'This employee account is inactive.', 403);
  }
  return employee;
}

async function issueSession(env: Env, user: { id: string; email: string }, employeeId: string): Promise<AuthSession> {
  const accessToken = await signHrAccessToken({ sub: user.id, email: user.email }, env.HR_JWT_SECRET);
  const refreshToken = createRawToken();
  await query(
    env,
    `insert into auth.refresh_tokens (user_id, token_hash, expires_at)
     values ($1, $2, now() + make_interval(secs => $3))`,
    [user.id, hashToken(refreshToken), Math.floor(REFRESH_TOKEN_TTL_MS / 1000)],
  );
  return {
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    tokenType: 'Bearer',
    user: {
      authUserId: user.id,
      employeeId,
      email: user.email,
    },
  };
}

export async function revokeRefreshTokens(env: Env, authUserId: string): Promise<void> {
  await query(
    env,
    `update auth.refresh_tokens
     set revoked_at = now()
     where user_id = $1 and revoked_at is null`,
    [authUserId],
  );
}

export function createSessionService(env: Env) {
  return {
    async login(input: { email: string; password: string; ipAddress?: string | null }): Promise<AuthSession> {
      requireHrAuth(env);
      const email = normalizeEmail(input.email);
      if (!isValidEmail(email) || !input.password) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Email or password is incorrect.', 401);
      }

      hitRateLimit(
        loginIpHits,
        input.ipAddress?.trim() || 'unknown',
        Date.now(),
        LOGIN_IP_WINDOW_MS,
        LOGIN_IP_MAX,
        'Too many sign-in attempts. Wait a few minutes and try again.',
      );
      hitRateLimit(
        loginEmailHits,
        email,
        Date.now(),
        LOGIN_EMAIL_WINDOW_MS,
        LOGIN_EMAIL_MAX,
        'Too many sign-in attempts. Wait a few minutes and try again.',
      );

      const account = await queryOne<AuthUserRow>(
        env,
        `select id, email, encrypted_password
         from auth.users
         where lower(email) = $1
         limit 1`,
        [email],
      );
      const passwordOk = await verifyPassword(env, input.password, account?.encrypted_password ?? null);
      if (!account?.email || !passwordOk) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Email or password is incorrect.', 401);
      }

      const employee = await loadActiveEmployee(env, account.id);
      await query(env, `update auth.users set last_sign_in_at = now() where id = $1`, [account.id]);
      return issueSession(env, { id: account.id, email: account.email }, employee.id);
    },

    async refresh(refreshToken: string): Promise<AuthSession> {
      requireHrAuth(env);
      const token = refreshToken.trim();
      if (!token) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Refresh token is required.', 401);
      }

      const row = await queryOne<{ id: string; user_id: string; email: string | null }>(
        env,
        `select t.id, t.user_id, u.email
         from auth.refresh_tokens t
         join auth.users u on u.id = t.user_id
         where t.token_hash = $1
           and t.revoked_at is null
           and t.expires_at > now()
         limit 1`,
        [hashToken(token)],
      );
      if (!row?.email) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Invalid or expired refresh token.', 401);
      }

      const employee = await loadActiveEmployee(env, row.user_id);
      await query(env, `update auth.refresh_tokens set revoked_at = now() where id = $1`, [row.id]);
      return issueSession(env, { id: row.user_id, email: row.email }, employee.id);
    },

    async logout(refreshToken: string | null): Promise<{ signedOut: true }> {
      requireHrAuth(env);
      const token = refreshToken?.trim() ?? '';
      if (token) {
        await query(
          env,
          `update auth.refresh_tokens
           set revoked_at = now()
           where token_hash = $1 and revoked_at is null`,
          [hashToken(token)],
        );
      }
      return { signedOut: true };
    },

    async changePassword(
      authUserId: string,
      input: { currentPassword: string; newPassword: string },
    ): Promise<AuthSession> {
      requireHrAuth(env);
      assertPassword(input.newPassword);
      const account = await queryOne<AuthUserRow>(
        env,
        `select id, email, encrypted_password from auth.users where id = $1 limit 1`,
        [authUserId],
      );
      const passwordOk = await verifyPassword(env, input.currentPassword, account?.encrypted_password ?? null);
      if (!account?.email || !passwordOk) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'Current password is incorrect.', 401);
      }

      const nextHash = await hashPassword(env, input.newPassword);
      await query(env, `update auth.users set encrypted_password = $2 where id = $1`, [account.id, nextHash]);
      await revokeRefreshTokens(env, account.id);
      const employee = await loadActiveEmployee(env, account.id);
      return issueSession(env, { id: account.id, email: account.email }, employee.id);
    },

    async resetPassword(input: { token: string; newPassword: string }): Promise<{ reset: true }> {
      requireHrAuth(env);
      assertPassword(input.newPassword);
      const token = input.token.trim();
      if (!token) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Reset token is required.', 400);
      }

      const row = await queryOne<{ id: string; user_id: string }>(
        env,
        `select id, user_id
         from auth.password_reset_tokens
         where token_hash = $1
           and used_at is null
           and expires_at > now()
         limit 1`,
        [hashToken(token)],
      );
      if (!row) {
        throw new AppError(API_ERROR_CODES.UNAUTHORIZED, 'This reset link is invalid or has expired.', 401);
      }

      const nextHash = await hashPassword(env, input.newPassword);
      await query(env, `update auth.users set encrypted_password = $2 where id = $1`, [row.user_id, nextHash]);
      await query(env, `update auth.password_reset_tokens set used_at = now() where id = $1`, [row.id]);
      await revokeRefreshTokens(env, row.user_id);
      return { reset: true };
    },
  };
}

/** @internal test helper */
export function resetLoginRateLimits(): void {
  loginEmailHits.clear();
  loginIpHits.clear();
}
