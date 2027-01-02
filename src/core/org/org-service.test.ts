/**
 * T-M2-01/03/04 core org service tests (design §4.4/§6.2):
 * organization/department/position lifecycle, hierarchy cycle rejection,
 * agent binding, dispatcher state machine (pending→dispatched→running→
 * awaiting_decision→done; no-match explicit report), and versioned threshold
 * configuration. Pure in-memory, no HTTP.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { DecisionService } from '../decision-service/service.js';
import { MAX_ORG_TASK_DEADLINE_MS, MIN_TASK_DEADLINE_MS, validateTaskDeadlineMs } from './execution/backoff.js';
import {
  ExecutorError,
  InMemoryActionStore,
  MemoryOrgStore,
  OrgService,
  ORG_ERROR_CODES,
  type OrgTaskExecutor,
} from './index.js';
import { MemoryDecisionStore } from '../decision-service/store.js';
import type { Employee } from './roster.js';
import type { OrgTask } from './types.js';
import { DecisionAuditChain } from '../audit/audit-chain.js';
import { Ed25519MemorySigner } from '../../registry/signing.js';
import { MemoryPolicyStore } from '../grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../grading/default-policy.js';
import type { DecisionRequest } from '../grading/policy.js';

const thrownMatching = (shape: Record<string, unknown>): Error =>
  expect.objectContaining(shape) as unknown as Error;

function makeDecisionService(): DecisionService {
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  return new DecisionService({
    policyStore,
    recordStore: new MemoryDecisionStore(),
    audit: new DecisionAuditChain(new Ed25519MemorySigner('org-test-audit')),
  });
}

/** Same as `makeDecisionService` but exposes the record store so a test can
 *  seed a settled-but-unsigned decision record (C-2 reproduction). */
function makeDecisionServiceWithStore(): { service: DecisionService; store: MemoryDecisionStore } {
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  const store = new MemoryDecisionStore();
  const service = new DecisionService({
    policyStore,
    recordStore: store,
    audit: new DecisionAuditChain(new Ed25519MemorySigner('org-test-audit')),
  });
  return { service, store };
}

const FAST_RETRY = { maxAttempts: 3, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 } as const;

function makeService(decisions?: DecisionService) {
  let seq = 0;
  const store = new MemoryOrgStore();
  const service = new OrgService({
    store,
    ...(decisions ? { decisions } : {}),
    clock: () => '2026-10-22T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { ...FAST_RETRY },
    taskDeadlineMs: 60_000,
  });
  return { service, store, org: service.createOrganization({ name: '自营电商', scaleTier: 'small' }) };
}

/** Phase-2 employee fixture; the harness rebinds organizationId to the real org. */
function employee(overrides: Partial<Employee> = {}): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    id: 'emp-ops-1',
    organizationId: 'org:unset',
    teamId: 'team-ops',
    staffId: 'ops001',
    name: 'Ops',
    nameNorm: 'ops',
    type: 'agent',
    status: 'active',
    profile: { runtimeId: 'codex' },
    createdAt: '2026-10-22T00:00:00.000Z',
    updatedAt: '2026-10-22T00:00:00.000Z',
    ...overrides,
  };
}

/**
 * Phase-2 harness: a service with a roster reader. The org id is only known
 * after `createOrganization`, so the reader closure resolves it lazily.
 */
function makeServiceWithRoster(employees: (orgId: string) => Employee[], decisions?: DecisionService) {  let currentOrgId = '';
  let seq = 0;
  const store = new MemoryOrgStore();
  const service = new OrgService({
    store,
    ...(decisions ? { decisions } : {}),
    roster: {
      getEmployee: id => employees(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => employees(orgId),
    },
    clock: () => '2026-10-22T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { ...FAST_RETRY },
    taskDeadlineMs: 60_000,
  });
  const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
  currentOrgId = org.id;
  return { service, store, org };
}

describe('OrgService organizations (T-M2-01)', () => {
  it('creates an organization with slug id, stable across non-Latin fallback digest', () => {
    let seq = 0;
    const service = new OrgService({
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
    });
    const org = service.createOrganization({ name: 'Acme Shop', scaleTier: 'small' });
    expect(org.id).toBe('org:acme-shop');
    expect(org.scaleTier).toBe('small');
    expect(org.version).toBe(1);
    // duplicate name conflicts
    expect(() => service.createOrganization({ name: 'Acme Shop' })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.ORGANIZATION_CONFLICT }),
    );
  });

  it('validates name and scaleTier', () => {
    const { service } = makeService();
    expect(() => service.createOrganization({ name: '  ' })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
    expect(() => service.createOrganization({ name: 'x', scaleTier: 'galaxy' as never })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
  });

  it('rejects an unknown parent organization', () => {
    const { service } = makeService();
    expect(() => service.createOrganization({ name: '分部', parentId: 'org:missing' })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.ORGANIZATION_NOT_FOUND }),
    );
  });
});

