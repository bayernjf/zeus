/**
 * T-M7-01/#11 async TaskWorker tests: claiming is synchronous and fast while
 * execution happens on the worker; D2 checkpoints pause and resume through the
 * queue; a restart-style recovery re-runs interrupted running tasks; duplicate
 * enqueues never execute a task twice.
 */
import { describe, expect, it } from 'vitest';
import { DecisionService } from '../decision-service/service.js';
import { MemoryDecisionStore } from '../decision-service/store.js';
import { DecisionAuditChain } from '../audit/audit-chain.js';
import { Ed25519MemorySigner } from '../../registry/signing.js';
import { MemoryPolicyStore } from '../grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../grading/default-policy.js';
import { OrgService, TaskWorker, type OrgTaskExecutor } from './index.js';
import type { Employee } from './roster.js';

function makeDecisionService(): DecisionService {
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  return new DecisionService({
    policyStore,
    recordStore: new MemoryDecisionStore(),
    audit: new DecisionAuditChain(new Ed25519MemorySigner('m7-worker-test')),
  });
}

const FAST_RETRY = { maxAttempts: 3, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 } as const;

const WORKER_EMPLOYEE_ID = 'emp-worker-1';
function workerEmployee(organizationId: string, id = WORKER_EMPLOYEE_ID): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id, organizationId,
    staffId: 'wkr001', name: 'Worker', nameNorm: 'worker', type: 'agent', status: 'active',
    profile: { runtimeId: 'agent-1', allowedTools: ['refund.issue'] },
    createdAt: '2026-10-22T00:00:00.000Z', updatedAt: '2026-10-22T00:00:00.000Z',
  }];
}

function setup(_scope: 'D0' | 'D2' = 'D0') {
  const decisions = makeDecisionService();
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    decisions,
    clock: () => '2026-10-22T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { ...FAST_RETRY },
    taskDeadlineMs: 60_000,
    roster: {
      getEmployee: id => workerEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => workerEmployee(orgId),
    },
  });
  const org = service.createOrganization({ name: '自营', scaleTier: 'small' });
  currentOrgId = org.id;
  const newTask = () =>
    service.createTask({ organizationId: org.id, title: '任务', payload: { amount: 1200 }, employeeId: WORKER_EMPLOYEE_ID });
  return { service, decisions, org, newTask };
}

