import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { leaveAllProjectsForEmployee, leaveProjectMembers } from './project-membership';

describe('project-membership', () => {
  it('clears lead seats and leaves every project on employee exit', async () => {
    const memberSelectEq = vi.fn().mockResolvedValue({
      data: [{ project_id: 'proj-1' }, { project_id: 'proj-2' }],
      error: null,
    });
    const ledSelectEq = vi.fn().mockResolvedValue({
      data: [{ id: 'proj-1' }],
      error: null,
    });
    const clearLeadEq = vi.fn().mockResolvedValue({ error: null });
    const historyUpdate = {
      eq: vi.fn().mockReturnValue({
        is: vi.fn().mockResolvedValue({ error: null }),
      }),
    };
    const historyUpdateChain = {
      update: vi.fn().mockReturnValue(historyUpdate),
    };
    const deleteEq = vi.fn().mockResolvedValue({ error: null });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'project_members') {
          return {
            select: vi.fn().mockReturnValue({ eq: memberSelectEq }),
            delete: vi.fn().mockReturnValue({ eq: deleteEq }),
          };
        }
        if (table === 'projects') {
          return {
            select: vi.fn().mockReturnValue({ eq: ledSelectEq }),
            update: vi.fn().mockReturnValue({ eq: clearLeadEq }),
          };
        }
        if (table === 'project_member_history') return historyUpdateChain;
        throw new Error(table);
      }),
    } as unknown as SupabaseClient;

    const result = await leaveAllProjectsForEmployee(supabase, {
      employeeId: 'emp-1',
      reason: 'employee_deactivate',
      removedByEmployeeId: 'actor-1',
    });

    expect(result).toEqual({
      projectIds: ['proj-1', 'proj-2'],
      clearedLeadProjectIds: ['proj-1'],
    });
    expect(clearLeadEq).toHaveBeenCalledWith('lead_employee_id', 'emp-1');
    expect(historyUpdateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        left_reason: 'employee_deactivate',
        removed_by_employee_id: 'actor-1',
      }),
    );
    expect(deleteEq).toHaveBeenCalledWith('employee_id', 'emp-1');
  });

  it('closes history then deletes roster rows for a project leave', async () => {
    const historyIs = vi.fn().mockResolvedValue({ error: null });
    const historyIn = vi.fn().mockReturnValue({ is: historyIs });
    const historyEq = vi.fn().mockReturnValue({ in: historyIn });
    const deleteIn = vi.fn().mockResolvedValue({ error: null });
    const deleteEq = vi.fn().mockReturnValue({ in: deleteIn });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'project_member_history') {
          return {
            update: vi.fn().mockReturnValue({ eq: historyEq }),
          };
        }
        if (table === 'project_members') {
          return {
            delete: vi.fn().mockReturnValue({ eq: deleteEq }),
          };
        }
        throw new Error(table);
      }),
    } as unknown as SupabaseClient;

    const removed = await leaveProjectMembers(supabase, {
      projectId: 'proj-1',
      employeeIds: ['emp-a', 'emp-a', 'emp-b'],
      reason: 'inactive_or_deleted',
      removedByEmployeeId: 'actor-1',
    });

    expect(removed).toEqual(['emp-a', 'emp-b']);
    expect(historyEq).toHaveBeenCalledWith('project_id', 'proj-1');
    expect(historyIn).toHaveBeenCalledWith('employee_id', ['emp-a', 'emp-b']);
    expect(historyIs).toHaveBeenCalledWith('left_at', null);
    expect(deleteIn).toHaveBeenCalledWith('employee_id', ['emp-a', 'emp-b']);
  });
});
