import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Env } from '../config/env';
import { isPostgresConfigured } from '../db/config';
import { createHrDataClient, type HrDataClient } from '../db/hr-client';

declare module 'fastify' {
  interface FastifyInstance {
    db: HrDataClient | null;
  }
}

export const dbPlugin = fp(async (app: FastifyInstance, env: Env) => {
  app.decorate('db', isPostgresConfigured(env) ? createHrDataClient(env) : null);
});
