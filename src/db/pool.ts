import { Connector, IpAddressTypes } from '@google-cloud/cloud-sql-connector';
import { GoogleAuth } from 'google-auth-library';
import { Pool, type QueryResultRow } from 'pg';
import type { Env } from '../config/env';
import {
  connectorConfigured,
  databaseUrl,
  parseServiceAccountJson,
} from './config';
import { applyPgTypes } from './pg-types';

let pool: Pool | null = null;
let poolPromise: Promise<Pool> | null = null;
let connector: Connector | null = null;

function sslFor(url: string): false | { rejectUnauthorized: boolean } {
  if (process.env.PGSSLMODE === 'disable') {
    return false;
  }
  if (/localhost|127\.0\.0\.1/i.test(url)) {
    return false;
  }
  return { rejectUnauthorized: false };
}

function connectionStringForPool(url: string): string {
  try {
    const parsed = new URL(url);
    // node-pg treats sslmode=require as certificate verification. Cloud SQL
    // uses a Google-managed CA, so TLS stays on while verification is set below.
    parsed.searchParams.delete('sslmode');
    parsed.searchParams.delete('uselibpqcompat');
    return parsed.toString();
  } catch {
    return url;
  }
}

async function createConnectorPool(env: Env): Promise<Pool> {
  const credentials = parseServiceAccountJson(env.CLOUD_SQL_SERVICE_ACCOUNT_JSON);
  connector = new Connector({
    auth: new GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/sqlservice.admin'],
    }),
  });
  const clientOpts = await connector.getOptions({
    instanceConnectionName: env.CLOUD_SQL_CONNECTION_NAME.trim(),
    ipType: IpAddressTypes.PUBLIC,
  });
  return new Pool({
    ...clientOpts,
    user: env.CLOUD_SQL_USER.trim(),
    password: env.CLOUD_SQL_PASSWORD,
    database: env.CLOUD_SQL_DATABASE.trim(),
    options: '-c role=hr_app',
    max: 5,
    connectionTimeoutMillis: 8000,
  });
}

function createDirectPool(env: Env): Pool {
  const url = databaseUrl(env);
  if (!url) {
    throw new Error('DATABASE_URL is not configured.');
  }
  return new Pool({
    connectionString: connectionStringForPool(url),
    // Local DATABASE_URL may log in as postgres. Operate as the app role.
    options: '-c role=hr_app',
    max: 5,
    ssl: sslFor(url),
    connectionTimeoutMillis: 8000,
  });
}

export async function getPool(env: Env): Promise<Pool> {
  if (pool) {
    return pool;
  }
  if (!poolPromise) {
    poolPromise = (async () => {
      applyPgTypes();
      const created = connectorConfigured(env) ? await createConnectorPool(env) : createDirectPool(env);
      pool = created;
      return created;
    })().catch((error) => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
}

export async function query<T extends QueryResultRow>(
  env: Env,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await (await getPool(env)).query<T>(sql, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow>(
  env: Env,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(env, sql, params);
  return rows[0] ?? null;
}

export type PostgresProbe = {
  ok: boolean;
  database: string | null;
  user: string | null;
  employees: number | null;
};

export async function probePostgres(env: Env): Promise<PostgresProbe> {
  try {
    const row = await queryOne<{
      database: string;
      user: string;
      employees: number;
    }>(
      env,
      `select current_database() as database,
              current_user as user,
              (select count(*)::int from public.employees) as employees`,
    );
    return {
      ok: Boolean(row?.database),
      database: row?.database ?? null,
      user: row?.user ?? null,
      employees: row?.employees ?? null,
    };
  } catch {
    return { ok: false, database: null, user: null, employees: null };
  }
}

export async function closePool(): Promise<void> {
  const currentPool = pool;
  const currentConnector = connector;
  pool = null;
  poolPromise = null;
  connector = null;
  if (currentPool) {
    await currentPool.end();
  }
  if (currentConnector) {
    currentConnector.close();
  }
}
