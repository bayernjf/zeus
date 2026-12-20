/**
 * T-M7-03 fail-closed B: SOP-missing / SOP-incompatible dispatch rejection.
 *
 *  - a task whose channel workflow has no catalogued SOP is rejected at claim
 *    with SOP_MISSING, left pending with unmatchedReason recorded (never
 *    dispatched, never silently run);
 *  - an employee missing the SOP's required tool grants is rejected with
 *    SOP_INCOMPATIBLE and the missing grants listed in details;
 *  - a fully equipped employee still dispatches the content SOP (positive
 *    regression), and legacy generic org tasks (no channel skill/workflow) are
 *    untouched by the gate.
 *
 * Uses the real OrgService over its in-memory store; the executor is a stub
 * that settles complete — the gate under test runs before any executor.
 */
import { describe, expect, it } from 'vitest';
import { DecisionService } from '../../decision-service/service.js';
import { MemoryDecisionStore } from '../../decision-service/store.js';
import { DecisionAuditChain } from '../../audit/audit-chain.js';
import { Ed25519MemorySigner } from '../../../registry/signing.js';
import { MemoryPolicyStore } from '../../grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../../grading/default-policy.js';
import { ORG_ERROR_CODES, OrgService, SKILL_IDS } from '../index.js';
import { AGENT_WORLD_TOOLS } from '../adapters/agent-world/tools.js';
import type { OrgTaskExecutorV2 } from '../execution/index.js';
import type { Employee } from '../roster.js';

const ALL_TOOLS = [AGENT_WORLD_TOOLS.runGraph, AGENT_WORLD_TOOLS.resumeRun, AGENT_WORLD_TOOLS.getRun];
const OPS_EMPLOYEE_ID = 'emp-ops-1';

function opsEmployee(organizationId: string, allowedTools: string[]): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: OPS_EMPLOYEE_ID, organizationId,
    staffId: 'ops001', name: 'Ops', nameNorm: 'ops', type: 'agent', status: 'active',
    profile: { runtimeId: 'agent-1', allowedTools },
    createdAt: '2026-10-24T00:00:00.000Z', updatedAt: '2026-10-24T00:00:00.000Z',
  }];
}

function makeService(allowedTools: string[] = ALL_TOOLS) {
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  const decisions = new DecisionService({
    policyStore,
    recordStore: new MemoryDecisionStore(),
    audit: new DecisionAuditChain(new Ed25519MemorySigner('tm7-03-dispatch')),
  });
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    decisions,
    clock: () => '2026-10-24T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    retryPolicy: { maxAttempts: 1, baseBackoffMs: 1, maxBackoffMs: 1, factor: 1, jitter: 0 },
    taskDeadlineMs: 60_000,
    roster: {
      getEmployee: id => opsEmployee(currentOrgId, allowedTools).find(e => e.id === id),
      listEmployees: orgId => opsEmployee(orgId, allowedTools),
    },
  });
  const org = service.createOrganization({ name: '自营电商', scaleTier: 'small' });
  currentOrgId = org.id;
  return { service, org };
}

/** A stub executor that always completes — the dispatch gate runs before it. */
const stubExecutor: OrgTaskExecutorV2 = {
  async run() {
    return { outcome: 'complete' as const, result: { settled: true } };
  },
};

describe('SOP dispatch gate (fail-closed B)', () => {
  it('SOP_MISSING: a channel workflow with no catalogued SOP is rejected, task stays pending', async () => {
    const { service, org } = makeService();

    const task = service.createTask({
      organizationId: org.id,
      title: '未知工作流',
      payload: { workflow: 'mystery-flow', input: 'x' },
      employeeId: OPS_EMPLOYEE_ID,
    });

    await expect(service.dispatch(task.id, stubExecutor)).rejects.toMatchObject({
      code: ORG_ERROR_CODES.SOP_MISSING,
      retryable: false,
      details: expect.objectContaining({ workflow: 'mystery-flow' }) as unknown,
    });
    // The task never left pending and the reason was recorded.
    const pending = service.getTask(task.id);
    expect(pending.status).toBe('pending');
    expect(pending.unmatchedReason).toContain('mystery-flow');
  });

  it('SOP_INCOMPATIBLE: an employee missing the SOP tool grants is rejected with gaps listed', async () => {
    // Only granted run-graph: missing get-run (and resume-run) for content.
    const { service, org } = makeService([AGENT_WORLD_TOOLS.runGraph]);

    const task = service.createTask({
      organizationId: org.id,
      title: '发笔记',
      payload: { workflow: 'content', input: '推广香薰' },
      requiredSkill: SKILL_IDS.contentProduction,
      employeeId: OPS_EMPLOYEE_ID,
    });

    await expect(service.dispatch(task.id, stubExecutor)).rejects.toMatchObject({
      code: ORG_ERROR_CODES.SOP_INCOMPATIBLE,
      retryable: false,
      details: expect.objectContaining({
        skillId: SKILL_IDS.contentProduction,
        missingTools: expect.arrayContaining([AGENT_WORLD_TOOLS.getRun]) as unknown,
      }) as unknown,
    });
    const pending = service.getTask(task.id);
    expect(pending.status).toBe('pending');
    expect(pending.unmatchedReason).toContain('ops001');
  });

  it('positive regression: a fully equipped employee dispatches the content SOP to done', async () => {
    const { service, org } = makeService();

    const task = service.createTask({
      organizationId: org.id,
      title: '发笔记',
      payload: { workflow: 'content', input: '推广香薰' },
      requiredSkill: SKILL_IDS.contentProduction,
      employeeId: OPS_EMPLOYEE_ID,
    });
    const res = await service.dispatch(task.id, stubExecutor);
    expect(res.task.status).toBe('done');
  });

  it('legacy generic tasks (no channel skill/workflow) skip the SOP gate unchanged', async () => {
    const { service, org } = makeService([]);

    const task = service.createTask({
      organizationId: org.id,
      title: '退款审批',
      payload: { amount: 1200, currency: 'CNY' },
      requiredSkill: 'refund-processing',
      employeeId: OPS_EMPLOYEE_ID,
    });
    const res = await service.dispatch(task.id, stubExecutor);
    expect(res.task.status).toBe('done');
  });
});
