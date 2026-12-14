/**
 * Apollo execution module — hard checks.
 *
 * These drive the real runner (`runTask`) with the real DecisionService and
 * DEFAULT_POLICY_V1 wherever authorization is the subject, so tool-guard,
 * grade-guard and the decision checkpoint are exercised as the framework
 * actually enforces them rather than through a permissive fake context.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  ApolloToolInvoker,
  APOLLO_PLAN_TOOL,
  apolloRunTool,
  runtimeIdFromTool,
  planApolloRun,
} from '../src/execution/apollo/invoker.js';
import {
  APOLLO_RUN_OUTPUT_LIMIT,
  ApolloOrgTaskExecutor,
  type ApolloExecutorOptions,
  type ApolloSpawn,
} from '../src/execution/apollo/executor.js';
import { requiredGradeForRun } from '../src/execution/apollo/authority.js';
import { runtimeRegistry } from '../src/execution/apollo/agent-runtime/runtime-registry.js';
import { SqliteApolloRunStore, type ApolloRunRecord } from '../src/execution/apollo/store/run-evidence.js';
import { openSqlite, migrate } from '../src/core/persistence/index.js';
import {
  InMemoryActionStore,
  runTask,
  type DecisionPort,
  type ExecutorContext,
  type OrgTaskExecutorV2,
  type RunTaskParams,
  type ToolInvoker,
} from '../src/core/org/execution/index.js';
import { GRADE_RAISE_ARG } from '../src/core/org/sop/catalog.js';
import { DecisionService } from '../src/core/decision-service/service.js';
import { MemoryDecisionStore } from '../src/core/decision-service/store.js';
import { DecisionAuditChain } from '../src/core/audit/audit-chain.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryPolicyStore } from '../src/core/grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../src/core/grading/default-policy.js';
import type { DecisionRecord } from '../src/core/decision-service/types.js';
import type { Json, OrgTask, Position } from '../src/core/org/types.js';
import type { Grade } from '../src/core/types.js';

const ROOT = new URL('../src/execution/apollo/', import.meta.url).pathname;
const NOW = '2026-12-05T00:00:00.000Z';
const NO_RETRY = { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 } as const;

function makeDecisions(): DecisionService {
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  return new DecisionService({
    policyStore,
    recordStore: new MemoryDecisionStore(),
    audit: new DecisionAuditChain(new Ed25519MemorySigner('apollo-integration-test')),
  });
}

/** Counts checkpoints so a test can assert that none was created. */
function countingDecisions(): { port: DecisionPort; created: number } {
  const service = makeDecisions();
  const counter = { port: null as unknown as DecisionPort, created: 0 };
  counter.port = {
    async createDecision(req) {
      counter.created += 1;
      return service.createDecision(req);
    },
  };
  return counter;
}

function makePosition(allowedTools: string[], decisionScope: Grade = 'D2'): Position {
  return {
    format: 'zeus-position',
    version: 1,
    id: 'pos:apollo',
    organizationId: 'org:test',
    departmentId: 'dept:eng',
    name: 'apollo runner',
    responsibilities: [],
    requiredSkills: ['eng'],
    allowedTools,
    decisionScope,
    agentId: 'agent-1',
    createdAt: NOW,
  };
}

