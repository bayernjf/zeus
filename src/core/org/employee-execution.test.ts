/**
 * Phase-2 employee execution path: an org task assigned to an employee runs on
 * the employee's `profile.runtimeId`, under the employee's authority ceiling
 * and profile tool policy. These tests pin the dispatcher's decisions (what
 * adapter is spawned, what surface the runner enforces) and every fail-closed
 * refusal the roster can produce.
 */
import { describe, expect, it } from 'vitest';
import { MemoryOrgStore, OrgService, ORG_ERROR_CODES } from './index.js';
import type { Employee } from './roster.js';
import type { SkillLookup, SkillSourceSpec } from './skill-catalog.js';
import type { ExecutorContext, OrgTaskExecutorV2 } from './execution/index.js';

const thrownMatching = (shape: Record<string, unknown>): Error =>
  expect.objectContaining(shape) as unknown as Error;

const AT = '2026-12-14T00:00:00.000Z';
const ORG_ID = 'org:acme';

function employee(overrides: Partial<Employee> = {}): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    id: 'emp-ops-1',
    organizationId: ORG_ID,
    teamId: 'team-ops',
    staffId: 'acm001',
    name: 'Coder',
    nameNorm: 'coder',
    type: 'agent',
    status: 'active',
    profile: { role: 'Engineer', runtimeId: 'codex' },
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

interface Harness {
  service: OrgService;
  store: MemoryOrgStore;
}

function harness(employees: Employee[], roster = true, skills?: SkillLookup): Harness {
  let seq = 0;
  const store = new MemoryOrgStore();
  const service = new OrgService({
    store,
    ...(roster ? { roster: { getEmployee: (id: string) => employees.find((e) => e.id === id) } } : {}),
    ...(skills ? { skills } : {}),
    clock: () => AT,
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 },
    taskDeadlineMs: 60_000,
  });
  const org = service.createOrganization({ name: 'Acme', scaleTier: 'small' });
  if (org.id !== ORG_ID) throw new Error(`unexpected org id ${org.id}`);
  return { service, store };
}

function createTask(service: OrgService, overrides: Record<string, unknown> = {}) {
  return service.createTask({
    organizationId: ORG_ID,
    title: 'Ship the feature',
    employeeId: 'emp-ops-1',
    payload: { system: 'apollo', runtimeId: 'codex', instruction: 'do it' },
    ...overrides,
  });
}

describe('employee dispatch', () => {
  it('claims on the employee runtime and names the staff employee', () => {
    const { service } = harness([employee()]);
    const task = createTask(service);
    const claimed = service.claim(task.id);

    expect(claimed.status).toBe('running');
    expect(claimed.assignedAgentId).toBe('codex');
    expect(claimed.employeeId).toBe('emp-ops-1');
    const transitions = claimed.transitions ?? [];
    expect(transitions.at(-2)?.note).toBe('acm001');
    expect(transitions.at(-1)?.note).toBe('employee acm001 · codex');
  });

  it('runs under the employee authority ceiling, team department and profile tools', async () => {
    const { service } = harness([
      employee({ profile: { runtimeId: 'codex', allowedTools: ['board.write'], blockedTools: ['ops.delete'] } }),
    ]);
    const task = createTask(service);
    let seen: ExecutorContext | undefined;
    const executor: OrgTaskExecutorV2 = {
      run: async ctx => {
        seen = ctx;
        return { outcome: 'complete' };
      },
    };

    const { task: settled } = await service.dispatch(task.id, executor);
    expect(settled.status).toBe('done');
    expect(seen?.target.decisionScope).toBe('D2');
    expect(seen?.target.departmentId).toBe('team-ops');
    expect(seen?.target.allowedTools).toContain('apollo:run-codex');
    expect(seen?.target.allowedTools).toContain('board.write');
    expect(seen?.target.allowedTools).not.toContain('ops.delete');
    expect(seen?.agentId).toBe('codex');
    expect(seen?.task.employeeId).toBe('emp-ops-1');
  });

  it('raises the ceiling to D3 for an org owner', async () => {
    const { service } = harness([employee({ authority: { org: 'owner' } })]);
    const task = createTask(service);
    let scope: string | undefined;
    const executor: OrgTaskExecutorV2 = {
      run: async ctx => {
        scope = ctx.target.decisionScope;
        return { outcome: 'complete' };
      },
    };
    await service.dispatch(task.id, executor);
    expect(scope).toBe('D3');
  });

  it('exposes the profile budget as the task budget', () => {
    const budget = { maxCostUsd: 2, maxOutputTokens: 8_000 };
    const { service } = harness([employee({ profile: { runtimeId: 'codex', budget } })]);
    const task = createTask(service);
    expect(service.positionBudgetForTask(task.id)).toEqual(budget);
  });
});