describe('TaskWorker (T-M7-01/#11 async execution)', () => {
  it('claims synchronously without running; the worker executes to done off the request', async () => {
    const { service, newTask } = setup();
    const task = newTask();
    const executor: OrgTaskExecutor = {
      run: async () => ({ outcome: 'complete', result: { listed: true } }),
    };
    const worker = new TaskWorker({ org: service, executor });
    const claimed = service.claim(task.id);
    expect(claimed.status).toBe('running');
    // The executor has not run yet (claim is side-effect-free).
    expect(service.getTask(task.id).result).toBeUndefined();

    worker.start();
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();

    const done = service.getTask(task.id);
    expect(done.status).toBe('done');
    expect(done.result).toEqual({ listed: true });
    expect(done.transitions.map(t => t.status)).toEqual([
      'pending', 'dispatched', 'running', 'done',
    ]);
  });

  it('notifies onSettled after the task leaves the worker', async () => {
    const { service, newTask } = setup();
    const task = newTask();
    const executor: OrgTaskExecutor = {
      run: async () => ({ outcome: 'complete', result: { ok: true } }),
    };
    const settled: string[] = [];
    const worker = new TaskWorker({
      org: service,
      executor,
      onSettled: (id) => {
        // The projection must read a settled task, not a running one: this is
        // what makes the board card leave in_progress without a page load.
        expect(service.getTask(id).status).toBe('done');
        settled.push(id);
      },
    });
    worker.start();
    service.claim(task.id);
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();

    expect(settled).toEqual([task.id]);
  });

  it('still notifies onSettled when the run fails, and does not mask the failure', async () => {
    const { service, newTask } = setup();
    const task = newTask();
    const rejection = new Error('executor exploded');
    const executor: OrgTaskExecutor = {
      run: async () => {
        throw rejection;
      },
    };
    const settled: string[] = [];
    const worker = new TaskWorker({
      org: service,
      executor,
      onSettled: (id) => settled.push(id),
    });
    worker.start();
    service.claim(task.id);
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();

    expect(settled).toEqual([task.id]);
    // runClaimed settles the throw itself, so the task is failed (not running)
    // by the time the projection runs — that is what turns the card into
    // `blocked` instead of leaving it in_progress.
    expect(service.getTask(task.id).status).toBe('failed');
  });

  it('never lets a throwing onSettled look like a task failure', async () => {
    const { service, newTask } = setup();
    const task = newTask();
    const executor: OrgTaskExecutor = {
      run: async () => ({ outcome: 'complete', result: { ok: true } }),
    };
    const errors: unknown[] = [];
    const worker = new TaskWorker({
      org: service,
      executor,
      onSettled: () => {
        throw new Error('projection blew up');
      },
      onError: (_id, error) => errors.push(error),
    });
    worker.start();
    service.claim(task.id);
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();

    // The task settled normally; only the projection complaint was reported.
    expect(service.getTask(task.id).status).toBe('done');
    expect(errors.map(e => (e as Error).message)).toEqual(['projection blew up']);
  });

  it('recovers interrupted running tasks on start without an explicit enqueue', async () => {
    const { service, newTask } = setup();
    const task = newTask();
    // Simulate a worker that died after claiming but before execution.
    service.claim(task.id);
    expect(service.getTask(task.id).status).toBe('running');
    expect(service.getTask(task.id).result).toBeUndefined();

    const executor: OrgTaskExecutor = {
      run: async () => ({ outcome: 'complete', result: { recovered: true } }),
    };
    const worker = new TaskWorker({ org: service, executor });
    worker.start(); // recover() should pick up the running task
    await worker.drain();
    worker.stop();

    expect(service.getTask(task.id).status).toBe('done');
    expect(service.getTask(task.id).result).toEqual({ recovered: true });
  });

  it('pauses at a D2 checkpoint on the worker and resumes after approval', async () => {
    const { service, newTask } = setup('D2');
    const task = newTask();
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        const d = await ctx.requestDecision({
          intent: 'refund-order',
          amount: { value: 1200, currency: 'CNY' },
          impact: 'self',
          reversibility: 'reversible',
          idempotencyKey: `refund-${task.id}`,
        });
        return { outcome: 'complete', result: { refunded: true, grade: d.grade } };
      },
    };
    const worker = new TaskWorker({ org: service, executor });
    worker.start();
    service.claim(task.id);
    worker.enqueue(task.id);
    await worker.drain();
    expect(service.getTask(task.id).status).toBe('awaiting_decision');
    const decisionId = service.getTask(task.id).decisionId!;
    expect(decisionId).toBeTruthy();

    // Approve, claim the resume, and let the worker run it.
    await service.claimResume(task.id, { decision: 'approve', approver: 'owner' });
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();

    const done = service.getTask(task.id);
    expect(done.status).toBe('done');
    expect(done.result).toEqual({ refunded: true, grade: 'D2' });
  });

  it('ignores duplicate enqueues so a task executes at most once', async () => {
    const { service, newTask } = setup();
    const task = newTask();
    let runs = 0;
    const executor: OrgTaskExecutor = {
      run: async () => {
        runs += 1;
        return { outcome: 'complete' };
      },
    };
    const worker = new TaskWorker({ org: service, executor });
    worker.start();
    service.claim(task.id);
    worker.enqueue(task.id);
    worker.enqueue(task.id);
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();
    expect(runs).toBe(1);
    expect(service.getTask(task.id).status).toBe('done');
  });

  it('reports unexpected runner errors via onError and keeps draining', async () => {
    const { service, newTask } = setup();
    const bad = newTask();
    const good = newTask();
    const errors: string[] = [];
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        if (ctx.task.id === bad.id) {
          // runClaimed on a non-running task surfaces through onError path.
          throw new Error('should-not-happen');
        }
        return { outcome: 'complete' };
      },
    };
    const worker = new TaskWorker({ org: service, executor, onError: (id, e) => errors.push(`${id}:${(e as Error).message}`) });
    worker.start();
    service.claim(good.id);
    worker.enqueue(good.id);
    await worker.drain();
    expect(service.getTask(good.id).status).toBe('done');
    // A spurious enqueue of a terminal task is reported, not retried forever.
    worker.enqueue('task-does-not-exist');
    await worker.drain();
    worker.stop();
    expect(errors.some(e => e.startsWith('task-does-not-exist'))).toBe(true);
  });
});

