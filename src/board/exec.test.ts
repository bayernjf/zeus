import { describe, expect, it, vi } from 'vitest';
import type { OrgService, OrgTaskExecutor } from '../core/org/org-service.js';
import type { OrgTask, Position } from '../core/org/types.js';
import type { TaskWorker } from '../core/org/task-worker.js';
import { BoardExecutionError, runBoardTask, syncBoardTask } from './exec.js';
import { BoardService } from './service.js';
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

interface FakeOrg {
  org: OrgService;
  created: OrgTask[];
  tasks: Map<string, OrgTask>;
}

function fakeOrg(positions: Position[]): FakeOrg {
  const created: OrgTask[] = [];
  const tasks = new Map<string, OrgTask>();
  let seq = 0;
  const org = {
    listPositions: () => positions,
    getPosition: (id: string) => {
      const found = positions.find((p) => p.id === id);
      if (!found) throw new Error(`position ${id} not found`);
      return found;
    },
    createTask: (input: Record<string, unknown>) => {
      seq += 1;
      const task = {
        format: 'zeus-org-task',
        version: 1,
        id: `org-t-${seq}`,
        status: 'pending',
        transitions: [],
        createdAt: '2026-12-05T00:00:00.000Z',
        updatedAt: '2026-12-05T00:00:00.000Z',
        ...input,
      } as unknown as OrgTask;
      created.push(task);
      tasks.set(task.id, task);
      return task;
    },
    claim: (id: string) => {
      const task = tasks.get(id)!;
      task.status = 'running';
      return task;
    },
    dispatch: async (id: string) => {
      const task = tasks.get(id)!;
      task.status = 'running';
      task.status = 'done';
      task.result = { ok: true };
      return task;
    },
    getTask: (id: string) => {
      const task = tasks.get(id);
      if (!task) throw new Error(`org task ${id} not found`);
      return task;
    },
  } as unknown as OrgService;
  return { org, created, tasks };
}

function board(org: OrgService, _positions: Position[]): BoardService {
  return new BoardService({
    store: new MemoryBoardStore(),
    org,
    now: () => '2026-12-05T00:02:00.000Z',
  });
}

function worker(): TaskWorker & { enqueued: string[] } {
  const enqueued: string[] = [];
  return {
    enqueued,
    enqueue: (id: string) => {
      enqueued.push(id);
    },
  } as unknown as TaskWorker & { enqueued: string[] };
}

describe('runBoardTask', () => {
  it('creates an apollo org task and enqueues it on the worker', async () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const card = cards.create({
      title: 'Ship the board',
      description: 'six columns',
      acceptance: 'drag works',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    const enqueued = worker();

    const result = await runBoardTask(
      { board: cards, org: fake.org, executor: { execute: async () => undefined } as unknown as OrgTaskExecutor, worker: enqueued },
      card.id,
      { repo: '/Users/me/repo', baseRef: 'dev' },
    );

    const created = fake.created[0]!;
    expect(created.payload).toMatchObject({ system: 'apollo', runtimeId: 'codex', roleId: 'pos-ui' });
    const instruction = String((created.payload as Record<string, unknown>).instruction);
    expect(instruction).toContain('six columns');
    expect(instruction).toContain('Acceptance criteria');
    expect(instruction).toContain('drag works');
    expect(created.positionId).toBe('pos-ui');
    expect((created as unknown as { workspace: unknown }).workspace).toEqual({
      baseRepo: '/Users/me/repo',
      baseRef: 'dev',
      policy: 'archive',
    });
    expect(enqueued.enqueued).toEqual(['org-t-1']);
    expect(result.execution?.orgTaskId).toBe('org-t-1');
    expect(result.status).toBe('in_progress');
  });

  it('executes inline and lands the terminal state when no worker is assembled', async () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const card = cards.create({
      title: 'Inline',
      assignee: { type: 'role', id: 'pos-ui', name: 'UI' },
    });
    const result = await runBoardTask(
      { board: cards, org: fake.org, executor: { execute: async () => undefined } as unknown as OrgTaskExecutor },
      card.id,
      { repo: '/tmp/repo' },
    );
    expect(result.status).toBe('done');
    expect(result.execution?.baseRef).toBe('HEAD');
  });

  it('parks the run for review when asked', async () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const card = cards.create({
      title: 'Needs review',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    await runBoardTask(
      { board: cards, org: fake.org, executor: { execute: async () => undefined } as unknown as OrgTaskExecutor },
      card.id,
      { repo: '/tmp/repo', review: true },
    );
    expect((fake.created[0] as { reviewRequired?: boolean }).reviewRequired).toBe(true);
  });

  it('refuses when no arm is assembled', async () => {
    const fake = fakeOrg([position()]);
    const cards = board(fake.org, [position()]);
    const card = cards.create({ title: 'x' });
    await expect(
      runBoardTask({ board: cards, org: fake.org }, card.id, { repo: '/tmp/repo' }),
    ).rejects.toBeInstanceOf(BoardExecutionError);
    expect(fake.created).toHaveLength(0);
  });

  it('refuses an unbound position and a position missing the apollo tool', async () => {
    const unbound = { ...position({ id: 'pos-empty' }) };
    delete (unbound as { agentId?: string }).agentId;
    const guarded = position({ id: 'pos-guarded', allowedTools: [] });
    const positions = [unbound, guarded];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);

    const a = cards.create({ title: 'a', assignee: { type: 'role', id: 'pos-empty', name: 'empty' } });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, a.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/no bound agent/);

    const b = cards.create({ title: 'b', assignee: { type: 'role', id: 'pos-guarded', name: 'guarded' } });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, b.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/missing allowed tool/);
  });

  it('refuses when a dependency is not done', async () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const dep = cards.create({ title: 'dep' });
    const card = cards.create({
      title: 'blocked by dep',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
      dependsOn: [dep.id],
    });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, card.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/expected done/);
  });

  it('blocks the card when dispatch throws', async () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const card = cards.create({
      title: 'boom',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    const executor = {
      execute: vi.fn(async () => {
        throw new Error('runtime exploded');
      }),
    } as unknown as OrgTaskExecutor;
    fake.org.dispatch = vi.fn(async () => {
      throw new Error('runtime exploded');
    }) as unknown as OrgService['dispatch'];

    await expect(
      runBoardTask({ board: cards, org: fake.org, executor }, card.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/runtime exploded/);
    const after = cards.get(card.id);
    expect(after.status).toBe('blocked');
    expect(after.evidence).toContain('runtime exploded');
  });
});

describe('syncBoardTask', () => {
  it('projects awaiting_decision into in_review with evidence', async () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const card = cards.create({
      title: 'needs a decision',
      assignee: { type: 'agent', id: 'codex', name: 'codex' },
    });
    await runBoardTask(
      { board: cards, org: fake.org, executor: { execute: async () => undefined } as unknown as OrgTaskExecutor },
      card.id,
      { repo: '/tmp/repo' },
    );
    fake.tasks.get('org-t-1')!.status = 'awaiting_decision';

    const synced = syncBoardTask({ board: cards, org: fake.org }, card.id);
    expect(synced.task.status).toBe('in_review');
    expect(synced.orgStatus).toBe('awaiting_decision');
    expect(synced.task.evidence).toContain('awaiting_decision');
  });

  it('refuses a card with no run', () => {
    const positions = [position()];
    const fake = fakeOrg(positions);
    const cards = board(fake.org, positions);
    const card = cards.create({ title: 'no run' });
    expect(() => syncBoardTask({ board: cards, org: fake.org }, card.id)).toThrow(/no linked run/);
  });
});