describe('employee dispatch fail-closed', () => {
  it('refuses a disabled employee', () => {
    const { service } = harness([employee({ status: 'disabled' })]);
    const task = createTask(service);
    expect(() => service.claim(task.id)).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.EMPLOYEE_INACTIVE }),
    );
    expect(service.getTask(task.id).status).toBe('pending');
  });

  it('refuses a human employee', () => {
    const { service } = harness([
      employee({ id: 'emp-human', staffId: 'acm002', name: 'Reviewer', nameNorm: 'reviewer', type: 'human', profile: {} }),
    ]);
    const task = createTask(service, { employeeId: 'emp-human', payload: { system: 'apollo', runtimeId: 'codex', instruction: 'x' } });
    expect(() => service.claim(task.id)).toThrow(
      thrownMatching({ code: ORG_ERROR_CODES.VALIDATION_FAILED }),
    );
  });

  it('refuses an agent employee without a profile runtime', () => {
    const { service } = harness([employee({ profile: {} })]);
    const task = createTask(service);
    expect(() => service.claim(task.id)).toThrow(/no profile\.runtimeId/);
    expect(service.getTask(task.id).status).toBe('pending');
  });

  it('refuses to create an employee task with no roster assembled', () => {
    const { service } = harness([employee()], false);
    expect(() =>
      service.createTask({
        organizationId: ORG_ID,
        title: 'no roster',
        employeeId: 'emp-ops-1',
        payload: { system: 'apollo', runtimeId: 'codex', instruction: 'x' },
      }),
    ).toThrow(thrownMatching({ code: ORG_ERROR_CODES.EMPLOYEE_NOT_FOUND }));
  });
});

describe('employee dispatch skills', () => {
  const spec = (
    id: string,
    status: 'active' | 'deprecated' = 'active',
    instructions = `${id} instructions`,
  ): SkillSourceSpec => ({
    id,
    name: id,
    description: `${id} skill`,
    version: '0.1.0',
    tags: [],
    sourceDir: `/skills/${id}`,
    contentSha: `sha-${id}`,
    instructions,
    status,
  });
  const lookup = (entries: SkillSourceSpec[]): SkillLookup => ({
    get: id => entries.find(entry => entry.id === id),
  });

  it('injects the resolved SKILL.md Instructions into the run target', async () => {
    const { service } = harness(
      [employee({ profile: { runtimeId: 'codex', skills: ['docs'] } })],
      true,
      lookup([spec('docs', 'active', 'Follow the docs checklist.')]),
    );
    const task = createTask(service);
    let seen: ExecutorContext | undefined;
    const executor: OrgTaskExecutorV2 = {
      run: async ctx => {
        seen = ctx;
        return { outcome: 'complete' };
      },
    };
    await service.dispatch(task.id, executor);
    expect(seen?.target.skillInstructions).toEqual(['Follow the docs checklist.']);
  });

  it('fails closed when a declared skill has left the catalog', () => {
    const { service } = harness(
      [employee({ profile: { runtimeId: 'codex', skills: ['docs'] } })],
      true,
      lookup([]),
    );
    const task = createTask(service);
    expect(() => service.claim(task.id)).toThrow(/unknown skill "docs"/);
    expect(service.getTask(task.id).status).toBe('pending');
  });

  it('fails closed when skills are declared and no catalog is wired', () => {
    const { service } = harness([employee({ profile: { runtimeId: 'codex', skills: ['docs'] } })]);
    const task = createTask(service);
    expect(() => service.claim(task.id)).toThrow(/no skill catalog is configured/);
    expect(service.getTask(task.id).status).toBe('pending');
  });
});

describe('employee dispatch credentialRefs', () => {
  it('carries the employee profile credentialRefs onto the run', async () => {
    const { service } = harness([
      employee({ profile: { runtimeId: 'codex', credentialRefs: ['agent-world:service-token', 'commerce:oauth'] } }),
    ]);
    const task = createTask(service);
    let seen: ExecutorContext | undefined;
    const executor: OrgTaskExecutorV2 = {
      run: async ctx => {
        seen = ctx;
        return { outcome: 'complete' };
      },
    };
    await service.dispatch(task.id, executor);
    expect(seen?.credentialRefs).toEqual(['agent-world:service-token', 'commerce:oauth']);
  });
});
