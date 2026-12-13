import { describe, expect, it } from 'vitest';
import type { OrgService } from '../core/org/org-service.js';
import type { Position } from '../core/org/types.js';
import type { Employee } from '../core/org/roster.js';
import { BoardError, BoardService } from './service.js';
import { MemoryBoardStore } from './store.js';

function position(overrides: Partial<Position> = {}): Position {
  return {
    format: 'zeus-position',
    version: 1,
    id: 'pos-ui',
    organizationId: 'org-1',
    departmentId: 'dep-1',
    name: 'UI Engineer',
    responsibilities: [],
    requiredSkills: [],
    allowedTools: ['apollo:run-codex'],
    decisionScope: 'D1',
    agentId: 'codex',
    createdAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

function employee(overrides: Partial<Employee> = {}): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    id: 'emp-ui',
    organizationId: 'org-1',
    teamId: 'team-1',
    staffId: 'tst001',
    name: 'Coder',
    nameNorm: 'coder',
    type: 'agent',
    status: 'active',
    profile: { role: 'UI Engineer', runtimeId: 'codex' },
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

function fakeOrg(positions: Position[]): OrgService {
  return {
    listPositions: () => positions,
    getPosition: (id: string) => {
      const found = positions.find((p) => p.id === id);
      if (!found) throw new Error(`position ${id} not found`);
      return found;
    },
  } as unknown as OrgService;
}

function service(positions: Position[] = [position()]): BoardService {
  let tick = 0;
  return new BoardService({
    store: new MemoryBoardStore(),
    org: fakeOrg(positions),
    agents: () => ['codex'],
    employees: async () => [employee()],
    now: () => `2026-12-05T00:00:0${tick++}.000Z`,
  });
}

describe('BoardService', () => {
  it('creates cards in backlog and moves assigned cards to todo', () => {
    const board = service();
    const plain = board.create({ title: '  Write the page  ' });
    expect(plain.id).toBe('b-001');
    expect(plain.title).toBe('Write the page');
    expect(plain.status).toBe('backlog');
    expect(plain.format).toBe('zeus-board-task');

    const assigned = board.create({
      title: 'Assigned',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    expect(assigned.id).toBe('b-002');
    expect(assigned.status).toBe('todo');
  });

  it('does not reuse a deleted card id', () => {
    const board = service();
    const first = board.create({ title: 'First' });
    board.delete(first.id);
    const second = board.create({ title: 'Second' });
    expect(second.id).toBe('b-002');
  });

  it('rejects empty titles and unknown statuses', () => {
    const board = service();
    expect(() => board.create({ title: '   ' })).toThrow(BoardError);
    expect(() => board.create({ title: 'x', status: 'nope' as never })).toThrow(/unknown board status/);
  });

  it('enforces the six-state transitions on move but lets sync jump', () => {
    const board = service();
    const task = board.create({ title: 'Do it' });
    expect(() => board.move(task.id, 'in_progress')).toThrow(/illegal board transition/);
    board.move(task.id, 'todo');
    board.move(task.id, 'in_progress');
    board.move(task.id, 'in_review');
    board.move(task.id, 'done');
    expect(() => board.move(task.id, 'todo')).toThrow(/illegal/);

    const other = board.create({ title: 'Sync me' });
    board.setStatus(other.id, 'done');
    expect(board.get(other.id).status).toBe('done');
  });

  it('patches metadata and clears fields with null', () => {
    const board = service();
    const task = board.create({ title: 'Old', description: 'body', acceptance: 'green' });
    const updated = board.update(task.id, {
      title: 'New',
      description: null,
      acceptance: 'tests pass',
      assignee: { type: 'role', id: 'pos-ui', name: 'UI' },
    });
    expect(updated.title).toBe('New');
    expect(updated.description).toBeUndefined();
    expect(updated.acceptance).toBe('tests pass');
    expect(updated.assignee?.id).toBe('pos-ui');
    expect(updated.updatedAt).not.toBe(task.updatedAt);
  });

  it('resolves employees and refuses a bare runtime', async () => {
    const board = service();
    expect(await board.resolveAssignable('@agent:tst001')).toEqual({
      type: 'agent',
      id: 'tst001',
      name: 'Coder',
      baseAgentId: 'codex',
    });
    await expect(board.resolveAssignable('@agent:codex')).rejects.toThrow(/runtime "codex" cannot be assigned/);
    await expect(board.resolveAssignable('@codex')).rejects.toThrow(/runtime "codex" cannot be assigned/);
    await expect(board.resolveAssignable('@agent:missing')).rejects.toThrow(/unknown agent/);
  });

  it('finds the position a card runs under', () => {
    const board = service();
    const byAgent = board.create({
      title: 'agent',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    const byRole = board.create({
      title: 'role',
      assignee: { type: 'role', id: 'pos-ui', name: 'UI' },
    });
    const human = board.create({
      title: 'human',
      assignee: { type: 'human', id: 'alice', name: 'alice' },
    });
    expect(board.positionForTask(byAgent)?.id).toBe('pos-ui');
    expect(board.positionForTask(byRole)?.id).toBe('pos-ui');
    expect(board.positionForTask(human)).toBeUndefined();
  });

  it('requires an explicit position when a profile occupies several seats', () => {
    const board = service([position({ id: 'pos-a' }), position({ id: 'pos-b' })]);
    const byProfile = board.create({
      title: 'ambiguous seat',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    expect(() => board.positionForTask(byProfile)).toThrow(/has 2 positions; assign @role/);

    const byPosition = board.create({
      title: 'explicit seat',
      assignee: { type: 'role', id: 'pos-b', name: 'UI B' },
    });
    expect(board.positionForTask(byPosition)?.id).toBe('pos-b');
  });

  it('lists employees, never a bare runtime or position', async () => {
    const board = service();
    const participants = await board.participants();
    expect(participants).toEqual([
      { type: 'agent', id: 'tst001', name: 'Coder', baseAgentId: 'codex' },
    ]);
    expect(participants.some((p) => p.id === 'codex')).toBe(false);
  });

  it('links execution and promotes a backlog card to todo', () => {
    const board = service();
    const task = board.create({ title: 'linked' });
    const linked = board.linkExecution(task.id, {
      orgTaskId: 'org-t-1',
      repo: '/tmp/repo',
      baseRef: 'dev',
      runtimeId: 'codex',
    });
    expect(linked.status).toBe('todo');
    expect(linked.execution?.orgTaskId).toBe('org-t-1');
  });
});
