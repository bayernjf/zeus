/**
 * T0-M4: org runs must show up on the orchestrator's branch metrics, otherwise
 * the ops dashboard reads zero while board cards actually execute.
 */
import { describe, expect, it } from 'vitest';
import { ConcurrencyMetrics } from '../orchestrator/metrics.js';
import { OrgService, type OrgTaskExecutor } from './index.js';
import type { Employee } from './roster.js';

const OPS_EMPLOYEE_ID = 'emp-ops-1';
function opsEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: OPS_EMPLOYEE_ID, organizationId,
    staffId: 'ops001', name: 'Ops', nameNorm: 'ops', type: 'agent', status: 'active',
    profile: { runtimeId: 'agent-1' },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
  }];
}

function setup(metrics: ConcurrencyMetrics) {
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    metrics,
    clock: () => new Date().toISOString(),
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => opsEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => opsEmployee(orgId),
    },
  });
  const org = service.createOrganization({ name: '指标', scaleTier: 'small' });
  currentOrgId = org.id;
  return { service, org };
}

const complete: OrgTaskExecutor = { run: async () => ({ outcome: 'complete' }) };

describe('org run metrics (T0-M4)', () => {
  it('counts a done card as one completed auriga branch with latency', async () => {
    const metrics = new ConcurrencyMetrics();
    const { service, org } = setup(metrics);
    const task = service.createTask({
      organizationId: org.id,
      title: '跑一单',
      payload: { runtimeId: 'auriga' },
      employeeId: OPS_EMPLOYEE_ID,
    });

    await service.dispatch(task.id, complete);

    const snapshot = metrics.snapshot();
    expect(snapshot.finished).toBe(1);
    expect(snapshot.completed).toBe(1);
    expect(snapshot.failed).toBe(0);
    expect(snapshot.inFlight).toBe(0);
    expect(snapshot.perExecutor.auriga?.calls).toBe(1);
    expect(snapshot.perExecutor.auriga?.latency).not.toBeNull();
  });

  it('counts a card parked for review as completed, not failed', async () => {
    const metrics = new ConcurrencyMetrics();
    const { service, org } = setup(metrics);
    const task = service.createTask({
      organizationId: org.id,
      title: '待审',
      payload: { runtimeId: 'auriga' },
      employeeId: OPS_EMPLOYEE_ID,
      reviewRequired: true,
    });

    const dispatched = await service.dispatch(task.id, complete);

    expect(dispatched.task.status).toBe('review');
    expect(metrics.snapshot().completed).toBe(1);
    expect(metrics.snapshot().perExecutor.auriga?.failureRate).toBe(0);
  });

  it('falls back to the org label when the payload names no runtime', async () => {
    const metrics = new ConcurrencyMetrics();
    const { service, org } = setup(metrics);
    const task = service.createTask({
      organizationId: org.id,
      title: '无运行时',
      payload: {},
      employeeId: OPS_EMPLOYEE_ID,
    });

    await service.dispatch(task.id, complete);

    expect(metrics.snapshot().perExecutor.org?.calls).toBe(1);
  });
});
