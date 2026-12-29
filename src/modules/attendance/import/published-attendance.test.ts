import { describe, expect, it } from 'vitest';
import type { HrDataClient } from '../../../db/hr-client';
import { PERMISSIONS } from '../../../shared/constants/permissions';
import type { RequestUser } from '../../../shared/types/request-user';
import { createAttendanceImportService } from './service';

type Row = Record<string, unknown>;

const hrManager: RequestUser = {
  authUserId: 'auth-hr',
  employeeId: 'hr-1',
  email: 'hr@example.com',
  fullName: 'HR Manager',
  roles: ['HR_MANAGER'],
  permissions: [PERMISSIONS.USERS_VIEW],
};

function importRow(id: string, period: string, status: string): Row {
  return {
    id,
    period,
    status,
    file_name: `${period}.xls`,
    uploaded_by: 'gm-1',
    created_at: `${period}-01T00:00:00Z`,
  };
}

function fakeDb(imports: Row[]) {
  const limits: number[] = [];
  const orders: string[] = [];
  const tables: string[] = [];
  const db = {
    from(table: string) {
      tables.push(table);
      const conditions: [string, unknown][] = [];
      const matching = () =>
        (table === 'attendance_imports' ? imports : []).filter((row) =>
          conditions.every(([column, value]) => row[column] === value),
        );
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          conditions.push([column, value]);
          return query;
        },
        gte: () => query,
        lte: () => query,
        order(column: string) {
          orders.push(column);
          return query;
        },
        limit(count: number) {
          limits.push(count);
          return query;
        },
        maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
        then<T>(resolve: (result: { data: Row[]; error: null }) => T) {
          return Promise.resolve({ data: matching(), error: null }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as HrDataClient;
  return { db, limits, orders, tables };
}

const imports = [
  importRow('nov', '2026-11', 'CONFIRMED'),
  importRow('dec', '2026-12', 'IN_REVIEW'),
  importRow('old', '2026-10', 'REJECTED'),
];

describe('published attendance views', () => {
  it('lists every confirmed month without the recent-imports cap', async () => {
    const { db, limits, orders } = fakeDb(imports);
    const rows = await createAttendanceImportService(db).list(hrManager, true);
    expect(rows.map((row) => row.id)).toEqual(['nov']);
    expect(limits).toEqual([]);
    expect(orders).toEqual(['period', 'confirmed_at']);
  });

  it('keeps the default import list unchanged', async () => {
    const { db, limits, orders } = fakeDb(imports);
    const rows = await createAttendanceImportService(db).list(hrManager);
    expect(rows.map((row) => row.id)).toEqual(['nov', 'dec', 'old']);
    expect(limits).toEqual([50]);
    expect(orders).toEqual(['created_at']);
  });

  it('opens a confirmed month', async () => {
    const { db } = fakeDb(imports);
    const bundle = await createAttendanceImportService(db).get(hrManager, 'nov', true);
    expect(bundle.import.id).toBe('nov');
  });

  it.each(['dec', 'old'])('refuses unpublished month %s before loading details', async (id) => {
    const { db, tables } = fakeDb(imports);
    const service = createAttendanceImportService(db);
    await expect(service.get(hrManager, id, true)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getCard(hrManager, id, 'emp-1', true)).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(tables).toEqual(['attendance_imports', 'attendance_imports']);
  });
});
