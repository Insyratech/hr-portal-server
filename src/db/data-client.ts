import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../config/env';
import { fromTable } from './query-builder';
import { callRpc } from './rpc';

export function createDataClient(supabase: SupabaseClient, env: Env): SupabaseClient {
  return new Proxy(supabase, {
    get(target, property, receiver) {
      if (property === 'from') {
        return (table: string) => fromTable(env, table);
      }
      if (property === 'rpc') {
        return (name: string, args?: Record<string, unknown>) => callRpc(env, name, args ?? {});
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as SupabaseClient;
}
