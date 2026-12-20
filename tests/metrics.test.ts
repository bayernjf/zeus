import { describe, expect, it } from 'vitest';
import { ConcurrencyMetrics, percentile } from '../src/core/orchestrator/metrics.js';
import { Orchestrator } from '../src/core/orchestrator/orchestrator.js';
import type { DispatchPort, TargetLookup } from '../src/core/orchestrator/types.js';
import type { DispatchResult } from '../src/dispatch/dispatcher.js';
import type { A2AEvent, Task, TaskState } from '../src/a2a/types.js';

function statusEvent(taskId: string, state: TaskState): A2AEvent {
  return { kind: 'status-update', taskId, contextId: 'ctx', status: { state }, final: state === 'completed' };
}
function ok(executor: string, state: TaskState = 'completed'): DispatchResult {
  const task: Task = { kind: 'task', id: `${executor}-t`, contextId: 'ctx', status: { state }, artifacts: [] };
  return { ok: true, task, events: [statusEvent(task.id, state)], injectedHits: [] };
}
function failed(): DispatchResult {
  return { ok: false, reason: 'boom', audit: { ts: 't', executor: 'v', decision: 'dispatch-failed' } };
}
function portFor(routes: Record<string, DispatchResult>): DispatchPort {
  return {
    async dispatch(req) {
      // Test routes cover every executor the test dispatches to.
      return routes[req.executor!]!;
    },
    async cancel() {},
  };
}
function lookup(names: string[]): TargetLookup {
  return { findBySkill: () => names.map(name => ({ name })) };
}

describe('percentile', () => {
  it('computes nearest-rank percentiles', () => {
    const sorted = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(sorted, 50)).toBe(50);
    expect(percentile(sorted, 95)).toBe(100);
    expect(percentile([42], 95)).toBe(42);
    expect(percentile([], 50)).toBe(0);
  });
});