describe('OrgService dispatcher (T-M2-03)', () => {
  let service: OrgService;
  let store: MemoryOrgStore;
  let orgId: string;
  let employeeId: string;

  beforeEach(() => {
    const decisions = makeDecisionService();
    const built = makeServiceWithRoster(orgId => [employee({ organizationId: orgId })], decisions);
    service = built.service;
    store = built.store;
    orgId = built.org.id;
    employeeId = 'emp-ops-1';
  });

  it('persists employeeId on a task for the phase-2 roster', () => {
    const harness = makeServiceWithRoster(orgId => [employee({ organizationId: orgId })]);
    const task = harness.service.createTask({
      organizationId: harness.org.id,
      title: '员工派单',
      payload: { x: 1 },
      employeeId: 'emp-ops-1',
    });
    expect(harness.service.getTask(task.id).employeeId).toBe('emp-ops-1');
  });

  it('refuses an employee task that names an employee of another organization', () => {
    const harness = makeServiceWithRoster(orgId => [
      employee({ organizationId: orgId }),
      employee({ id: 'emp-other-org', organizationId: 'org:elsewhere', staffId: 'els001', name: 'Else', nameNorm: 'else' }),
    ]);
    expect(() =>
      harness.service.createTask({
        organizationId: harness.org.id,
        title: '跨组织派单',
        payload: { x: 1 },
        employeeId: 'emp-other-org',
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
  });

  it('runs the full pending→dispatched→running→done loop for an employee', async () => {
    const task = service.createTask({
      organizationId: orgId,
      title: '上架商品',
      payload: { sku: 'sku-1' },
      employeeId,
    });
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        expect(ctx.agentId).toBe('codex');
        return { outcome: 'complete', result: { listed: true } };
      },
    };
    const res = await service.dispatch(task.id, executor);
    expect(res.task.status).toBe('done');
    expect(res.task.result).toEqual({ listed: true });
    expect(res.task.assignedAgentId).toBe('codex');
    expect(res.task.transitions.map(t => t.status)).toEqual(['pending', 'dispatched', 'running', 'done']);
  });

  it('flows the employee credential references into the run context (never secret values)', async () => {
    const harness = makeServiceWithRoster(orgId => [
      employee({
        organizationId: orgId,
        profile: { runtimeId: 'codex', credentialRefs: ['agent-world:service-token', 'commerce:oauth'] },
      }),
    ]);
    const task = harness.service.createTask({
      organizationId: harness.org.id,
      title: '起 graph',
      payload: {},
      employeeId: 'emp-ops-1',
    });
    let seen: readonly string[] | undefined;
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        seen = ctx.credentialRefs;
        return { outcome: 'complete', result: { grantedRefs: [...ctx.credentialRefs] } };
      },
    };
    const res = await harness.service.dispatch(task.id, executor);
    expect(seen).toEqual(['agent-world:service-token', 'commerce:oauth']);
    expect(res.task.result).toEqual({
      grantedRefs: ['agent-world:service-token', 'commerce:oauth'],
    });
  });

  it('pauses at a D2 checkpoint and resumes to done after approval', async () => {
    const decisions = makeDecisionService();
    const built = makeServiceWithRoster(orgId => [employee({ organizationId: orgId })], decisions);
    const svc = built.service;
    const task = svc.createTask({
      organizationId: built.org.id,
      title: '退款 1200',
      payload: { amount: 1200 },
      employeeId: 'emp-ops-1',
    });

    const refundReq: Omit<DecisionRequest, 'domain'> = {
      intent: 'refund',
      amount: { value: 1200, currency: 'CNY' },
      impact: 'self',
      reversibility: 'reversible',
      idempotencyKey: `refund-${task.id}`,
    };
    // callback-style: the first run suspends at the blocked D2 decision;
    // resume replays the approved decision and completes.
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        const d = await ctx.requestDecision(refundReq);
        expect(d.grade).toBe('D2');
        return { outcome: 'complete', result: { refunded: true } };
      },
    };
    const paused = await svc.dispatch(task.id, executor);
    expect(paused.task.status).toBe('awaiting_decision');
    expect(paused.decision?.grade).toBe('D2');
    expect(paused.decision?.status).toBe('blocked');

    const resumed = await svc.resume(task.id, executor, {
      decision: 'approve',
      approver: 'owner',
      comment: 'ok',
    });
    expect(resumed.task.status).toBe('done');
    expect(resumed.task.result).toEqual({ refunded: true });
    expect(resumed.task.transitions.map(t => t.status)).toEqual([
      'pending', 'dispatched', 'running', 'awaiting_decision', 'running', 'done',
    ]);
  });

  /**
   * Agent worker with a D2 ceiling plus an org owner, so the D3 escalation walk
   * has somewhere to land. `people()` rebinds organizationId after the org exists.
   */
  function makeOwnerHarness() {
    const worker = employee({ organizationId: 'org:unset' });
    const owner: Employee = {
      format: 'zeus-employee', version: 1, id: 'emp-owner', organizationId: 'org:unset',
      staffId: 'own1', name: 'Owner', nameNorm: 'owner', type: 'human',
      authority: { org: 'owner' }, status: 'active',
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    };
    let seq = 0;
    let currentOrgId = '';
    const people = (): Employee[] => [owner, worker].map(e => ({ ...e, organizationId: currentOrgId }));
    const decisions = makeDecisionService();
    const service = new OrgService({
      store: new MemoryOrgStore(),
      decisions,
      roster: {
        getEmployee: id => people().find(e => e.id === id),
        listEmployees: () => people(),
      },
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
      retryPolicy: { ...FAST_RETRY },
      taskDeadlineMs: 60_000,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
    currentOrgId = org.id;
    return { service, decisions, org, worker };
  }

  const publishExecutor: OrgTaskExecutor = {
    run: async ctx => {
      await ctx.requestDecision({
        intent: 'publish',
        impact: 'external',
        reversibility: 'irreversible',
        idempotencyKey: 'publish-once',
      });
      return { outcome: 'complete', result: { published: true } };
    },
  };

  it('requires the escalated owner to sign a decision above the executor ceiling (P3-03)', async () => {
    const { service, org, worker } = makeOwnerHarness();
    const task = service.createTask({
      organizationId: org.id,
      title: '对外发布',
      payload: {},
      employeeId: worker.id,
    });
    const paused = await service.dispatch(task.id, publishExecutor);
    expect(paused.task.status).toBe('awaiting_decision');
    expect(paused.decision?.grade).toBe('D3');

    // A plain operator string is refused: it names nobody on the escalation chain.
    await expect(
      service.resume(task.id, publishExecutor, { decision: 'approve', approver: 'ops-lead' }),
    ).rejects.toThrow(/must be approved by own1/);
    expect(service.getTask(task.id).status).toBe('awaiting_decision');

    // The escalated owner unlocks it.
    const resumed = await service.resume(task.id, publishExecutor, { decision: 'approve', approver: 'own1' });
    expect(resumed.task.status).toBe('done');
    expect(resumed.task.result).toEqual({ published: true });
  });

  it('refuses a task whose decision was signed off-route by an unauthorized approver (P3-03)', async () => {
    const { service, decisions, org, worker } = makeOwnerHarness();
    const task = service.createTask({
      organizationId: org.id,
      title: '对外发布',
      payload: {},
      employeeId: worker.id,
    });
    const paused = await service.dispatch(task.id, publishExecutor);
    expect(paused.decision?.grade).toBe('D3');
    // Settle straight through the decision face, skipping the org approval route.
    await decisions.approve(paused.decision!.id, { decision: 'approve', approver: 'ops-lead' });
    await expect(service.resume(task.id, publishExecutor)).rejects.toThrow(/must be approved by own1/);
    expect(service.getTask(task.id).status).toBe('awaiting_decision');
  });

  it('refuses to resume an archived legacy task (P3-05)', async () => {
    const built = makeService(makeDecisionService());
    const svc = built.service;
    built.store.putTask({
      format: 'zeus-org-task', version: 1,
      id: 'task-archived', organizationId: built.org.id, title: '旧岗位任务',
      payload: {}, status: 'awaiting_decision', decisionId: 'dec-archived', archived: true,
      transitions: [{ status: 'awaiting_decision', at: '2026-10-22T00:00:00.000Z' }],
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    });
    await expect(svc.claimResume('task-archived')).rejects.toThrow(/archived/);
  });

  it('refuses to resume a task whose decision was settled without a signature (C-2)', async () => {
    const { service: decisions, store: decisionStore } = makeDecisionServiceWithStore();
    const built = makeServiceWithRoster(orgId => [employee({ organizationId: orgId })], decisions);
    const svc = built.service;
    const task = built.service.createTask({
      organizationId: built.org.id,
      title: '挂起任务',
      payload: {},
      employeeId: 'emp-ops-1',
    });
    // Seed the decision record the task is parked on: settled by the SLA
    // timeout (rejected/timed-out) or auto-decided, so it carries NO approval
    // signature. Without the guard the read path skips the authority check and
    // resumes the task as if the decision were approved.
    decisionStore.put({
      format: 'zeus-decision',
      version: 1,
      id: 'dec-settled',
      intent: 'publish',
      domain: `org:${built.org.id}`,
      impact: 'external',
      reversibility: 'irreversible',
      grade: 'D3',
      mode: 'human-led',
      status: 'rejected',
      result: { outcome: 'timed-out', at: '2026-10-22T01:00:00.000Z' },
      ruleId: 'halt',
      gradeReason: 'test',
      policyVersion: 0,
      createdAt: '2026-10-22T00:00:00.000Z',
      updatedAt: '2026-10-22T01:00:00.000Z',
      auditSeq: 1,
      approvals: [],
    } as unknown as import('../decision-service/types.js').DecisionRecord);
    built.store.putTask({
      format: 'zeus-org-task', version: 1,
      id: task.id, organizationId: built.org.id, title: '挂起任务',
      payload: {}, employeeId: 'emp-ops-1',
      status: 'awaiting_decision', decisionId: 'dec-settled',
      transitions: [{ status: 'awaiting_decision', at: '2026-10-22T00:00:00.000Z' }],
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    });
    await expect(svc.claimResume(task.id)).rejects.toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.TASK_CONFLICT }),
    );
    // The task must stay parked, not be transitioned to running.
    expect(svc.getTask(task.id).status).toBe('awaiting_decision');
  });

  it('reports the escalation gap when the roster is absent instead of failing open silently', async () => {
    const { service: decisions, store: decisionStore } = makeDecisionServiceWithStore();
    const onEscalationSkipped = vi.fn();
    let seq = 0;
    const store = new MemoryOrgStore();
    const service = new OrgService({
      store,
      decisions,
      onEscalationSkipped,
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
      retryPolicy: { ...FAST_RETRY },
      taskDeadlineMs: 60_000,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });

    decisionStore.put({
      id: 'dec-gap',
      intent: 'publish',
      domain: `org:${org.id}`,
      impact: 'external',
      reversibility: 'irreversible',
      grade: 'D3',
      mode: 'human-led',
      status: 'awaiting_approval',
      ruleId: 'halt',
      gradeReason: 'test',
      policyVersion: 0,
      createdAt: '2026-10-22T00:00:00.000Z',
      updatedAt: '2026-10-22T00:00:00.000Z',
      auditSeq: 1,
      approvals: [],
    } as unknown as import('../decision-service/types.js').DecisionRecord);
    store.putTask({
      format: 'zeus-org-task', version: 1,
      id: 'task-gap', organizationId: org.id, title: '对外发布',
      payload: {}, employeeId: 'emp-ops-1',
      status: 'awaiting_decision', decisionId: 'dec-gap',
      transitions: [{ status: 'awaiting_decision', at: '2026-10-22T00:00:00.000Z' }],
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    } as OrgTask);

    const resumed = await service.claimResume('task-gap', { decision: 'approve', approver: 'ops-lead' });

    expect(onEscalationSkipped).toHaveBeenCalledTimes(1);
    expect(String(onEscalationSkipped.mock.calls[0]?.[0])).toContain('roster is absent');
    // The pre-wiring skip is preserved: the task still resumes, not fails closed.
    expect(resumed.task.status).toBe('running');
  });

  it('reports the skip when the task has no employee id (legacy position path)', async () => {
    const { service: decisions, store: decisionStore } = makeDecisionServiceWithStore();
    const onEscalationSkipped = vi.fn();
    let seq = 0;
    const store = new MemoryOrgStore();
    const service = new OrgService({
      store,
      decisions,
      onEscalationSkipped,
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
      retryPolicy: { ...FAST_RETRY },
      taskDeadlineMs: 60_000,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });

    decisionStore.put({
      id: 'dec-legacy',
      intent: 'publish',
      domain: `org:${org.id}`,
      impact: 'external',
      reversibility: 'irreversible',
      grade: 'D3',
      mode: 'human-led',
      status: 'awaiting_approval',
      ruleId: 'halt',
      gradeReason: 'test',
      policyVersion: 0,
      createdAt: '2026-10-22T00:00:00.000Z',
      updatedAt: '2026-10-22T00:00:00.000Z',
      auditSeq: 1,
      approvals: [],
    } as unknown as import('../decision-service/types.js').DecisionRecord);
    store.putTask({
      format: 'zeus-org-task', version: 1,
      id: 'task-legacy', organizationId: org.id, title: '旧岗位任务',
      payload: {},
      status: 'awaiting_decision', decisionId: 'dec-legacy',
      transitions: [{ status: 'awaiting_decision', at: '2026-10-22T00:00:00.000Z' }],
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    } as OrgTask);

    const resumed = await service.claimResume('task-legacy', { decision: 'approve', approver: 'ops-lead' });

    expect(onEscalationSkipped).toHaveBeenCalledTimes(1);
    expect(String(onEscalationSkipped.mock.calls[0]?.[0])).toContain('employeeId');
    // The position path is retired but still resumes; the gap is reported, not enforced.
    expect(resumed.task.status).toBe('running');
  });

  it('reports the skip when the decisions service is not wired at all', async () => {
    const onEscalationSkipped = vi.fn();
    let seq = 0;
    const store = new MemoryOrgStore();
    const service = new OrgService({
      store,
      onEscalationSkipped,
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
      retryPolicy: { ...FAST_RETRY },
      taskDeadlineMs: 60_000,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
    store.putTask({
      format: 'zeus-org-task', version: 1,
      id: 'task-unwired', organizationId: org.id, title: '对外发布',
      payload: {}, employeeId: 'emp-ops-1',
      status: 'awaiting_decision', decisionId: 'dec-unwired',
      transitions: [{ status: 'awaiting_decision', at: '2026-10-22T00:00:00.000Z' }],
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    } as OrgTask);

    const resumed = await service.claimResume('task-unwired');

    expect(onEscalationSkipped).toHaveBeenCalledTimes(1);
    expect(String(onEscalationSkipped.mock.calls[0]?.[0])).toContain('decisions service is absent');
    expect(resumed.task.status).toBe('running');
  });

  it('does not overwrite a cancel that lands while awaiting the approval verdict (C-5)', async () => {
    // Build an owner harness whose decision service's `approve` — the one real
    // await between the resume claim and its transition — fires a cancel. The
    // stale claim-time row must not then be transitioned back to running.
    const worker = employee({ organizationId: 'org:unset' });
    const owner: Employee = {
      format: 'zeus-employee', version: 1, id: 'emp-owner', organizationId: 'org:unset',
      staffId: 'own1', name: 'Owner', nameNorm: 'owner', type: 'human',
      authority: { org: 'owner' }, status: 'active',
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    };
    const realDecisions = makeDecisionService();
    let currentOrgId = '';
    let seq = 0;
    const people = (): Employee[] => [owner, worker].map(e => ({ ...e, organizationId: currentOrgId }));
    // The Proxy is built before the service exists, so it reads the live refs
    // through a holder: the cancel fires on `svc` once the task id is known.
    const refs: { svc?: OrgService; taskId?: string } = {};
    const wrappedDecisions = new Proxy(realDecisions, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver);
        if (prop === 'approve') {
          return (...args: Parameters<DecisionService['approve']>) => {
            // A cancel lands during the in-flight verdict, before resume returns.
            if (refs.svc && refs.taskId) refs.svc.cancel(refs.taskId, 'owner cancelled while approving');
            return (value as DecisionService['approve']).apply(target, args);
          };
        }
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      },
    });
    const service = new OrgService({
      store: new MemoryOrgStore(),
      decisions: wrappedDecisions as unknown as DecisionService,
      roster: { getEmployee: id => people().find(e => e.id === id), listEmployees: () => people() },
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
      retryPolicy: { ...FAST_RETRY },
      taskDeadlineMs: 60_000,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
    currentOrgId = org.id;
    refs.svc = service;

    const task = service.createTask({
      organizationId: org.id,
      title: '对外发布',
      payload: {},
      employeeId: worker.id,
    });
    refs.taskId = task.id;
    const paused = await service.dispatch(task.id, publishExecutor);
    expect(paused.task.status).toBe('awaiting_decision');

    // The approve path fires the cancel, so resume must refuse to resume.
    await expect(
      service.resume(task.id, publishExecutor, { decision: 'approve', approver: 'own1' }),
    ).rejects.toThrow(thrownMatching({ code: ORG_ERROR_CODES.TASK_CONFLICT }));
    // The cancel is authoritative: the task stays cancelled, never running/done.
    expect(service.getTask(task.id).status).toBe('cancelled');
  });

  it('refuses to review an archived legacy task (P3-05)', () => {
    const built = makeService(makeDecisionService());
    const svc = built.service;
    built.store.putTask({
      format: 'zeus-org-task', version: 1,
      id: 'task-archived-review', organizationId: built.org.id, title: '旧岗位任务',
      payload: {}, status: 'review', archived: true,
      transitions: [{ status: 'review', at: '2026-10-22T00:00:00.000Z' }],
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    });
    expect(() => svc.acceptTaskReview('task-archived-review')).toThrow(/archived/);
    expect(() => svc.rejectTaskReview('task-archived-review', 'no')).toThrow(/archived/);
  });

  it('auto-decides a D0 checkpoint without pausing', async () => {
    const decisions = makeDecisionService();
    const built = makeServiceWithRoster(orgId => [employee({ organizationId: orgId })], decisions);
    const svc = built.service;
    const task = svc.createTask({
      organizationId: built.org.id,
      title: '改标题',
      payload: {},
      employeeId: 'emp-ops-1',
    });
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        const d = await ctx.requestDecision({
          intent: 'edit-title',
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: `t-${task.id}`,
        });
        expect(d.status).toBe('decided');
        expect(d.grade).toBe('D0');
        return { outcome: 'complete', result: { edited: true } };
      },
    };
    const res = await svc.dispatch(task.id, executor);
    expect(res.task.status).toBe('done');
  });

  it('retries an unknown error then records failedKind when attempts are exhausted', async () => {
    const task = service.createTask({ organizationId: orgId, title: '炸', payload: {}, employeeId });
    const executor: OrgTaskExecutor = {
      run: async () => {
        throw new Error('boom');
      },
    };
    const res = await service.dispatch(task.id, executor);
    expect(res.task.status).toBe('failed');
    expect(res.task.error).toBe('boom');
    // An unclassified error is treated as retryable and retried up to maxAttempts.
    expect(res.task.failedKind).toBe('retryable_exhausted');
    expect(res.task.attempts).toBe(3);
  });

  it('fails immediately on a business error without consuming retries', async () => {
    const task = service.createTask({ organizationId: orgId, title: '业务失败', payload: {}, employeeId });
    const executor: OrgTaskExecutor = {
      run: async () => {
        throw ExecutorError.business('invalid order');
      },
    };
    const res = await service.dispatch(task.id, executor);
    expect(res.task.status).toBe('failed');
    expect(res.task.failedKind).toBe('business');
    expect(res.task.attempts).toBe(1);
  });

  it('createTask is idempotent on idempotencyKey within an organization', () => {
    const a = service.createTask({
      organizationId: orgId, title: '任务 A', payload: {}, requiredSkill: 'ops', idempotencyKey: 'key-1',
    });
    const b = service.createTask({
      organizationId: orgId, title: '任务 A 重复', payload: {}, requiredSkill: 'ops', idempotencyKey: 'key-1',
    });
    expect(b.id).toBe(a.id);
    expect(service.listTasks(orgId).filter(t => t.idempotencyKey === 'key-1')).toHaveLength(1);
    // The same key in a different organization is a distinct task.
    const other = service.createOrganization({ name: '另一组织', scaleTier: 'small' });
    const c = service.createTask({ organizationId: other.id, title: '任务 C', payload: {}, idempotencyKey: 'key-1' });
    expect(c.id).not.toBe(a.id);
  });

  it('gates claim on dependencies and rejects malformed dependency declarations', () => {
    const first = service.createTask({
      organizationId: orgId, title: '采集', payload: {}, employeeId,
    });
    const second = service.createTask({
      organizationId: orgId, title: '汇总', payload: {}, employeeId, dependsOn: [first.id],
    });
    expect(second.dependsOn).toEqual([first.id]);

    // Duplicate, missing, and cross-organization dependencies are rejected.
    expect(() =>
      service.createTask({
        organizationId: orgId, title: '重复依赖', payload: {}, dependsOn: [first.id, first.id],
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    expect(() =>
      service.createTask({
        organizationId: orgId, title: '缺依赖', payload: {}, dependsOn: ['task-missing'],
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    const other = service.createOrganization({ name: '跨组织', scaleTier: 'small' });
    const foreign = service.createTask({ organizationId: other.id, title: '外部任务', payload: {} });
    expect(() =>
      service.createTask({
        organizationId: orgId, title: '跨组织依赖', payload: {}, dependsOn: [foreign.id],
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));

    // The dependency gate precedes position matching: the task stays pending.
    expect(() => service.claim(second.id)).toThrow(
      thrownMatching({
        code: ORG_ERROR_CODES.TASK_BLOCKED,
        retryable: true,
        details: { blockedBy: [first.id] },
      }),
    );
    expect(service.getTask(second.id).status).toBe('pending');

    // Mark the dependency done, then the same task claims.
    const firstNow = service.getTask(first.id);
    store.putTask({
      ...firstNow,
      status: 'done',
      transitions: [...firstNow.transitions, { status: 'done', at: firstNow.createdAt }],
    });
    expect(service.claim(second.id).status).toBe('running');
  });
});

describe('OrgService goals and templates (F5.1/F5.3)', () => {
  it('accepts a built-in templateRef, validates it, and keeps the source exclusive', () => {
    const { service, org } = makeService();
    const goal = service.createGoal({
      organizationId: org.id,
      title: '每周周报',
      period: 'weekly',
      schedule: { hourUtc: 9, minuteUtc: 0, weekdayUtc: 1 },
      templateRef: 'weekly-report',
    });
    expect(goal.templateRef).toBe('weekly-report');
    expect(goal.taskTemplate).toBeUndefined();

    expect(() =>
      service.createGoal({
        organizationId: org.id,
        title: '未知模板',
        templateRef: 'missing-template',
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    expect(() =>
      service.createGoal({
        organizationId: org.id,
        title: '双模板来源',
        templateRef: 'weekly-report',
        taskTemplate: { title: '单任务' },
      }),
    ).toThrow(
      thrownMatching({
        code: ORG_ERROR_CODES.VALIDATION_FAILED,
        message: 'taskTemplate and templateRef are mutually exclusive',
      }),
    );

    // Clearing the ref and switching to the single-task path is one patch.
    const switched = service.updateGoal(goal.id, {
      templateRef: null,
      taskTemplate: { title: '单任务周报' },
    });
    expect(switched.templateRef).toBeUndefined();
    expect(switched.taskTemplate).toEqual({ title: '单任务周报' });

    // Re-introducing a ref while the retained single template is still set
    // fails instead of silently keeping two expansion sources.
    expect(() => service.updateGoal(goal.id, { templateRef: 'weekly-report' })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
  });
});

describe('OrgService threshold configuration (T-M2-04)', () => {
  it('moves amount boundaries together and versions the policy', async () => {
    const decisions = makeDecisionService();
    const { service } = makeService(decisions);
    const v1 = decisions.getPolicy();
    expect(v1.version).toBe(1);
    const v2 = await service.applyThresholds({ d1MaxAmount: 200, d2MaxAmount: 2000, actor: 'owner' });
    expect(v2.version).toBe(2);
    expect(v2.defaultGrade).toBe('D2');
    const rule = (id: string) => v2.rules.find(r => r.id === id)!;
    expect(rule('d1-amount').match.amount).toMatchObject({ min: 0, max: 200, currency: 'CNY' });
    expect(rule('d2-amount').match.amount).toMatchObject({ min: 200.01, max: 2000 });
    expect(rule('d3-amount-large').match.amount).toMatchObject({ min: 2000.01 });
  });

  it('rejects inverted thresholds', async () => {
    const decisions = makeDecisionService();
    const { service } = makeService(decisions);
    await expect(service.applyThresholds({ d1MaxAmount: 9000, d2MaxAmount: 1000 })).rejects.toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
  });

  it('applies a new default grade', async () => {
    const decisions = makeDecisionService();
    const { service } = makeService(decisions);
    const v2 = await service.applyThresholds({ defaultGrade: 'D1' });
    expect(v2.defaultGrade).toBe('D1');
  });

  it('thresholds take effect immediately for new decisions; old records keep their version', async () => {
    const decisions = makeDecisionService();
    const { service } = makeService(decisions);
    // 300 CNY is D1 under default policy
    const before = await decisions.createDecision({
      intent: 'refund',
      domain: 'org:test',
      amount: { value: 300, currency: 'CNY' },
      impact: 'self',
      reversibility: 'reversible',
    });
    expect(before.grade).toBe('D1');
    expect(before.policyVersion).toBe(1);
    // tighten D1 ceiling to 100
    await service.applyThresholds({ d1MaxAmount: 100, d2MaxAmount: 5000 });
    const after = await decisions.createDecision({
      intent: 'refund',
      domain: 'org:test',
      amount: { value: 300, currency: 'CNY' },
      impact: 'self',
      reversibility: 'reversible',
      idempotencyKey: 'second',
    });
    expect(after.grade).toBe('D2');
    expect(after.policyVersion).toBe(2);
    const oldRecord = await decisions.get(before.id);
    expect(oldRecord?.policyVersion).toBe(1);
  });
});

describe('OrgService goals (F5.1)', () => {
  it('registers a flat goal and lists it per organization', () => {
    const { service, org } = makeService();
    const goal = service.createGoal({
      organizationId: org.id,
      title: '  每周补货复盘  ',
      period: 'weekly',
      projectId: 'prj_40e0',
    });
    expect(goal).toMatchObject({
      format: 'zeus-org-goal',
      version: 1,
      organizationId: org.id,
      title: '每周补货复盘',
      period: 'weekly',
      status: 'active',
      projectId: 'prj_40e0',
    });
    expect(goal.id).toMatch(/^goal-/);
    expect(service.listGoals(org.id)).toHaveLength(1);
  });

  it('defaults to daily/active and rejects an unknown organization or empty title', () => {
    const { service, org } = makeService();
    const goal = service.createGoal({ organizationId: org.id, title: '日报' });
    expect(goal.period).toBe('daily');
    expect(goal.status).toBe('active');
    expect(() =>
      service.createGoal({ organizationId: 'org:nope', title: 'x' }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.ORGANIZATION_NOT_FOUND }));
    expect(() =>
      service.createGoal({ organizationId: org.id, title: '   ' }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    expect(() =>
      service.listGoals('org:nope'),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.ORGANIZATION_NOT_FOUND }));
  });

  it('stores a UTC weekly trigger and a one-task template', () => {
    const { service, org } = makeService();
    const goal = service.createGoal({
      organizationId: org.id,
      title: '周报生成',
      period: 'weekly',
      schedule: { hourUtc: 9, minuteUtc: 30, weekdayUtc: 1 },
      taskTemplate: {
        title: '采集周报数据',
        payload: { kind: 'weekly-report' },
        requiredSkill: 'reporting',
      },
    });
    expect(goal.schedule).toEqual({ hourUtc: 9, minuteUtc: 30, weekdayUtc: 1 });
    expect(goal.taskTemplate).toEqual({
      title: '采集周报数据',
      payload: { kind: 'weekly-report' },
      requiredSkill: 'reporting',
    });
  });

  it('rejects invalid windows and clears schedule/template through null patches', () => {
    const { service, org } = makeService();
    expect(() =>
      service.createGoal({
        organizationId: org.id,
        title: 'x',
        period: 'weekly',
        schedule: { hourUtc: 9, minuteUtc: 0 },
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    expect(() =>
      service.createGoal({
        organizationId: org.id,
        title: 'x',
        period: 'daily',
        schedule: { hourUtc: 9, minuteUtc: 0, weekdayUtc: 2 },
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    expect(() =>
      service.createGoal({
        organizationId: org.id,
        title: 'x',
        period: 'once',
        schedule: { hourUtc: 9, minuteUtc: 0 },
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));

    const goal = service.createGoal({
      organizationId: org.id,
      title: '日报',
      schedule: { hourUtc: 8, minuteUtc: 0 },
      taskTemplate: { requiredSkill: 'ops' },
    });
    expect(() => service.updateGoal(goal.id, { period: 'weekly' })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
    expect(() => service.updateGoal(goal.id, { period: 'once' })).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
    const weekly = service.updateGoal(goal.id, {
      period: 'weekly',
      schedule: { hourUtc: 8, minuteUtc: 0, weekdayUtc: 1 },
    });
    expect(weekly.schedule).toEqual({ hourUtc: 8, minuteUtc: 0, weekdayUtc: 1 });
    const cleared = service.updateGoal(goal.id, {
      schedule: null,
      taskTemplate: null,
      period: 'daily',
    });
    expect(cleared.schedule).toBeUndefined();
    expect(cleared.taskTemplate).toBeUndefined();
  });

  it('patches status/period/title, clears projectId with null, and keeps unknown ids 404', () => {
    const { service, org } = makeService();
    const goal = service.createGoal({
      organizationId: org.id,
      title: '周报',
      projectId: 'prj_a',
    });
    const patched = service.updateGoal(goal.id, {
      title: '周报（改）',
      period: 'once',
      status: 'paused',
      projectId: null,
    });
    expect(patched).toMatchObject({ title: '周报（改）', period: 'once', status: 'paused' });
    expect(patched.projectId).toBeUndefined();
    expect(patched.updatedAt).toBe('2026-10-22T00:00:00.000Z');
    expect(() => service.getGoal('goal-nope')).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.GOAL_NOT_FOUND }),
    );
    expect(() =>
      service.updateGoal(goal.id, { period: 'monthly' as never }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    service.deleteGoal(goal.id);
    expect(() => service.getGoal(goal.id)).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.GOAL_NOT_FOUND }),
    );
    expect(() => service.deleteGoal(goal.id)).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.GOAL_NOT_FOUND }),
    );
  });
});

describe('OrgService snapshots', () => {
  it('round-trips organizations/tasks/goals through a snapshot', () => {
    const { service, org } = makeService();
    const goal = service.createGoal({ organizationId: org.id, title: '每周复盘', period: 'weekly' });
    const snapshot = service.exportSnapshot();

    const decisions = makeDecisionService();
    let n = 0;
    const restored = new OrgService({
      decisions,
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: (prefix: string) => `${prefix}-${++n}`,
    });
    restored.importSnapshot(snapshot);
    expect(restored.listOrganizations()).toHaveLength(1);
    expect(restored.listGoals(org.id)).toHaveLength(1);
    expect(restored.getGoal(goal.id)).toMatchObject({ title: '每周复盘', period: 'weekly', status: 'active' });
  });
});

describe('OrgService cancelled state and employee budgets (Phase 2 increment five)', () => {
  let service: OrgService;
  let orgId: string;
  let employeeId: string;

  beforeEach(() => {
    const decisions = makeDecisionService();
    const built = makeServiceWithRoster(orgId => [employee({ organizationId: orgId })], decisions);
    service = built.service;
    orgId = built.org.id;
    employeeId = 'emp-ops-1';
  });

  const opsTask = () =>
    service.createTask({
      organizationId: orgId,
      title: '上架商品',
      payload: { sku: 'sku-1' },
      employeeId,
    });

  it('cancels a pending task, records the note, and stays idempotent', () => {
    const task = opsTask();
    const cancelled = service.cancel(task.id, 'owner abort');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.transitions.map(t => t.status)).toEqual(['pending', 'cancelled']);
    expect(cancelled.transitions.at(-1)?.note).toBe('owner abort');
    expect(service.cancel(task.id)).toEqual(cancelled);
  });

  it('refuses to cancel a task that already settled', async () => {
    const task = opsTask();
    const res = await service.dispatch(task.id, { run: async () => ({ outcome: 'complete' }) });
    expect(res.task.status).toBe('done');
    expect(() => service.cancel(task.id)).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.TASK_CONFLICT }),
    );
  });

  it('cancels a running task: the abort fires and the settlement cannot overwrite cancelled', async () => {
    const task = opsTask();
    let entered!: () => void;
    const enteredP = new Promise<void>(resolve => {
      entered = resolve;
    });
    let signal: AbortSignal | undefined;
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        signal = ctx.signal;
        entered();
        // Never completes on its own; only the cancel (abort) ends the wait.
        await new Promise<void>(resolve => {
          ctx.signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return { outcome: 'complete' };
      },
    };
    const dispatched = service.dispatch(task.id, executor);
    await enteredP;
    expect(service.getTask(task.id).status).toBe('running');

    const cancelled = service.cancel(task.id, 'owner abort');
    expect(cancelled.status).toBe('cancelled');
    const settled = await dispatched;
    expect(settled.task.status).toBe('cancelled');
    expect(settled.task.outcome).toBeUndefined();
    expect(settled.task.error).toBeUndefined();
    expect(signal?.aborted).toBe(true);
  });

  it('exposes an employee budget per task', () => {
    const budget = { maxCostUsd: 5, maxInputTokens: 10_000, maxOutputTokens: 2_000 };
    const harness = makeServiceWithRoster(orgId => [
      employee({ organizationId: orgId, profile: { runtimeId: 'codex', budget } }),
    ]);
    // A task without an employee reports "no budget".
    const unmatched = harness.service.createTask({ organizationId: harness.org.id, title: '待派发', payload: {} });
    expect(harness.service.positionBudgetForTask(unmatched.id)).toBeNull();

    const task = harness.service.createTask({
      organizationId: harness.org.id,
      title: '预算任务',
      payload: {},
      employeeId: 'emp-ops-1',
    });
    expect(harness.service.positionBudgetForTask(task.id)).toEqual(budget);
  });
});

describe('OrgService rejected-task effect re-run (A-3)', () => {
  it('a rejected task re-executes its CLI effect on re-run instead of replaying it', async () => {
    let seq = 0;
    let currentOrgId = '';
    const roster = {
      getEmployee: (id: string) => (id === 'emp-ops-1' ? employee({ organizationId: currentOrgId }) : undefined),
      listEmployees: (orgId: string) => [employee({ organizationId: orgId })],
    };
    const store = new InMemoryActionStore();
    const service = new OrgService({
      store: new MemoryOrgStore(),
      roster,
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: p => `${p}-${++seq}`,
      retryPolicy: { ...FAST_RETRY },
      taskDeadlineMs: 60_000,
      // One shared store for every run of this task, so a re-claim after
      // rejectTaskReview would replay the cached effect unless it is cleared.
      actionStoreFactory: () => store,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
    currentOrgId = org.id;

    const task = service.createTask({
      organizationId: org.id,
      title: '跑 CLI',
      payload: {},
      employeeId: 'emp-ops-1',
      reviewRequired: true,
    });

    let effectRuns = 0;
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        // A durable CLI effect cached by key: after a reject, the re-claim must
        // run this body again, not replay the settled result.
        const effect = await ctx.action('apollo:run:cli', async () => {
          effectRuns += 1;
          return { ran: true };
        });
        return { outcome: 'complete', result: effect };
      },
    };

    const first = await service.dispatch(task.id, executor);
    expect(first.task.status).toBe('review');
    expect(effectRuns).toBe(1);

    service.rejectTaskReview(task.id, 'not good');
    expect(service.getTask(task.id).status).toBe('pending');

    // Re-claim the same task: the effect re-executes (A-3), so the counter
    // advances. Without the clear it would stay 1 (a replay of the cached run).
    const second = await service.dispatch(task.id, executor);
    expect(second.task.status).toBe('review');
    expect(effectRuns).toBe(2);
  });
});

describe('OrgService task deadline override and edited retry (CHAT-P2-01)', () => {
  function setup() {
    let seq = 0;
    const store = new MemoryOrgStore();
    let currentOrgId = '';
    const emp = (orgId: string): Employee => ({
      format: 'zeus-employee', version: 1, id: 'emp-ops-1', organizationId: orgId,
      teamId: 'team-ops', staffId: 'ops001', name: 'Ops', nameNorm: 'ops', type: 'agent', status: 'active',
      profile: { runtimeId: 'codex' }, createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    });
    const service = new OrgService({
      store,
      roster: { getEmployee: id => id === 'emp-ops-1' ? emp(currentOrgId) : undefined, listEmployees: orgId => [emp(orgId)] },
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
      retryPolicy: { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 },
      taskDeadlineMs: 60_000,
    });
    const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
    currentOrgId = org.id;
    return { service, store, orgId: org.id };
  }

  it('validateTaskDeadlineMs enforces integer bounds between MIN and MAX', () => {
    expect(validateTaskDeadlineMs(undefined)).toBeNull();
    expect(validateTaskDeadlineMs(null)).toBeNull();
    expect(validateTaskDeadlineMs('')).toBeNull();
    expect(validateTaskDeadlineMs(MIN_TASK_DEADLINE_MS)).toBeNull();
    expect(validateTaskDeadlineMs(MAX_ORG_TASK_DEADLINE_MS)).toBeNull();
    for (const bad of [0, -1000, MIN_TASK_DEADLINE_MS - 1, MAX_ORG_TASK_DEADLINE_MS + 1, 1500.5, NaN, Infinity, '30000', true, {}]) {
      expect(typeof validateTaskDeadlineMs(bad)).toBe('string');
    }
  });

  it('createTask stores a task-level deadlineMs and runTask budget uses it over the service default', async () => {
    const { service, orgId } = setup();
    const rawPayload = { topic: 'deadline' };
    const task = service.createTask({
      organizationId: orgId, title: '短时限任务', payload: rawPayload, employeeId: 'emp-ops-1', deadlineMs: 20_000,
    });
    expect((rawPayload as Record<string, unknown>).deadlineMs).toBeUndefined();
    expect((task.payload as Record<string, unknown>).deadlineMs).toBe(20_000);
    let seenRemaining = 0;
    const res = await service.dispatch(task.id, {
      run: async ctx => { seenRemaining = ctx.remainingMs; return { outcome: 'complete', result: { ok: true } }; },
    });
    expect(res.task.status).toBe('done');
    expect(seenRemaining).toBeGreaterThan(0);
    expect(seenRemaining).toBeLessThanOrEqual(20_000);

    const viaPayload = service.createTask({
      organizationId: orgId, title: 'payload 内截止时间', payload: { deadlineMs: 45_000 }, employeeId: 'emp-ops-1',
    });
    expect((viaPayload.payload as Record<string, unknown>).deadlineMs).toBe(45_000);

    for (const bad of [100, 0, -5, 1.2, 86_400_001, NaN, 'abc'] as unknown[]) {
      expect(() => service.createTask({
        organizationId: orgId, title: 'bad', payload: {}, employeeId: 'emp-ops-1', deadlineMs: bad as number,
      })).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
    }
    expect(() => service.createTask({
      organizationId: orgId, title: 'non-obj', payload: ['x'] as never, employeeId: 'emp-ops-1', deadlineMs: 30_000,
    })).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
  });

  it('retryTask applies edited title/goal/constraints/acceptance/deadlineMs, supports null reset, and rejects invalid patches atomically', async () => {
    const { service, store, orgId } = setup();
    const task = service.createTask({
      organizationId: orgId, title: '宽泛旧任务',
      payload: { title: '宽泛旧任务', goal: '随便看看', constraints: '无', acceptance: '再说', deadlineMs: 90_000 },
      employeeId: 'emp-ops-1',
    });
    await service.dispatch(task.id, { run: async () => { throw ExecutorError.business('boom'); } });
    const failed = service.getTask(task.id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toBeTruthy();

    const retried = service.retryTask(task.id, {
      title: '收窄后的任务', goal: '只改 README 一行', constraints: '不动其他文件', acceptance: 'git diff --check 通过', deadlineMs: 15_000,
    });
    expect(retried.status).toBe('pending');
    expect(retried.title).toBe('收窄后的任务');
    expect(retried.error).toBeUndefined();
    expect(retried.result).toBeUndefined();
    const payload = retried.payload as Record<string, unknown>;
    expect(payload.title).toBe('收窄后的任务');
    expect(payload.goal).toBe('只改 README 一行');
    expect(payload.constraints).toBe('不动其他文件');
    expect(payload.acceptance).toBe('git diff --check 通过');
    expect(payload.deadlineMs).toBe(15_000);
    expect(store.getTask(task.id)?.title).toBe('收窄后的任务');

    const pendingConflict = (() => { try { service.retryTask(task.id, { title: 'x' }); return null; } catch (e) { return e; } })();
    expect(pendingConflict).toMatchObject({ code: ORG_ERROR_CODES.TASK_CONFLICT });

    await service.dispatch(task.id, { run: async () => { throw ExecutorError.business('boom again'); } });
    expect(service.getTask(task.id).status).toBe('failed');

    const plainRetry = service.retryTask(task.id);
    expect(plainRetry.status).toBe('pending');
    expect((plainRetry.payload as Record<string, unknown>).deadlineMs).toBe(15_000);

    await service.dispatch(task.id, { run: async () => { throw ExecutorError.business('third'); } });
    expect(service.getTask(task.id).status).toBe('failed');
    const reset = service.retryTask(task.id, { deadlineMs: null });
    expect(reset.status).toBe('pending');
    expect('deadlineMs' in (reset.payload as Record<string, unknown>)).toBe(false);
    expect((reset.payload as Record<string, unknown>).goal).toBe('只改 README 一行');

    await service.dispatch(task.id, { run: async () => { throw ExecutorError.business('fourth'); } });
    expect(service.getTask(task.id).status).toBe('failed');
    for (const badPatch of [
      { title: '  ' }, { goal: '' }, { goal: 'x'.repeat(2001) }, { deadlineMs: 10 }, { deadlineMs: 'soon' as never },
      [] as never, 'bad' as never, { constraints: '' },
    ]) {
      expect(() => service.retryTask(task.id, badPatch as never)).toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
      expect(service.getTask(task.id).status).toBe('failed');
    }
    expect(validateTaskDeadlineMs(service.getTask(task.id).payload && (service.getTask(task.id).payload as Record<string, unknown>).deadlineMs)).toBeNull();
  });
});

describe('CHAT-WS retry worktree isolation (P1 x P2 cross path)', () => {
  it('drops leftover chat worktree on retry and re-acquires cleanly, while non-chat pipeline retry keeps it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zeus-ws-leftover-'));
    const ws1 = join(dir, 'ws-leftover');
    const ws2 = join(dir, 'ws-clean');
    mkdirSync(ws1);
    mkdirSync(ws2);
    writeFileSync(join(ws1, 'dirty.txt'), 'leftover uncommitted edit');
    let acquireCalls = 0;
    const workspaces = {
      acquire: () => { acquireCalls += 1; return { path: ws2 }; },
      release: (p: string) => { if (p === ws1) throw new Error('simulated persistent release failure'); },
      archive: (p: string) => p,
    } as never;
    let seq = 0;
    let orgId = '';
    const store = new MemoryOrgStore();
    const emp = (o: string): Employee => ({
      format: 'zeus-employee', version: 1, id: 'emp-ws', organizationId: o, teamId: 't', staffId: 'ws001',
      name: 'Ws', nameNorm: 'ws', type: 'agent', status: 'active', profile: { runtimeId: 'codex' },
      createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
    });
    try {
      const service = new OrgService({
        store, workspaces, roster: { getEmployee: () => emp(orgId), listEmployees: o => [emp(o)] },
        clock: () => '2026-10-22T00:00:00.000Z', newId: p => `${p}-${++seq}`,
        retryPolicy: { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 },
      });
      orgId = service.createOrganization({ name: 'ws-org', scaleTier: 'small' }).id;

      const chatTask = service.createTask({
        organizationId: orgId, title: 'chat ws task', employeeId: 'emp-ws', workspace: { baseRepo: '/fake/repo' },
        payload: { system: 'chat', source: 'chat_task_group', goal: 'g1', constraints: 'c1', acceptance: 'a1' },
      });
      store.putTask({ ...service.getTask(chatTask.id), workspacePath: ws1 });
      await service.dispatch(chatTask.id, { run: async () => { throw ExecutorError.business('boom-1'); } });
      expect(service.getTask(chatTask.id).status).toBe('failed');
      expect(existsSync(join(ws1, 'dirty.txt'))).toBe(true);

      const retried = service.retryTask(chatTask.id, { goal: 'g2', constraints: 'c2', acceptance: 'a2' });
      expect(retried.status).toBe('pending');
      expect('workspacePath' in retried).toBe(false);

      let seenWorkspacePath: string | undefined;
      const runRes = await service.dispatch(chatTask.id, {
        run: async ctx => { seenWorkspacePath = ctx.task.workspacePath; return { outcome: 'complete', result: { ok: true } }; },
      });
      expect(runRes.task.status).toBe('done');
      expect(acquireCalls).toBeGreaterThanOrEqual(1);
      expect(seenWorkspacePath).toBe(ws2);

      const plainTask = service.createTask({
        organizationId: orgId, title: 'pipeline step', employeeId: 'emp-ws', payload: { step: 1 },
      });
      store.putTask({ ...service.getTask(plainTask.id), workspacePath: dir });
      await service.dispatch(plainTask.id, { run: async () => { throw ExecutorError.business('boom-plain'); } });
      const plainRetried = service.retryTask(plainTask.id);
      expect(plainRetried.workspacePath).toBe(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CHAT-REVIEW-01 reject review with operator patch', () => {
  it('applies validated edits and releases worktree, while invalid patch keeps review state and workspace untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zeus-reject-patch-'));
    const ws1 = join(dir, 'ws-review');
    mkdirSync(ws1);
    const releasedPaths: string[] = [];
    const workspaces = {
      acquire: () => ({ path: join(dir, 'ws-next') }),
      release: (p: string) => { releasedPaths.push(p); },
      archive: (p: string) => p,
    } as never;
    let seq = 0;
    let orgId = '';
    const store = new MemoryOrgStore();
    const emp = (o: string): Employee => ({
      format: 'zeus-employee', version: 1, id: 'emp-rp', organizationId: o, teamId: 't', staffId: 'rp001',
      name: 'Rp', nameNorm: 'rp', type: 'agent', status: 'active', profile: { runtimeId: 'doubao' },
      createdAt: '2026-12-31T00:00:00.000Z', updatedAt: '2026-12-31T00:00:00.000Z',
    });
    try {
      const service = new OrgService({
        store, workspaces, roster: { getEmployee: () => emp(orgId), listEmployees: o => [emp(o)] },
        clock: () => '2026-12-31T00:00:00.000Z', newId: p => `${p}-${++seq}`,
        retryPolicy: { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 },
      });
      orgId = service.createOrganization({ name: 'rp-org', scaleTier: 'small' }).id;
      const created = service.createTask({
        organizationId: orgId, title: '原 review 标题', employeeId: 'emp-rp', workspace: { baseRepo: '/fake/repo' },
        payload: { system: 'chat', source: 'chat_task_group', goal: 'g1', constraints: 'c1', acceptance: 'a1', deadlineMs: 60_000 },
      });
      store.putTask({ ...service.getTask(created.id), status: 'review', workspacePath: ws1, result: { old: true } });

      // Invalid patch: must fail before releasing worktree or transitioning status.
      for (const bad of [{ goal: '' }, { deadlineMs: 50 }, { title: ' ' }]) {
        expect(() => service.rejectTaskReview(created.id, undefined, bad as never))
          .toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
        expect(service.getTask(created.id).status).toBe('review');
      }
      expect(releasedPaths).toEqual([]);
      expect(existsSync(ws1)).toBe(true);

      // Valid patch: release worktree, clear old result and apply operator edits.
      const rejected = service.rejectTaskReview(created.id, undefined, {
        title: '修改后的驳回任务', goal: 'g2-修改目标', deadlineMs: 900_000,
      });
      expect(rejected.status).toBe('pending');
      expect(rejected.title).toBe('修改后的驳回任务');
      expect(rejected.result).toBeUndefined();
      expect('workspacePath' in rejected).toBe(false);
      expect(releasedPaths).toEqual([ws1]);
      const p = rejected.payload as Record<string, unknown>;
      expect(p.goal).toBe('g2-修改目标');
      expect(p.constraints).toBe('c1');
      expect(p.deadlineMs).toBe(900_000);

      // Plain reject without patch keeps legacy behavior and note.
      store.putTask({ ...service.getTask(created.id), status: 'review' });
      const plain = service.rejectTaskReview(created.id, 'operator note');
      expect(plain.status).toBe('pending');
      expect((plain.payload as Record<string, unknown>).goal).toBe('g2-修改目标');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CHAT-RETRY-FEEDBACK-01 rerun context snapshot for chat retries and review rejects', () => {
  it('injects prior failure/output and operator feedback into rerunContext and validates feedback without side effects', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zeus-rerun-fb-'));
    const ws1 = join(dir, 'ws-review');
    mkdirSync(ws1);
    const releasedPaths: string[] = [];
    const workspaces = {
      acquire: () => ({ path: join(dir, 'ws-next') }),
      release: (p: string) => { releasedPaths.push(p); },
      archive: (p: string) => p,
    } as never;
    let seq = 0;
    let orgId = '';
    const store = new MemoryOrgStore();
    const emp = (o: string): Employee => ({
      format: 'zeus-employee', version: 1, id: 'emp-fb', organizationId: o, teamId: 't', staffId: 'fb001',
      name: 'Fb', nameNorm: 'fb', type: 'agent', status: 'active', profile: { runtimeId: 'doubao' },
      createdAt: '2026-12-31T00:00:00.000Z', updatedAt: '2026-12-31T00:00:00.000Z',
    });
    try {
      const service = new OrgService({
        store, workspaces, roster: { getEmployee: () => emp(orgId), listEmployees: o => [emp(o)] },
        clock: () => '2026-12-31T00:00:00.000Z', newId: p => `${p}-${++seq}`,
        retryPolicy: { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 },
      });
      orgId = service.createOrganization({ name: 'fb-org', scaleTier: 'small' }).id;
      const created = service.createTask({
        organizationId: orgId, title: '反馈重跑任务', employeeId: 'emp-fb', workspace: { baseRepo: '/fake/repo' },
        payload: { system: 'chat', source: 'chat_task_group', goal: '改文档', constraints: '只改 docs', acceptance: '已提交', deadlineMs: 60_000 },
      });

      // 1. Failed chat task: feedback-only patch carries priorError and prior goal.
      store.putTask({
        ...service.getTask(created.id), status: 'failed',
        error: 'chat runtime "doubao" failed: runtime "doubao" exited 1: missing FOO_ENV token',
      });
      const retried = service.retryTask(created.id, { feedback: '请改读 ~/.config/app.env 里的 FOO_ENV' });
      expect(retried.status).toBe('pending');
      const p1 = retried.payload as Record<string, unknown>;
      expect(p1.goal).toBe('改文档');
      expect(p1.rerunContext).toMatchObject({
        priorStatus: 'failed',
        feedback: '请改读 ~/.config/app.env 里的 FOO_ENV',
      });
      expect(String((p1.rerunContext as Record<string, unknown>).priorError)).toContain('missing FOO_ENV token');
      expect(retried.error).toBeUndefined();

      // 2. Rerun without patch must NOT carry stale feedback from the previous round.
      store.putTask({
        ...retried, status: 'failed',
        error: 'chat runtime "doubao" failed: timed out after 60s',
      });
      const retriedPlain = service.retryTask(created.id);
      const rc2 = (retriedPlain.payload as Record<string, unknown>).rerunContext as Record<string, unknown>;
      expect(rc2.feedback).toBeUndefined();
      expect(String(rc2.priorError)).toContain('timed out after 60s');

      // 3. Review reject: invalid feedback must NOT release worktree or leave review.
      store.putTask({
        ...service.getTask(created.id), status: 'review', workspacePath: ws1,
        result: { output: 'first draft written into README.md' },
      });
      for (const badFeedback of ['   ', 'x'.repeat(2001)]) {
        expect(() => service.rejectTaskReview(created.id, undefined, { feedback: badFeedback }))
          .toThrow(thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }));
        expect(service.getTask(created.id).status).toBe('review');
      }
      expect(releasedPaths).toEqual([]);

      // 4. Review reject with note only: note becomes feedback and priorOutput is captured.
      const rejectedNote = service.rejectTaskReview(created.id, '不要写到 README，请写到 docs/guide.md');
      expect(rejectedNote.status).toBe('pending');
      expect(releasedPaths).toEqual([ws1]);
      expect((rejectedNote.payload as Record<string, unknown>).rerunContext).toMatchObject({
        priorStatus: 'review',
        priorOutput: 'first draft written into README.md',
        feedback: '不要写到 README，请写到 docs/guide.md',
      });

      // 5. Non-chat tasks never get rerunContext even with feedback.
      const nonChat = service.createTask({
        organizationId: orgId, title: '非 chat 任务', payload: { goal: 'plain' },
      });
      store.putTask({ ...service.getTask(nonChat.id), status: 'failed', error: 'boom' });
      const nonChatRetry = service.retryTask(nonChat.id, { feedback: 'plain feedback' });
      expect((nonChatRetry.payload as Record<string, unknown>).rerunContext).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('OrgService pending task preflight and update (CHAT-DISPATCH-PRECHECK-01)', () => {
  function makePreflightService(opts: { withWorkspace?: boolean; skills?: { get(id: string): undefined } } = {}) {
    const store = new MemoryOrgStore();
    let orgId = '';
    const employeesFor = () => [
      employee({ id: 'emp-a', organizationId: orgId, name: 'Agent A', profile: { runtimeId: 'codex' } }),
      employee({ id: 'emp-b', organizationId: orgId, staffId: 'ops2', name: 'Agent B', profile: { runtimeId: 'doubao' } }),
      employee({ id: 'emp-skill', organizationId: orgId, staffId: 'skl1', name: 'Skill Agent', profile: { runtimeId: 'codex', skills: ['missing-skill'] } }),
      employee({ id: 'emp-h', organizationId: orgId, staffId: 'hum1', name: 'Human H', type: 'human', profile: {} }),
      employee({ id: 'emp-off', organizationId: orgId, staffId: 'off1', name: 'Off', status: 'disabled', profile: { runtimeId: 'codex' } }),
    ];
    const acquire = vi.fn(() => ({ path: '/tmp/wt-never' }));
    const svc = new OrgService({
      store,
      clock: () => '2026-12-31T00:00:00.000Z',
      taskDeadlineMs: 600_000,
      roster: { getEmployee: id => employeesFor().find(e => e.id === id) },
      ...(opts.skills ? { skills: opts.skills } : {}),
      ...(opts.withWorkspace ? {
        workspaces: {
          acquire,
          archive: (p: string) => p,
          release: () => {},
          validate: (req: { baseRepo: string }) => req.baseRepo === '/repo/bad'
            ? { ok: false as const, code: 'WORKSPACE_REPO_NOT_ALLOWED' as const, message: `not allowed: ${req.baseRepo}` }
            : { ok: true as const, repo: req.baseRepo },
        },
      } : {}),
    });
    orgId = svc.createOrganization({ name: '预检测试' }).id;
    return { svc, store, orgId, acquire };
  }

  const chatPayload = (overrides: Record<string, unknown> = {}) => ({
    source: 'chat_task_group', goal: '改文档', constraints: '只改 docs', acceptance: '文档已提交', ...overrides,
  });

  it('preflightTask mirrors claim employee/dependency gates and executor chat checks without side effects', () => {
    const { svc, store, orgId } = makePreflightService();
    const badId = svc.createTask({ organizationId: orgId, title: 't1', employeeId: 'emp-a', payload: chatPayload({ constraints: '' }) }).id;
    const before = store.getTask(badId)!;
    const pre1 = svc.preflightTask(badId);
    expect(pre1.ready).toBe(false);
    expect(pre1.blockers.map(b => b.code)).toEqual(['PAYLOAD_FIELDS_MISSING']);
    expect(pre1.warnings.map(w => w.code)).toEqual(['NO_WORKSPACE_CHAT_ONLY']);
    expect(store.getTask(badId)).toEqual(before);

    // Runtime mismatch surfaces once payload text fields are complete.
    svc.updatePendingTask(badId, { constraints: '只改文档' });
    svc.updateTaskPayload(badId, { runtimeId: 'doubao' });
    expect(svc.preflightTask(badId).blockers.some(b => b.code === 'RUNTIME_MISMATCH')).toBe(true);

    // Clean chat task is ready with a non-blocking chat-only warning.
    const cleanId = svc.createTask({ organizationId: orgId, title: 'clean', employeeId: 'emp-a', payload: chatPayload() }).id;
    const cleanPre = svc.preflightTask(cleanId);
    expect(cleanPre.ready).toBe(true);
    expect(cleanPre.warnings.map(w => w.code)).toEqual(['NO_WORKSPACE_CHAT_ONLY']);
    expect(cleanPre.effective.effectiveDeadlineMs).toBe(600_000);
    expect(cleanPre.effective.deadlineMs).toBeNull();

    // Human / disabled employees block with orgCode matching claim().
    for (const [empId, code, orgCode] of [['emp-h', 'EMPLOYEE_HUMAN', 'VALIDATION_FAILED'], ['emp-off', 'EMPLOYEE_INACTIVE', 'EMPLOYEE_INACTIVE']] as const) {
      const tid = svc.createTask({ organizationId: orgId, title: empId, employeeId: empId, payload: chatPayload() }).id;
      const b = svc.preflightTask(tid).blockers.find(x => x.id === 'assignee')!;
      expect(b.code).toBe(code);
      expect(b.orgCode).toBe(orgCode);
    }

    // Dependency block is reported as TASK_BLOCKED with retryable/details.
    const depId = svc.createTask({ organizationId: orgId, title: 'dep', employeeId: 'emp-a', payload: chatPayload(), dependsOn: [cleanId] }).id;
    const depB = svc.preflightTask(depId).blockers.find(x => x.id === 'dependencies')!;
    expect(depB.code).toBe('TASK_BLOCKED');
    expect(depB.retryable).toBe(true);
    expect(depB.details?.blockedBy).toEqual([cleanId]);
    expect(depB.details?.blockedTasks).toEqual([{ id: cleanId, title: 'clean', status: 'pending' }]);

    // Missing dependencies stay in blockedBy but are omitted from readable blockedTasks.
    store.putTask({ ...store.getTask(depId)!, dependsOn: ['task-ghost'] });
    const ghostB = svc.preflightTask(depId).blockers.find(x => x.id === 'dependencies')!;
    expect(ghostB.code).toBe('TASK_BLOCKED');
    expect(ghostB.details?.blockedBy).toEqual(['task-ghost']);
    expect(ghostB.details?.blockedTasks).toEqual([]);
    // A dependency from another organization never leaks title/status through details.
    store.putTask({ ...store.getTask(cleanId)!, id: 'task-foreign', organizationId: 'org-other', title: 'Foreign Secret' });
    store.putTask({ ...store.getTask(depId)!, dependsOn: ['task-foreign'] });
    const foreignB = svc.preflightTask(depId).blockers.find(x => x.id === 'dependencies')!;
    expect(foreignB.details?.blockedBy).toEqual(['task-foreign']);
    expect(foreignB.details?.blockedTasks).toEqual([]);
    store.putTask({ ...store.getTask(depId)!, dependsOn: [cleanId] });

    // SKILL_UNRESOLVED carries the employee locator needed for an Org edit entry.
    const skillPre = makePreflightService({ skills: { get: () => undefined } });
    const skillTaskId = skillPre.svc.createTask({ organizationId: skillPre.orgId, title: 'skill task', employeeId: 'emp-skill', payload: chatPayload() }).id;
    const skillB = skillPre.svc.preflightTask(skillTaskId).blockers.find(x => x.code === 'SKILL_UNRESOLVED')!;
    expect(skillB.details).toMatchObject({ employeeId: 'emp-skill', organizationId: skillPre.orgId, employeeName: 'Skill Agent' });

    // Non-pending task reports TASK_NOT_PENDING.
    store.putTask({ ...store.getTask(cleanId)!, status: 'done' });
    expect(svc.preflightTask(cleanId).ready).toBe(false);
    expect(svc.preflightTask(cleanId).blockers[0]!.code).toBe('TASK_NOT_PENDING');
  });

  it('updatePendingTask normalizes repo/deadline/employee fields and rejects non-pending or invalid patches atomically', () => {
    const { svc, store, orgId } = makePreflightService();
    const t = svc.createTask({
      organizationId: orgId, title: '原标题', employeeId: 'emp-a',
      payload: chatPayload({ runtimeId: 'codex' }),
    });
    svc.updateTaskPayload(t.id, { workspaceRepo: '/repo/stale' });

    const updated = svc.updatePendingTask(t.id, {
      title: ' 新标题 ', goal: ' 新目标 ', deadlineMs: 900_000,
      workspaceBaseRepo: ' /repo/good ', employeeId: 'emp-b',
    });
    expect(updated.title).toBe('新标题');
    expect(updated.workspaceBaseRepo).toBe('/repo/good');
    expect(updated.reviewRequired).toBe(true);
    expect(updated.employeeId).toBe('emp-b');
    expect(updated.assignedAgentId).toBeUndefined();
    const p = updated.payload as Record<string, unknown>;
    expect(p.title).toBe('新标题');
    expect(p.goal).toBe('新目标');
    expect(p.workspaceRepo).toBe('/repo/good');
    expect(p.deadlineMs).toBe(900_000);
    expect(p.runtimeId).toBe('doubao');

    const cleared = svc.updatePendingTask(t.id, { deadlineMs: null, workspaceBaseRepo: null });
    expect(cleared.workspaceBaseRepo).toBeUndefined();
    expect(cleared.workspacePolicy).toBeUndefined();
    expect((cleared.payload as Record<string, unknown>).deadlineMs).toBeUndefined();
    const preCleared = svc.preflightTask(cleared.id);
    expect(preCleared.mode).toBe('chat');
    expect(preCleared.effective.deadlineMs).toBeNull();
    expect(preCleared.effective.effectiveDeadlineMs).toBe(600_000);

    expect(() => svc.updatePendingTask(t.id, { deadlineMs: 100 })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    expect(() => svc.updatePendingTask(t.id, { goal: '   ' })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    expect(store.getTask(t.id)).toEqual(cleared);

    store.putTask({ ...cleared, status: 'failed' });
    expect(() => svc.updatePendingTask(t.id, { title: 'x' })).toThrowError(expect.objectContaining({ code: 'TASK_CONFLICT' }));
  });

  it('preflightRetryTask gates failed/review tasks and previews retry patches without side effects', () => {
    const { svc, store, orgId, acquire } = makePreflightService({ withWorkspace: true });
    const t = svc.createTask({
      organizationId: orgId, title: 'retry', employeeId: 'emp-a',
      workspace: { baseRepo: '/repo/good' },
      payload: chatPayload({ constraints: '' }),
    });
    const failed = { ...store.getTask(t.id)!, status: 'failed' as const, error: 'boom' };
    store.putTask(failed);
    const before = store.getTask(t.id)!;

    // Missing chat payload fields block retry until the patch supplies them.
    const missing = svc.preflightRetryTask(t.id);
    expect(missing.ready).toBe(false);
    expect(missing.blockers.map(b => b.code)).toEqual(['PAYLOAD_FIELDS_MISSING']);
    expect(missing.status).toBe('failed');
    const fixed = svc.preflightRetryTask(t.id, { constraints: '只改文档', goal: '新目标' });
    expect(fixed.ready).toBe(true);
    expect(fixed.effective.goal).toBe('新目标');
    expect(fixed.effective.constraints).toBe('只改文档');
    expect(store.getTask(t.id)).toEqual(before);
    expect(acquire).not.toHaveBeenCalled();

    // Bad workspace, disabled employee and invalid patch are reported without mutation.
    store.putTask({ ...before, workspaceBaseRepo: '/repo/bad' });
    expect(svc.preflightRetryTask(t.id, { constraints: '只改文档' }).blockers.some(b => b.code === 'WORKSPACE_REPO_NOT_ALLOWED')).toBe(true);
    store.putTask({ ...before, workspaceBaseRepo: '/repo/good', employeeId: 'emp-off' });
    expect(svc.preflightRetryTask(t.id, { constraints: '只改文档' }).blockers.some(b => b.code === 'EMPLOYEE_INACTIVE')).toBe(true);
    // Candidate employee/workspace edits are reflected in the retry preview without mutating the task.
    store.putTask({ ...before, workspaceBaseRepo: '/repo/bad', employeeId: 'emp-off' });
    const reconfigured = svc.preflightRetryTask(t.id, {
      constraints: '只改文档', employeeId: 'emp-b', workspaceBaseRepo: '/repo/good',
    });
    expect(reconfigured.ready).toBe(true);
    expect(reconfigured.effective.employeeId).toBe('emp-b');
    expect(reconfigured.effective.runtimeId).toBe('doubao');
    expect(reconfigured.effective.workspaceBaseRepo).toBe('/repo/good');
    expect(store.getTask(t.id)).toMatchObject({ workspaceBaseRepo: '/repo/bad', employeeId: 'emp-off' });
    store.putTask(before);
    expect(() => svc.preflightRetryTask(t.id, { goal: '   ' })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    expect(store.getTask(t.id)).toEqual(before);

    // Review is retryable through the same gate; pending/archived are not retryable.
    store.putTask({ ...before, status: 'review' });
    expect(svc.preflightRetryTask(t.id, { constraints: '只改文档' }).ready).toBe(true);
    expect(store.getTask(t.id)!.status).toBe('review');
    store.putTask({ ...before, status: 'pending' });
    expect(svc.preflightRetryTask(t.id).blockers[0]!.code).toBe('TASK_NOT_RETRYABLE');
    store.putTask({ ...before, status: 'failed', archived: true });
    expect(svc.preflightRetryTask(t.id).blockers[0]!.code).toBe('TASK_NOT_RETRYABLE');
    expect(acquire).not.toHaveBeenCalled();
  });

  it('retryTask and rejectTaskReview apply employee/workspace config patches and reject invalid config atomically', () => {
    const { svc, store, orgId } = makePreflightService({ withWorkspace: true });
    const t = svc.createTask({
      organizationId: orgId, title: 'config retry', employeeId: 'emp-a',
      workspace: { baseRepo: '/repo/good' },
      payload: chatPayload({ runtimeId: 'codex' }),
    });
    store.putTask({ ...store.getTask(t.id)!, status: 'failed', error: 'boom' });
    const retried = svc.retryTask(t.id, {
      constraints: '只改文档', feedback: '改用 B 员工', employeeId: 'emp-b', workspaceBaseRepo: '/repo/good2',
    });
    expect(retried.status).toBe('pending');
    expect(retried.employeeId).toBe('emp-b');
    expect(retried.workspaceBaseRepo).toBe('/repo/good2');
    expect(retried.reviewRequired).toBe(true);
    expect(retried.assignedAgentId).toBeUndefined();
    const payload = retried.payload as Record<string, unknown>;
    expect(payload.runtimeId).toBe('doubao');
    expect(payload.workspaceRepo).toBe('/repo/good2');
    expect(payload.goal).toBe('改文档');

    store.putTask({ ...retried, status: 'failed', error: 'boom2' });
    expect(() => svc.retryTask(t.id, { employeeId: 'emp-missing' }))
      .toThrowError(expect.objectContaining({ code: ORG_ERROR_CODES.EMPLOYEE_NOT_FOUND }));
    expect(store.getTask(t.id)).toMatchObject({ status: 'failed', employeeId: 'emp-b', workspaceBaseRepo: '/repo/good2' });

    store.putTask({ ...store.getTask(t.id)!, status: 'review', reviewRequired: true });
    const rejected = svc.rejectTaskReview(t.id, undefined, {
      employeeId: 'emp-a', workspaceBaseRepo: null, feedback: '换回 A 员工并仅对话',
    });
    expect(rejected.status).toBe('pending');
    expect(rejected.employeeId).toBe('emp-a');
    expect(rejected.workspaceBaseRepo).toBeUndefined();
    const rejectedPayload = rejected.payload as Record<string, unknown>;
    expect(rejectedPayload.runtimeId).toBe('codex');
    expect(rejectedPayload.workspaceRepo).toBeUndefined();
    expect(JSON.stringify(rejectedPayload.rerunContext)).toContain('换回 A 员工并仅对话');
  });

  it('preflightDraftTask validates and preflights a not-yet-created task without side effects', () => {
    const { svc, orgId, acquire } = makePreflightService({ withWorkspace: true });
    const before = svc.listTasks().length;
    const valid = svc.preflightDraftTask({
      organizationId: orgId, title: 'draft', employeeId: 'emp-a', payload: chatPayload(), deadlineMs: 300_000,
    });
    expect(valid).toMatchObject({ taskId: 'draft', status: 'pending', ready: true, mode: 'chat' });
    expect(valid.effective.deadlineMs).toBe(300_000);
    expect(valid.warnings.map(w => w.code)).toEqual(['NO_WORKSPACE_CHAT_ONLY']);
    expect(svc.listTasks()).toHaveLength(before);

    const human = svc.preflightDraftTask({
      organizationId: orgId, title: 'human draft', employeeId: 'emp-h', payload: chatPayload(),
    });
    expect(human.ready).toBe(false);
    expect(human.blockers.some(b => b.code === 'EMPLOYEE_HUMAN')).toBe(true);
    expect(svc.listTasks()).toHaveLength(before);

    const wsDraft = svc.preflightDraftTask({
      organizationId: orgId, title: 'ws draft', employeeId: 'emp-a',
      workspace: { baseRepo: '/repo/bad' }, payload: chatPayload(),
    });
    expect(wsDraft.ready).toBe(false);
    expect(wsDraft.blockers.some(b => b.code === 'WORKSPACE_REPO_NOT_ALLOWED')).toBe(true);
    expect(acquire).not.toHaveBeenCalled();

    expect(() => svc.preflightDraftTask({
      organizationId: orgId, title: 'bad deadline', employeeId: 'emp-a', payload: chatPayload(), deadlineMs: 10,
    })).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    expect(svc.listTasks()).toHaveLength(before);
  });

  it('preflightTask previews candidate patches without persisting or acquiring a worktree', () => {
    const { svc, orgId, acquire } = makePreflightService({ withWorkspace: true });
    const t = svc.createTask({ organizationId: orgId, title: 'w', employeeId: 'emp-a', workspace: { baseRepo: '/repo/good' }, payload: chatPayload() });
    const preview = svc.preflightTask(t.id, { workspaceBaseRepo: '/repo/bad' });
    expect(preview.ready).toBe(false);
    expect(preview.blockers.some(b => b.code === 'WORKSPACE_REPO_NOT_ALLOWED')).toBe(true);
    expect(svc.getTask(t.id).workspaceBaseRepo).toBe('/repo/good');
    expect(svc.preflightTask(t.id).ready).toBe(true);
    expect(acquire).not.toHaveBeenCalled();
  });
});
