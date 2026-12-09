import { describe, expect, it } from 'vitest';
import {
  buildDiagnosisPrompt,
  buildFailureInfo,
  diagnoseRun,
  type DiagnosticEvent,
} from '../src/core/index.js';

const nodes = [
  { id: 'source', skill: 'source' },
  { id: 'textGen', skill: 'textGen' },
  { id: 'gate', skill: 'gate' },
];

function trailEvents(): DiagnosticEvent[] {
  return [
    { type: 'node.started', nodeId: 'source' },
    { type: 'node.finished', nodeId: 'source' },
    { type: 'node.started', nodeId: 'textGen', attempt: 1 },
    { type: 'node.failed', nodeId: 'textGen', attempt: 1, error: 'provider 429', errorCode: 'RATE_LIMIT' },
    { type: 'node.started', nodeId: 'textGen', attempt: 2 },
    { type: 'node.failed', nodeId: 'textGen', attempt: 2, error: 'provider 401', errorCode: 'AUTH' },
    { type: 'node.skipped', nodeId: 'gate', reason: 'upstream failed' },
  ];
}

describe('buildFailureInfo', () => {
  it('keeps the final attempt of each failed node', () => {
    const info = buildFailureInfo({ dagId: 'dag-flow', status: 'failed', nodes, events: trailEvents() });
    expect(info.failures).toHaveLength(1);
    expect(info.failures[0]).toMatchObject({
      nodeId: 'textGen',
      attempt: 2,
      errorCode: 'AUTH',
      error: 'provider 401',
    });
  });

  it('labels nodes with their skill in the trail', () => {
    const info = buildFailureInfo({ dagId: 'dag-flow', status: 'failed', nodes, events: trailEvents() });
    expect(info.trail).toEqual([
      '▶ source(source)',
      '✓ source(source)',
      '▶ textGen(textGen)',
      '✗ textGen(textGen) [RATE_LIMIT]',
      '▶ textGen(textGen)',
      '✗ textGen(textGen) [AUTH]',
      '⤼ gate(gate)',
    ]);
  });

  it('reports no failure for a run that stopped without one', () => {
    const info = buildFailureInfo({
      dagId: 'dag-flow',
      status: 'halted',
      nodes,
      events: [{ type: 'node.started', nodeId: 'gate' }],
      haltedNodeId: 'gate',
      haltKind: 'gate',
    });
    expect(info.failures).toEqual([]);
    expect(info.haltedNodeId).toBe('gate');
    expect(info.haltKind).toBe('gate');
  });

  it('caps the error text instead of copying a whole log line', () => {
    const info = buildFailureInfo({
      dagId: 'd',
      status: 'failed',
      events: [{ type: 'node.failed', nodeId: 'n', error: 'e'.repeat(900), errorCode: null }],
    });
    expect(info.failures[0]?.error).toHaveLength(600);
  });

  it('notes gate exhaustion in the trail', () => {
    const info = buildFailureInfo({
      dagId: 'd',
      status: 'failed',
      nodes,
      events: [
        { type: 'node.started', nodeId: 'gate' },
        { type: 'gate.exhausted', nodeId: 'gate', attempt: 2 },
      ],
    });
    expect(info.trail).toContain('⊘ gate(gate) retries exhausted');
  });
});

describe('buildDiagnosisPrompt', () => {
  it('carries the dag, status and failure detail', () => {
    const info = buildFailureInfo({ dagId: 'dag-flow', status: 'failed', nodes, events: trailEvents() });
    const prompt = buildDiagnosisPrompt(info);
    expect(prompt).toContain('DAG：dag-flow');
    expect(prompt).toContain('运行状态：failed');
    expect(prompt).toContain('节点「textGen」');
    expect(prompt).toContain('第 2 次尝试');
    expect(prompt).toContain('错误码 AUTH');
    // The prompt asks for a structure but forbids inventing detail.
    expect(prompt).toContain('不要编造未提供的细节');
  });

  it('says so when there was no node failure', () => {
    const info = buildFailureInfo({ dagId: 'd', status: 'halted', events: [] });
    const prompt = buildDiagnosisPrompt(info);
    expect(prompt).toContain('没有产生节点失败事件');
    expect(prompt).toContain('（无节点事件）');
  });

  it('includes the halted node when the run stopped', () => {
    const info = buildFailureInfo({
      dagId: 'd',
      status: 'halted',
      events: [],
      haltedNodeId: 'gate',
      haltKind: 'degraded',
    });
    expect(buildDiagnosisPrompt(info)).toContain('停机节点：gate（类型 degraded）');
  });
});

describe('diagnoseRun', () => {
  it('passes the built prompt to the injected port', async () => {
    const info = buildFailureInfo({ dagId: 'dag-flow', status: 'failed', nodes, events: trailEvents() });
    let received = '';
    const result = await diagnoseRun(info, prompt => {
      received = prompt;
      return Promise.resolve('根因：鉴权失效');
    });
    expect(result.diagnosis).toBe('根因：鉴权失效');
    expect(received).toBe(buildDiagnosisPrompt(info));
  });

  it('treats an empty reply as an error, not as "no problem"', async () => {
    const info = buildFailureInfo({ dagId: 'd', status: 'failed', events: [] });
    await expect(diagnoseRun(info, () => Promise.resolve('   '))).rejects.toThrow(
      'diagnosis model returned nothing',
    );
  });

  it('propagates a port failure instead of returning a blank diagnosis', async () => {
    const info = buildFailureInfo({ dagId: 'd', status: 'failed', events: [] });
    await expect(diagnoseRun(info, () => Promise.reject(new Error('provider down')))).rejects.toThrow(
      'provider down',
    );
  });
});
