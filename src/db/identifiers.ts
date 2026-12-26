const IDENT = /^[a-z_][a-z0-9_]*$/i;

export function assertIdent(value: string, label = 'identifier'): string {
  if (!IDENT.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return value;
}

export function quoteIdent(value: string): string {
  return `"${assertIdent(value).replace(/"/g, '""')}"`;
}
