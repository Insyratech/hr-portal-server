import type { Env } from '../config/env';
import { toQueryError, type QueryError } from './errors';
import { quoteIdent } from './identifiers';
import { getPool } from './pool';
import { columnInfo, getSchema, resolveRelation, type SchemaCache } from './schema';
import { parseSelect, type EmbedAst, type SelectAst } from './select-parser';

type Filter =
  | { kind: 'cmp'; column: string; op: string; value: unknown }
  | { kind: 'in'; column: string; value: unknown[] }
  | { kind: 'is'; column: string; value: null | boolean }
  | { kind: 'not'; column: string; op: string; value: unknown }
  | { kind: 'or'; clauses: Filter[] };

type Order = { column: string; ascending: boolean; nullsFirst?: boolean };

type Result<T> = {
  data: T;
  error: QueryError | null;
  count: number | null;
};

function asRows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value as Record<string, unknown>[];
  }
  if (value && typeof value === 'object') {
    return [value as Record<string, unknown>];
  }
  return [];
}

function splitOrClauses(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (const char of input) {
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    }
    if (char === ',' && depth === 0) {
      if (current.trim()) {
        parts.push(current.trim());
      }
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

function parseOrFilter(input: string): Filter[] {
  return splitOrClauses(input).map((clause) => {
    const firstDot = clause.indexOf('.');
    const secondDot = clause.indexOf('.', firstDot + 1);
    if (firstDot < 0 || secondDot < 0) {
      throw new Error(`Invalid or() clause: ${clause}`);
    }
    const column = clause.slice(0, firstDot);
    const op = clause.slice(firstDot + 1, secondDot);
    const raw = clause.slice(secondDot + 1);
    if (op === 'in') {
      const inner = raw.startsWith('(') && raw.endsWith(')') ? raw.slice(1, -1) : raw;
      return { kind: 'in', column, value: inner ? inner.split(',') : [] };
    }
    if (op === 'is') {
      return { kind: 'is', column, value: raw === 'null' ? null : raw === 'true' };
    }
    return { kind: 'cmp', column, op, value: raw };
  });
}

function encodeValue(schema: SchemaCache, table: string, column: string, value: unknown): unknown {
  if (value === undefined) {
    return null;
  }
  const info = columnInfo(schema, table, column);
  if (value !== null && typeof value === 'object' && info && (info.dataType === 'json' || info.dataType === 'jsonb' || info.udtName === 'json' || info.udtName === 'jsonb')) {
    return JSON.stringify(value);
  }
  return value;
}

export class SqlQueryBuilder<T = any[]> implements PromiseLike<Result<T>> {
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectAst: SelectAst = parseSelect('*');
  private hasSelect = false;
  private filters: Filter[] = [];
  private orders: Order[] = [];
  private limitCount: number | null = null;
  private wantSingle = false;
  private wantMaybeSingle = false;
  private countMode: 'exact' | null = null;
  private head = false;
  private payload: Record<string, unknown>[] = [];
  private onConflict: string[] = [];

  constructor(
    private readonly env: Env,
    private readonly table: string,
  ) {}

  select(columns = '*', options?: { count?: 'exact'; head?: boolean }): this {
    this.selectAst = parseSelect(columns);
    this.hasSelect = true;
    this.countMode = options?.count ?? this.countMode;
    this.head = Boolean(options?.head);
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]): this {
    this.action = 'insert';
    this.payload = asRows(values);
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.action = 'update';
    this.payload = [values];
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string },
  ): this {
    this.action = 'upsert';
    this.payload = asRows(values);
    this.onConflict = (options?.onConflict ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    return this;
  }

  delete(): this {
    this.action = 'delete';
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push({ kind: 'cmp', column, op: 'eq', value });
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push({ kind: 'cmp', column, op: 'neq', value });
    return this;
  }

  gt(column: string, value: unknown): this {
    this.filters.push({ kind: 'cmp', column, op: 'gt', value });
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filters.push({ kind: 'cmp', column, op: 'gte', value });
    return this;
  }

  lt(column: string, value: unknown): this {
    this.filters.push({ kind: 'cmp', column, op: 'lt', value });
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filters.push({ kind: 'cmp', column, op: 'lte', value });
    return this;
  }

  like(column: string, value: string): this {
    this.filters.push({ kind: 'cmp', column, op: 'like', value });
    return this;
  }

  ilike(column: string, value: string): this {
    this.filters.push({ kind: 'cmp', column, op: 'ilike', value });
    return this;
  }

  is(column: string, value: null | boolean): this {
    this.filters.push({ kind: 'is', column, value });
    return this;
  }

  in(column: string, value: unknown[]): this {
    this.filters.push({ kind: 'in', column, value });
    return this;
  }

  not(column: string, op: string, value: unknown): this {
    this.filters.push({ kind: 'not', column, op, value });
    return this;
  }

  or(filters: string): this {
    this.filters.push({ kind: 'or', clauses: parseOrFilter(filters) });
    return this;
  }

  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this {
    this.orders.push({
      column,
      ascending: options?.ascending !== false,
      nullsFirst: options?.nullsFirst,
    });
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  single(): SqlQueryBuilder<any> {
    this.wantSingle = true;
    return this as unknown as SqlQueryBuilder<any>;
  }

  maybeSingle(): SqlQueryBuilder<any> {
    this.wantMaybeSingle = true;
    return this as unknown as SqlQueryBuilder<any>;
  }

  then<TResult1 = Result<T>, TResult2 = never>(
    onfulfilled?: ((value: Result<T>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<Result<T>> {
    try {
      const schema = await getSchema(this.env);
      if (this.action === 'select') {
        return await this.runSelect(schema);
      }
      return await this.runMutation(schema);
    } catch (error) {
      return { data: null as T, error: toQueryError(error), count: null };
    }
  }

  private async runSelect(schema: SchemaCache): Promise<Result<T>> {
    const params: unknown[] = [];
    const where = this.buildWhere(schema, this.table, params);
    const countSql = `select count(*)::int as count from ${quoteIdent(this.table)}${where}`;
    let count: number | null = null;
    if (this.countMode === 'exact') {
      const countResult = await (await getPool(this.env)).query<{ count: number }>(countSql, params);
      count = countResult.rows[0]?.count ?? 0;
      if (this.head) {
        return { data: null as T, error: null, count };
      }
    }

    const columns = this.parentColumns(schema);
    const sql = [
      `select ${columns} from ${quoteIdent(this.table)}`,
      where,
      this.buildOrder(),
      this.limitCount !== null ? ` limit ${Number(this.limitCount)}` : '',
    ].join('');
    const result = await (await getPool(this.env)).query<Record<string, unknown>>(sql, params);
    const rows = this.projectRows(
      await this.attachEmbeds(schema, this.table, result.rows, this.selectAst),
      this.selectAst,
    );
    return this.finishRows(rows, count);
  }

  private async runMutation(schema: SchemaCache): Promise<Result<T>> {
    const params: unknown[] = [];
    let sql = '';
    if (this.action === 'insert' || this.action === 'upsert') {
      sql = this.buildInsert(schema, params);
    } else if (this.action === 'update') {
      sql = this.buildUpdate(schema, params);
    } else {
      sql = `delete from ${quoteIdent(this.table)}${this.buildWhere(schema, this.table, params)}`;
    }

    const returning = this.hasSelect || this.wantSingle || this.wantMaybeSingle;
    if (returning) {
      sql += ` returning ${this.parentColumns(schema)}`;
    }
    const result = await (await getPool(this.env)).query<Record<string, unknown>>(sql, params);
    if (!returning) {
      return { data: null as T, error: null, count: null };
    }
    const rows = this.projectRows(
      await this.attachEmbeds(schema, this.table, result.rows, this.selectAst),
      this.selectAst,
    );
    return this.finishRows(rows, null);
  }

  private finishRows(rows: Record<string, unknown>[], count: number | null): Result<T> {
    if (this.wantSingle) {
      if (rows.length !== 1) {
        return {
          data: null as T,
          error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' },
          count,
        };
      }
      return { data: rows[0] as T, error: null, count };
    }
    if (this.wantMaybeSingle) {
      if (rows.length > 1) {
        return {
          data: null as T,
          error: { message: 'JSON object requested, multiple rows returned', code: 'PGRST116' },
          count,
        };
      }
      return { data: (rows[0] ?? null) as T, error: null, count };
    }
    return { data: rows as T, error: null, count };
  }

  private parentColumns(schema: SchemaCache): string {
    const needed = new Set<string>();
    if (this.selectAst.star || !this.hasSelect) {
      return '*';
    }
    for (const column of this.selectAst.columns) {
      needed.add(column);
    }
    for (const embed of this.selectAst.embeds) {
      const relation = resolveRelation(schema, this.table, embed.table, embed.hint);
      for (const column of relation.parentColumns) {
        needed.add(column);
      }
    }
    for (const filter of this.filters) {
      this.collectFilterColumns(filter, needed);
    }
    if (needed.size === 0) {
      return '*';
    }
    return [...needed].map((column) => quoteIdent(column)).join(', ');
  }

  private collectFilterColumns(filter: Filter, needed: Set<string>): void {
    if (filter.kind === 'or') {
      for (const clause of filter.clauses) {
        this.collectFilterColumns(clause, needed);
      }
      return;
    }
    if (!filter.column.includes('.')) {
      needed.add(filter.column);
    }
  }

  private buildInsert(schema: SchemaCache, params: unknown[]): string {
    if (this.payload.length === 0) {
      throw new Error('Insert payload is empty.');
    }
    const columns = [...new Set(this.payload.flatMap((row) => Object.keys(row)))];
    const valuesSql = this.payload
      .map((row) => {
        const placeholders = columns.map((column) => {
          params.push(encodeValue(schema, this.table, column, row[column] ?? null));
          return `$${params.length}`;
        });
        return `(${placeholders.join(', ')})`;
      })
      .join(', ');
    const insert = `insert into ${quoteIdent(this.table)} (${columns.map(quoteIdent).join(', ')}) values ${valuesSql}`;
    if (this.action !== 'upsert') {
      return insert;
    }
    const conflict = this.onConflict.length > 0 ? this.onConflict : (schema.primaryKeys.get(this.table) ?? []);
    if (conflict.length === 0) {
      throw new Error(`No conflict target for upsert into ${this.table}`);
    }
    const updates = columns
      .filter((column) => !conflict.includes(column))
      .map((column) => `${quoteIdent(column)} = excluded.${quoteIdent(column)}`);
    const conflictSql = conflict.map(quoteIdent).join(', ');
    if (updates.length === 0) {
      return `${insert} on conflict (${conflictSql}) do nothing`;
    }
    return `${insert} on conflict (${conflictSql}) do update set ${updates.join(', ')}`;
  }

  private buildUpdate(schema: SchemaCache, params: unknown[]): string {
    const row = this.payload[0] ?? {};
    const assignments = Object.keys(row).map((column) => {
      params.push(encodeValue(schema, this.table, column, row[column]));
      return `${quoteIdent(column)} = $${params.length}`;
    });
    if (assignments.length === 0) {
      throw new Error('Update payload is empty.');
    }
    return `update ${quoteIdent(this.table)} set ${assignments.join(', ')}${this.buildWhere(schema, this.table, params)}`;
  }

  private buildOrder(): string {
    if (this.orders.length === 0) {
      return '';
    }
    const parts = this.orders.map((item) => {
      const direction = item.ascending ? 'asc' : 'desc';
      const nulls =
        item.nullsFirst === undefined ? '' : item.nullsFirst ? ' nulls first' : ' nulls last';
      return `${quoteIdent(item.column)} ${direction}${nulls}`;
    });
    return ` order by ${parts.join(', ')}`;
  }

  private buildWhere(schema: SchemaCache, table: string, params: unknown[]): string {
    const parts = this.filters.map((filter) => this.filterSql(schema, table, filter, params));
    for (const embed of this.selectAst.embeds) {
      if (!embed.inner) {
        continue;
      }
      const relation = resolveRelation(schema, table, embed.table, embed.hint);
      const joins = relation.parentColumns
        .map(
          (parentColumn, index) =>
            `${quoteIdent(embed.table)}.${quoteIdent(relation.childColumns[index]!)} = ${quoteIdent(table)}.${quoteIdent(parentColumn)}`,
        )
        .join(' and ');
      parts.push(`exists (select 1 from ${quoteIdent(embed.table)} where ${joins})`);
    }
    if (parts.length === 0) {
      return '';
    }
    return ` where ${parts.join(' and ')}`;
  }

  private filterSql(schema: SchemaCache, table: string, filter: Filter, params: unknown[]): string {
    if (filter.kind === 'or') {
      return `(${filter.clauses.map((clause) => this.filterSql(schema, table, clause, params)).join(' or ')})`;
    }
    if (filter.column.includes('.')) {
      return this.embedFilterSql(schema, table, filter, params);
    }
    const column = `${quoteIdent(table)}.${quoteIdent(filter.column)}`;
    return this.simpleFilterSql(column, filter, params);
  }

  private simpleFilterSql(columnSql: string, filter: Exclude<Filter, { kind: 'or' }>, params: unknown[]): string {
    if (filter.kind === 'in') {
      if (filter.value.length === 0) {
        return 'false';
      }
      params.push(filter.value);
      return `${columnSql} = any($${params.length})`;
    }
    if (filter.kind === 'is') {
      if (filter.value === null) {
        return `${columnSql} is null`;
      }
      return `${columnSql} is ${filter.value ? 'true' : 'false'}`;
    }
    if (filter.kind === 'not') {
      if (filter.op === 'is' && filter.value === null) {
        return `${columnSql} is not null`;
      }
      params.push(filter.value);
      return `${columnSql} is distinct from $${params.length}`;
    }
    const op =
      filter.op === 'eq'
        ? '='
        : filter.op === 'neq'
          ? '<>'
          : filter.op === 'gt'
            ? '>'
            : filter.op === 'gte'
              ? '>='
              : filter.op === 'lt'
                ? '<'
                : filter.op === 'lte'
                  ? '<='
                  : filter.op === 'like'
                    ? 'like'
                    : filter.op === 'ilike'
                      ? 'ilike'
                      : null;
    if (!op) {
      throw new Error(`Unsupported filter operator: ${filter.op}`);
    }
    params.push(filter.value);
    return `${columnSql} ${op} $${params.length}`;
  }

  private embedFilterSql(schema: SchemaCache, table: string, filter: Exclude<Filter, { kind: 'or' }>, params: unknown[]): string {
    const [aliasOrTable, childColumn] = filter.column.split('.');
    if (!aliasOrTable || !childColumn) {
      throw new Error(`Invalid embedded filter: ${filter.column}`);
    }
    const embed =
      this.selectAst.embeds.find((item) => item.alias === aliasOrTable || item.table === aliasOrTable) ??
      ({
        alias: aliasOrTable,
        table: aliasOrTable,
        hint: null,
        inner: true,
        select: parseSelect('*'),
      } satisfies EmbedAst);
    const relation = resolveRelation(schema, table, embed.table, embed.hint);
    const joins = relation.parentColumns
      .map(
        (parentColumn, index) =>
          `${quoteIdent(embed.table)}.${quoteIdent(relation.childColumns[index]!)} = ${quoteIdent(table)}.${quoteIdent(parentColumn)}`,
      )
      .join(' and ');
    const childFilter = this.simpleFilterSql(
      `${quoteIdent(embed.table)}.${quoteIdent(childColumn)}`,
      { ...filter, column: childColumn },
      params,
    );
    return `exists (select 1 from ${quoteIdent(embed.table)} where ${joins} and ${childFilter})`;
  }

  private async attachEmbeds(
    schema: SchemaCache,
    table: string,
    rows: Record<string, unknown>[],
    ast: SelectAst,
  ): Promise<Record<string, unknown>[]> {
    if (rows.length === 0 || ast.embeds.length === 0) {
      return rows;
    }
    let next = rows.map((row) => ({ ...row }));
    for (const embed of ast.embeds) {
      next = await this.attachEmbed(schema, table, next, embed);
    }
    return next;
  }

  private async attachEmbed(
    schema: SchemaCache,
    table: string,
    rows: Record<string, unknown>[],
    embed: EmbedAst,
  ): Promise<Record<string, unknown>[]> {
    const relation = resolveRelation(schema, table, embed.table, embed.hint);
    const keys = [
      ...new Set(
        rows
          .map((row) => relation.parentColumns.map((column) => row[column]))
          .filter((values) => values.every((value) => value !== null && value !== undefined))
          .map((values) => JSON.stringify(values)),
      ),
    ].map((item) => JSON.parse(item) as unknown[]);

    let related: Record<string, unknown>[] = [];
    if (keys.length > 0) {
      const params: unknown[] = [];
      const predicates = relation.childColumns.map((column, index) => {
        params.push(keys.map((key) => key[index]));
        return `${quoteIdent(column)} = any($${params.length})`;
      });
      const childColumns = this.embedSelectColumns(schema, embed, relation);
      const sql = `select ${childColumns} from ${quoteIdent(embed.table)} where ${predicates.join(' and ')}`;
      const result = await (await getPool(this.env)).query<Record<string, unknown>>(sql, params);
      related = await this.attachEmbeds(schema, embed.table, result.rows, embed.select);
      related = related.map((child) => {
        const projected = this.projectRows([child], embed.select)[0] ?? {};
        for (const column of relation.childColumns) {
          projected[column] = child[column];
        }
        return projected;
      });
    }

    const grouped = new Map<string, Record<string, unknown>[]>();
    for (const child of related) {
      const key = JSON.stringify(relation.childColumns.map((column) => child[column]));
      const list = grouped.get(key) ?? [];
      list.push(child);
      grouped.set(key, list);
    }

    const attached = rows.map((row) => {
      const key = JSON.stringify(relation.parentColumns.map((column) => row[column]));
      const matches = grouped.get(key) ?? [];
      return {
        ...row,
        [embed.alias]: relation.cardinality === 'one' ? (matches[0] ?? null) : matches,
      };
    });

    if (!embed.inner) {
      return attached;
    }
    return attached.filter((row) => {
      const value = row[embed.alias];
      return Array.isArray(value) ? value.length > 0 : value !== null;
    });
  }

  private embedSelectColumns(schema: SchemaCache, embed: EmbedAst, relation: { childColumns: string[] }): string {
    if (embed.select.star) {
      return '*';
    }
    const needed = new Set<string>([...embed.select.columns, ...relation.childColumns]);
    for (const nested of embed.select.embeds) {
      const nestedRelation = resolveRelation(schema, embed.table, nested.table, nested.hint);
      for (const column of nestedRelation.parentColumns) {
        needed.add(column);
      }
    }
    return [...needed].map((column) => quoteIdent(column)).join(', ');
  }

  private projectRows(rows: Record<string, unknown>[], ast: SelectAst): Record<string, unknown>[] {
    if (ast.star) {
      return rows;
    }
    const keep = new Set([...ast.columns, ...ast.embeds.map((embed) => embed.alias)]);
    return rows.map((row) => {
      const next: Record<string, unknown> = {};
      for (const key of keep) {
        if (key in row) {
          next[key] = row[key];
        }
      }
      return next;
    });
  }
}

export function fromTable(env: Env, table: string): SqlQueryBuilder {
  return new SqlQueryBuilder(env, table);
}