/** F1.1: two employees in one org, optional concurrency limit. */
const EMP_A = 'emp-parallel-a';
const EMP_B = 'emp-parallel-b';
function parallelSetup(concurrencyLimit?: number) {
  const decisions = makeDecisionService();
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    decisions,
    clock: () => '2026-10-22T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { ...FAST_RETRY },
    taskDeadlineMs: 60_000,
    roster: {
      getEmployee: id => [...workerEmployee(currentOrgId, EMP_A), ...workerEmployee(currentOrgId, EMP_B)].find(e => e.id === id),
      listEmployees: orgId => [...workerEmployee(orgId, EMP_A), ...workerEmployee(orgId, EMP_B)],
    },
  });
  const org = service.createOrganization({
    name: '并行',
    scaleTier: 'small',
    ...(concurrencyLimit !== undefined ? { concurrencyLimit } : {}),
  });
  currentOrgId = org.id;
  return { service, org, employeeA: EMP_A, employeeB: EMP_B };
}

function timelineExecutor(holdMs: number) {
  const log: { id: string; phase: 'start' | 'end'; at: number }[] = [];
  const executor: OrgTaskExecutor = {
    run: async ctx => {
      log.push({ id: ctx.task.id, phase: 'start', at: Date.now() });
      await new Promise<void>(resolve => setTimeout(resolve, holdMs));
      log.push({ id: ctx.task.id, phase: 'end', at: Date.now() });
      return { outcome: 'complete' };
    },
  };
  return { log, executor };
}

function spanOf(log: { id: string; phase: 'start' | 'end'; at: number }[], id: string) {
  const start = log.find(e => e.id === id && e.phase === 'start');
  const end = log.find(e => e.id === id && e.phase === 'end');
  expect(start).toBeDefined();
  expect(end).toBeDefined();
  return { start: start!.at, end: end!.at };
}

