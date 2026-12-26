import type { Env } from '../config/env';
import { toQueryError, type QueryError } from './errors';
import { quoteIdent } from './identifiers';
import { query } from './pool';

type RpcResult = {
  data: unknown;
  error: QueryError | null;
};

const functionCache = new Map<string, { args: string[]; result: string }>();

async function loadFunction(env: Env, name: string): Promise<{ args: string[]; result: string }> {
  const cached = functionCache.get(name);
  if (cached) {
    return cached;
  }
  const rows = await query<{ args: string; result: string }>(
    env,
    `select pg_get_function_identity_arguments(p.oid) as args,
            pg_get_function_result(p.oid) as result
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = $1
     order by p.oid
     limit 1`,
    [name],
  );
  const row = rows[0];
  if (!row) {
    throw new Error(`Function ${name} was not found.`);
  }
  const args = row.args
    ? row.args.split(',').map((part) => part.trim().split(/\s+/)[0]!).filter(Boolean)
    : [];
  const loaded = { args, result: row.result };
  functionCache.set(name, loaded);
  return loaded;
}

export async function callRpc(
  env: Env,
  name: string,
  args: Record<string, unknown> = {},
): Promise<RpcResult> {
  try {
    const fn = await loadFunction(env, name);
    const params: unknown[] = [];
    const named = fn.args.map((arg) => {
      params.push(args[arg] ?? null);
      return `${quoteIdent(arg)} := $${params.length}`;
    });
    const call = `${quoteIdent(name)}(${named.join(', ')})`;
    if (fn.result === 'void') {
      await query(env, `select ${call}`, params);
      return { data: null, error: null };
    }
    if (fn.result.startsWith('TABLE(')) {
      const rows = await query(env, `select * from ${call}`, params);
      return { data: rows, error: null };
    }
    const rows = await query<{ result: unknown }>(env, `select ${call} as result`, params);
    return { data: rows[0]?.result ?? null, error: null };
  } catch (error) {
    return { data: null, error: toQueryError(error) };
  }
}
