import type { Env } from '../../config/env';
import { queryOne } from '../../db/pool';

export async function hashPassword(env: Env, password: string): Promise<string> {
  const row = await queryOne<{ hash: string }>(env, `select crypt($1, gen_salt('bf', 10)) as hash`, [password]);
  if (!row?.hash) {
    throw new Error('Could not hash password.');
  }
  return row.hash;
}

export async function verifyPassword(env: Env, password: string, encryptedPassword: string | null): Promise<boolean> {
  if (!encryptedPassword) {
    return false;
  }
  const row = await queryOne<{ ok: boolean }>(
    env,
    `select (crypt($1, $2) = $2) as ok`,
    [password, encryptedPassword],
  );
  return row?.ok === true;
}