/** Highest number of tasks in flight at any moment, from a timeline log. */
function peakConcurrency(log: { id: string; phase: 'start' | 'end'; at: number }[]): number {
  const events = [...log]
    .map(e => ({ at: e.at, delta: e.phase === 'start' ? 1 : -1 }))
    .sort((a, b) => a.at - b.at || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const e of events) {
    current += e.delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

describe('TaskWorker (F1.1 bounded per-position concurrency)', () => {
  it('overlaps different positions while keeping same-position order', async () => {
    const { service, org, employeeA, employeeB } = parallelSetup();
    const { log, executor } = timelineExecutor(25);
    const worker = new TaskWorker({ org: service, executor, intervalMs: 50 });
    worker.start();

    const a1 = service.createTask({ organizationId: org.id, title: 'A1', payload: {}, employeeId: employeeA });
    const b1 = service.createTask({ organizationId: org.id, title: 'B1', payload: {}, employeeId: employeeB });
    const a2 = service.createTask({ organizationId: org.id, title: 'A2', payload: {}, employeeId: employeeA });
    const b2 = service.createTask({ organizationId: org.id, title: 'B2', payload: {}, employeeId: employeeB });
    for (const task of [a1, b1, a2, b2]) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await worker.drain();
    worker.stop();

    // Same position never overlaps: A2 starts only after A1 settled.
    const a1Span = spanOf(log, a1.id);
    const a2Span = spanOf(log, a2.id);
    expect(a2Span.start).toBeGreaterThanOrEqual(a1Span.end);
    const b1Span = spanOf(log, b1.id);
    const b2Span = spanOf(log, b2.id);
    expect(b2Span.start).toBeGreaterThanOrEqual(b1Span.end);

    // Different positions overlap inside the default two-slot window.
    expect(a1Span.start < b1Span.end && b1Span.start < a1Span.end).toBe(true);
    for (const task of [a1, b1, a2, b2]) expect(service.getTask(task.id).status).toBe('done');
  });

  it('concurrencyLimit=1 reproduces the serial drain', async () => {
    const { service, org, employeeA, employeeB } = parallelSetup(1);
    const { log, executor } = timelineExecutor(20);
    const worker = new TaskWorker({ org: service, executor, intervalMs: 50 });
    worker.start();

    const a1 = service.createTask({ organizationId: org.id, title: 'A1', payload: {}, employeeId: employeeA });
    const b1 = service.createTask({ organizationId: org.id, title: 'B1', payload: {}, employeeId: employeeB });
    for (const task of [a1, b1]) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await worker.drain();
    worker.stop();

    const a = spanOf(log, a1.id);
    const b = spanOf(log, b1.id);
    // No overlap in either order: one task fully settles before the other starts.
    expect(a.start < b.end && b.start < a.end).toBe(false);
  });

  it('rejects an out-of-range concurrencyLimit', () => {
    const decisions = makeDecisionService();
    const service = new OrgService({
      decisions,
      clock: () => '2026-10-22T00:00:00.000Z',
      newId: prefix => `${prefix}-x`,
    });
    expect(() => service.createOrganization({ name: 'x', concurrencyLimit: 0 })).toThrow(/concurrencyLimit/);
    expect(() => service.createOrganization({ name: 'y', concurrencyLimit: 9 })).toThrow(/concurrencyLimit/);
  });
});

/** Phase 2.4: employee tasks run in a pool keyed by employeeId. */
function employeePoolSetup(concurrencyLimit?: number) {
  const decisions = makeDecisionService();
  let seq = 0;
  const employees: Employee[] = [];
  const service = new OrgService({
    decisions,
    clock: () => '2026-12-14T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { ...FAST_RETRY },
    taskDeadlineMs: 60_000,
    roster: { getEmployee: (id: string) => employees.find(e => e.id === id) },
  });
  const org = service.createOrganization({
    name: '员工池',
    scaleTier: 'small',
    ...(concurrencyLimit !== undefined ? { concurrencyLimit } : {}),
  });
  const addEmployee = (id: string, staffId: string, concurrency?: number): Employee => {
    const employee: Employee = {
      format: 'zeus-employee',
      version: 1,
      id,
      organizationId: org.id,
      staffId,
      name: `Agent ${staffId}`,
      nameNorm: `agent-${staffId.toLowerCase()}`,
      type: 'agent',
      status: 'active',
      profile: { runtimeId: 'codex', ...(concurrency !== undefined ? { concurrency } : {}) },
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    };
    employees.push(employee);
    return employee;
  };
  const newTask = (employeeId: string, title: string) =>
    service.createTask({
      organizationId: org.id,
      title,
      employeeId,
      payload: { system: 'apollo', runtimeId: 'codex', instruction: title },
    });
  return { service, org, employees, addEmployee, newTask };
}

describe('TaskWorker (2.4 employee concurrency pool)', () => {
  it('serializes two cards of the same employee when profile.concurrency=1', async () => {
    const { service, addEmployee, newTask } = employeePoolSetup();
    addEmployee('emp-1', 'bay001', 1);
    const { log, executor } = timelineExecutor(25);
    const worker = new TaskWorker({ org: service, executor, intervalMs: 50 });
    worker.start();

    const a = newTask('emp-1', 'A');
    const b = newTask('emp-1', 'B');
    for (const task of [a, b]) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await worker.drain();
    worker.stop();

    const aSpan = spanOf(log, a.id);
    const bSpan = spanOf(log, b.id);
    expect(aSpan.start < bSpan.end && bSpan.start < aSpan.end).toBe(false);
    for (const task of [a, b]) expect(service.getTask(task.id).status).toBe('done');
  });

  it('runs three cards of one employee two-at-a-time at the default concurrency', async () => {
    const { service, addEmployee, newTask } = employeePoolSetup();
    addEmployee('emp-1', 'bay001'); // default profile.concurrency = 2
    const { log, executor } = timelineExecutor(25);
    const worker = new TaskWorker({ org: service, executor, intervalMs:50 });
    worker.start();

    const tasks = [newTask('emp-1', 'A'), newTask('emp-1', 'B'), newTask('emp-1', 'C')];
    for (const task of tasks) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await worker.drain();
    worker.stop();

    expect(peakConcurrency(log)).toBe(2);
    for (const task of tasks) expect(service.getTask(task.id).status).toBe('done');
  });

  it('runs different employees in parallel', async () => {
    const { service, addEmployee, newTask } = employeePoolSetup();
    addEmployee('emp-1', 'bay001');
    addEmployee('emp-2', 'bay002');
    const { log, executor } = timelineExecutor(25);
    const worker = new TaskWorker({ org: service, executor, intervalMs: 50 });
    worker.start();

    const a = newTask('emp-1', 'A');
    const b = newTask('emp-2', 'B');
    for (const task of [a, b]) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await worker.drain();
    worker.stop();

    const aSpan = spanOf(log, a.id);
    const bSpan = spanOf(log, b.id);
    expect(aSpan.start < bSpan.end && bSpan.start < aSpan.end).toBe(true);
  });

  it('caps an employee pool at the organization ceiling when it is lower than profile concurrency', async () => {
    const { service, addEmployee, newTask } = employeePoolSetup(2); // org ceiling 2
    addEmployee('emp-1', 'bay001', 5); // profile wants 5
    const { log, executor } = timelineExecutor(25);
    const worker = new TaskWorker({ org: service, executor, intervalMs: 50 });
    worker.start();

    const tasks = [newTask('emp-1', 'A'), newTask('emp-1', 'B'), newTask('emp-1', 'C')];
    for (const task of tasks) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await worker.drain();
    worker.stop();

    expect(peakConcurrency(log)).toBe(2);
    for (const task of tasks) expect(service.getTask(task.id).status).toBe('done');
  });

  it('never runs a card cancelled while queued', async () => {
    const { service, addEmployee, newTask } = employeePoolSetup();
    addEmployee('emp-1', 'bay001', 1); // serial: B queues behind A
    const runs: string[] = [];
    const executor: OrgTaskExecutor = {
      run: async ctx => {
        runs.push(ctx.task.id);
        await sleep(30);
        return { outcome: 'complete' };
      },
    };
    const worker = new TaskWorker({ org: service, executor, intervalMs: 50 });
    worker.start();

    const a = newTask('emp-1', 'A');
    const b = newTask('emp-1', 'B');
    for (const task of [a, b]) {
      service.claim(task.id);
      worker.enqueue(task.id);
    }
    await sleep(10); // A is running, B is still queued
    service.cancel(b.id);
    await worker.drain();
    worker.stop();

    expect(runs).toEqual([a.id]);
    expect(service.getTask(b.id).status).toBe('cancelled');
  });

  it('parks a missing-employee task under UNASSIGNED and reports via onError', async () => {
    const { service, employees, addEmployee, newTask } = employeePoolSetup();
    addEmployee('emp-1', 'bay001', 1);
    const task = newTask('emp-1', 'A');
    service.claim(task.id); // employee still present at claim time
    employees.length = 0; // roster row deleted before the worker runs it
    const errors: string[] = [];
    const worker = new TaskWorker({
      org: service,
      executor: { run: async () => ({ outcome: 'complete' }) },
      onError: (id, error) => errors.push(`${id}:${(error as Error).message}`),
    });
    worker.start();
    worker.enqueue(task.id);
    await worker.drain();
    worker.stop();

    expect(errors.some(e => e.startsWith(task.id))).toBe(true);
    expect(service.getTask(task.id).status).toBe('running'); // never settled
  });
});
