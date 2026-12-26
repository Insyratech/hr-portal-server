import { loadEnv } from '../src/config/env';
import { isPostgresConfigured } from '../src/db/config';
import { createHrDataClient } from '../src/db/hr-client';
import { closePool } from '../src/db/pool';
import { assertEmployeesTable } from './assert-schema';
import { migrationHelp } from '../src/modules/organization/schema-ready';

async function main(): Promise<void> {
  const env = loadEnv();
  if (!isPostgresConfigured(env)) {
    throw new Error('Set DATABASE_URL or Cloud SQL connector settings in Backend/.env');
  }

  const db = createHrDataClient(env);

  try {
    await assertEmployeesTable(db);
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
