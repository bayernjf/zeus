/**
 * T-M7-01/#11 async org task HTTP contract over a REAL listening server with
 * a TaskWorker assembled: dispatch claims synchronously and returns 202 with
 * the running task, the worker executes off the request, and clients poll
 * GET /tasks/:id. Covers a D0 completion and the D2 pause → approve → resume
 * → done loop end to end.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { GitWorktreeManager } from '../src/core/org/workspace/git-worktree.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import {
  DecisionAuditChain,
  MemoryOrgStore,
  MemoryRosterStore,
  RosterService,
  DecisionService,
  MemoryDecisionStore,
  OrgService,
  TaskWorker,
  ChatOrgTaskExecutor,
  RoutingOrgTaskExecutor,
  type OrgTask,
  type OrgTaskExecutor,
} from '../src/core/index.js';
import { MemoryPolicyStore } from '../src/core/grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../src/core/grading/default-policy.js';

const TOKEN = 'org-worker-secret';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const FAST = { maxAttempts: 3, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 } as const;

interface Stack {
  app: FastifyInstance;
  port: number;
  orgId: string;
  teamId: string;
  employeeId: string;
  worker: TaskWorker;
  org: OrgService;
  store: MemoryOrgStore;
}

async function startStack(executor: OrgTaskExecutor, scope: 'D0' | 'D2' = 'D2', opts: { workspaces?: GitWorktreeManager } = {}): Promise<Stack> {
  const signer = new Ed25519MemorySigner('zeus-rsk-org-worker');
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  const decisions = new DecisionService({
    policyStore,
    recordStore: new MemoryDecisionStore(),
    audit: new DecisionAuditChain(new Ed25519MemorySigner('audit-seal-org-worker')),
  });
  const orgStore = new MemoryOrgStore();
  const rosterStore = new MemoryRosterStore();
  const roster = new RosterService({ store: rosterStore, orgs: orgStore });
  const org = new OrgService({
    store: orgStore,
    decisions,
    roster: {
      getEmployee: id => rosterStore.getEmployee(id),
      listEmployees: organizationId => rosterStore.listEmployees(organizationId),
    },
    retryPolicy: { ...FAST },
    taskDeadlineMs: 60_000,
    ...(opts.workspaces ? { workspaces: opts.workspaces } : {}),
  });
  const worker = new TaskWorker({ org, executor });
  worker.start();
  const app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer,
    internalToken: TOKEN,
    decisionService: decisions,
    orgService: org,
    rosterService: roster,
    orgExecutor: executor,
    orgTaskWorker: worker,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as { port: number }).port;

  const headers = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };
  const org0 = await fetch(`http://127.0.0.1:${port}/api/v1/org/organizations`, {
    method: 'POST', headers, body: JSON.stringify({ name: '自营', scaleTier: 'small', code: 'tst' }),
  }).then((r) => r.json());
  const team = await fetch(`http://127.0.0.1:${port}/api/v1/org/teams`, {
    method: 'POST', headers, body: JSON.stringify({ organizationId: org0.id, name: '运营' }),
  }).then((r) => r.json() as Promise<{ id: string }>);
  const employee = await fetch(`http://127.0.0.1:${port}/api/v1/org/employees`, {
    method: 'POST', headers,
    body: JSON.stringify({
      organizationId: org0.id, teamId: team.id, name: '运营专员', type: 'agent',
      profile: { runtimeId: 'codex', skills: [], allowedTools: ['refund.issue'] },
    }),
  }).then((r) => r.json());
  expect(scope).toBeTruthy();
  return { app, port, orgId: org0.id as string, teamId: team.id as string, employeeId: employee.id as string, worker, org, store: orgStore };
}

async function api(port: number, path: string, init: { method?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}

async function pollTask(port: number, id: string, pred: (t: OrgTask) => boolean): Promise<OrgTask> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const { body } = await api(port, `/api/v1/org/tasks/${id}`);
    const t = body as OrgTask;
    if (pred(t)) return t;
    if (Date.now() > deadline) throw new Error(`poll timed out; last status=${(body as OrgTask).status}`);
    await sleep(5);
  }
}

describe('async org task dispatch over HTTP (T-M7-01/#11)', () => {
  it('returns 202 and runs a D0 task to completion on the worker', async () => {
    const executor: OrgTaskExecutor = {
      run: async () => ({ outcome: 'complete', result: { listed: true } }),
    };
    const stack = await startStack(executor, 'D0');
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST', body: { organizationId: stack.orgId, title: '上架', payload: {}, employeeId: stack.employeeId },
      });
      const id = (created.body as OrgTask).id;
      const dispatched = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      expect(dispatched.status).toBe(202);
      expect((dispatched.body as { task: OrgTask }).task.status).toBe('running');

      const done = await pollTask(stack.port, id, (t) => t.status === 'done');
      expect(done.result).toEqual({ listed: true });
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  });


  it('dispatches a chat_task_group org task through the routed chat arm to done', async () => {
    const spawn = vi.fn(() => Promise.resolve({
      exitCode: 0,
      output: '{"type":"session","session_id":"1"}\n验收完成：报告已输出',
      timedOut: false,
      startedAt: '2026-12-30T04:00:00.000Z',
      completedAt: '2026-12-30T04:00:05.000Z',
    }));
    const chat = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: id => ({ id, buildCommand: text => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-org-http-')),
      defaultRuntime: 'codex',
      employeeProfile: id => Promise.resolve({ staffId: id, runtimeId: 'codex', systemPrompt: '测试员工' }),
    });
    const executor = new RoutingOrgTaskExecutor({ chat });
    const stack = await startStack(executor, 'D0');
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: {
          organizationId: stack.orgId,
          title: '任务群执行任务',
          employeeId: stack.employeeId,
          payload: {
            source: 'chat_task_group',
            conversationId: 'cv_1',
            upgradeId: 'upg_1',
            conversationTitle: 'M3 任务群',
            goal: '输出验收报告',
            constraints: '只读',
            acceptance: '报告包含结论',
            rationale: '需要执行',
            sourceMessageIds: ['msg_1'],
          },
        },
      });
      const id = (created.body as OrgTask).id;
      const dispatched = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      expect(dispatched.status).toBe(202);
      const done = await pollTask(stack.port, id, (t) => t.status === 'done');
      expect(done.result).toMatchObject({ arm: 'chat', system: 'chat', runtime: 'codex' });
      expect((done.result as { output?: string } | undefined)?.output).toContain('验收完成');
      expect(spawn).toHaveBeenCalledTimes(1);
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  });

  it('reopens a failed task only when dispatch asks retry=true, then runs it again', async () => {
    let runs = 0;
    let fail = true;
    const executor: OrgTaskExecutor = {
      run: () => {
        runs += 1;
        if (fail) {
          return Promise.reject(new Error('boom'));
        }
        return Promise.resolve({ outcome: 'complete', result: { attempt: runs } });
      },
    };
    const stack = await startStack(executor, 'D0');
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST', body: { organizationId: stack.orgId, title: '可重试任务', payload: {}, employeeId: stack.employeeId },
      });
      const id = (created.body as OrgTask).id;
      await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      // Empty error message is not retryable, so wait for the bounded retry policy to settle failed.
      const failed = await pollTask(stack.port, id, (t) => t.status === 'failed');
      expect(failed.status).toBe('failed');
      const runsAfterFailure = runs;

      const plain = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      expect(plain.status).toBe(202);
      expect((plain.body as { task: OrgTask }).task.status).toBe('failed');
      expect(runs).toBe(runsAfterFailure);
      fail = false;

      const retried = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, {
        method: 'POST', body: { retry: true },
      });
      expect(retried.status).toBe(202);
      const done = await pollTask(stack.port, id, (t) => t.status === 'done');
      expect(done.result).toEqual({ attempt: runsAfterFailure + 1 });
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  });

  it('reopens a failed task with operator patch edits, enforces deadline override, and rejects invalid patch bodies', async () => {
    let fail = true;
    const seen: { goal?: string | undefined; remainingMs?: number | undefined }[] = [];
    const executor: OrgTaskExecutor = {
      run: (ctx) => {
        seen.push({ goal: (ctx.task.payload as { goal?: string }).goal, remainingMs: ctx.remainingMs });
        if (fail) return Promise.reject(new Error('boom'));
        return Promise.resolve({ outcome: 'complete', result: { title: ctx.task.title, goal: (ctx.task.payload as { goal?: string }).goal ?? '' } });
      },
    };
    const stack = await startStack(executor, 'D0');
    try {
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST', body: { organizationId: stack.orgId, title: '原宽泛任务', payload: { goal: '随便看' }, employeeId: stack.employeeId },
      });
      const id = (created.body as OrgTask).id;
      await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      await pollTask(stack.port, id, (t) => t.status === 'failed');

      for (const badBody of [{ retry: true, patch: 'bad' }, { retry: true, patch: [] }, { retry: true, patch: { title: '   ' } }, { retry: true, patch: { deadlineMs: 5 } }]) {
        const res = await fetch(`http://127.0.0.1:${stack.port}/api/v1/org/tasks/${id}/dispatch`, {
          method: 'POST', headers, body: JSON.stringify(badBody),
        });
        expect(res.status).toBe(400);
      }
      const stillFailed = await fetch(`http://127.0.0.1:${stack.port}/api/v1/org/tasks/${id}`, { headers: { authorization: `Bearer ${TOKEN}` } }).then(r => r.json()) as OrgTask;
      expect(stillFailed.status).toBe('failed');
      expect(stillFailed.title).toBe('原宽泛任务');

      fail = false;
      const retried = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, {
        method: 'POST', body: { retry: true, patch: { title: '改标题与目标', goal: '只读 README', deadlineMs: 25_000 } },
      });
      expect(retried.status).toBe(202);
      const done = await pollTask(stack.port, id, (t) => t.status === 'done');
      expect(done.title).toBe('改标题与目标');
      expect(done.result).toEqual({ title: '改标题与目标', goal: '只读 README' });
      expect((done.payload as Record<string, unknown>).deadlineMs).toBe(25_000);
      expect(done.error).toBeUndefined();
      const lastRun = seen[seen.length - 1]!;
      expect(lastRun.goal).toBe('只读 README');
      expect(lastRun.remainingMs).toBeLessThanOrEqual(25_000);
      expect(lastRun.remainingMs).toBeGreaterThan(0);
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  });

  it('gates failed/review retry with preflight, previews retry patches without mutation, and leaves task/worktree intact on blockers', async () => {
    let fail = true;
    const executor: OrgTaskExecutor = {
      run: () => fail ? Promise.reject(new Error('boom')) : Promise.resolve({ outcome: 'complete', result: { ok: true } }),
    };
    const stack = await startStack(executor, 'D0');
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: {
          organizationId: stack.orgId, title: 'retry precheck', employeeId: stack.employeeId,
          payload: { source: 'chat_task_group', goal: '原目标', constraints: '只改文档', acceptance: '完成', runtimeId: 'codex' },
        },
      });
      const id = (created.body as OrgTask).id;
      expect((await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' })).status).toBe(202);
      await pollTask(stack.port, id, (t) => t.status === 'failed');

      // Simulate a failed task whose payload lost a required field.
      const failed = stack.store.getTask(id)!;
      stack.store.putTask({ ...failed, payload: { ...(failed.payload as Record<string, unknown>), constraints: '' } });

      const preview = await api(stack.port, `/api/v1/org/tasks/${id}/preflight`, { method: 'POST', body: { retry: true } });
      expect(preview.status).toBe(200);
      expect((preview.body as { ready: boolean }).ready).toBe(false);
      expect((preview.body as { blockers: Array<{ code: string }> }).blockers.some((b) => b.code === 'PAYLOAD_FIELDS_MISSING')).toBe(true);
      const patchedPreview = await api(stack.port, `/api/v1/org/tasks/${id}/preflight`, {
        method: 'POST', body: { retry: true, patch: { constraints: '只改文档', goal: '新目标' } },
      });
      expect(patchedPreview.status).toBe(200);
      expect((patchedPreview.body as { ready: boolean }).ready).toBe(true);
      expect(((stack.store.getTask(id)!.payload as Record<string, unknown>).constraints)).toBe('');
      expect(stack.store.getTask(id)!.status).toBe('failed');

      const blocked = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST', body: { retry: true } });
      expect(blocked.status).toBe(400);
      expect((blocked.body as { code: string }).code).toBe('PAYLOAD_FIELDS_MISSING');
      expect((blocked.body as { details?: { preflight?: { ready?: boolean } } }).details?.preflight?.ready).toBe(false);
      expect(stack.store.getTask(id)!.status).toBe('failed');

      fail = false;
      const retried = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, {
        method: 'POST', body: { retry: true, patch: { constraints: '只改文档', goal: '新目标' } },
      });
      expect(retried.status).toBe(202);
      const done = await pollTask(stack.port, id, (t) => t.status === 'done');
      expect((done.payload as Record<string, unknown>).goal).toBe('新目标');
      expect((done.payload as Record<string, unknown>).constraints).toBe('只改文档');
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  });

  it('pauses at a D2 checkpoint, then resumes after approval to done', async () => {
    const executor: OrgTaskExecutor = {
      run: async (ctx) => {
        const payload = ctx.task.payload as { amount: number };
        const d = await ctx.requestDecision({
          intent: 'refund-order',
          amount: { value: payload.amount, currency: 'CNY' },
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: `refund-${ctx.task.id}`,
        });
        return { outcome: 'complete', result: { refunded: true, grade: d.grade } };
      },
    };
    const stack = await startStack(executor, 'D2');
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: { organizationId: stack.orgId, title: '退款 1200', payload: { amount: 1200 }, employeeId: stack.employeeId },
      });
      const id = (created.body as OrgTask).id;
      const dispatched = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      expect(dispatched.status).toBe(202);

      const paused = await pollTask(stack.port, id, (t) => t.status === 'awaiting_decision');
      expect(paused.decisionId).toBeTruthy();

      const resumed = await api(stack.port, `/api/v1/org/tasks/${id}/resume`, {
        method: 'POST', body: { decision: 'approve', approver: 'owner' },
      });
      expect(resumed.status).toBe(202);

      const done = await pollTask(stack.port, id, (t) => t.status === 'done');
      expect(done.result).toEqual({ refunded: true, grade: 'D2' });
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  });
});


describe('org task review HTTP routes (workspace accept / reject)', () => {
  it('merges a committed chat worktree run via review/accept and releases on review/reject with conflict guardrails', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'zeus-org-review-repo-'));
    const wsRoot = mkdtempSync(join(tmpdir(), 'zeus-org-review-root-'));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' });
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'README.md'), 'base\n');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-qm', 'init');
    const workspaces = new GitWorktreeManager({ root: wsRoot, allowedRepos: [repo] });

    let commitInRun = true;
    let runSeq = 0;
    const spawn = vi.fn((_cmd: string[], opts: { cwd: string }) => {
      runSeq += 1;
      writeFileSync(join(opts.cwd, 'README.md'), `base\nreview edit ${runSeq}\n`);
      if (commitInRun) {
        git(opts.cwd, 'add', 'README.md');
        git(opts.cwd, 'commit', '-qm', 'docs: review edit');
      }
      return Promise.resolve({ exitCode: 0, output: '完成修改', timedOut: false, startedAt: '', completedAt: '', });
    });
    const chat = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: id => ({ id, buildCommand: text => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-org-review-runs-')),
      defaultRuntime: 'codex',
      employeeProfile: id => Promise.resolve({ staffId: id, runtimeId: 'codex' }),
    });
    const executor = new RoutingOrgTaskExecutor({ chat });
    const stack = await startStack(executor, 'D0', { workspaces });
    try {
      const makeBody = {
        organizationId: stack.orgId, employeeId: stack.employeeId, title: 'chat-ws-pending',
        workspace: { baseRepo: repo }, reviewRequired: true,
        payload: {
          source: 'chat_task_group', goal: '修改 README', constraints: '只改 README',
          acceptance: 'README 已更新并提交',
        },
      };
      // 1) Anonymous review accept -> 401; non-review task accept -> 409.
      const pendingTask = await api(stack.port, '/api/v1/org/tasks', { method: 'POST', body: makeBody });
      const pendingId = (pendingTask.body as OrgTask).id;
      const anon = await fetch(`http://127.0.0.1:${stack.port}/api/v1/org/tasks/${pendingId}/review/accept`, { method: 'POST' });
      expect(anon.status).toBe(401);
      const earlyAccept = await api(stack.port, `/api/v1/org/tasks/${pendingId}/review/accept`, { method: 'POST' });
      expect(earlyAccept.status).toBe(409);

      // 2) Run a chat task to review, then accept: merges to base and settles done.
      const created = await api(stack.port, '/api/v1/org/tasks', { method: 'POST', body: { ...makeBody, title: 'chat-ws-1' } });
      const id = (created.body as OrgTask).id;
      await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      const reviewing = await pollTask(stack.port, id, (t) => t.status === 'review');
      expect(reviewing.result).toMatchObject({ workspaceChanges: { aheadCount: 1, uncommitted: false } });
      const wtPath = reviewing.workspacePath!;
      expect(existsSync(wtPath)).toBe(true);
      const accepted = await api(stack.port, `/api/v1/org/tasks/${id}/review/accept`, { method: 'POST' });
      expect(accepted.status).toBe(200);
      expect((accepted.body as { task: OrgTask }).task.status).toBe('done');
      expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain('review edit');
      expect(existsSync(wtPath)).toBe(false);

      // 3) Dirty worktree blocks accept with 409 details.workspaceMerge; reject releases back to pending.
      commitInRun = false;
      const dirtyCreated = await api(stack.port, '/api/v1/org/tasks', { method: 'POST', body: { ...makeBody, title: 'chat-ws-2' } });
      const dirtyId = (dirtyCreated.body as OrgTask).id;
      await api(stack.port, `/api/v1/org/tasks/${dirtyId}/dispatch`, { method: 'POST' });
      const dirtyReview = await pollTask(stack.port, dirtyId, (t) => t.status === 'review');
      const dirtyPath = dirtyReview.workspacePath!;
      const blocked = await api(stack.port, `/api/v1/org/tasks/${dirtyId}/review/accept`, { method: 'POST' });
      expect(blocked.status).toBe(409);
      expect((blocked.body as { code: string }).code).toBe('TASK_CONFLICT');
      expect((blocked.body as { details?: { workspaceMerge?: { status?: string } } }).details?.workspaceMerge?.status).toBe('dirty');
      const rejected = await api(stack.port, `/api/v1/org/tasks/${dirtyId}/review/reject`, {
        method: 'POST', body: { note: '重新提交改动' },
      });
      expect(rejected.status).toBe(200);
      expect((rejected.body as { task: OrgTask }).task.status).toBe('pending');
      expect(existsSync(dirtyPath)).toBe(false);

      // Clean up the pending row created at step 1 so no dangling worker work remains.
      await api(stack.port, `/api/v1/org/tasks/${pendingId}/cancel`, { method: 'POST' });
    } finally {
      stack.worker.stop();
      await stack.app.close();
      for (const dir of [repo, wsRoot]) rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});

describe('CHAT-REVIEW-01 review diff snapshot and atomic edited rerun via dispatch', () => {
  it('persists diffPatch in review, supports atomic {retry:true, patch} from review, and rejects invalid patch without touching review state', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'zeus-review-edit-repo-'));
    const wsRoot = mkdtempSync(join(tmpdir(), 'zeus-review-edit-root-'));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' });
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'README.md'), 'base\n');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-qm', 'init');
    const workspaces = new GitWorktreeManager({ root: wsRoot, allowedRepos: [repo] });

    let runSeq = 0;
    const spawn = vi.fn((_cmd: string[], opts: { cwd: string }) => {
      runSeq += 1;
      writeFileSync(join(opts.cwd, 'README.md'), runSeq === 1 ? 'base\nwrong version\n' : 'base\nright version\n');
      git(opts.cwd, 'add', 'README.md');
      git(opts.cwd, 'commit', '-qm', `docs: run ${runSeq}`);
      return Promise.resolve({ exitCode: 0, output: 'done', timedOut: false, startedAt: '', completedAt: '' });
    });
    const chat = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: id => ({ id, buildCommand: text => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-review-edit-runs-')),
      defaultRuntime: 'codex',
      employeeProfile: id => Promise.resolve({ staffId: id, runtimeId: 'codex' }),
    });
    const executor = new RoutingOrgTaskExecutor({ chat });
    const stack = await startStack(executor, 'D0', { workspaces });
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: {
          organizationId: stack.orgId, employeeId: stack.employeeId, title: 'review 修改重跑集成',
          workspace: { baseRepo: repo }, reviewRequired: true,
          payload: { source: 'chat_task_group', goal: '初版目标', constraints: '只改 README', acceptance: 'README 已更新并提交' },
        },
      });
      const id = (created.body as OrgTask).id;
      await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      const firstReview = await pollTask(stack.port, id, t => t.status === 'review');
      const wc1 = (firstReview.result as { workspaceChanges?: { diffPatch?: string } })?.workspaceChanges;
      expect(wc1?.diffPatch).toContain('+wrong version');
      const firstWt = firstReview.workspacePath!;
      expect(existsSync(firstWt)).toBe(true);

      // Invalid patch via dispatch from review -> 400 and stays in review with worktree intact.
      const bad = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, {
        method: 'POST', body: { retry: true, patch: { goal: '' } },
      });
      expect(bad.status).toBe(400);
      expect((bad.body as { code: string }).code).toBe('VALIDATION_FAILED');
      expect(existsSync(firstWt)).toBe(true);

      // Valid edited rerun from review -> discards old worktree, applies patch and runs immediately.
      const rerun = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, {
        method: 'POST', body: { retry: true, patch: { goal: '修正为 right version', deadlineMs: 900_000 } },
      });
      expect(rerun.status).toBe(202);
      expect((rerun.body as { task: OrgTask }).task.status).not.toBe('review');

      const secondReview = await pollTask(stack.port, id, t => t.status === 'review' && (t.payload as { goal?: string })?.goal === '修正为 right version');
      expect(existsSync(firstWt)).toBe(true); // re-acquired clean checkout at same path for same taskId
      const wc2 = (secondReview.result as { workspaceChanges?: { diffPatch?: string } })?.workspaceChanges;
      expect(wc2?.diffPatch).toContain('+right version');
      expect(wc2?.diffPatch).not.toContain('wrong version');
      expect((secondReview.payload as { deadlineMs?: number }).deadlineMs).toBe(900_000);

      const accepted = await api(stack.port, `/api/v1/org/tasks/${id}/review/accept`, { method: 'POST' });
      expect(accepted.status).toBe(200);
      expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain('right version');
      expect(readFileSync(join(repo, 'README.md'), 'utf8')).not.toContain('wrong version');
    } finally {
      stack.worker.stop();
      await stack.app.close();
      for (const dir of [repo, wsRoot]) rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});

describe('CHAT-RETRY-FEEDBACK-01 failed retry feedback reaches the spawned agent prompt', () => {
  it('passes prior error text and operator feedback in the next run command prompt via /dispatch retry', async () => {
    const prompts: string[] = [];
    let seq = 0;
    const spawn = vi.fn((cmd: string[]) => {
      prompts.push(cmd.join('\n'));
      seq += 1;
      if (seq === 1) {
        return Promise.resolve({ exitCode: 1, output: 'fatal: missing FOO_ENV token', timedOut: false, startedAt: '', completedAt: '' });
      }
      return Promise.resolve({ exitCode: 0, output: 'fixed and verified', timedOut: false, startedAt: '', completedAt: '' });
    });
    const chat = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: id => ({ id, buildCommand: text => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-fb-runs-')),
      defaultRuntime: 'codex',
      employeeProfile: id => Promise.resolve({ staffId: id, runtimeId: 'codex' }),
    });
    const executor = new RoutingOrgTaskExecutor({ chat });
    const stack = await startStack(executor, 'D0');
    try {
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: {
          organizationId: stack.orgId, employeeId: stack.employeeId, title: '失败重试反馈透传',
          payload: { source: 'chat_task_group', goal: '验证环境变量读取', constraints: '不改仓库', acceptance: '命令退出码为 0' },
        },
      });
      const id = (created.body as OrgTask).id;
      await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST' });
      const failed = await pollTask(stack.port, id, t => t.status === 'failed');
      expect(String(failed.error)).toContain('missing FOO_ENV token');
      expect(prompts[0]).not.toContain('上一轮执行与复核反馈');

      const rerun = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, {
        method: 'POST',
        body: { retry: true, patch: { feedback: '请读取 ~/.config/app.env 中的 FOO_ENV' } },
      });
      expect(rerun.status).toBe(202);
      const done = await pollTask(stack.port, id, t => t.status === 'done');
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain('操作者 / 人审反馈：请读取 ~/.config/app.env 中的 FOO_ENV');
      expect(prompts[1]).toContain('missing FOO_ENV token');
      expect((done.payload as { rerunContext?: { feedback?: string } }).rerunContext?.feedback).toBe('请读取 ~/.config/app.env 中的 FOO_ENV');
    } finally {
      stack.worker.stop();
      await stack.app.close();
    }
  }, 20000);
});


describe('CHAT-DISPATCH-PRECHECK-01 pending preflight and patch HTTP routes', () => {
  it('previews, patches and preflights pending tasks over HTTP, blocking bad repos without failing them', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'zeus-precheck-good-'));
    const outsideRepo = mkdtempSync(join(tmpdir(), 'zeus-precheck-outside-'));
    const wsRoot = mkdtempSync(join(tmpdir(), 'zeus-precheck-root-'));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' });
    for (const dir of [repo, outsideRepo]) {
      git(dir, 'init', '-q');
      writeFileSync(join(dir, 'README.md'), 'base\n');
      git(dir, 'add', 'README.md');
      git(dir, 'commit', '-qm', 'init');
    }
    const workspaces = new GitWorktreeManager({ root: wsRoot, allowedRepos: [repo] });
    let spawnSeq = 0;
    const spawn = vi.fn((_cmd: string[], opts: { cwd: string }) => {
      writeFileSync(join(opts.cwd, 'precheck.txt'), `precheck beta ${++spawnSeq}\n`);
      git(opts.cwd, 'add', 'precheck.txt');
      git(opts.cwd, 'commit', '-qm', 'docs: precheck beta');
      return Promise.resolve({ exitCode: 0, output: '完成修改', timedOut: false, startedAt: '', completedAt: '' });
    });
    const chat = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: id => ({ id, buildCommand: text => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-precheck-runs-')),
      defaultRuntime: 'codex',
      employeeProfile: id => Promise.resolve({ staffId: id, runtimeId: 'codex' }),
    });
    const executor = new RoutingOrgTaskExecutor({ chat });
    const stack = await startStack(executor, 'D0', { workspaces });
    try {
      const makePayload = { source: 'chat_task_group', goal: '写 precheck.txt', constraints: '只改 precheck.txt', acceptance: 'precheck.txt 已提交' };
      const created = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: { organizationId: stack.orgId, employeeId: stack.employeeId, title: 'bad repo task', workspace: { baseRepo: outsideRepo }, reviewRequired: true, payload: makePayload },
      });
      const id = (created.body as OrgTask).id;

      const anon = await fetch(`http://127.0.0.1:${stack.port}/api/v1/org/tasks/${id}/preflight`);
      expect(anon.status).toBe(401);

      const pre = await api(stack.port, `/api/v1/org/tasks/${id}/preflight`);
      expect(pre.status).toBe(200);
      const preBody = pre.body as { ready: boolean; mode: string; blockers: Array<{ code: string }> };
      expect(preBody.ready).toBe(false);
      expect(preBody.mode).toBe('workspace');
      expect(preBody.blockers.some(b => b.code === 'WORKSPACE_REPO_NOT_ALLOWED')).toBe(true);

      // Direct dispatch is gated by preflight and leaves the task pending (no claim failWorkspace).
      const blocked = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST', body: {} });
      expect(blocked.status).toBe(409);
      expect((blocked.body as { code: string }).code).toBe('WORKSPACE_REPO_NOT_ALLOWED');
      expect((blocked.body as { details: { preflight: { ready: boolean } } }).details.preflight.ready).toBe(false);
      const stillPending = (await api(stack.port, `/api/v1/org/tasks/${id}`)).body as OrgTask;
      expect(stillPending.status).toBe('pending');
      expect(stillPending.workspacePath).toBeUndefined();

      // Candidate preview via POST /preflight does not persist.
      const preview = await api(stack.port, `/api/v1/org/tasks/${id}/preflight`, { method: 'POST', body: { patch: { workspaceBaseRepo: repo } } });
      expect((preview.body as { ready: boolean }).ready).toBe(true);
      expect(((await api(stack.port, `/api/v1/org/tasks/${id}`)).body as OrgTask).workspaceBaseRepo).toBe(outsideRepo);

      // PATCH saves edits and returns fresh preflight; binding repo enables reviewRequired.
      const patched = await api(stack.port, `/api/v1/org/tasks/${id}`, {
        method: 'PATCH',
        body: { patch: { workspaceBaseRepo: repo, deadlineMs: 120_000, goal: '写入 precheck beta' } },
      });
      expect(patched.status).toBe(200);
      const patchedBody = patched.body as { task: OrgTask; preflight: { ready: boolean; effective: { effectiveDeadlineMs: number } } };
      expect(patchedBody.task.workspaceBaseRepo).toBe(repo);
      expect(patchedBody.task.reviewRequired).toBe(true);
      expect(patchedBody.preflight.ready).toBe(true);
      expect(patchedBody.preflight.effective.effectiveDeadlineMs).toBe(120_000);

      // Valid task dispatches into review, and PATCH on non-pending is refused with 409.
      const dispatched = await api(stack.port, `/api/v1/org/tasks/${id}/dispatch`, { method: 'POST', body: {} });
      expect(dispatched.status).toBe(202);
      const reviewing = await pollTask(stack.port, id, t => t.status === 'review');
      expect(JSON.stringify(reviewing.result)).toContain('precheck beta');
      const patchLate = await api(stack.port, `/api/v1/org/tasks/${id}`, { method: 'PATCH', body: { patch: { goal: 'too late' } } });
      expect(patchLate.status).toBe(409);
      expect((patchLate.body as { code: string }).code).toBe('TASK_CONFLICT');
      const accepted = await api(stack.port, `/api/v1/org/tasks/${id}/review/accept`, { method: 'POST', body: {} });
      expect(accepted.status).toBe(200);
      expect(readFileSync(join(repo, 'precheck.txt'), 'utf8')).toContain('precheck beta');

      // Missing chat payload field blocks at preflight (400) and task stays pending; atomic patch+dispatch works.
      const incomplete = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: {
          organizationId: stack.orgId, employeeId: stack.employeeId, title: 'incomplete',
          workspace: { baseRepo: repo }, reviewRequired: true,
          payload: { source: 'chat_task_group', goal: '只写 beta2' },
        },
      });
      const incId = (incomplete.body as OrgTask).id;
      const badPatch = await api(stack.port, `/api/v1/org/tasks/${incId}/dispatch`, { method: 'POST', body: { patch: { goal: '   ' } } });
      expect(badPatch.status).toBe(400);
      expect(((await api(stack.port, `/api/v1/org/tasks/${incId}`)).body as OrgTask).status).toBe('pending');
      const preBlocked = await api(stack.port, `/api/v1/org/tasks/${incId}/dispatch`, { method: 'POST', body: {} });
      expect(preBlocked.status).toBe(400);
      expect((preBlocked.body as { code: string }).code).toBe('PAYLOAD_FIELDS_MISSING');
      expect(((await api(stack.port, `/api/v1/org/tasks/${incId}`)).body as OrgTask).status).toBe('pending');

      const atomic = await api(stack.port, `/api/v1/org/tasks/${incId}/dispatch`, {
        method: 'POST',
        body: { patch: { constraints: '只改 precheck.txt', acceptance: 'precheck.txt 已提交', deadlineMs: 180_000 } },
      });
      expect(atomic.status).toBe(202);
      expect(((await api(stack.port, `/api/v1/org/tasks/${incId}`)).body as OrgTask).payload).toMatchObject({ constraints: '只改 precheck.txt', deadlineMs: 180_000 });
      await pollTask(stack.port, incId, t => t.status === 'review').catch(async () => { throw new Error(JSON.stringify((await api(stack.port, `/api/v1/org/tasks/${incId}`)).body)); });

      // Retry config patch: preview can change employee and workspace without mutation, then dispatch persists both.
      const emp2Res = await api(stack.port, '/api/v1/org/employees', {
        method: 'POST',
        body: {
          organizationId: stack.orgId, teamId: stack.teamId, name: '二线专员', type: 'agent',
          profile: { runtimeId: 'codex', skills: [], allowedTools: ['refund.issue'] },
        },
      });
      expect(emp2Res.status).toBe(201);
      const emp2 = emp2Res.body as { id: string };
      const retryCreated = await api(stack.port, '/api/v1/org/tasks', {
        method: 'POST',
        body: {
          organizationId: stack.orgId, employeeId: stack.employeeId, title: 'retry config task',
          workspace: { baseRepo: outsideRepo }, reviewRequired: true, payload: makePayload,
        },
      });
      const retryId = (retryCreated.body as OrgTask).id;
      stack.store.putTask({ ...stack.store.getTask(retryId)!, status: 'failed', error: 'base repo outside allowed roots' });
      const retryPatch = {
        goal: makePayload.goal, constraints: makePayload.constraints, acceptance: makePayload.acceptance,
        workspaceBaseRepo: repo, employeeId: emp2.id,
      };
      const retryPreview = await api(stack.port, `/api/v1/org/tasks/${retryId}/preflight`, {
        method: 'POST', body: { retry: true, patch: retryPatch },
      });
      expect(retryPreview.status).toBe(200);
      expect((retryPreview.body as { ready: boolean }).ready).toBe(true);
      expect((retryPreview.body as { effective: { employeeId: string; workspaceBaseRepo: string } }).effective)
        .toMatchObject({ employeeId: emp2.id, workspaceBaseRepo: repo });
      const unchangedRetry = (await api(stack.port, `/api/v1/org/tasks/${retryId}`)).body as OrgTask;
      expect(unchangedRetry).toMatchObject({ status: 'failed', employeeId: stack.employeeId, workspaceBaseRepo: outsideRepo });
      const retryDispatch = await api(stack.port, `/api/v1/org/tasks/${retryId}/dispatch`, {
        method: 'POST', body: { retry: true, patch: retryPatch },
      });
      expect(retryDispatch.status).toBe(202);
      const retryReviewing = await pollTask(stack.port, retryId, t => t.status === 'review');
      expect(retryReviewing.employeeId).toBe(emp2.id);
      expect(retryReviewing.workspaceBaseRepo).toBe(repo);
      expect((retryReviewing.payload as Record<string, unknown>).runtimeId).toBe('codex');
    } finally {
      stack.worker.stop();
      await stack.app.close();
      rmSync(repo, { recursive: true, force: true });
      rmSync(outsideRepo, { recursive: true, force: true });
      rmSync(wsRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
