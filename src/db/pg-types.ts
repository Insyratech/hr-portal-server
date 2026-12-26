import pg from 'pg';

let applied = false;

/** Keep Cloud SQL values close to PostgREST JSON so existing services keep working. */
export function applyPgTypes(): void {
  if (applied) {
    return;
  }
  applied = true;
  pg.types.setTypeParser(20, (value) => {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : value;
  });
  pg.types.setTypeParser(1700, (value) => Number(value));
  pg.types.setTypeParser(1082, (value) => value);
  pg.types.setTypeParser(1114, (value) => value);
  pg.types.setTypeParser(1184, (value) => value);
}
