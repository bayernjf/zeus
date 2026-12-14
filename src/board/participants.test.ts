/**
 * Participant projection: the board assigns human and agent employees; a
 * runtime is an employee attribute, never an assignee.
 */
import { describe, expect, it } from 'vitest';
import { participantsFromEmployees } from './participants.js';
import type { Employee } from '../core/org/roster.js';

const employee = (over: Partial<Employee> = {}): Employee => ({
  format: 'zeus-employee',
  version: 1,
  id: 'emp-1',
  organizationId: 'org-1',
  teamId: 'team-1',
  staffId: 'tst001',
  name: 'Coder',
  nameNorm: 'coder',
  type: 'agent',
  status: 'active',
  profile: { role: 'developer', runtimeId: 'codex' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('participantsFromEmployees', () => {
  it('projects an agent employee to an agent entry with its runtime', () => {
    const list = participantsFromEmployees([employee()]);
    expect(list).toEqual([
      { type: 'agent', id: 'tst001', name: 'Coder', baseAgentId: 'codex' },
    ]);
  });

  it('projects a human employee without a baseAgentId', () => {
    const list = participantsFromEmployees([
      employee({
        id: 'emp-2',
        staffId: 'tst002',
        name: 'Owner',
        nameNorm: 'owner',
        type: 'human',
        profile: { role: 'owner' },
      }),
    ]);
    expect(list).toEqual([{ type: 'human', id: 'tst002', name: 'Owner' }]);
  });

  it('skips disabled employees', () => {
    const list = participantsFromEmployees([
      employee(),
      employee({
        id: 'emp-3',
        staffId: 'tst003',
        name: 'Retired',
        nameNorm: 'retired',
        status: 'disabled',
      }),
    ]);
    expect(list.map((p) => p.id)).toEqual(['tst001']);
  });

  it('omits baseAgentId when an agent has no runtime profile', () => {
    const list = participantsFromEmployees([
      employee({
        staffId: 'tst004',
        name: 'NoRuntime',
        nameNorm: 'noruntime',
        profile: { role: 'x' },
      }),
    ]);
    expect(list).toEqual([{ type: 'agent', id: 'tst004', name: 'NoRuntime' }]);
  });
});
