import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../config/env';
import { isHrGcsConfigured } from '../storage/config';
import { createGcsStorageApi } from '../storage/gcs-compat';
import { fromTable } from './query-builder';
import { callRpc } from './rpc';

export function createDataClient(supabase: SupabaseClient, env: Env): SupabaseClient {
  const gcsStorage = isHrGcsConfigured(env) ? createGcsStorageApi(env) : null;
  return new Proxy(supabase, {
    get(target, property, receiver) {
      if (property === 'from') {
        return (table: string) => fromTable(env, table);
      }
      if (property === 'rpc') {
        return (name: string, args?: Record<string, unknown>) => callRpc(env, name, args ?? {});
      }
      if (property === 'storage' && gcsStorage) {
        return gcsStorage;
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as SupabaseClient;
}
