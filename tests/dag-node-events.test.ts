import { describe, expect, it } from 'vitest';
import { DagRunner } from '../src/core/orchestrator/dag-runner.js';
import type { DagSpec } from '../src/core/orchestrator/dag.js';
import type { DispatchPort, FanOutResult } from '../src/core/orchestrator/types.js';
import type { DispatchRequest, DispatchResult } from '../src/core/dispatch/dispatcher.js';
import type { A2AEvent, Task } from '../src/core/a2a/types.js';
import type { ApolloStoredEvent } from '../src/execution/apollo/store/run-reducer.js';
import { projectRun } from '../src/execution/apollo/store/run-reducer.js';
import { createDagNodeEventSink, dagNodeEventToApollo } from '../src/execution/apollo/store/dag-node-events.js';

/**
 * The source product emitted node events for every node from one runtime loop
 * (`packages/core/src/runtime.ts`). The projection side was ported first, which
 * left `projectRun` able to fold a stream that nothing produced. These tests
 * pin the producer: a plain DAG run now writes a node history, and that history
 * projects back to the same states the runner returned.
 */

function completed(executor: string, skill: string): DispatchResult {
  const task: Task = {
    kind: 'task', id: `${executor}-${skill}`, contextId: 'ctx', status: { state: 'completed' },
    artifacts: [{ artifactId: 'a', name: 'result', parts: [{ kind: 'data', data: { producedBy: skill } }] }],
  };
  const event: A2AEvent = {
    kind: 'status-update', taskId: task.id, contextId: 'ctx', status: { state: 'completed' }, final: true,
  };
  return { ok: true, task, events: [event], injectedHits: [] };
}

function failed(): DispatchResult {
  return { ok: false, reason: 'boom', audit: { ts: 't', executor: 'v', decision: 'dispatch-failed' } };
}

function port(routes: Record<string, DispatchResult>): DispatchPort {
  return {
    async dispatch(req: DispatchRequest) {
      return routes[req.skill] ?? completed(req.executor ?? 'e', req.skill);
    },
    async cancel() {},
  };
}

const lookup = { findBySkill: () => [] };
const spec = (nodes: DagSpec['nodes']): DagSpec => ({ dagId: 'g', dataDomain: 'personal', nodes });

function run(cfg: Parameters<typeof spec>[0], routes: Record<string, DispatchResult>) {
  const rows: ApolloStoredEvent[] = [];
  const runner = new DagRunner(lookup, port(routes), {
    now: () => new Date('2026-12-08T00:00:00.000Z'),
    onNodeEvent: createDagNodeEventSink(e => rows.push(e), {
      runId: 'run-1',
      now: () => new Date('2026-12-08T00:00:00.000Z'),
      newId: (() => { let n = 0; return () => `ev-${++n}`; })(),
    }),
  });
  return { rows, result: runner.run(spec(cfg)) };
}

describe('DAG runner node events', () => {
  it('writes started and finished for a node that completes', async () => {
    const { rows, result } = run([{ id: 'a', skill: 's', executors: ['e'] }], {});
    await result;
    expect(rows.map(r => r.type)).toEqual(['node.started', 'node.finished']);
    expect(rows.map(r => r.seq)).toEqual([1, 2]);
    expect(rows.every(r => r.runId === 'run-1')).toBe(true);
  });

  it('writes skipped, with the reason, for a node whose dependency failed', async () => {
    const { rows, result } = run([{ id: 'a', skill: 's', executors: ['e'] }, { id: 'b', skill: 's2', executors: ['e'], dependsOn: ['a'] }], {
      s: failed(),
    });
    await result;
    const types = rows.map(r => r.type);
    expect(types).toEqual(['node.started', 'node.failed', 'node.skipped']);
    const skipped = rows[2]!;
    expect(skipped.data).toContain('did not complete');
  });

  it('projects the written history back to the states the runner reported', async () => {
    const { rows, result } = run([{ id: 'a', skill: 's', executors: ['e'] }, { id: 'b', skill: 's2', executors: ['e'], dependsOn: ['a'] }], {});
    const dag = await result;
    expect(dag.state).toBe('completed');

    const projection = projectRun(rows);
    expect(projection.unreadableEvents).toBe(0);
    expect(projection.nodes.map(node => [node.nodeId, node.status])).toEqual([
      ['a', 'done'],
      ['b', 'done'],
    ]);
    expect(projection.totals.done).toBe(2);
  });

  it('a throwing observer does not fail the run it is reporting on', async () => {
    const runner = new DagRunner(lookup, port({}), {
      onNodeEvent: () => {
        throw new Error('observer exploded');
      },
    });
    const dag = await runner.run(spec([{ id: 'a', skill: 's', executors: ['e'] }]));
    expect(dag.state).toBe('completed');
  });

  it('maps needs-operator to a failed event that keeps the distinction', () => {
    const payload = dagNodeEventToApollo({ type: 'node.failed', nodeId: 'n', state: 'needs-operator', error: 'wants a human' });
    expect(payload.type).toBe('node.failed');
    expect(payload).toMatchObject({ errorCode: 'NEEDS_OPERATOR', error: 'wants a human' });
  });

  it('reports usage as not-reported rather than zero for a finished node', () => {
    const payload = dagNodeEventToApollo({ type: 'node.finished', nodeId: 'n' });
    expect(payload).toMatchObject({ usage: { inputTokens: null, outputTokens: null, costUsd: null } });
  });
});
