import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { OversightDesk } from '../src/oversight/oversight.js';
import { Orchestrator } from '../src/core/orchestrator/orchestrator.js';
import type { DagRunner } from '../src/core/orchestrator/dag-runner.js';
import type { DispatchPort, TargetLookup } from '../src/core/orchestrator/types.js';
import type { DispatchRequest, DispatchResult } from '../src/dispatch/dispatcher.js';
import type { A2AEvent, Task } from '../src/a2a/types.js';
import {
  bootRuntime,
  concurrencyBootOptions,
  RuntimeBootError,
  resolveAuditConfig,
  resolveConcurrencyConfig,
} from '../src/state/boot.js';
import { DEFAULT_AUDIT_KEEP, DEFAULT_AUDIT_MAX_BYTES, readAuditLog } from '../src/dispatch/audit.js';
import { runtimeStats } from '../src/state/stats.js';
import {
  FileRuntimeStateStore,
  collectRuntimeState,
} from '../src/state/runtime-state.js';

function cardFor(name: string) {
  return {
    name,
    url: `http://127.0.0.1/${name}/api/a2a/tasks`,
    version: '0.1.0',
    provider: { organization: 'bayjf' },
    capabilities: { streaming: true, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [{ id: `skill-${name}`, name, description: '', tags: [] }],
    authentication: { schemes: ['bearer'] },
    preferredTransport: 'JSONRPC',
    'x-zeus-handshake': { version: '1', swornTo: 'zeus', domain: 'test-domain', dataDomains: ['personal', 'enterprise'], dataPolicy: 'read-task-scope', reportBack: true, escalationPolicy: 'auto' },
  };
}
const mockFetch = (name: string) =>
  (async () =>
    new Response(JSON.stringify(cardFor(name)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

function stanceResult(executor: string, stance: string): DispatchResult {
  const task: Task = {
    kind: 'task', id: `${executor}-t`, contextId: 'ctx', status: { state: 'completed' },
    artifacts: [{ artifactId: 'a', name: 'r', parts: [{ kind: 'data', data: { stance } }] }],
  };
  const event: A2AEvent = {
    kind: 'status-update', taskId: task.id, contextId: 'ctx', status: { state: 'completed' }, final: true,
  };
  return { ok: true, task, events: [event], injectedHits: [] };
}
const portFor = (routes: Record<string, DispatchResult>): DispatchPort => ({
  async dispatch(req: DispatchRequest) {
    return routes[req.executor!]!;
  },
  async cancel() {},
});
const emptyLookup: TargetLookup = { findBySkill: () => [] };

// M-10: a live foreign process holding the state lock, in the exact on-disk
// format ProcessLock publishes.
const HOLDER_SOURCE = `
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const dir = process.env.LOCK_DIR;
fs.mkdirSync(dir, { recursive: false, mode: 0o700 });
fs.writeFileSync(dir + '/owner.json', JSON.stringify({
  pid: process.pid,
  host: os.hostname(),
  startedAt: new Date().toISOString(),
  instanceId: crypto.randomUUID(),
}), { mode: 0o600 });
process.stdout.write('ready');
setTimeout(() => {}, 1_000_000);
`;

function spawnHolder(lockPath: string): ChildProcess {
  return spawn(process.execPath, ['-e', HOLDER_SOURCE], {
    env: { ...process.env, LOCK_DIR: lockPath },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}

function waitForReady(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('lock holder never reported ready'));
    }, 5_000);
    child.stdout!.on('data', chunk => {
      if (String(chunk).includes('ready')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function exitOf(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.on('close', () => resolve());
    child.on('error', reject);
  });
}

describe('E5.3 bootRuntime assembly', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'zeus-boot-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('assembles all four components and stays in-memory without stateFile', async () => {
    const runtime = await bootRuntime();
    expect(runtime.stateFile).toBeNull();
    expect(runtime.restoredFromSnapshot).toBe(false);
    expect(runtime.snapshot).toBeNull();
    // no-op, must not throw or create files
    await runtime.saveState();
    expect(runtime.registry.listAll()).toEqual([]);
    expect(runtime.oversight.list()).toEqual([]);
  });

  it('reports first boot when the state file does not exist yet, then persists on saveState', async () => {
    const file = join(dir, 'runtime-state.json');
    const first = await bootRuntime({ stateFile: file, fetchImpl: mockFetch('loom') });
    expect(first.restoredFromSnapshot).toBe(false);
    await first.registry.register('http://x/loom/api/a2a/agent-card');
    first.oversight.importState([
      {
        id: 'esc-1', kind: 'task-input', runId: 'r1', executor: 'loom', skill: 's1',
        taskId: 'task-1', dataDomain: 'personal', reason: 'need approval', options: ['proceed'],
        status: 'pending', createdAt: '2026-09-22T00:00:00.000Z',
      },
    ]);
    await first.saveState();

    const second = await bootRuntime({ stateFile: file, fetchImpl: mockFetch('unused') });
    expect(second.restoredFromSnapshot).toBe(true);
    expect(second.registry.list().map(v => v.card.name)).toEqual(['loom']);
    expect(second.oversight.list().map(e => e.id)).toEqual(['esc-1']);
  });

  it('restores orchestrator intents so a replayed fan-out is zero-dispatch after restart', async () => {
    const file = join(dir, 'nested', 'state.json');

    // Seed a snapshot built the same way a live runtime would produce it.
    const registry = new ExecutorRegistry(mockFetch('loom'));
    await registry.register('http://x/loom/api/a2a/agent-card');
    const oversight = new OversightDesk();
    const port = portFor({ loom: stanceResult('loom', 'go') });
    const orchestrator = new Orchestrator(emptyLookup, port, {
      newIntentId: () => 'i1',
      newRunId: () => 'r1',
    });
    await orchestrator.fanOut({
      intentId: 'intent-restore', skill: 's', executors: ['loom'], params: {}, dataDomain: 'personal',
    });
    const store = new FileRuntimeStateStore(file);
    await store.save(collectRuntimeState({ registry, oversight, orchestrator, dagRunner: {} as DagRunner }));

    // Fresh boot from disk; the assembled dispatcher has no live executor but a
    // replayed intent must never reach it.
    const restored = await bootRuntime({ stateFile: file, fetchImpl: mockFetch('unused') });
    expect(restored.snapshot?.orchestrator.intents).toHaveLength(1);
    expect(restored.orchestrator.getIntent('intent-restore')?.status).toBe('completed');
    const replay = await restored.orchestrator.fanOut({
      intentId: 'intent-restore', skill: 's', executors: ['loom'], params: {}, dataDomain: 'personal',
    });
    expect(replay.replayed).toBe(true);
    expect(replay.status).toBe('completed');
  });

  it('rejects a corrupt snapshot during boot as a configuration fact, not a bug', async () => {
    const file = join(dir, 'bad.json');
    await writeFile(file, '{ not json', 'utf8');
    // RuntimeBootError, not the underlying RuntimeStateError: a corrupt snapshot is
    // something the operator must act on, so it belongs on serve.ts's
    // refused-to-start path (one line naming what to fix) rather than a stack trace.
    await expect(bootRuntime({ stateFile: file })).rejects.toBeInstanceOf(RuntimeBootError);
    await expect(bootRuntime({ stateFile: file })).rejects.toThrow(/runtime state file is unusable/);
  });

  it('holds a cross-process lock on the state file for the boot lifetime', async () => {
    const file = join(dir, 'runtime-state.json');
    await bootRuntime({ stateFile: file });
    const lockDir = `${file}.lock`;
    const owner = JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf8'));
    expect(owner.pid).toBe(process.pid);
    expect(typeof owner.instanceId).toBe('string');

    // A second boot from the same process reclaims the unreleased lock (same
    // pid), which keeps restart-in-process working.
    const rebooted = await bootRuntime({ stateFile: file });
    await rebooted.releaseLock();
    expect(existsSync(lockDir)).toBe(false);
  });

  it('refuses to boot while a live foreign process holds the state lock', async () => {
    const file = join(dir, 'runtime-state.json');
    const holder = spawnHolder(`${file}.lock`);
    try {
      await waitForReady(holder);
      await expect(bootRuntime({ stateFile: file })).rejects.toBeInstanceOf(RuntimeBootError);
      await expect(bootRuntime({ stateFile: file })).rejects.toThrow(
        new RegExp(`locked by another Zeus process.*pid ${holder.pid}`),
      );
    } finally {
      holder.kill('SIGKILL');
      await exitOf(holder);
    }
  });

  it('writes the audit spine to JSONL and still forwards each entry to the caller sink', async () => {
    const auditFile = join(dir, 'audit.jsonl');
    const seen: string[] = [];
    const runtime = await bootRuntime({
      fetchImpl: mockFetch('loom'),
      executorSeeds: ['http://127.0.0.1/loom/card.json'],
      auditFile,
      dispatchAudit: entry => void seen.push(`${entry.executor}:${entry.decision}`),
    });
    expect(runtime.auditFile).toBe(auditFile);
    expect(runtime.registry.revoke('loom')).toBe(true);

    // E4.7's governance bridge: a revocation is an audit event, not just a hook.
    expect(readAuditLog(auditFile).map(e => e.decision)).toEqual(['executor-revoked']);
    expect(seen).toEqual(['loom:executor-revoked']);
  });

  it('never lets a failing audit write masquerade as a dispatch failure', async () => {
    // The defect this guards: the audit sink threw ENOENT inside dispatch, the
    // dispatcher's branch catch turned it into `branch.reason`, and every branch
    // reported a filesystem problem as if the executor had failed. Proven by an
    // A/B against the built server before the fix; this is the regression door.
    const auditDir = join(dir, 'audit-side');
    const auditFile = join(auditDir, 'data', 'audit.jsonl');
    const warnings: string[] = [];
    const runtime = await bootRuntime({
      fetchImpl: mockFetch('loom'),
      auditFile,
      onAuditError: message => void warnings.push(message),
    });

    const first = await runtime.orchestrator.fanOut({ skill: 'review', dataDomain: 'personal', params: {}, executors: ['nope'] });
    expect(first.branches[0]?.ok).toBe(false);
    expect(first.branches[0]?.reason).toMatch(/executor|skill/i);
    expect(readAuditLog(auditFile).length).toBeGreaterThan(0);
    expect(runtime.auditFailures).toBe(0);

    // Pull the trail out from under the running process.
    await rm(auditDir, { recursive: true, force: true });
    const second = await runtime.orchestrator.fanOut({ skill: 'review', dataDomain: 'personal', params: {}, executors: ['nope'] });
    expect(second.branches[0]?.reason).toMatch(/executor|skill/i);
    expect(second.branches[0]?.reason).not.toMatch(/ENOENT|EACCES|audit\.jsonl/);

    expect(runtime.auditFailures).toBeGreaterThan(0);
    expect(warnings[0]).toMatch(/degraded/i);
    // One informative line, then the count carries the rest.
    expect(warnings.filter(line => /degraded/i.test(line))).toHaveLength(1);
    expect(runtimeStats(runtime).audit).toMatchObject({ degraded: true, file: auditFile });
    expect(runtimeStats(runtime).audit.failures).toBe(runtime.auditFailures);

    await rm(auditDir, { recursive: true, force: true });
  });

  it('names the seed URL when a executor seed cannot register', async () => {
    // An unreachable card at boot used to surface as a bare stack trace from
    // main().catch; the operator still had to guess which of five URLs failed.
    const fetchImpl = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as never;
    await expect(
      bootRuntime({ fetchImpl, executorSeeds: ['http://127.0.0.1:9/loom/card.json'] })
    ).rejects.toThrow(/executor seed failed for http:\/\/127\.0\.0\.1:9\/loom\/card\.json/);
  });

  it('refuses to boot on an unusable audit path, and says so as a config error', async () => {
    const blocker = join(dir, 'occupied');
    await writeFile(blocker, 'not a directory\n', 'utf8');
    // The sink creates its file at construction, so this is a boot-time fact and
    // must not arrive as a stack trace from the first dispatch.
    await expect(bootRuntime({ auditFile: join(blocker, 'audit.jsonl') })).rejects.toBeInstanceOf(RuntimeBootError);
    await expect(bootRuntime({ auditFile: join(blocker, 'audit.jsonl') })).rejects.toThrow(/audit log is unusable/);
  });

  it('stays silent when no audit file or sink is configured', async () => {
    const runtime = await bootRuntime({
      fetchImpl: mockFetch('loom'),
      executorSeeds: ['http://127.0.0.1/loom/card.json'],
    });
    expect(runtime.auditFile).toBeNull();
    expect(runtime.registry.revoke('loom')).toBe(true);
  });
});

describe('E1.5 resolveConcurrencyConfig', () => {
  it('leaves the runtime unbounded when nothing is configured', () => {
    expect(resolveConcurrencyConfig({})).toEqual({});
    expect(resolveConcurrencyConfig({ ZEUS_MAX_CONCURRENT_BRANCHES: '' })).toEqual({});
  });

  it('reads a cap and a queue limit, including a zero limit that refuses instead of waiting', () => {
    expect(resolveConcurrencyConfig({
      ZEUS_MAX_CONCURRENT_BRANCHES: '8',
      ZEUS_BRANCH_QUEUE_LIMIT: '0',
    })).toEqual({ maxConcurrentBranches: 8, branchQueueLimit: 0 });
  });

  it('hands every resolved concurrency field to the runtime, not just the two oldest (A-01)', () => {
    const resolved = resolveConcurrencyConfig({
      ZEUS_MAX_CONCURRENT_BRANCHES: '8',
      ZEUS_BRANCH_QUEUE_LIMIT: '2',
      ZEUS_MAX_CONCURRENT_PER_EXECUTOR: '1',
    });
    expect(resolved).toEqual({
      maxConcurrentBranches: 8,
      branchQueueLimit: 2,
      maxConcurrentPerExecutor: 1,
    });
    // Assembly must not reproduce the resolved config by hand: that copy is how
    // the per-executor cap passed boot validation and never reached the
    // orchestrator, leaving the operator with a cap that did not exist.
    expect(concurrencyBootOptions(resolved)).toEqual(resolved);
    // An unset field stays absent rather than arriving as an explicit undefined.
    expect(concurrencyBootOptions({})).toEqual({});
  });

  it('fails the boot on a cap it would otherwise silently ignore', () => {
    expect(() => resolveConcurrencyConfig({ ZEUS_MAX_CONCURRENT_BRANCHES: 'auto' })).toThrow(RuntimeBootError);
    expect(() => resolveConcurrencyConfig({ ZEUS_MAX_CONCURRENT_BRANCHES: '0' })).toThrow(/>= 1/);
    expect(() => resolveConcurrencyConfig({ ZEUS_MAX_CONCURRENT_BRANCHES: '2.5' })).toThrow(/ZEUS_MAX_CONCURRENT_BRANCHES/);
    expect(() => resolveConcurrencyConfig({ ZEUS_BRANCH_QUEUE_LIMIT: '-3' })).toThrow(/>= 0/);
  });
});

describe('audit rotation config', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'zeus-audit-boot-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('defaults to the sink ceiling when nothing is set', async () => {
    const runtime = await bootRuntime({ auditFile: join(dir, 'audit.jsonl') });
    expect(runtime.auditMaxBytes).toBe(DEFAULT_AUDIT_MAX_BYTES);
    expect(runtime.auditKeep).toBe(DEFAULT_AUDIT_KEEP);
  });

  it('honours an explicit ceiling and generation count', () => {
    expect(resolveAuditConfig({
      ZEUS_AUDIT_MAX_BYTES: '1048576',
      ZEUS_AUDIT_KEEP: '3',
    })).toEqual({ auditMaxBytes: 1048576, auditKeep: 3 });
  });

  it('treats 0/off/unlimited as a deliberate opt-out rather than a typo', () => {
    expect(resolveAuditConfig({ ZEUS_AUDIT_MAX_BYTES: 'unlimited' })).toEqual({
      auditMaxBytes: Number.POSITIVE_INFINITY,
    });
    expect(resolveAuditConfig({ ZEUS_AUDIT_MAX_BYTES: '0' })).toEqual({
      auditMaxBytes: Number.POSITIVE_INFINITY,
    });
  });

  it('passes the ceiling down to the sink so the file on disk actually respects it', async () => {
    const auditFile = join(dir, 'audit.jsonl');
    const seeds = Array.from({ length: 8 }, (_, i) => `http://127.0.0.1/v${i}/card.json`);
    // executor name follows the URL, so each seed registers a distinct executor
    const nameAwareFetch = async (input: RequestInfo | URL) => {
      const name = String(input).match(/\/(v\d+)\//)?.[1] ?? 'v';
      return new Response(JSON.stringify(cardFor(name)), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };

    const runtime = await bootRuntime({
      auditFile,
      auditMaxBytes: 200,
      auditKeep: 1,
      fetchImpl: nameAwareFetch,
      executorSeeds: seeds,
    });

    // Each revocation writes one line through the booted sink - the exact path
    // the ceiling has to bound.
    for (const url of seeds) {
      expect(runtime.registry.revoke(url.match(/\/(v\d+)\//)?.[1] ?? '')).toBe(true);
    }

    expect(statSync(auditFile).size).toBeLessThanOrEqual(400); // ceiling + one oversized write
    expect(existsSync(`${auditFile}.1`)).toBe(true);
    expect(existsSync(`${auditFile}.2`)).toBe(false); // keep=1 caps the generations
    const retained = readAuditLog(auditFile).length + readAuditLog(`${auditFile}.1`).length;
    expect(retained).toBeLessThan(8); // proof lines were actually dropped, not kept forever
  });

  it('refuses a garbage ceiling', () => {
    expect(() => resolveAuditConfig({ ZEUS_AUDIT_MAX_BYTES: 'big' })).toThrow(RuntimeBootError);
    expect(() => resolveAuditConfig({ ZEUS_AUDIT_KEEP: '0' })).toThrow(/>= 1/);
  });
});
