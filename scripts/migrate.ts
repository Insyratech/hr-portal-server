import { loadEnv } from '../src/config/env';
import { isPostgresConfigured } from '../src/db/config';
import { createDataClient } from '../src/db/data-client';
import { closePool } from '../src/db/pool';
import { assertEmployeesTable } from './assert-schema';
import { migrationHelp } from '../src/modules/organization/schema-ready';
import { createClient } from '@supabase/supabase-js';

async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Backend/.env');
  }

  const raw = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const supabase = isPostgresConfigured(env) ? createDataClient(raw, env) : raw;

  try {
    await assertEmployeesTable(supabase);
    console.log('Phase 1 tables are present. You can run npm run seed.');
  } catch {
    console.error(migrationHelp());
    process.exit(1);
  } finally {
    await closePool();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
