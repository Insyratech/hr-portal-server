import type { Env } from '../config/env';

function envValue(value: string): string {
  return value.trim();
}

export function databaseUrl(env: Env): string | null {
  const value = envValue(env.DATABASE_URL);
  return value ? value : null;
}

export function connectorConfigured(env: Env): boolean {
  return Boolean(
    envValue(env.CLOUD_SQL_CONNECTION_NAME) &&
      envValue(env.CLOUD_SQL_USER) &&
      envValue(env.CLOUD_SQL_PASSWORD) &&
      envValue(env.CLOUD_SQL_DATABASE) &&
      envValue(env.CLOUD_SQL_SERVICE_ACCOUNT_JSON),
  );
}

export function isPostgresConfigured(env: Env): boolean {
  return connectorConfigured(env) || databaseUrl(env) !== null;
}

export function parseServiceAccountJson(raw: string): {
  client_email: string;
  private_key: string;
} {
  const value = JSON.parse(raw) as Record<string, unknown>;
  const clientEmail = typeof value.client_email === 'string' ? value.client_email.trim() : '';
  const privateKeyRaw = typeof value.private_key === 'string' ? value.private_key : '';
  const privateKey = privateKeyRaw.includes('\\n') ? privateKeyRaw.replace(/\\n/g, '\n') : privateKeyRaw;
  if (!clientEmail || !privateKey) {
    throw new Error('CLOUD_SQL_SERVICE_ACCOUNT_JSON is invalid.');
  }
  return { client_email: clientEmail, private_key: privateKey };
}
