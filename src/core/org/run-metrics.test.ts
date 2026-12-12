/**
 * T0-M4: org runs must show up on the orchestrator's branch metrics, otherwise
 * the ops dashboard reads zero while board cards actually execute.
 */
import { describe, expect, it } from 'vitest';
import { ConcurrencyMetrics } from '../orchestrator/metrics.js';
import { OrgService, type OrgTaskExecutor } from './index.js';

function setup(metrics: ConcurrencyMetrics) {
  let seq = 0;
  const service = new OrgService({
    metrics,
    clock: () => new Date().toISOString(),
    newId: prefix => `${prefix}-${++seq}`,
  });
  const org = service.createOrganization({ name: '指标', scaleTier: 'small' });
  const dept = service.createDepartment({ organizationId: org.id, name: '运营', mission: 'm' });
  const position = service.createPosition({
    organizationId: org.id,
    departmentId: dept.id,
    name: '专员',
    requiredSkills: ['ops'],
    allowedTools: [],
    decisionScope: 'D0',
  });
  service.assignAgent(position.id, { agentId: 'agent-1' });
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
      requiredSkill: 'ops',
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
      requiredSkill: 'ops',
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
      requiredSkill: 'ops',
    });

    await service.dispatch(task.id, complete);

    expect(metrics.snapshot().perExecutor.org?.calls).toBe(1);
  });
});
