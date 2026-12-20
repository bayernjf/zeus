import { describe, expect, it, vi } from 'vitest';
import type { OrgService, OrgTaskExecutor } from '../core/org/org-service.js';
import type { Employee } from '../core/org/roster.js';
import type { OrgTask } from '../core/org/types.js';
import type { TaskWorker } from '../core/org/task-worker.js';
import type { ApolloRunStore } from '../execution/apollo/store/run-evidence.js';
import { BoardExecutionError, runBoardTask, syncBoardTask } from './exec.js';
import { BoardService } from './service.js';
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

interface FakeOrg {
  org: OrgService;
  created: OrgTask[];
  tasks: Map<string, OrgTask>;
}

function fakeOrg(): FakeOrg {
  const created: OrgTask[] = [];
  const tasks = new Map<string, OrgTask>();
  let seq = 0;
  const org = {
    // Honor the idempotency key like the real service: a repeated key replays
    // the existing task instead of creating a fresh one, so the card re-run
    // path can actually reproduce the run-numbering bug.
    createTask: (input: Record<string, unknown>) => {
      const key = input.idempotencyKey as string | undefined;
      if (key) {
        const replay = [...tasks.values()].find(t => t.idempotencyKey === key);
        if (replay) return replay;
      }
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
    // A claim only starts a pending task; a terminal task is returned as-is,
    // mirroring the real claim() so a replayed stale run is detectable.
    claim: (id: string) => {
      const task = tasks.get(id)!;
      if (task.status !== 'pending') return task;
      task.status = 'running';
      const payload = task.payload as Record<string, unknown>;
      task.assignedAgentId = String(payload.runtimeId);
      return task;
    },
    listTasks: () => [...tasks.values()],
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

function board(employees: Employee[] = [employee()]): BoardService {
  return new BoardService({
    store: new MemoryBoardStore(),
    employees: async () => employees,
    agents: () => ['codex'],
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

const executor = { execute: async () => undefined } as unknown as OrgTaskExecutor;

describe('runBoardTask', () => {
  it('creates an apollo org task on the employee runtime and enqueues it', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'Ship the board',
      description: 'six columns',
      acceptance: 'drag works',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    const enqueued = worker();

    const result = await runBoardTask(
      { board: cards, org: fake.org, executor, worker: enqueued },
      card.id,
      { repo: '/Users/me/repo', baseRef: 'dev' },
    );

    const created = fake.created[0]!;
    expect(created.payload).toMatchObject({
      system: 'apollo',
      runtimeId: 'codex',
      staffId: 'tst001',
    });
    const instruction = String((created.payload as Record<string, unknown>).instruction);
    expect(instruction).toContain('six columns');
    expect(instruction).toContain('Acceptance criteria');
    expect(instruction).toContain('drag works');
    expect(created.employeeId).toBe('emp-ui');
    expect(created.organizationId).toBe('org-1');
    expect((created as unknown as { workspace: unknown }).workspace).toEqual({
      baseRepo: '/Users/me/repo',
      baseRef: 'dev',
      policy: 'archive',
    });
    expect(enqueued.enqueued).toEqual(['org-t-1']);
    expect(result.execution?.orgTaskId).toBe('org-t-1');
    expect(result.execution?.runtimeId).toBe('codex');
    expect(result.status).toBe('in_progress');
  });

  it('executes inline and lands the terminal state when no worker is assembled', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'Inline',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    const result = await runBoardTask(
      { board: cards, org: fake.org, executor },
      card.id,
      { repo: '/tmp/repo' },
    );
    expect(result.status).toBe('done');
    expect(result.execution?.baseRef).toBe('HEAD');
  });

  it('parks the run for review when asked', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'Needs review',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    await runBoardTask({ board: cards, org: fake.org, executor }, card.id, {
      repo: '/tmp/repo',
      review: true,
    });
    expect((fake.created[0] as { reviewRequired?: boolean }).reviewRequired).toBe(true);
  });

  it('refuses when no arm is assembled', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({ title: 'x' });
    await expect(
      runBoardTask({ board: cards, org: fake.org }, card.id, { repo: '/tmp/repo' }),
    ).rejects.toBeInstanceOf(BoardExecutionError);
    expect(fake.created).toHaveLength(0);
  });

  it('refuses a human employee, a legacy role card and a missing assignee', async () => {
    const fake = fakeOrg();
    const cards = board([
      employee(),
      employee({ id: 'emp-qa', staffId: 'tst002', name: 'QA', nameNorm: 'qa', type: 'human', profile: {} }),
    ]);
    const human = await cards.create({
      title: 'human card',
      assignee: { type: 'human', id: 'tst002', name: 'QA' },
    });
    const legacy = await cards.create({
      title: 'legacy card',
      assignee: { type: 'role', id: 'pos-ui', name: 'UI' },
    });
    const bare = await cards.create({ title: 'no assignee' });

    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, human.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/cannot run|human/i);
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, legacy.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/legacy role/);
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, bare.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/no assignee/);
    // A refused card never leaves todo and never creates a run.
    expect(cards.get(human.id).status).toBe('todo');
    expect(fake.created).toHaveLength(0);
  });

  it('refuses a disabled employee, an unknown staff id and an employee without a runtime', async () => {
    const fake = fakeOrg();
    const cards = board([
      employee(),
      employee({ id: 'emp-off', staffId: 'tst002', name: 'Off', nameNorm: 'off', status: 'disabled' }),
      employee({ id: 'emp-nort', staffId: 'tst003', name: 'NoRt', nameNorm: 'nort', profile: {} }),
    ]);

    const off = await cards.create({ title: 'off', assignee: { type: 'agent', id: 'tst002', name: 'Off' } });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, off.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/disabled/);

    const noRt = await cards.create({ title: 'no runtime', assignee: { type: 'agent', id: 'tst003', name: 'NoRt' } });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, noRt.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/no profile\.runtimeId/);

    // Cards written before the roster existed may still name a non-employee.
    const ghost = await cards.create({ title: 'ghost', assignee: { type: 'agent', id: 'codex', name: 'codex' } });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, ghost.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/not a roster employee/);
    expect(fake.created).toHaveLength(0);
  });

  it('refuses when a dependency is not done', async () => {
    const fake = fakeOrg();
    const cards = board();
    // Both cards must land in the same org: a card files itself under its
    // assignee's org, and dependsOn only links cards of one org (a card with no
    // org belongs to none, so it would be filtered out of the dependency list).
    const dep = await cards.create({ title: 'dep', assignee: { type: 'agent', id: 'tst001', name: 'Coder' } });
    const card = await cards.create({
      title: 'blocked by dep',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
      dependsOn: [dep.id],
    });
    await expect(
      runBoardTask({ board: cards, org: fake.org, worker: worker() }, card.id, { repo: '/tmp/repo' }),
    ).rejects.toThrow(/expected done/);
  });

  it('blocks the card when dispatch throws', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'boom',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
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

  it('numbers a failing card\'s runs so each re-run executes a fresh task (A-1)', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'flaky card',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    const enqueued = worker();
    const runOnce = () =>
      runBoardTask({ board: cards, org: fake.org, executor, worker: enqueued }, card.id, { repo: '/tmp/repo' });

    // Three failed runs: each must claim a fresh task (run:0, run:1, run:2),
    // not replay a capped `run:1` the way the binary 0/1 counter did.
    for (let i = 0; i < 3; i += 1) {
      await runOnce();
      // The just-linked run failed; the card stays re-runnable.
      const linked = cards.get(card.id).execution!.orgTaskId;
      fake.tasks.get(linked)!.status = 'failed';
    }

    const keys = fake.created.map(t => (t as { idempotencyKey?: string }).idempotencyKey).sort();
    expect(keys).toEqual([
      `board:${card.id}:run:0`,
      `board:${card.id}:run:1`,
      `board:${card.id}:run:2`,
    ]);
    // All three runs started on the worker, including the third (the one the old
    // counter silently dropped).
    expect(enqueued.enqueued).toHaveLength(3);
  });

  it('re-claims a run rejected back to pending instead of blocking the card (A-2)', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'reject + re-run',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    const enqueued = worker();
    const deps = { board: cards, org: fake.org, executor, worker: enqueued };

    const first = await runBoardTask(deps, card.id, { repo: '/tmp/repo' });
    const orgTaskId = first.execution!.orgTaskId;
    // A reviewer rejects the run: it is put back to pending (the card stays
    // re-runnable). Before A-2 a re-run saw a non-terminal linked task and threw
    // "active run" — a rejected card had no way to run again.
    fake.tasks.get(orgTaskId)!.status = 'pending';

    const second = await runBoardTask(deps, card.id, { repo: '/tmp/repo' });
    // The same run is re-claimed (not a fresh task) and re-queued.
    expect(second.execution!.orgTaskId).toBe(orgTaskId);
    expect(enqueued.enqueued).toContain(orgTaskId);
    expect(fake.created).toHaveLength(1);
  });
});

