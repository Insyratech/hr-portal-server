export function schemaMissingError(message: string): boolean {
  return (
    message.includes('schema cache') ||
    message.includes("Could not find the table 'public.employees'") ||
    message.includes('relation "public.employees" does not exist') ||
    message.includes('relation "employees" does not exist')
  );
}

export function migrationHelp(): string {
  return [
    'Phase 1 tables are missing. Seed cannot run until the Cloud SQL schema is applied.',
    '',
    '1. Apply the HR migrations to hr_db.',
    '2. Run npm run seed again.',
  ].join('\n');
}
