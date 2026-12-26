export type SelectAst = {
  star: boolean;
  columns: string[];
  embeds: EmbedAst[];
};

export type EmbedAst = {
  alias: string;
  table: string;
  hint: string | null;
  inner: boolean;
  select: SelectAst;
};

function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (const char of input) {
    if (char === '(') {
      depth += 1;
      current += char;
      continue;
    }
    if (char === ')') {
      depth -= 1;
      current += char;
      continue;
    }
    if (char === ',' && depth === 0) {
      const trimmed = current.trim();
      if (trimmed) {
        parts.push(trimmed);
      }
      current = '';
      continue;
    }
    current += char;
  }
  const trimmed = current.trim();
  if (trimmed) {
    parts.push(trimmed);
  }
  return parts;
}

function parseEmbed(raw: string): EmbedAst {
  const open = raw.indexOf('(');
  const close = raw.lastIndexOf(')');
  if (open < 0 || close < open) {
    throw new Error(`Invalid embed select: ${raw}`);
  }
  const head = raw.slice(0, open).trim();
  const innerSelect = raw.slice(open + 1, close);
  let alias = '';
  let rest = head;
  const aliasSplit = head.indexOf(':');
  if (aliasSplit >= 0) {
    alias = head.slice(0, aliasSplit).trim();
    rest = head.slice(aliasSplit + 1).trim();
  }
  const hints = rest.split('!').map((part) => part.trim()).filter(Boolean);
  const table = hints[0] ?? '';
  let hint: string | null = null;
  let inner = false;
  for (const item of hints.slice(1)) {
    if (item === 'inner') {
      inner = true;
    } else {
      hint = item;
    }
  }
  if (!table) {
    throw new Error(`Invalid embed target: ${raw}`);
  }
  return {
    alias: alias || table,
    table,
    hint,
    inner,
    select: parseSelect(innerSelect),
  };
}

export function parseSelect(input: string | undefined): SelectAst {
  const source = (input ?? '*').trim() || '*';
  const ast: SelectAst = { star: false, columns: [], embeds: [] };
  for (const part of splitTopLevel(source)) {
    if (part.includes('(')) {
      ast.embeds.push(parseEmbed(part));
      continue;
    }
    if (part === '*') {
      ast.star = true;
      continue;
    }
    ast.columns.push(part);
  }
  if (!ast.star && ast.columns.length === 0 && ast.embeds.length === 0) {
    ast.star = true;
  }
  return ast;
}
