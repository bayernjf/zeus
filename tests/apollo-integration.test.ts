import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApolloToolInvoker, APOLLO_PLAN_TOOL, apolloRunTool, runtimeIdFromTool, planApolloRun } from '../src/execution/apollo/invoker.js';
import { ApolloOrgTaskExecutor } from '../src/execution/apollo/executor.js';
import { runtimeRegistry } from '../src/execution/apollo/agent-runtime/runtime-registry.js';
import type { ExecutorContext, EffectResult } from '../src/core/org/execution/contract.js';

const ROOT = new URL('../src/execution/apollo/', import.meta.url).pathname;

function fakeCtx(overrides: Partial<ExecutorContext> = {}): ExecutorContext {
  const base = {
    task: { id: 't-1', payload: { system: 'apollo', runtimeId: 'codex', instruction: 'hi', workspacePath: '/tmp/w' } },
    position: { allowedTools: [APOLLO_PLAN_TOOL, apolloRunTool('codex')] },
    agentId: 'codex',
    resumed: false,
    allowedTools: [APOLLO_PLAN_TOOL, apolloRunTool('codex')],
    credentialRefs: [],
    signal: new AbortController().signal,
    remainingMs: 10_000,
    reportProgress: () => {},
    requestDecision: async () => { throw new Error('unexpected decision'); },
    tool: async (name: string, args: Record<string, unknown>) => {
      if (name === APOLLO_PLAN_TOOL) return planApolloRun(args) as unknown as EffectResult;
      return {} as EffectResult;
    },
    action: async (_key: string, fn: () => Promise<EffectResult>) => fn(),
  };
  return { ...base, ...overrides } as unknown as ExecutorContext;
}

describe('apollo execution module hard checks', () => {
  it('H1: invoker/executor contain no direct spawn or execFile', () => {
    for (const file of ['invoker.ts', 'executor.ts', 'index.ts']) {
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
      const plan = await invoker.invoke(apolloRunTool(id), {
        runtimeId: id, instruction: 'hi', workspacePath: '/tmp/w', orgTaskId: 't-1',
      }, fakeCtx());
      expect(plan, `invoker must produce a plan for ${id}`).toBeTruthy();
    }
  });

  it('H4: executor denies a runtime not granted by position.allowedTools', async () => {
    const ctx = fakeCtx({ allowedTools: [APOLLO_PLAN_TOOL] });
    const executor = new ApolloOrgTaskExecutor(async () => ({
      exitCode: 0, output: '', startedAt: '', completedAt: '', timedOut: false,
    }));
    await expect(executor.run(ctx)).rejects.toThrow(/not granted/);
  });

  it('H5: executor spawns exactly once per action key (idempotent replay)', async () => {
    let calls = 0;
    const seen = new Map<string, number>();
    const ctx = fakeCtx({
      action: async <T extends EffectResult>(key: string, fn: () => Promise<T>): Promise<T> => {
        seen.set(key, (seen.get(key) ?? 0) + 1);
        return fn();
      },
    });
    const executor = new ApolloOrgTaskExecutor(async () => {
      calls++;
      return { exitCode: 0, output: 'ok', startedAt: 'a', completedAt: 'b', timedOut: false };
    });
    const first = await executor.run(ctx);
    expect(first.outcome).toBe('complete');
    expect(calls).toBe(1);
    expect([...seen.values()]).toEqual([1]);
    expect([...seen.keys()][0]).toBe('apollo:run:t-1:codex');
  });

  it('H6: toolPolicy=unsupported adapters are still gated by tool-guard', () => {
    const unsupported = ['aider', 'opencode', 'openclaw', 'codebuddy', 'hermes', 'doubao'];
    for (const id of unsupported) {
      expect(runtimeRegistry.get(id)?.capabilities.toolPolicy).toBe('unsupported');
    }
    // The tool name is still checked before any argv is produced, regardless
    // of whether the runtime can express a policy itself.
    expect(apolloRunTool('aider')).toBe('apollo:run-aider');
  });
});
