/**
 * Participant projection: the board assigns roles and Agent Profiles, never a
 * bare runtime. Profiles carry the runtime they run on; positions stand alone.
 */
import { describe, expect, it } from 'vitest';
import { participantsFromEmployees, participantsFromPositions } from './participants.js';
import type { Position } from '../core/org/types.js';
import type { Employee } from '../core/org/roster.js';

const position = (over: Partial<Position>): Position =>
  ({
    id: 'pos-ui',
    organizationId: 'org-1',
    departmentId: 'dept-1',
    name: 'ui',
    allowedTools: ['apollo:run-codex'],
    decisionScope: 'D2',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as Position;

describe('participantsFromPositions', () => {
  it('lists profiles before positions and never a bare adapter', () => {
    const list = participantsFromPositions(
      [position({ agentId: 'codex' })],
      [{ id: 'reviewer', name: '代码审核员', baseAgentId: 'doubao' }],
    );
    expect(list.map((p) => p.id)).toEqual(['reviewer', 'pos-ui']);
    expect(list.find((p) => p.id === 'reviewer')).toMatchObject({
      type: 'agent',
      name: '代码审核员',
      baseAgentId: 'doubao',
    });
    expect(list.some((p) => p.id === 'codex' || p.id === 'doubao')).toBe(false);
  });

  it('lets a profile reuse a runtime id because the profile is the role', () => {
    const list = participantsFromPositions(
      [],
      [{ id: 'codebuddy', name: '后端实现', baseAgentId: 'codebuddy' }],
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      type: 'agent',
      id: 'codebuddy',
      name: '后端实现',
      baseAgentId: 'codebuddy',
    });
  });

  it('shows a profile and the position that binds it', () => {
    const list = participantsFromPositions(
      [position({ agentId: 'reviewer' })],
      [{ id: 'reviewer', name: '代码审核员', baseAgentId: 'doubao' }],
    );
    expect(list.map((p) => p.id)).toEqual(['reviewer', 'pos-ui']);
    expect(list[0]).toMatchObject({ type: 'agent', id: 'reviewer', baseAgentId: 'doubao' });
    expect(list[1]).toMatchObject({ type: 'role', id: 'pos-ui' });
  });

  it('keeps a position with no bound agent as a role', () => {
    const list = participantsFromPositions([position({})]);
    expect(list).toEqual([{ type: 'role', id: 'pos-ui', name: 'ui' }]);
  });
});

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
