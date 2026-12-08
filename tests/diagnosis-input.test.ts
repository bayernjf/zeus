import { describe, expect, it } from 'vitest';
import { encodeNodeEvent } from '../src/execution/apollo/store/node-events.js';
import { storedEventsToDiagnostic } from '../src/execution/apollo/store/diagnosis-input.js';
import type { ApolloStoredEvent } from '../src/execution/apollo/store/run-reducer.js';
import { buildFailureInfo, buildDiagnosisPrompt } from '../src/core/index.js';

let seq = 0;
function row(type: string, payload: object | string | null): ApolloStoredEvent {
  seq += 1;
  const data = typeof payload === 'string' || payload === null ? payload : JSON.stringify(payload);
  return { id: `e${String(seq)}`, runId: 'run-1', seq, type, data, at: '2026-12-08T00:00:00.000Z' };
}

function nodeRow(event: Parameters<typeof encodeNodeEvent>[0]): ApolloStoredEvent {
  return row(event.type, encodeNodeEvent(event));
}

describe('storedEventsToDiagnostic', () => {
  it('keeps node lifecycle and gate rows, dropping unrelated and garbled ones', () => {
    const events = [
      row('started', null),
      nodeRow({ type: 'node.started', nodeId: 'textGen', attempt: 1 }),
      nodeRow({ type: 'node.delta', nodeId: 'textGen', attempt: 1, text: 'x' }),
      nodeRow({ type: 'node.failed', nodeId: 'textGen', attempt: 1, error: 'boom', errorCode: 'TIMEOUT' }),
      nodeRow({ type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'halt' }),
      row('node.started', 'garbage'),
    ];

    const diagnostic = storedEventsToDiagnostic(events);
    expect(diagnostic.map(e => e.type)).toEqual(['node.started', 'node.failed', 'gate.exhausted']);
    expect(diagnostic[1]).toMatchObject({ nodeId: 'textGen', attempt: 1, error: 'boom', errorCode: 'TIMEOUT' });
    expect(diagnostic[2]).toMatchObject({ nodeId: 'gate', attempt: 2 });
  });

  it('feeds the diagnosis pipeline end to end', () => {
    const events = [
      nodeRow({ type: 'node.started', nodeId: 'textGen', attempt: 1 }),
      nodeRow({ type: 'gate.verdict', nodeId: 'gate', attempt: 1, passed: false, reason: 'too short' }),
      nodeRow({ type: 'node.started', nodeId: 'textGen', attempt: 2 }),
      nodeRow({ type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'halt' }),
    ];

    const info = buildFailureInfo({
      dagId: 'dag-flow',
      status: 'halted',
      nodes: [
        { id: 'textGen', skill: 'textGen' },
        { id: 'gate', skill: 'gate' },
      ],
      events: storedEventsToDiagnostic(events),
      haltedNodeId: 'gate',
      haltKind: 'gate',
    });

    expect(info.failures).toEqual([]);
    expect(info.trail).toEqual([
      '▶ textGen(textGen)',
      '⊘ gate(gate) rejected',
      '▶ textGen(textGen)',
      '⊘ gate(gate) retries exhausted',
    ]);
    const prompt = buildDiagnosisPrompt(info);
    expect(prompt).toContain('停机节点：gate（类型 gate）');
    expect(prompt).toContain('没有产生节点失败事件');
  });
});
