import type { Env } from '../config/env';
import { query } from './pool';

export type ForeignKey = {
  constraintName: string;
  table: string;
  columns: string[];
  foreignTable: string;
  foreignColumns: string[];
};

export type ColumnInfo = {
  table: string;
  column: string;
  dataType: string;
  udtName: string;
};

export type SchemaCache = {
  foreignKeys: ForeignKey[];
  columns: ColumnInfo[];
  primaryKeys: Map<string, string[]>;
};

let cache: SchemaCache | null = null;
let cachePromise: Promise<SchemaCache> | null = null;

function asTextArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  if (typeof value === 'string') {
    const inner = value.replace(/^\{|\}$/g, '');
    return inner ? inner.split(',').map((item) => item.replace(/^"|"$/g, '')) : [];
  }
  return [];
}

export async function getSchema(env: Env): Promise<SchemaCache> {
  if (cache) {
    return cache;
  }
  if (!cachePromise) {
    cachePromise = loadSchema(env)
      .then((loaded) => {
        cache = loaded;
        return loaded;
      })
      .catch((error) => {
        cachePromise = null;
        throw error;
      });
  }
  return cachePromise;
}

async function loadSchema(env: Env): Promise<SchemaCache> {
  const foreignKeys = await query<{
    constraint_name: string;
    table_name: string;
    foreign_table: string;
    columns: string[];
    foreign_columns: string[];
  }>(
    env,
    `select
       con.conname as constraint_name,
       src.relname as table_name,
       tgt.relname as foreign_table,
       array_agg(src_att.attname order by u.ord) as columns,
       array_agg(tgt_att.attname order by u.ord) as foreign_columns
     from pg_constraint con
     join pg_class src on src.oid = con.conrelid
     join pg_class tgt on tgt.oid = con.confrelid
     join pg_namespace nsp on nsp.oid = src.relnamespace
     join unnest(con.conkey, con.confkey) with ordinality as u(src_attnum, tgt_attnum, ord) on true
     join pg_attribute src_att on src_att.attrelid = src.oid and src_att.attnum = u.src_attnum
     join pg_attribute tgt_att on tgt_att.attrelid = tgt.oid and tgt_att.attnum = u.tgt_attnum
     where con.contype = 'f'
       and nsp.nspname = 'public'
     group by con.conname, src.relname, tgt.relname`,
  );

  const columns = await query<{
    table_name: string;
    column_name: string;
    data_type: string;
    udt_name: string;
  }>(
    env,
    `select table_name, column_name, data_type, udt_name
     from information_schema.columns
     where table_schema = 'public'`,
  );

  const pkRows = await query<{ table_name: string; column_name: string; ordinal_position: number }>(
    env,
    `select tc.table_name, kcu.column_name, kcu.ordinal_position
     from information_schema.table_constraints tc
     join information_schema.key_column_usage kcu
       on kcu.constraint_name = tc.constraint_name
      and kcu.table_schema = tc.table_schema
     where tc.table_schema = 'public'
       and tc.constraint_type = 'PRIMARY KEY'
     order by tc.table_name, kcu.ordinal_position`,
  );

  const primaryKeys = new Map<string, string[]>();
  for (const row of pkRows) {
    const current = primaryKeys.get(row.table_name) ?? [];
    current.push(row.column_name);
    primaryKeys.set(row.table_name, current);
  }

  return {
    foreignKeys: foreignKeys.map((row) => ({
      constraintName: row.constraint_name,
      table: row.table_name,
      columns: asTextArray(row.columns),
      foreignTable: row.foreign_table,
      foreignColumns: asTextArray(row.foreign_columns),
    })),
    columns: columns.map((row) => ({
      table: row.table_name,
      column: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
    })),
    primaryKeys,
  };
}

export function columnInfo(schema: SchemaCache, table: string, column: string): ColumnInfo | undefined {
  return schema.columns.find((item) => item.table === table && item.column === column);
}

export type ResolvedRelation = {
  cardinality: 'one' | 'many';
  parentColumns: string[];
  childTable: string;
  childColumns: string[];
};

export function resolveRelation(
  schema: SchemaCache,
  parentTable: string,
  embedTable: string,
  hint: string | null,
): ResolvedRelation {
  const matches = schema.foreignKeys.filter((fk) => {
    const parentToChild = fk.table === parentTable && fk.foreignTable === embedTable;
    const childToParent = fk.table === embedTable && fk.foreignTable === parentTable;
    if (!parentToChild && !childToParent) {
      return false;
    }
    if (!hint) {
      return true;
    }
    return (
      fk.constraintName === hint ||
      fk.columns.includes(hint) ||
      fk.foreignColumns.includes(hint)
    );
  });

  if (matches.length === 0) {
    throw new Error(`No relationship between ${parentTable} and ${embedTable}${hint ? ` (${hint})` : ''}`);
  }
  if (matches.length > 1 && !hint) {
    throw new Error(`Ambiguous relationship between ${parentTable} and ${embedTable}`);
  }

  const fk =
    matches.find((item) => item.constraintName === hint) ??
    matches.find((item) => item.columns.includes(hint ?? '')) ??
    matches[0]!;

  if (fk.table === parentTable && fk.foreignTable === embedTable) {
    return {
      cardinality: 'one',
      parentColumns: fk.columns,
      childTable: embedTable,
      childColumns: fk.foreignColumns,
    };
  }

  return {
    cardinality: 'many',
    parentColumns: fk.foreignColumns,
    childTable: embedTable,
    childColumns: fk.columns,
  };
}