describe('ConcurrencyMetrics collector', () => {
  it('tracks queue depth, in-flight, peak concurrency and per-executor stats', () => {
    let mono = 0;
    const metrics = new ConcurrencyMetrics({ elapsed: () => (mono += 10) });
    expect(metrics.snapshot().queueDepth).toBe(0);

    metrics.enqueue();
    metrics.enqueue();
    expect(metrics.snapshot().queueDepth).toBe(2);

    metrics.branchStarted({ intentId: 'i', runId: 'r:a', executor: 'a', skill: 's', startedAt: 't' });
    metrics.branchStarted({ intentId: 'i', runId: 'r:b', executor: 'b', skill: 's', startedAt: 't' });
    const active = metrics.snapshot();
    expect(active.inFlight).toBe(2);
    expect(active.maxInFlight).toBe(2);
    expect(active.queueDepth).toBe(0);

    metrics.branchEnded('i', 'r:a', 'a', 'completed');
    metrics.branchEnded('i', 'r:b', 'b', 'failed');
    const done = metrics.snapshot();
    expect(done.inFlight).toBe(0);
    expect(done.finished).toBe(2);
    expect(done.completed).toBe(1);
    expect(done.failed).toBe(1);
    expect(done.perExecutor.a!).toMatchObject({ calls: 1, completed: 1, failureRate: 0 });
    expect(done.perExecutor.b!).toMatchObject({ calls: 1, failed: 1, failureRate: 1 });
    expect(done.perExecutor.a!.latency?.count).toBe(1);
  });

  it('measures queue wait, queue peak and refusals for threshold calibration', () => {
    let mono = 0;
    const metrics = new ConcurrencyMetrics({ elapsed: () => (mono += 10) });
    const a = { intentId: 'i', runId: 'r:a', executor: 'a' };
    const b = { intentId: 'i', runId: 'r:b', executor: 'b' };

    metrics.enqueue(a); // t=10
    metrics.enqueue(b); // t=20
    expect(metrics.snapshot().queuedPeak).toBe(2);

    // `a` waited 20ms in line (t=30 start); `b` is refused out of the line.
    metrics.branchStarted({ ...a, skill: 's', startedAt: 't' });
    metrics.refuse(b);

    const snap = metrics.snapshot();
    expect(snap.queueDepth).toBe(0);
    expect(snap.queuedPeak).toBe(2);
    expect(snap.refused).toBe(1);
    expect(snap.queueWait).toMatchObject({ count: 1, p50Ms: 20, p95Ms: 20, maxMs: 20 });

    metrics.recordDiversion();
    expect(metrics.snapshot().diverted).toBe(1);
  });

  it('classifies timeouts separately from failures', () => {
    const metrics = new ConcurrencyMetrics();
    metrics.branchStarted({ intentId: 'i', runId: 'r:a', executor: 'a', skill: 's', startedAt: 't' });
    metrics.branchEnded('i', 'r:a', 'a', 'timeout');
    const snap = metrics.snapshot();
    expect(snap.timedOut).toBe(1);
    expect(snap.perExecutor.a!.failureRate).toBe(1);
  });

  it('counts canceled branches so finished equals the outcome buckets', () => {
    const metrics = new ConcurrencyMetrics();
    metrics.branchStarted({ intentId: 'i', runId: 'r:a', executor: 'a', skill: 's', startedAt: 't' });
    metrics.branchEnded('i', 'r:a', 'a', 'completed');
    metrics.branchStarted({ intentId: 'i', runId: 'r:b', executor: 'b', skill: 's', startedAt: 't' });
    metrics.branchEnded('i', 'r:b', 'b', 'canceled');

    const snap = metrics.snapshot();
    expect(snap.canceled).toBe(1);
    expect(snap.completed + snap.failed + snap.timedOut + snap.canceled).toBe(snap.finished);
    expect(snap.perExecutor.b!.canceled).toBe(1);
  });

  it('keeps canceled branches out of the failure rate', () => {
    const metrics = new ConcurrencyMetrics();
    metrics.branchStarted({ intentId: 'i', runId: 'r:ok', executor: 'a', skill: 's', startedAt: 't' });
    metrics.branchEnded('i', 'r:ok', 'a', 'completed');
    metrics.branchStarted({ intentId: 'i', runId: 'r:bad', executor: 'a', skill: 's', startedAt: 't' });
    metrics.branchEnded('i', 'r:bad', 'a', 'failed');
    metrics.branchStarted({ intentId: 'i', runId: 'r:cancel', executor: 'a', skill: 's', startedAt: 't' });
    metrics.branchEnded('i', 'r:cancel', 'a', 'canceled');

    // One failure out of two verdicts; the cancel neither helps nor hurts.
    expect(metrics.snapshot().perExecutor.a!.failureRate).toBe(0.5);
  });

  it('does not double-count a repeated start key, so in-flight stays balanced', () => {
    const metrics = new ConcurrencyMetrics();
    const event = { intentId: 'i', runId: 'r:a', executor: 'a', skill: 's', startedAt: 't' };
    metrics.branchStarted(event);
    // A recycled runId collides with a live key; the second start must not push
    // the executor's in-flight count above the number of live entries.
    metrics.branchStarted(event);
    expect(metrics.inFlightByExecutorNow('a')).toBe(1);

    metrics.branchEnded('i', 'r:a', 'a', 'completed');
    const snap = metrics.snapshot();
    expect(snap.inFlight).toBe(0);
    expect(snap.inFlightByExecutor.a ?? 0).toBe(0);
    expect(snap.perExecutor.a!.calls).toBe(1);
  });
});

describe('E1.7 Orchestrator integration', () => {
  it('records per-branch latency and failure rate across a fan-out', async () => {
    const port = portFor({ loom: ok('loom'), atlas: failed() });
    const metrics = new ConcurrencyMetrics();
    const orch = new Orchestrator(lookup(['loom', 'atlas']), port, {
      newIntentId: () => 'i1', newRunId: () => 'r1', metrics,
    });
    const result = await orch.fanOut({ intentId: 'i1', skill: 's', params: {}, dataDomain: 'personal' });
    expect(result.status).toBe('partial');

    const snap = metrics.snapshot();
    expect(snap.inFlight).toBe(0);
    expect(snap.finished).toBe(2);
    expect(snap.completed).toBe(1);
    expect(snap.failed).toBe(1);
    expect(snap.maxInFlight).toBe(2);
    expect(snap.perExecutor.loom!.calls).toBe(1);
    expect(snap.perExecutor.atlas!.failed).toBe(1);
    expect(snap.perExecutor.atlas!.failureRate).toBe(1);
    expect(snap.perExecutor.loom!.latency?.count).toBe(1);
    // unbounded dispatch: nothing stays queued after the fan-out resolves
    expect(snap.queueDepth).toBe(0);
  });

  it('is a no-op when no metrics collector is provided', async () => {
    const port = portFor({ loom: ok('loom') });
    const orch = new Orchestrator(lookup(['loom']), port, { newIntentId: () => 'i', newRunId: () => 'r' });
    const result = await orch.fanOut({ intentId: 'i', skill: 's', params: {}, dataDomain: 'personal' });
    expect(result.status).toBe('completed');
  });
});
