/**
 * Apollo execution module — hard checks.
 *
 * These drive the real runner (`runTask`) with the real DecisionService and
 * DEFAULT_POLICY_V1 wherever authorization is the subject, so tool-guard,
 * grade-guard and the decision checkpoint are exercised as the framework
 * actually enforces them rather than through a permissive fake context.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ApolloToolInvoker,
  APOLLO_PLAN_TOOL,
  apolloRunTool,
  runtimeIdFromTool,
  planApolloRun,
} from '../src/execution/apollo/invoker.js';
import { ApolloOrgTaskExecutor, type ApolloSpawn } from '../src/execution/apollo/executor.js';
import { requiredGradeForRun } from '../src/execution/apollo/authority.js';
import { runtimeRegistry } from '../src/execution/apollo/agent-runtime/runtime-registry.js';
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
  actionStore?: InMemoryActionStore;
  resumed?: boolean;
  lastDecision?: DecisionRecord;
  /** Task worktree path; null models a task that runs without isolation. */
  workspacePath?: string | null;
  /** Payload override for the rejection cases. */
  payload?: Json;
  invoker?: ToolInvoker;
}

function apolloParams(opts: ApolloRunOptions): RunTaskParams {
  const runTool = apolloRunTool(opts.runtimeId);
  return {
    task: makeTask(
      opts.payload ?? apolloPayload(opts.runtimeId),
      opts.workspacePath === undefined ? '/tmp/w' : opts.workspacePath,
    ),
    position: makePosition(opts.allowedTools ?? [APOLLO_PLAN_TOOL, runTool], opts.decisionScope ?? 'D2'),
    agentId: 'agent-1',
    executor: new ApolloOrgTaskExecutor(opts.spawn),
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

  it('H6: toolPolicy=unsupported adapters stay behind tool-guard and grade D3', () => {
    for (const id of ['aider', 'opencode', 'openclaw', 'codebuddy', 'hermes', 'doubao']) {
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
      position: makePosition([apolloRunTool('codex')], 'D0'),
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