describe('syncBoardTask', () => {
  it('projects awaiting_decision into in_review with evidence', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'needs a decision',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    await runBoardTask({ board: cards, org: fake.org, executor }, card.id, { repo: '/tmp/repo' });
    fake.tasks.get('org-t-1')!.status = 'awaiting_decision';

    const synced = syncBoardTask({ board: cards, org: fake.org }, card.id);
    expect(synced.task.status).toBe('in_review');
    expect(synced.orgStatus).toBe('awaiting_decision');
    expect(synced.task.evidence).toContain('awaiting_decision');
  });

  it('refuses a card with no run', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({ title: 'no run' });
    expect(() => syncBoardTask({ board: cards, org: fake.org }, card.id)).toThrow(/no linked run/);
  });

  function runsWithOutput(orgTaskId: string, output: string, outputTruncated = false): ApolloRunStore {
    return {
      listRuns: () => [
        {
          id: `${orgTaskId}:codex`,
          orgTaskId,
          runtimeId: 'codex',
          roleId: null,
          status: 'failed',
          command: 'codex …',
          runtimeVersion: null,
          usage: { inputTokens: null, outputTokens: null, costUsd: null },
          artifacts: {
            output,
            outputTruncated,
            exitCode: 1,
            signal: null,
            timedOut: false,
            cancelled: false,
            startedAt: '2026-12-05T00:00:00.000Z',
            completedAt: '2026-12-05T00:00:01.000Z',
            durationMs: 1000,
          },
          createdAt: '2026-12-05T00:00:00.000Z',
          updatedAt: '2026-12-05T00:00:01.000Z',
        },
      ],
    } as unknown as ApolloRunStore;
  }

  it('surfaces the run output tail in evidence when a run store is wired', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'flaky',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    await runBoardTask({ board: cards, org: fake.org, executor }, card.id, { repo: '/tmp/repo' });
    const orgTask = fake.tasks.get('org-t-1')!;
    orgTask.status = 'failed';
    const cause = 'model endpoint timed out: connect ETIMEDOUT';

    const synced = syncBoardTask(
      { board: cards, org: fake.org, runs: runsWithOutput(orgTask.id, cause) },
      card.id,
    );
    expect(synced.task.evidence).toContain('output:');
    expect(synced.task.evidence).toContain(cause);
  });

  it('truncates a long run output to its tail and flags it', async () => {
    const fake = fakeOrg();
    const cards = board();
    const card = await cards.create({
      title: 'noisy',
      assignee: { type: 'agent', id: 'tst001', name: 'Coder' },
    });
    await runBoardTask({ board: cards, org: fake.org, executor }, card.id, { repo: '/tmp/repo' });
    const orgTask = fake.tasks.get('org-t-1')!;
    orgTask.status = 'failed';
    const output = `HEAD-UNIQUE-TOKEN${'X'.repeat(3000)}`;

    const synced = syncBoardTask(
      { board: cards, org: fake.org, runs: runsWithOutput(orgTask.id, output) },
      card.id,
    );
    expect(synced.task.evidence).toContain('output (tail):');
    expect(synced.task.evidence).toContain('…');
    expect(synced.task.evidence).not.toContain('HEAD-UNIQUE-TOKEN');
    expect(synced.task.evidence).toContain('X'.repeat(200));
  });
});
