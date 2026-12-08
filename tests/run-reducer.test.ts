import { describe, expect, it } from 'vitest';
import { encodeNodeEvent, type ApolloNodeEvent } from '../src/execution/apollo/store/node-events.js';
import {
  buildTimeline,
  projectRun,
  replayRun,
  type ApolloStoredEvent,
} from '../src/execution/apollo/store/run-reducer.js';

let seq = 0;

function row(type: string, data: string | null, at = '2026-12-08T00:00:00.000Z'): ApolloStoredEvent {
  seq += 1;
  return { id: `e${String(seq)}`, runId: 'run-1', seq, type, data, at };
}

function nodeRow(event: ApolloNodeEvent, at?: string): ApolloStoredEvent {
  return row(event.type, encodeNodeEvent(event), at);
}

describe('run projection', () => {
  it('replays the legacy lifecycle events unchanged', () => {
    const events = [row('started', null), row('stdout', 'thinking out loud'), row('completed', null)];
    const projection = projectRun(events);
    expect(projection.status).toBe('done');
    expect(projection.nodes).toHaveLength(0);
    // stdderr/stdout rows are run output, never counted as unreadable node rows.
    expect(projection.unreadableEvents).toBe(0);
  });

  it('maps rejected and cancelled to their run states', () => {
    expect(projectRun([row('started', null), row('rejected', null)]).status).toBe('failed');
    expect(projectRun([row('started', null), row('cancelled', null)]).status).toBe('cancelled');
    expect(projectRun([row('started', null), row('review', null)]).status).toBe('reviewing');
  });

  it('folds a node from started through deltas to finished', () => {
    const events = [
      row('started', null),
      nodeRow({ type: 'node.started', nodeId: 'gen', attempt: 1 }),
      nodeRow({ type: 'node.delta', nodeId: 'gen', attempt: 1, text: 'par' }),
      nodeRow({ type: 'node.delta', nodeId: 'gen', attempt: 1, text: 'tial' }),
      nodeRow({
        type: 'node.finished',
        nodeId: 'gen',
        attempt: 1,
        output: 'final output',
        usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.002 },
      }),
    ];
    const projection = projectRun(events);
    const node = projection.nodes[0];
    expect(node?.nodeId).toBe('gen');
    expect(node?.status).toBe('done');
    expect(node?.attempts[0]?.output).toBe('final output');
    expect(node?.attempts[0]?.usage).toEqual({ inputTokens: 10, outputTokens: 5, costUsd: 0.002 });
    expect(projection.totals).toMatchObject({ nodes: 1, done: 1, inputTokens: 10, outputTokens: 5 });
  });

  it('keeps each attempt as its own execution', () => {
    // The rework shape: attempt 1 rejected by a gate, attempt 2 re-dispatched.
    const events = [
      row('started', null),
      nodeRow({ type: 'node.started', nodeId: 'gen', attempt: 1 }),
      nodeRow({ type: 'node.finished', nodeId: 'gen', attempt: 1, output: 'draft', usage: { inputTokens: 3, outputTokens: 1, costUsd: 0.001 } }),
      nodeRow({ type: 'gate.verdict', nodeId: 'gate', attempt: 1, passed: false, reason: 'too short' }),
      nodeRow({ type: 'node.started', nodeId: 'gen', attempt: 2 }),
      nodeRow({ type: 'node.finished', nodeId: 'gen', attempt: 2, output: 'polished', usage: { inputTokens: 4, outputTokens: 2, costUsd: 0.002 } }),
      nodeRow({ type: 'gate.verdict', nodeId: 'gate', attempt: 2, passed: true, reason: 'good' }),
    ];
    const projection = projectRun(events);
    const gen = projection.nodes.find(n => n.nodeId === 'gen');
    expect(gen?.attempts.map(a => a.attempt)).toEqual([1, 2]);
    expect(gen?.attempts[0]?.output).toBe('draft');
    expect(gen?.attempts[1]?.output).toBe('polished');
    expect(gen?.status).toBe('done');
    // Both attempts were billed.
    expect(projection.totals.costUsd).toBeCloseTo(0.003);
    const gate = projection.nodes.find(n => n.nodeId === 'gate');
    expect(gate?.attempts.map(a => a.gate?.passed)).toEqual([false, true]);
  });

  it('halts the run on an exhausted halt policy', () => {
    const events = [
      row('started', null),
      nodeRow({ type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'halt' }),
    ];
    const projection = projectRun(events);
    expect(projection.status).toBe('halted');
    expect(projection.haltedNodeId).toBe('gate');
    expect(projection.reason).toContain('2 attempts');
  });

  it('does not halt on pass or scrap policies', () => {
    const pass = projectRun([row('started', null), nodeRow({ type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'pass' })]);
    expect(pass.status).toBe('running');
    const scrap = projectRun([row('started', null), nodeRow({ type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'scrap' })]);
    expect(scrap.status).toBe('running');
  });

  it('releases the halt once the operator decides', () => {
    const events = [
      row('started', null),
      nodeRow({ type: 'human.review', nodeId: 'gate', attempt: 1, content: 'look' }),
      nodeRow({ type: 'human.decision', nodeId: 'gate', attempt: 1, decision: 'approved' }),
    ];
    const projection = projectRun(events);
    expect(projection.status).toBe('running');
    expect(projection.haltedNodeId).toBeNull();
  });

  it('projects skip, failure and degraded states', () => {
    const events = [
      row('started', null),
      nodeRow({ type: 'node.skipped', nodeId: 'a', attempt: 1, reason: 'upstream failed' }),
      nodeRow({ type: 'node.failed', nodeId: 'b', attempt: 1, error: 'boom', errorCode: 'TIMEOUT' }),
      nodeRow({ type: 'node.degraded', nodeId: 'c', attempt: 1, reason: 'poll window closed' }),
      nodeRow({ type: 'node.degradedAccepted', nodeId: 'c', attempt: 1 }),
    ];
    const projection = projectRun(events);
    expect(projection.nodes.map(n => [n.nodeId, n.status])).toEqual([
      ['a', 'skipped'],
      ['b', 'failed'],
      ['c', 'degradedAccepted'],
    ]);
    expect(projection.nodes[1]?.attempts[0]?.errorCode).toBe('TIMEOUT');
    expect(projection.totals).toMatchObject({ nodes: 3, failed: 1, skipped: 1, degraded: 1 });
  });

  it('pairs tool results with their calls', () => {
    const events = [
      nodeRow({ type: 'tool.called', nodeId: 'gen', attempt: 1, callId: 'c1', name: 'read', args: { p: 'a' } }),
      nodeRow({ type: 'tool.result', nodeId: 'gen', attempt: 1, callId: 'c1', name: 'read', result: 'ok' }),
      nodeRow({ type: 'tool.called', nodeId: 'gen', attempt: 1, callId: 'c2', name: 'write', args: {} }),
      nodeRow({ type: 'tool.result', nodeId: 'gen', attempt: 1, callId: 'c2', name: 'write', error: 'denied' }),
    ];
    const project = projectRun(events);
    const calls = project.nodes[0]?.attempts[0]?.toolCalls ?? [];
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ callId: 'c1', result: 'ok' });
    expect(calls[1]).toMatchObject({ callId: 'c2', error: 'denied' });
  });

  it('counts unreadable node rows instead of throwing', () => {
    const events = [
      row('started', null),
      row('node.started', null),            // missing payload
      row('node.delta', 'not json'),        // legacy/garbled
      nodeRow({ type: 'node.started', nodeId: 'ok', attempt: 1 }),
    ];
    const projection = projectRun(events);
    expect(projection.unreadableEvents).toBe(2);
    // The readable tail still projects.
    expect(projection.nodes.map(n => n.nodeId)).toEqual(['ok']);
  });

  it('leaves totals null when nothing was reported', () => {
    const projection = projectRun([nodeRow({ type: 'node.started', nodeId: 'a', attempt: 1 })]);
    expect(projection.totals.inputTokens).toBeNull();
    expect(projection.totals.outputTokens).toBeNull();
    expect(projection.totals.costUsd).toBeNull();
  });

  it('orders rows by seq even when the input is shuffled', () => {
    const started = nodeRow({ type: 'node.started', nodeId: 'a', attempt: 1 });
    const finished = nodeRow({
      type: 'node.finished',
      nodeId: 'a',
      attempt: 1,
      output: 'done',
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
    });
    const projection = projectRun([finished, started]);
    expect(projection.nodes[0]?.status).toBe('done');
  });

  it('replays only the requested prefix', () => {
    const events = [
      nodeRow({ type: 'node.started', nodeId: 'a', attempt: 1 }),
      nodeRow({
        type: 'node.finished',
        nodeId: 'a',
        attempt: 1,
        output: 'x',
        usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
      }),
    ];
    const halfway = replayRun(events, events[0]!.seq);
    expect(halfway.nodes[0]?.status).toBe('running');
    expect(replayRun(events).nodes[0]?.status).toBe('done');
  });

  it('builds a flat timeline and flags unreadable tail entries', () => {
    const events = [
      row('started', null),
      nodeRow({ type: 'node.started', nodeId: 'gen', attempt: 1 }),
      nodeRow({ type: 'gate.verdict', nodeId: 'gate', attempt: 1, passed: false, reason: 'too short' }),
      row('node.delta', 'garbage'),
    ];
    const timeline = buildTimeline(events);
    expect(timeline.map(entry => entry.unreadable)).toEqual([false, false, false, true]);
    expect(timeline[1]?.nodeId).toBe('gen');
    expect(timeline[2]?.label).toContain('gate rejected');
  });
});
