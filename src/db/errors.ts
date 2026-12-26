export type QueryError = {
  message: string;
  code?: string;
  details?: string;
  hint?: string;
};

export function toQueryError(error: unknown): QueryError {
  if (error && typeof error === 'object') {
    const value = error as { message?: unknown; code?: unknown; detail?: unknown; hint?: unknown };
    return {
      message: typeof value.message === 'string' ? value.message : 'Database request failed.',
      code: typeof value.code === 'string' ? value.code : undefined,
      details: typeof value.detail === 'string' ? value.detail : undefined,
      hint: typeof value.hint === 'string' ? value.hint : undefined,
    };
  }
  return { message: error instanceof Error ? error.message : 'Database request failed.' };
}
