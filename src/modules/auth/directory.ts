import type { Env } from '../../config/env';
import { query, queryOne } from '../../db/pool';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import { hashPassword } from './password';
import { revokeRefreshTokens } from './session-service';

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

export async function findCloudAuthUserByEmail(env: Env, email: string): Promise<string | null> {
  const row = await queryOne<{ id: string }>(
    env,
    `select id from auth.users where lower(email) = $1 limit 1`,
    [email.trim().toLowerCase()],
  );
  return row?.id ?? null;
}

export async function createCloudAuthUser(env: Env, email: string, password: string): Promise<string> {
  const encryptedPassword = await hashPassword(env, password);
  try {
    const row = await queryOne<{ id: string }>(
      env,
      `insert into auth.users (id, email, encrypted_password, email_confirmed_at)
       values (gen_random_uuid(), $1, $2, now())
       returning id`,
      [email.trim().toLowerCase(), encryptedPassword],
    );
    if (!row?.id) {
      throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to create login.', 500);
    }
    return row.id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError(API_ERROR_CODES.CONFLICT, 'An account with this email already exists.', 409);
    }
    throw error;
  }
}

export async function updateCloudAuthEmail(env: Env, userId: string, email: string): Promise<void> {
  try {
    const row = await queryOne<{ id: string }>(
      env,
      `update auth.users
       set email = $2, email_confirmed_at = now()
       where id = $1
       returning id`,
      [userId, email.trim().toLowerCase()],
    );
    if (!row?.id) {
      throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Login account not found.', 404);
    }
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isUniqueViolation(error)) {
      throw new AppError(API_ERROR_CODES.CONFLICT, 'An account with this email already exists.', 409);
    }
    throw error;
  }
}

export async function deleteCloudAuthUser(env: Env, userId: string): Promise<void> {
  await revokeRefreshTokens(env, userId);
  await query(env, `delete from auth.password_reset_tokens where user_id = $1`, [userId]);
  await query(env, `delete from auth.users where id = $1`, [userId]);
}
