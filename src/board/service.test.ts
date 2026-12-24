import { describe, expect, it } from 'vitest';
import type { Employee } from '../core/org/roster.js';
import { BoardError, BoardService } from './service.js';
import { MemoryBoardStore } from './store.js';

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

function service(employees: Employee[] = [employee()]): BoardService {
  let tick = 0;
  return new BoardService({
    store: new MemoryBoardStore(),
    agents: () => ['codex'],
    employees: async () => employees,
    now: () => `2026-12-05T00:00:0${tick++}.000Z`,
  });
}

function orgAwareService(employees: Employee[]): BoardService {
  return new BoardService({
    store: new MemoryBoardStore(),
    agents: () => ['codex'],
    employees: async (organizationId) => employees.filter((e) => !organizationId || e.organizationId === organizationId),
    now: () => '2026-12-05T00:00:00.000Z',
  });
}

describe('BoardService', () => {
  it('creates cards in backlog and moves assigned cards to todo', async () => {
    const board = service();
    const plain = await board.create({ title: '  Write the page  ' });
    expect(plain.id).toBe('b-001');
    expect(plain.title).toBe('Write the page');
    expect(plain.status).toBe('backlog');
    expect(plain.format).toBe('zeus-board-task');

    const assigned = await board.create({
      title: 'Assigned',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    expect(assigned.id).toBe('b-002');
    expect(assigned.status).toBe('todo');
  });

  it('does not reuse a deleted card id', async () => {
    const board = service();
    const first = await board.create({ title: 'First' });
    board.delete(first.id);
    const second = await board.create({ title: 'Second' });
    expect(second.id).toBe('b-002');
  });

  it('rejects empty titles and unknown statuses', async () => {
    const board = service();
    await expect(board.create({ title: '   ' })).rejects.toThrow(BoardError);
    await expect(board.create({ title: 'x', status: 'nope' as never })).rejects.toThrow(/unknown board status/);
  });

  it('enforces the six-state transitions on move but lets sync jump', async () => {
    const board = service();
    const task = await board.create({
      title: 'Do it',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    expect(() => board.move(task.id, 'done')).toThrow(/illegal board transition/);
    board.move(task.id, 'in_progress');
    board.move(task.id, 'in_review');
    board.move(task.id, 'done');
    expect(() => board.move(task.id, 'todo')).toThrow(/illegal/);

    const other = await board.create({ title: 'Sync me' });
    board.setStatus(other.id, 'done');
    expect(board.get(other.id).status).toBe('done');
  });

  it('lets unassigned cards without a run move freely, but keeps assigned/executed cards strict', async () => {
    const board = service();
    const personal = await board.create({ title: 'Track myself' });
    for (const status of ['in_progress', 'done', 'backlog', 'blocked', 'todo', 'in_review'] as const) {
      expect(board.move(personal.id, status).status).toBe(status);
    }

    const assigned = await board.create({
      title: 'Assigned work',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    expect(() => board.move(assigned.id, 'done')).toThrow(/illegal board transition/);

    const executed = await board.create({
      title: 'Ran before unassignment',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    board.update(executed.id, { assignee: null });
    board.linkExecution(executed.id, {
      orgTaskId: 'org-1',
      repo: '/repo',
      baseRef: 'HEAD',
      runtimeId: 'codex',
    });
    expect(() => board.move(executed.id, 'done')).toThrow(/illegal board transition/);
  });

  it('patches metadata and clears fields with null', async () => {
    const board = service();
    const task = await board.create({ title: 'Old', description: 'body', acceptance: 'green' });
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

  it('scopes employee lookup to the card organization', async () => {
    const board = orgAwareService([
      employee({ id: 'emp-a', staffId: 'tst1', organizationId: 'org-1' }),
      employee({ id: 'emp-b', staffId: 'bay1', organizationId: 'org-2', name: 'Other', nameNorm: 'other' }),
      employee({
        id: 'emp-c',
        staffId: 'bay2',
        organizationId: 'org-2',
        name: 'Reviewer',
        nameNorm: 'reviewer',
        type: 'human',
        profile: {},
      }),
    ]);

    await expect(board.resolveAssignable('@agent:bay1', 'org-1')).rejects.toThrow(/another organization/);
    await expect(board.resolveAssignable('@human:bay2', 'org-1')).rejects.toThrow(/another organization/);
    expect(await board.resolveAssignable('@agent:tst1', 'org-1')).toMatchObject({ id: 'tst1' });

    await expect(
      board.create({
        title: 'cross org assignee',
        organizationId: 'org-1',
        assignee: { type: 'agent', id: 'bay1', name: 'Other' },
      }),
    ).rejects.toThrow(/another organization/);

    const sameOrg = await board.create({
      title: 'same org assignee',
      organizationId: 'org-1',
      assignee: { type: 'agent', id: 'tst1', name: 'Coder' },
    });
    expect((await board.employeeForTask(sameOrg))?.staffId).toBe('tst1');

    // Unscoped legacy cards keep the global lookup.
    const legacy = await board.create({
      title: 'unscoped',
      assignee: { type: 'agent', id: 'bay1', name: 'Other' },
    });
    expect((await board.employeeForTask(legacy))?.staffId).toBe('bay1');

    // A direct create cannot bypass the HTTP layer's org check.
    await expect(
      board.create({
        title: 'unknown employee',
        organizationId: 'org-1',
        assignee: { type: 'agent', id: 'ghost', name: 'Ghost' },
      }),
    ).rejects.toThrow(/unknown agent/);
    await expect(
      board.create({
        title: 'human in another org',
        organizationId: 'org-1',
        assignee: { type: 'human', id: 'bay2', name: 'Reviewer' },
      }),
    ).rejects.toThrow(/another organization/);
    await expect(
      board.create({
        title: 'bare runtime',
        organizationId: 'org-1',
        assignee: { type: 'agent', id: 'codex', name: 'codex' },
      }),
    ).rejects.toThrow(/runtime .* cannot be assigned directly/);
  });

  it('resolves the employee a card runs under', async () => {
    const board = service([
      employee(),
      employee({ id: 'emp-qa', staffId: 'tst002', name: 'QA', nameNorm: 'qa', type: 'human', profile: {} }),
    ]);
    const byStaff = await board.create({
      title: 'agent',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    const human = await board.create({
      title: 'human',
      assignee: { type: 'human', id: 'tst002', name: 'QA' },
    });
    const legacy = await board.create({
      title: 'legacy role',
      assignee: { type: 'role', id: 'pos-ui', name: 'UI' },
    });
    const unassigned = await board.create({ title: 'no assignee' });

    expect((await board.employeeForTask(byStaff))?.id).toBe('emp-ui');
    expect((await board.employeeForTask(human))?.staffId).toBe('tst002');
    expect(await board.employeeForTask(legacy)).toBeUndefined();
    expect(await board.employeeForTask(unassigned)).toBeUndefined();
  });

  it('resolves a card by internal employee id as well as staffId', async () => {
    const board = service();
    const card = await board.create({
      title: 'internal id',
      assignee: { type: 'agent', id: 'emp-ui', name: 'Coder' },
    });
    expect((await board.employeeForTask(card))?.staffId).toBe('tst001');
  });

  it('lists employees, never a bare runtime or position', async () => {
    const board = service();
    const participants = await board.participants();
    expect(participants).toEqual([
      { type: 'agent', id: 'tst001', name: 'Coder', baseAgentId: 'codex' },
    ]);
    expect(participants.some((p) => p.id === 'codex')).toBe(false);
  });

  it('links execution and promotes a backlog card to todo', async () => {
    const board = service();
    const task = await board.create({ title: 'linked' });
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

describe('BoardService org isolation (phase 2.6)', () => {
  it('scopes cards and participants by organization', async () => {
    const alice = employee({ id: 'emp-a', organizationId: 'org-a', staffId: 'aaa001', name: 'Alice', nameNorm: 'alice' });
    const bob = employee({ id: 'emp-b', organizationId: 'org-b', staffId: 'bbb001', name: 'Bob', nameNorm: 'bob' });
    const board = orgAwareService([alice, bob]);

    const cardA = await board.create({ title: 'A', organizationId: 'org-a' });
    const cardB = await board.create({ title: 'B', organizationId: 'org-b', dependsOn: [cardA.id] });

    expect(cardA.organizationId).toBe('org-a');
    expect(cardB.dependsOn).toBeUndefined(); // cross-org dependencies never link
    expect(board.list({}, 'org-a').map((t) => t.id)).toEqual([cardA.id]);
    expect(board.list({}, 'org-b').map((t) => t.id)).toEqual([cardB.id]);

    expect((await board.participants('org-a')).map((p) => p.name)).toEqual(['Alice']);
    expect((await board.participants('org-b')).map((p) => p.name)).toEqual(['Bob']);
  });
});

describe('BoardService org fallback (unowned cards are invisible)', () => {
  it('files an org-less card under the assignee employee org', async () => {
    const coder = employee({ id: 'emp-c', organizationId: 'org-c', staffId: 'ccc001' });
    const board = orgAwareService([coder]);

    const card = await board.create({
      title: 'no org in the request',
      assignee: { type: 'agent', id: 'ccc001', name: 'Coder' },
    });

    // Without this the card exists in the API and nowhere on the board: the
    // page always scopes to one organization.
    expect(card.organizationId).toBe('org-c');
    expect(board.list({}, 'org-c').map((t) => t.id)).toEqual([card.id]);
  });

  it('falls back to the process default when nobody is assignable', async () => {
    const board = new BoardService({
      store: new MemoryBoardStore(),
      agents: () => ['codex'],
      employees: async () => [],
      defaultOrganizationId: () => 'org-default',
      now: () => '2026-12-05T00:00:00.000Z',
    });

    const card = await board.create({ title: 'unassigned' });
    expect(card.organizationId).toBe('org-default');
  });

  it('still rejects an explicitly empty org instead of guessing', async () => {
    const board = orgAwareService([employee()]);
    await expect(board.create({ title: 'bad org', organizationId: '   ' })).rejects.toBeInstanceOf(BoardError);
  });

  it('keeps an explicit org untouched even when the assignee lives elsewhere', async () => {
    const coder = employee({ id: 'emp-c', organizationId: 'org-c', staffId: 'ccc001' });
    const board = orgAwareService([coder]);

    // An explicit org is a statement, not a gap to fill.
    await expect(
      board.create({
        title: 'explicit',
        organizationId: 'org-other',
        assignee: { type: 'agent', id: 'ccc001', name: 'Coder' },
      }),
    ).rejects.toThrow(/belongs to another organization|not in organization/i);
  });
});

describe('BoardService clientRef idempotency', () => {
  it('returns the existing card when the same clientRef is replayed in one org', async () => {
    const board = orgAwareService([]);
    const first = await board.createOrGet({
      title: 'First',
      organizationId: 'org-a',
      clientRef: 'chat-1',
    });
    expect(first.duplicate).toBe(false);
    expect(first.task.clientRef).toBe('chat-1');

    const replay = await board.createOrGet({
      title: 'Different title',
      organizationId: 'org-a',
      clientRef: '  chat-1  ',
    });
    expect(replay.duplicate).toBe(true);
    expect(replay.task.id).toBe(first.task.id);
    expect(replay.task.title).toBe('First');
    expect(board.list({}, 'org-a')).toHaveLength(1);

    const otherOrg = await board.createOrGet({
      title: 'Other org',
      organizationId: 'org-b',
      clientRef: 'chat-1',
    });
    expect(otherOrg.duplicate).toBe(false);
    expect(otherOrg.task.id).not.toBe(first.task.id);
  });

  it('still creates new cards without a clientRef and rejects malformed refs', async () => {
    const board = orgAwareService([]);
    await board.create({ title: 'one' });
    await board.create({ title: 'two' });
    expect(board.list()).toHaveLength(2);

    await expect(board.create({ title: 'x', clientRef: '   ' })).rejects.toThrow(/clientRef/);
    await expect(board.create({ title: 'x', clientRef: 'x'.repeat(201) })).rejects.toThrow(/clientRef/);
    await expect(board.create({ title: 'x', clientRef: 42 as unknown as string })).rejects.toThrow(/clientRef/);
  });
});

describe('BoardService search filters', () => {
  it('matches terms across fields, combines filters and sorts search hits by updatedAt desc', async () => {
    let tick = 0;
    const board = new BoardService({
      store: new MemoryBoardStore(),
      agents: () => ['codex'],
      employees: async () => [employee()],
      now: () => `2026-12-05T00:00:0${tick++}.000Z`,
    });
    const first = await board.create({
      title: 'CSV export',
      description: 'download report',
      organizationId: 'org-a',
      clientRef: 'csv-1',
    });
    const second = await board.create({
      title: 'Export button',
      description: 'xlsx download',
      organizationId: 'org-a',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    await board.create({ title: 'Unrelated', organizationId: 'org-b' });

    expect(board.list({ q: 'EXPORT' }).map((t) => t.id)).toEqual([second.id, first.id]);
    expect(board.list({ q: 'export csv' }).map((t) => t.id)).toEqual([first.id]);
    expect(board.list({ q: 'csv-1' }).map((t) => t.id)).toEqual([first.id]);
    expect(board.list({ q: 'download', status: 'todo' }).map((t) => t.id)).toEqual([second.id]);
    expect(board.list({ assignee: '@agent:tst001' }).map((t) => t.id)).toEqual([second.id]);
    expect(board.list({ assignee: 'coder' }).map((t) => t.id)).toEqual([second.id]);
    expect(board.list({ q: 'export', limit: 1 }).map((t) => t.id)).toEqual([second.id]);
    // The unfiltered board keeps stable creation order.
    expect(board.list({}, 'org-a').map((t) => t.id)).toEqual([first.id, second.id]);
  });
});

describe('BoardService status announcements (trigger model v2)', () => {
  interface Announced {
    task: { id: string; status: string };
    from: string;
    to: string;
    at: string;
  }

  function announcingService(changes: Announced[]) {
    let tick = 0;
    return new BoardService({
      store: new MemoryBoardStore(),
      agents: () => ['codex'],
      employees: async () => [employee()],
      now: () => `2026-12-24T10:00:0${tick++}.000Z`,
      onStatusChange: change => {
        changes.push(change);
      },
    });
  }

  it('announces a column change with the new card and the instant it happened', async () => {
    const changes: Announced[] = [];
    const board = announcingService(changes);
    const card = await board.create({ title: '每日巡检' });

    board.setStatus(card.id, 'in_review');

    expect(changes).toHaveLength(1);
    expect(changes[0]?.from).toBe('backlog');
    expect(changes[0]?.to).toBe('in_review');
    expect(changes[0]?.task.id).toBe(card.id);
    expect(changes[0]?.at).toBeTruthy();
  });

  it('stays silent when the column does not actually change', async () => {
    const changes: Announced[] = [];
    const board = announcingService(changes);
    const card = await board.create({ title: '每日巡检' });

    board.setStatus(card.id, 'todo');
    board.setStatus(card.id, 'todo');

    expect(changes).toHaveLength(1);
  });

  it('announces an operator move as well as a run projection', async () => {
    const changes: Announced[] = [];
    const board = announcingService(changes);
    const card = await board.create({ title: '每日巡检' });

    board.move(card.id, 'in_progress');

    expect(changes).toHaveLength(1);
    expect(changes[0]?.to).toBe('in_progress');
  });

  it('keeps the card written when a listener throws', async () => {
    const board = new BoardService({
      store: new MemoryBoardStore(),
      agents: () => ['codex'],
      employees: async () => [employee()],
      onStatusChange: () => {
        throw new Error('listener exploded');
      },
    });
    const card = await board.create({ title: '每日巡检' });

    const moved = board.setStatus(card.id, 'in_review');

    expect(moved.status).toBe('in_review');
    expect(board.get(card.id)?.status).toBe('in_review');
  });
});
