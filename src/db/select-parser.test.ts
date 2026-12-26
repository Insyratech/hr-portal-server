import { describe, expect, it } from 'vitest';
import { parseSelect } from './select-parser';

describe('parseSelect', () => {
  it('parses columns and nested embeds', () => {
    const ast = parseSelect(`
      id,
      user_id,
      employee_roles (
        roles (
          code,
          role_permissions (
            permissions (code)
          )
        )
      )
    `);
    expect(ast.columns).toEqual(['id', 'user_id']);
    expect(ast.embeds[0]?.table).toBe('employee_roles');
    expect(ast.embeds[0]?.select.embeds[0]?.table).toBe('roles');
    expect(ast.embeds[0]?.select.embeds[0]?.select.embeds[0]?.select.embeds[0]?.table).toBe('permissions');
  });

  it('parses aliases, foreign-key hints, and inner joins', () => {
    const ast = parseSelect(
      'id, submitter:employees!qms_submissions_submitted_by_fkey(id, full_name), inventory_plastic_stock!inner(size_label)',
    );
    expect(ast.embeds[0]).toMatchObject({
      alias: 'submitter',
      table: 'employees',
      hint: 'qms_submissions_submitted_by_fkey',
      inner: false,
    });
    expect(ast.embeds[1]).toMatchObject({
      alias: 'inventory_plastic_stock',
      table: 'inventory_plastic_stock',
      inner: true,
    });
  });
});
