import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Env } from '../config/env';
import { isPostgresConfigured } from '../db/config';
import { closePool, getPool } from '../db/pool';

export const postgresPlugin = fp(async (app: FastifyInstance, env: Env) => {
  if (isPostgresConfigured(env) && env.NODE_ENV !== 'test') {
    try {
      await getPool(env);
    } catch (error) {
      app.log.error({ err: error }, 'Cloud SQL pool failed to start');
    }
  }

  app.addHook('onClose', async () => {
    await closePool();
  });
});