function makeTask(payload: Json, workspacePath?: string | null): OrgTask {
  return {
    format: 'zeus-org-task',
    version: 1,
    id: 'task-1',
    organizationId: 'org:test',
    title: 'apollo run',
    payload,
    positionId: 'pos:apollo',
    assignedAgentId: 'agent-1',
    status: 'running',
    transitions: [],
    ...(workspacePath ? { workspacePath } : {}),
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function apolloPayload(runtimeId: string): Json {
  return {
    system: 'apollo',
    runtimeId,
    instruction: 'write a file',
  };
}

function recordingSpawn(): { spawn: ApolloSpawn; calls: { command: string[]; cwd: string }[] } {
  const calls: { command: string[]; cwd: string }[] = [];
  const spawn: ApolloSpawn = async (command, opts) => {
    calls.push({ command, cwd: opts.cwd });
    return { exitCode: 0, output: 'ok', startedAt: 'a', completedAt: 'b', timedOut: false };
  };
  return { spawn, calls };
}

interface ApolloRunOptions {
  runtimeId: string;
  spawn: ApolloSpawn;
  decisions: DecisionPort;
  allowedTools?: string[];
  decisionScope?: Grade;
  /** Phase-3 §3: resolved SKILL.md Instructions carried on the run target. */
  skillInstructions?: readonly string[];
  actionStore?: InMemoryActionStore;
  resumed?: boolean;
  lastDecision?: DecisionRecord;
  /** Task worktree path; null models a task that runs without isolation. */
  workspacePath?: string | null;
  /** Payload override for the rejection cases. */
  payload?: Json;
  invoker?: ToolInvoker;
  /** Host-injected evidence store / budget resolver. */
  executorOptions?: ApolloExecutorOptions;
}

function apolloParams(opts: ApolloRunOptions): RunTaskParams {
  const runTool = apolloRunTool(opts.runtimeId);
  return {
    task: makeTask(
      opts.payload ?? apolloPayload(opts.runtimeId),
      opts.workspacePath === undefined ? '/tmp/w' : opts.workspacePath,
    ),
    target: {
      ...makePosition(opts.allowedTools ?? [APOLLO_PLAN_TOOL, runTool], opts.decisionScope ?? 'D2'),
      ...(opts.skillInstructions ? { skillInstructions: opts.skillInstructions } : {}),
    },
    agentId: 'agent-1',
    executor: new ApolloOrgTaskExecutor(opts.spawn, opts.executorOptions ?? {}),
    decisions: opts.decisions,
    toolInvoker: opts.invoker ?? (new ApolloToolInvoker() as ToolInvoker),
    deadlineMs: 60_000,
    retryPolicy: { ...NO_RETRY },
    ...(opts.actionStore ? { actionStore: opts.actionStore } : {}),
    ...(opts.resumed ? { resumed: true } : {}),
    ...(opts.lastDecision ? { lastDecision: opts.lastDecision } : {}),
  };
}

function recordingInvoker(): { invoker: ToolInvoker; calls: { tool: string; args: Record<string, unknown> }[] } {
  const inner = new ApolloToolInvoker();
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    invoker: {
      async invoke(tool, args, ctx) {
        calls.push({ tool, args });
        return inner.invoke(tool, args, ctx);
      },
    },
  };
}

const dbDirs: string[] = [];

afterEach(() => {
  while (dbDirs.length > 0) {
    const dir = dbDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function freshRunStore(): { db: DatabaseSync; store: SqliteApolloRunStore } {
  const dir = mkdtempSync(join(tmpdir(), 'zeus-apollo-exec-'));
  dbDirs.push(dir);
  const db = openSqlite(join(dir, 'zeus.sqlite'));
  migrate(db);
  return { db, store: new SqliteApolloRunStore(db) };
}

function priorRun(overrides: Partial<ApolloRunRecord> = {}): ApolloRunRecord {
  return {
    id: 'task-1:prior',
    orgTaskId: 'task-1',
    runtimeId: 'codex',
    roleId: null,
    status: 'done',
    command: 'codex exec',
    runtimeVersion: null,
    usage: { inputTokens: null, outputTokens: null, costUsd: null },
    artifacts: {
      output: '',
      outputTruncated: false,
      exitCode: 0,
      signal: null,
      timedOut: false,
      cancelled: false,
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:01.000Z',
      durationMs: 1000,
    },
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:01.000Z',
    ...overrides,
  };
}

describe('apollo execution module hard checks', () => {
  it('H1: invoker/executor/authority contain no direct spawn or execFile', () => {
    for (const file of ['invoker.ts', 'executor.ts', 'authority.ts', 'index.ts']) {
      const raw = readFileSync(join(ROOT, file), 'utf8');
      const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // Hard constraint is about OS process spawning: no node:child_process
      // import and no bare spawn/execFile call. The injected `this.spawn(...)`
      // adapter is the allowed boundary — host supplies it and executor
      // invokes it only inside ctx.action.
      expect(code, `${file} must not import node:child_process`).not.toMatch(/from\s+['"]node:child_process['"]/);
      expect(code, `${file} must not call bare spawn/execFile`).not.toMatch(/(?<!this\.)\b(spawn|execFile)\s*\(/);
    }
  });

  it('H2: planApolloRun produces argv only, never executes it', () => {
    const plan = planApolloRun({
      runtimeId: 'codex',
      instruction: 'write a file',
      workspacePath: '/tmp/w',
      orgTaskId: 't-1',
      policy: { readOnly: true },
    });
    expect(plan.command[0]).toBe('codex');
    expect(plan.kind).toBe('run-request');
    expect(plan.specVersion).toBe('tier0.apollo-execution/v0');
  });

  it('H3: all nine adapters are reachable through the invoker boundary', async () => {
    const invoker = new ApolloToolInvoker();
    const ids = ['codex', 'claude-code', 'aider', 'opencode', 'openclaw', 'codebuddy', 'hermes', 'doubao', 'auriga'];
    for (const id of ids) {
      expect(runtimeRegistry.get(id), `missing adapter ${id}`).toBeDefined();
      expect(runtimeIdFromTool(apolloRunTool(id))).toBe(id);
      const plan = await invoker.invoke(
        apolloRunTool(id),
        { runtimeId: id, instruction: 'hi', workspacePath: '/tmp/w', orgTaskId: 't-1' },
        {} as ExecutorContext,
      );
      expect(plan, `invoker must produce a plan for ${id}`).toBeTruthy();
    }
  });

  it('H3b: a profile-named tool plans against the adapter given in argv', async () => {
    // The position grants `apollo:run-doubao-agent` (the profile id), but there
    // is no adapter of that name: only argv knows the base agent.
    const invoker = new ApolloToolInvoker();
    const plan = await invoker.invoke(
      apolloRunTool('doubao-agent'),
      { runtimeId: 'doubao', instruction: 'hi', workspacePath: '/tmp/w', orgTaskId: 't-1' },
      {} as ExecutorContext,
    );
    expect((plan as { runtime: { id: string } }).runtime.id).toBe('doubao');
  });

  it('H4: a position without apollo:run-<id> is denied by tool-guard', async () => {
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(
      apolloParams({
        runtimeId: 'codex',
        spawn,
        decisions: makeDecisions(),
        allowedTools: [APOLLO_PLAN_TOOL],
      }),
    );
    expect(r.outcome).toBe('failed');
    if (r.outcome === 'failed') expect(r.failureKind).toBe('tool_denied');
    expect(calls).toEqual([]);
  });

  it('H5: replay returns the stored spawn result instead of starting a second CLI run', async () => {
    const { spawn, calls } = recordingSpawn();
    const decisions = makeDecisions();
    const store = new InMemoryActionStore();
    const first = await runTask(apolloParams({ runtimeId: 'codex', spawn, decisions, actionStore: store }));
    expect(first.outcome).toBe('complete');
    expect(calls).toHaveLength(1);
    const second = await runTask(apolloParams({ runtimeId: 'codex', spawn, decisions, actionStore: store }));
    expect(second.outcome).toBe('complete');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.cwd).toBe('/tmp/w');
  });

  it('H7: resolved skill Instructions prefix the instruction handed to the adapter', async () => {
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(
      apolloParams({
        runtimeId: 'codex',
        spawn,
        decisions: makeDecisions(),
        skillInstructions: ['Follow the docs checklist.', 'Cite every claim.'],
      }),
    );
    expect(r.outcome).toBe('complete');
    expect(calls).toHaveLength(1);
    const argv = calls[0]!.command.join(' ');
    expect(argv).toContain('Follow the docs checklist.');
    expect(argv).toContain('Cite every claim.');
    expect(argv.indexOf('Follow the docs checklist.')).toBeLessThan(argv.indexOf('write a file'));
  });

  it('H6: toolPolicy=unsupported adapters stay behind tool-guard and grade D3', () => {
    for (const id of ['aider', 'opencode', 'openclaw', 'hermes']) {
      const adapter = runtimeRegistry.get(id);
      expect(adapter, `missing adapter ${id}`).toBeDefined();
      expect(adapter?.capabilities.toolPolicy).toBe('unsupported');
      // zeus cannot bound what the CLI may do, so the run is graded D3 and the
      // tool name is still checked before any argv is produced.
      expect(requiredGradeForRun(adapter!).grade).toBe('D3');
      expect(apolloRunTool(id)).toBe(`apollo:run-${id}`);
    }
  });
});

describe('apollo grade gating', () => {
  it('H8a: a verified native runtime runs autonomously on a D2 position', async () => {
    const { spawn, calls } = recordingSpawn();
    const decisions = countingDecisions();
    const r = await runTask(apolloParams({ runtimeId: 'codex', spawn, decisions: decisions.port }));
    expect(r.outcome).toBe('complete');
    expect(decisions.created).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('H8b: a candidate runtime parks on a D3 checkpoint and never spawns', async () => {
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(apolloParams({ runtimeId: 'aider', spawn, decisions: makeDecisions() }));
    expect(r.outcome).toBe('awaiting_decision');
    if (r.outcome === 'awaiting_decision') {
      expect(r.decision.grade).toBe('D3');
      expect(r.decision.status).toBe('blocked');
    }
    expect(calls).toEqual([]);
  });

  it('H8c: an unsupported tool policy parks on a D3 checkpoint', async () => {
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(apolloParams({ runtimeId: 'opencode', spawn, decisions: makeDecisions() }));
    expect(r.outcome).toBe('awaiting_decision');
    if (r.outcome === 'awaiting_decision') expect(r.decision.grade).toBe('D3');
    expect(calls).toEqual([]);
  });

  it('H8d: a D3 position covers a D3 run without a checkpoint', async () => {
    const { spawn, calls } = recordingSpawn();
    const decisions = countingDecisions();
    const r = await runTask(
      apolloParams({ runtimeId: 'aider', spawn, decisions: decisions.port, decisionScope: 'D3' }),
    );
    expect(r.outcome).toBe('complete');
    expect(decisions.created).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('H8e: resume after approval runs once and replays the decided checkpoint', async () => {
    const { spawn, calls } = recordingSpawn();
    const decisions = makeDecisions();
    const store = new InMemoryActionStore();
    const first = await runTask(apolloParams({ runtimeId: 'aider', spawn, decisions, actionStore: store }));
    expect(first.outcome).toBe('awaiting_decision');
    expect(calls).toEqual([]);
    const decisionId = first.outcome === 'awaiting_decision' ? first.decision.id : '';
    const approved = await decisions.approve(decisionId, {
      decision: 'approve',
      approver: 'owner',
      comment: 'ok',
    });
    const second = await runTask(
      apolloParams({
        runtimeId: 'aider',
        spawn,
        decisions,
        actionStore: store,
        resumed: true,
        lastDecision: approved,
      }),
    );
    expect(second.outcome).toBe('complete');
    expect(calls).toHaveLength(1);
  });

  it('H9: grade-guard fails closed when a raise exceeds the position scope', async () => {
    // Framework backstop, independent of apollo code: an executor that reaches
    // for a D2-graded tool call from a D0 position without an approved decision
    // is refused, never silently downgraded.
    const executor: OrgTaskExecutorV2 = {
      run: async ctx => {
        await ctx.tool(apolloRunTool('codex'), { [GRADE_RAISE_ARG]: 'D2' });
        return { outcome: 'complete' };
      },
    };
    const r = await runTask({
      task: makeTask({}),
      target: makePosition([apolloRunTool('codex')], 'D0'),
      agentId: 'agent-1',
      executor,
      decisions: makeDecisions(),
      toolInvoker: new ApolloToolInvoker() as ToolInvoker,
      deadlineMs: 60_000,
      retryPolicy: { ...NO_RETRY },
    });
    expect(r.outcome).toBe('failed');
    if (r.outcome === 'failed') expect(r.failureKind).toBe('tool_denied');
  });
});

describe('apollo worktree enforcement', () => {
  it('H7a: a payload-supplied workspacePath is rejected', async () => {
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(
      apolloParams({
        runtimeId: 'codex',
        spawn,
        decisions: makeDecisions(),
        payload: { system: 'apollo', runtimeId: 'codex', instruction: 'write a file', workspacePath: '/etc' },
      }),
    );
    expect(r.outcome).toBe('failed');
    if (r.outcome === 'failed') {
      expect(r.failureKind).toBe('business');
      expect(r.error).toMatch(/must not carry workspacePath/);
    }
    expect(calls).toEqual([]);
  });

  it('H7b: a task without an acquired worktree fails closed', async () => {
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(
      apolloParams({ runtimeId: 'codex', spawn, decisions: makeDecisions(), workspacePath: null }),
    );
    expect(r.outcome).toBe('failed');
    if (r.outcome === 'failed') {
      expect(r.failureKind).toBe('business');
      expect(r.error).toMatch(/isolated task worktree/);
    }
    expect(calls).toEqual([]);
  });

  it('H7c: the run uses the acquired task worktree', async () => {
    const { spawn, calls } = recordingSpawn();
    const invoker = recordingInvoker();
    const workspacePath = '/tmp/zeus-worktrees/org-test/task-1';
    const r = await runTask(
      apolloParams({ runtimeId: 'codex', spawn, decisions: makeDecisions(), workspacePath, invoker: invoker.invoker }),
    );
    expect(r.outcome).toBe('complete');
    expect(invoker.calls[0]?.tool).toBe('apollo:run-codex');
    expect(invoker.calls[0]?.args.workspacePath).toBe(workspacePath);
    expect(calls[0]?.cwd).toBe(workspacePath);
  });
});

describe('apollo run evidence and budget', () => {
  it('E1: persists the run, its usage and its lifecycle events on success', async () => {
    const { db, store } = freshRunStore();
    const spawn: ApolloSpawn = async () => ({
      exitCode: 0,
      output: 'ok',
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:02.000Z',
      timedOut: false,
      runtimeVersion: '1.2.3',
      usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5 },
    });
    const r = await runTask(
      apolloParams({ runtimeId: 'codex', spawn, decisions: makeDecisions(), executorOptions: { runs: store } }),
    );
    expect(r.outcome).toBe('complete');
    const runs = store.listRuns('task-1');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('done');
    expect(runs[0]?.usage).toEqual({ inputTokens: 10, outputTokens: 20, costUsd: 0.5 });
    expect(runs[0]?.runtimeVersion).toBe('1.2.3');
    expect(runs[0]?.artifacts.durationMs).toBe(2000);
    expect(store.listEvents('task-1:codex').map(event => event.type)).toEqual(['started', 'completed']);
    db.close();
  });

  it('E2: records a failed run before settling the task as a business failure', async () => {
    const { db, store } = freshRunStore();
    const spawn: ApolloSpawn = async () => ({
      exitCode: 1,
      output: 'boom',
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:01.000Z',
      timedOut: false,
    });
    const r = await runTask(
      apolloParams({ runtimeId: 'codex', spawn, decisions: makeDecisions(), executorOptions: { runs: store } }),
    );
    expect(r.outcome).toBe('failed');
    if (r.outcome === 'failed') expect(r.failureKind).toBe('business');
    expect(store.listRuns('task-1')[0]?.status).toBe('failed');
    expect(store.listEvents('task-1:codex').map(event => event.type)).toEqual(['started', 'failed']);
    db.close();
  });

  it('E3: refuses to start when the task is already over budget', async () => {
    const { db, store } = freshRunStore();
    store.recordRun(priorRun({ usage: { inputTokens: 10, outputTokens: null, costUsd: 2 } }));
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(
      apolloParams({
        runtimeId: 'codex',
        spawn,
        decisions: makeDecisions(),
        executorOptions: { runs: store, budget: () => ({ maxCostUsd: 1 }) },
      }),
    );
    expect(r.outcome).toBe('failed');
    if (r.outcome === 'failed') {
      expect(r.failureKind).toBe('business');
      expect(r.error).toMatch(/budget exceeded/);
    }
    expect(calls).toEqual([]);
    db.close();
  });

  it('E4: does not refuse when the exceeded dimension was never reported', async () => {
    const { db, store } = freshRunStore();
    store.recordRun(priorRun());
    const { spawn, calls } = recordingSpawn();
    const r = await runTask(
      apolloParams({
        runtimeId: 'codex',
        spawn,
        decisions: makeDecisions(),
        executorOptions: { runs: store, budget: () => ({ maxCostUsd: 0.0001 }) },
      }),
    );
    expect(r.outcome).toBe('complete');
    expect(calls).toHaveLength(1);
    db.close();
  });

  it('E5: writes evidence once across a replay', async () => {
    const { db, store } = freshRunStore();
    const { spawn, calls } = recordingSpawn();
    const decisions = makeDecisions();
    const actionStore = new InMemoryActionStore();
    const opts = {
      runtimeId: 'codex',
      spawn,
      decisions,
      actionStore,
      executorOptions: { runs: store },
    };
    const first = await runTask(apolloParams(opts));
    const second = await runTask(apolloParams(opts));
    expect(first.outcome).toBe('complete');
    expect(second.outcome).toBe('complete');
    expect(calls).toHaveLength(1);
    expect(store.listRuns('task-1')).toHaveLength(1);
    expect(store.listEvents('task-1:codex')).toHaveLength(2);
    db.close();
  });

  it('E6: returns evidence and budget status when no store is wired', async () => {
    const spawn: ApolloSpawn = async () => ({
      exitCode: 0,
      output: 'ok',
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:01.000Z',
      timedOut: false,
      usage: { inputTokens: 1, outputTokens: 2, costUsd: 3 },
    });
    const r = await runTask(apolloParams({ runtimeId: 'codex', spawn, decisions: makeDecisions() }));
    expect(r.outcome).toBe('complete');
    if (r.outcome === 'complete') {
      const result = r.result as { runId?: string; usage?: unknown; budget?: { configured: boolean } };
      expect(result.runId).toBe('task-1:codex');
      expect(result.usage).toEqual({ inputTokens: 1, outputTokens: 2, costUsd: 3 });
      expect(result.budget?.configured).toBe(false);
    }
  });

  it('E7: bounds the persisted output', async () => {
    const { db, store } = freshRunStore();
    const spawn: ApolloSpawn = async () => ({
      exitCode: 0,
      output: 'x'.repeat(APOLLO_RUN_OUTPUT_LIMIT + 10),
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:01.000Z',
      timedOut: false,
    });
    await runTask(
      apolloParams({ runtimeId: 'codex', spawn, decisions: makeDecisions(), executorOptions: { runs: store } }),
    );
    const [stored] = store.listRuns('task-1');
    expect(stored?.artifacts.output).toHaveLength(APOLLO_RUN_OUTPUT_LIMIT);
    expect(stored?.artifacts.outputTruncated).toBe(true);
    db.close();
  });
});
