/**
 * T-M2-05 org contract tests over a REAL listening HTTP server (not inject):
 * organization/department/position lifecycle with agent binding, hierarchy
 * validation, fail-closed paths, threshold configuration taking effect, task
 * dispatch state machine (no-match → explicit 409; full loop; D2 pause →
 * approve via resume → done), and the GATE-M2 end-to-end closed loop.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import {
  DecisionAuditChain,
  DecisionService,
  MemoryDecisionStore,
  MemoryOrgStore,
  MemoryRosterStore,
  OrgService,
  RosterService,
  type DispatchResult,
  type OrgTaskExecutor,
} from '../src/core/index.js';
import { MemoryPolicyStore } from '../src/core/grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../src/core/grading/default-policy.js';

const TOKEN = 'org-contract-secret';
const BASE = () => `http://127.0.0.1:${port}`;
let port: number;

interface Stack {
  app: FastifyInstance;
  org: OrgService;
  roster: RosterService;
  decisions: DecisionService;
  setExecutor(executor: OrgTaskExecutor | undefined): void;
}

let stack: Stack;

async function startStack(): Promise<Stack> {
  const registry = new ExecutorRegistry();
  const signer = new Ed25519MemorySigner('zeus-rsk-org-contract');
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  const decisions = new DecisionService({
    policyStore,
    recordStore: new MemoryDecisionStore(),
    audit: new DecisionAuditChain(new Ed25519MemorySigner('audit-seal-org-contract')),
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
  });
  let executor: OrgTaskExecutor | undefined;
  const app = await createHttpServer({
    registry,
    signer,
    internalToken: TOKEN,
    decisionService: decisions,
    orgService: org,
    rosterService: roster,
    orgExecutor: {
      run: async ctx => {
        if (!executor) {
          throw new Error('no executor installed for this test');
        }
        return executor.run(ctx);
      },
    },
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  port = (app.server.address() as { port: number }).port;
  return {
    app,
    org,
    roster,
    decisions,
    setExecutor(ex: OrgTaskExecutor | undefined) {
      executor = ex;
    },
  };
}

async function api(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (init.token !== null) headers.authorization = `Bearer ${init.token ?? TOKEN}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE()}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const orgBody = (name = '自营电商') => ({ name, scaleTier: 'small' });

async function bootstrapTeam(skill = 'ops') {
  const org = (await api('/api/v1/org/organizations', {
    method: 'POST',
    body: { ...orgBody(), code: 'tst' },
  })).body;
  const team = (await api('/api/v1/org/teams', {
    method: 'POST',
    body: { organizationId: org.id, name: '运营组' },
  })).body;
  const employee = (await api('/api/v1/org/employees', {
    method: 'POST',
    body: {
      organizationId: org.id,
      teamId: team.id,
      name: '运营专员',
      type: 'agent',
      profile: { runtimeId: 'codex', skills: [] },
    },
  })).body;
  expect(employee.staffId).toMatch(/^tst\d+$/);
  expect(skill).toBeTruthy();
  return { org, team, employee };
}

beforeEach(async () => {
  stack = await startStack();
});

afterEach(async () => {
  await stack.app.close();
});

describe('org contract: auth and validation', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const res = await api('/api/v1/org/organizations', { token: null });
    expect(res.status).toBe(401);
  });

  it('rejects a bad token with 401', async () => {
    const res = await api('/api/v1/org/organizations', { token: 'wrong' });
    expect(res.status).toBe(401);
  });

  it('rejects invalid scaleTier with 400 and §8.1 error body', async () => {
    const res = await api('/api/v1/org/organizations', {
      method: 'POST',
      body: { name: 'x', scaleTier: 'galaxy' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.message).toBeTruthy();
  });

  it('returns 404 for unknown organizations and positions', async () => {
    const r1 = await api('/api/v1/org/organizations/org:missing');
    expect(r1.status).toBe(404);
    expect(r1.body.code).toBe('ORGANIZATION_NOT_FOUND');
    const r2 = await api('/api/v1/org/employees/emp:nope', {
      method: 'PATCH',
      body: { name: 'x' },
    });
    expect(r2.status).toBe(404);
    expect(r2.body.code).toBe('EMPLOYEE_NOT_FOUND');
  });
});

describe('org contract: threshold configuration (T-M2-04)', () => {
  it('rejects inverted thresholds with 400', async () => {
    const res = await api('/api/v1/org/policy/thresholds', {
      method: 'POST',
      body: { d1MaxAmount: 9000, d2MaxAmount: 1000, actor: 'owner' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('moves boundaries and takes effect immediately on new decisions', async () => {
    const mk = (amount: number, key: string) =>
      api('/api/v1/decisions', {
        method: 'POST',
        body: {
          intent: 'refund',
          domain: 'org:probe',
          amount: { value: amount, currency: 'CNY' },
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: key,
        },
      });
    const before = await mk(300, 'before');
    expect(before.body.grade).toBe('D1');

    const updated = await api('/api/v1/org/policy/thresholds', {
      method: 'POST',
      body: { d1MaxAmount: 100, d2MaxAmount: 5000, actor: 'owner' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.version).toBe(2);

    const after = await mk(300, 'after');
    expect(after.body.grade).toBe('D2');
    // new policy version served
    const policy = await api('/api/v1/policy');
    expect(policy.body.version).toBe(2);
  });
});

describe('org contract: task dispatch (T-M2-03)', () => {
  it('fails a legacy position task closed: the position surface is retired (P3-07)', async () => {
    const { org } = await bootstrapTeam();
    const created = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: { organizationId: org.id, title: '任务', payload: { x: 1 }, positionId: 'pos:nope' },
    });
    expect(created.status).toBe(404);
    expect(created.body.code).toBe('POSITION_NOT_FOUND');
  });

  it('runs an employee task to done with full transition history', async () => {
    const { org, employee } = await bootstrapTeam();
    const created = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: { organizationId: org.id, title: '上架', payload: { sku: 'sku-1' }, employeeId: employee.id },
    });
    stack.setExecutor({
      run: async ctx => {
        expect(ctx.agentId).toBe('codex');
        const payload = ctx.task.payload as { sku?: string } | null;
        return { outcome: 'complete', result: { listed: true, sku: payload?.sku ?? null } };
      },
    });
    const res = await api(`/api/v1/org/tasks/${created.body.id}/dispatch`, { method: 'POST' });
    expect(res.status).toBe(200);
    const result = res.body as DispatchResult;
    expect(result.task.status).toBe('done');
    expect(result.task.result).toEqual({ listed: true, sku: 'sku-1' });
    expect(result.task.transitions.map((t: { status: string }) => t.status)).toEqual([
      'pending', 'dispatched', 'running', 'done',
    ]);
  });

  it('cancels a pending task over HTTP, is idempotent, and rejects cancelling a settled task', async () => {
    const { org, employee } = await bootstrapTeam();
    const taskBody = { organizationId: org.id, title: '上架', payload: { sku: 'sku-1' }, employeeId: employee.id };

    const pending = await api('/api/v1/org/tasks', { method: 'POST', body: taskBody });
    expect((await api(`/api/v1/org/tasks/${pending.body.id}/cancel`, { method: 'POST', token: null })).status).toBe(401);

    const cancelled = await api(`/api/v1/org/tasks/${pending.body.id}/cancel`, {
      method: 'POST',
      body: { note: 'owner abort' },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.task.status).toBe('cancelled');
    expect(cancelled.body.task.transitions.at(-1)).toMatchObject({ status: 'cancelled', note: 'owner abort' });
    expect((await api(`/api/v1/org/tasks/${pending.body.id}/cancel`, { method: 'POST' })).status).toBe(200);

    const settled = await api('/api/v1/org/tasks', { method: 'POST', body: taskBody });
    stack.setExecutor({ run: async () => ({ outcome: 'complete' }) });
    const dispatched = await api(`/api/v1/org/tasks/${settled.body.id}/dispatch`, { method: 'POST' });
    expect(dispatched.body.task.status).toBe('done');
    const conflict = await api(`/api/v1/org/tasks/${settled.body.id}/cancel`, { method: 'POST' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('TASK_CONFLICT');
  });

  it('returns 503 ORG_EXECUTOR_UNCONFIGURED when no executor is assembled', async () => {
    // A second process assembled with org service but no task executor.
    const policyStore2 = new MemoryPolicyStore();
    policyStore2.put(DEFAULT_POLICY_V1);
    const decisions2 = new DecisionService({
      policyStore: policyStore2,
      recordStore: new MemoryDecisionStore(),
      audit: new DecisionAuditChain(new Ed25519MemorySigner('audit-seal-noexec')),
    });
    const org2 = new OrgService({ decisions: decisions2 });
    const app2 = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-noexec'),
      internalToken: TOKEN,
      decisionService: decisions2,
      orgService: org2,
    });
    await app2.listen({ host: '127.0.0.1', port: 0 });
    const port2 = (app2.server.address() as { port: number }).port;
    try {
      const created = await fetch(`http://127.0.0.1:${port2}/api/v1/org/organizations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ name: '无执行器组织' }),
      });
      const org = await created.json();
      const task = await fetch(`http://127.0.0.1:${port2}/api/v1/org/tasks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ organizationId: org.id, title: 't', payload: {} }),
      }).then(r => r.json());
      const res = await fetch(`http://127.0.0.1:${port2}/api/v1/org/tasks/${task.id}/dispatch`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.code).toBe('ORG_EXECUTOR_UNCONFIGURED');
      expect(body.retryable).toBe(true);
    } finally {
      await app2.close();
    }
  });
  it('returns 409 TASK_BLOCKED when a task dependency is not done', async () => {
    const { org, employee } = await bootstrapTeam();
    const first = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: { organizationId: org.id, title: '采集', payload: {}, employeeId: employee.id },
    });
    const second = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: '汇总',
        payload: {},
        employeeId: employee.id,
        dependsOn: [first.body.id],
      },
    });
    expect(second.status).toBe(201);
    expect(second.body.dependsOn).toEqual([first.body.id]);

    const blocked = await api(`/api/v1/org/tasks/${second.body.id}/dispatch`, { method: 'POST' });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      code: 'TASK_BLOCKED',
      retryable: true,
      details: { blockedBy: [first.body.id] },
    });
    expect((await api(`/api/v1/org/tasks/${second.body.id}`)).body.status).toBe('pending');
  });
});

describe('org contract: experience review gate (F4.2)', () => {
  it('serves the candidate list and catalog view, with pending entries invisible', async () => {
    const org = (await api('/api/v1/org/organizations', { method: 'POST', body: orgBody() })).body;

    const candidates = await api(`/api/v1/org/experience?organizationId=${encodeURIComponent(org.id)}`);
    expect(candidates.status).toBe(200);
    expect(candidates.body.candidates).toEqual([]);

    const sops = await api(`/api/v1/org/sops?organizationId=${encodeURIComponent(org.id)}&skillId=content-production`);
    expect(sops.status).toBe(200);
    expect(sops.body.sops).toHaveLength(1);
    expect(sops.body.sops[0].advisories).toEqual([]);
  });

  it('maps a missing candidate to 404 and rejects unauthenticated reads', async () => {
    const missing = await api('/api/v1/org/experience/exp-nope/promote', { method: 'POST', body: {} });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('EXPERIENCE_NOT_FOUND');

    const anonymous = await api('/api/v1/org/experience', { token: null });
    expect(anonymous.status).toBe(401);
  });
});

describe('org contract: goals (F5.1)', () => {
  it('creates, reads, lists and updates a goal over bearer HTTP', async () => {
    const org = (await api('/api/v1/org/organizations', { method: 'POST', body: orgBody() })).body;

    const created = await api('/api/v1/org/goals', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: '每周补货复盘',
        period: 'weekly',
        projectId: 'prj_a',
        schedule: { hourUtc: 9, minuteUtc: 30, weekdayUtc: 1 },
        taskTemplate: { title: '采集补货数据', payload: { kind: 'restock-review' }, requiredSkill: 'ops' },
      },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      format: 'zeus-org-goal',
      organizationId: org.id,
      title: '每周补货复盘',
      period: 'weekly',
      status: 'active',
      projectId: 'prj_a',
      schedule: { hourUtc: 9, minuteUtc: 30, weekdayUtc: 1 },
      taskTemplate: { title: '采集补货数据', payload: { kind: 'restock-review' }, requiredSkill: 'ops' },
    });

    const list = await api(`/api/v1/org/goals?organizationId=${encodeURIComponent(org.id)}`);
    expect(list.status).toBe(200);
    expect(list.body.goals).toHaveLength(1);

    const single = await api(`/api/v1/org/goals/${created.body.id}`);
    expect(single.status).toBe(200);
    expect(single.body.id).toBe(created.body.id);

    const patched = await api(`/api/v1/org/goals/${created.body.id}`, {
      method: 'PATCH',
      body: { status: 'archived', projectId: null, schedule: null, taskTemplate: null },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe('archived');
    expect(patched.body.projectId).toBeUndefined();
    expect(patched.body.schedule).toBeUndefined();
    expect(patched.body.taskTemplate).toBeUndefined();

    const deleted = await api(`/api/v1/org/goals/${created.body.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect((await api(`/api/v1/org/goals/${created.body.id}`)).status).toBe(404);
  });

  it('serves the built-in template catalog and accepts a templateRef goal', async () => {
    const org = (await api('/api/v1/org/organizations', { method: 'POST', body: orgBody() })).body;
    const catalog = await api('/api/v1/org/goal-templates');
    expect(catalog.status).toBe(200);
    expect(catalog.body.templates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'weekly-report',
          steps: expect.arrayContaining([
            expect.objectContaining({ id: 'collect' }),
            expect.objectContaining({ id: 'summarize', dependsOn: ['collect'] }),
          ]),
        }),
      ]),
    );

    const created = await api('/api/v1/org/goals', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: '周报流水线',
        period: 'daily',
        schedule: { hourUtc: 6, minuteUtc: 0 },
        templateRef: 'weekly-report',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.templateRef).toBe('weekly-report');
    expect(created.body.taskTemplate).toBeUndefined();

    const unknown = await api('/api/v1/org/goals', {
      method: 'POST',
      body: { organizationId: org.id, title: 'x', templateRef: 'no-such-template' },
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe('VALIDATION_FAILED');

    const both = await api('/api/v1/org/goals', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: 'x',
        templateRef: 'weekly-report',
        taskTemplate: { title: '单任务' },
      },
    });
    expect(both.status).toBe(400);
    expect(both.body.code).toBe('VALIDATION_FAILED');
  });

  it('maps bad input to 400 and unknown ids to 404', async () => {
    const org = (await api('/api/v1/org/organizations', { method: 'POST', body: orgBody() })).body;
    const bad = await api('/api/v1/org/goals', {
      method: 'POST',
      body: { organizationId: org.id, title: 'x', period: 'monthly' },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');

    const badWeekly = await api('/api/v1/org/goals', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: 'x',
        period: 'weekly',
        schedule: { hourUtc: 9, minuteUtc: 0 },
      },
    });
    expect(badWeekly.status).toBe(400);
    expect(badWeekly.body.code).toBe('VALIDATION_FAILED');

    expect((await api('/api/v1/org/goals/goal-nope')).status).toBe(404);
    const patchMissing = await api('/api/v1/org/goals/goal-nope', { method: 'PATCH', body: { title: 'x' } });
    expect(patchMissing.status).toBe(404);
    expect(patchMissing.body.code).toBe('GOAL_NOT_FOUND');
  });

  it('rejects unauthenticated goal reads and writes', async () => {
    for (const [method, path] of [
      ['POST', '/api/v1/org/goals'],
      ['GET', '/api/v1/org/goals'],
      ['GET', '/api/v1/org/goals/goal-1'],
      ['GET', '/api/v1/org/goal-templates'],
      ['PATCH', '/api/v1/org/goals/goal-1'],
      ['DELETE', '/api/v1/org/goals/goal-1'],
    ] as const) {
      const res = await api(path, { method, token: null, ...(method !== 'GET' ? { body: {} } : {}) });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('GATE-M2: one organization-level closed loop', () => {
  it('建组织 → 建员工 → 派发 → D2 决策点同步审批 → 完成，全程审计可回放', async () => {
    const { org, employee } = await bootstrapTeam('refund');

    const created = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: '客户退款 1200 元',
        payload: { orderId: 'ord-1', amount: 1200 },
        employeeId: employee.id,
      },
    });
    expect(created.status).toBe(201);
    const taskId = created.body.id as string;

    // Scripted agent (callback-style): the first run suspends at the D2
    // refund checkpoint; on resume the approved decision is replayed by
    // idempotencyKey and execution proceeds to completion.
    stack.setExecutor({
      run: async ctx => {
        const payload = ctx.task.payload as { amount: number };
        await ctx.requestDecision({
          intent: 'refund-order',
          amount: { value: payload.amount, currency: 'CNY' },
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: `refund-${taskId}`,
        });
        return { outcome: 'complete', result: { refunded: true, orderId: 'ord-1' } };
      },
    });

    // Dispatch pauses at the D2 checkpoint (1200 CNY → D2 sync approval).
    const dispatched = await api(`/api/v1/org/tasks/${taskId}/dispatch`, { method: 'POST' });
    expect(dispatched.status).toBe(200);
    expect(dispatched.body.task.status).toBe('awaiting_decision');
    expect(dispatched.body.decision.grade).toBe('D2');
    expect(dispatched.body.decision.status).toBe('blocked');
    const decisionId = dispatched.body.decision.id as string;

    // The decision is independently queryable.
    const decisionGet = await api(`/api/v1/decisions/${decisionId}`);
    expect(decisionGet.status).toBe(200);
    expect(decisionGet.body.domain).toBe(`org:${org.id}`);

    // Owner approves through the task resume; loop completes.
    const resumed = await api(`/api/v1/org/tasks/${taskId}/resume`, {
      method: 'POST',
      body: { decision: 'approve', approver: 'owner', comment: 'gate-m2 approved' },
    });
    expect(resumed.status).toBe(200);
    expect(resumed.body.task.status).toBe('done');
    expect(resumed.body.task.result).toEqual({ refunded: true, orderId: 'ord-1' });
    expect(resumed.body.task.transitions.map((t: { status: string }) => t.status)).toEqual([
      'pending', 'dispatched', 'running', 'awaiting_decision', 'running', 'done',
    ]);

    // Replay the decision trail (audit is append-only and replayable).
    const replay = await api(`/api/v1/decisions/${decisionId}/replay?format=json`);
    expect(replay.status).toBe(200);
    const eventTypes = replay.body.events.map((e: { type: string }) => e.type);
    expect(eventTypes).toContain('decision.created');
    expect(eventTypes).toContain('decision.approved');

    // The task lists under the organization.
    const list = await api(`/api/v1/org/tasks?organizationId=${encodeURIComponent(org.id)}`);
    expect(list.body.tasks).toHaveLength(1);
    expect(list.body.tasks[0].status).toBe('done');
  });

  it('rejects a resume carrying an approval for an already-rejected decision with 409, not 500 (C-6)', async () => {
    const { org, employee } = await bootstrapTeam('refund');
    const created = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: '客户退款 1200 元',
        payload: { orderId: 'ord-2', amount: 1200 },
        employeeId: employee.id,
      },
    });
    const taskId = created.body.id as string;
    stack.setExecutor({
      run: async ctx => {
        const payload = ctx.task.payload as { amount: number };
        await ctx.requestDecision({
          intent: 'refund-order',
          amount: { value: payload.amount, currency: 'CNY' },
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: `refund-${taskId}`,
        });
        return { outcome: 'complete', result: { refunded: true, orderId: 'ord-2' } };
      },
    });

    const dispatched = await api(`/api/v1/org/tasks/${taskId}/dispatch`, { method: 'POST' });
    expect(dispatched.body.task.status).toBe('awaiting_decision');
    const decisionId = dispatched.body.decision.id as string;

    // Settle the decision as rejected straight through the decision face.
    const rejected = await api(`/api/v1/decisions/${decisionId}/approval`, {
      method: 'POST',
      body: { decision: 'reject', approver: 'owner' },
    });
    expect(rejected.status).toBe(200);

    // Re-entering the settled decision through the task resume must be a clean
    // 409 state conflict — before C-6 it fell through to a blanket 500 with no
    // server-side log, reading like the service was down.
    const resumed = await api(`/api/v1/org/tasks/${taskId}/resume`, {
      method: 'POST',
      body: { decision: 'approve', approver: 'owner' },
    });
    expect(resumed.status).toBe(409);
    expect(resumed.body.code).toBe('GRADE_REQUIRES_APPROVAL');
    // The task remains parked: the rejected decision was not replayed as done.
    // GET /tasks/:id returns the task object itself, not a { task } envelope.
    const parked = await api(`/api/v1/org/tasks/${taskId}`);
    expect(parked.body.status).toBe('awaiting_decision');
  });

  it('rejects an unknown resume verdict with 400 (C-6)', async () => {
    const { org, employee } = await bootstrapTeam('refund');
    const created = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: {
        organizationId: org.id,
        title: '客户退款',
        payload: { orderId: 'ord-3', amount: 500 },
        employeeId: employee.id,
      },
    });
    const taskId = created.body.id as string;
    stack.setExecutor({
      run: async ctx => {
        const payload = ctx.task.payload as { amount: number };
        await ctx.requestDecision({
          intent: 'refund-order',
          amount: { value: payload.amount, currency: 'CNY' },
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: `refund-${taskId}`,
        });
        return { outcome: 'complete', result: { refunded: true } };
      },
    });
    const dispatched = await api(`/api/v1/org/tasks/${taskId}/dispatch`, { method: 'POST' });
    expect(dispatched.body.task.status).toBe('awaiting_decision');

    // An unrecognised verdict is a client validation error, not a service fault.
    const resumed = await api(`/api/v1/org/tasks/${taskId}/resume`, {
      method: 'POST',
      body: { decision: 'approve-please', approver: 'owner' },
    });
    expect(resumed.status).toBe(400);
    expect(resumed.body.code).toBe('VALIDATION_FAILED');
  });
});
