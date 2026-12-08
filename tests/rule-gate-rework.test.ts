import { describe, expect, it } from 'vitest';
import { compileRework } from '../src/core/orchestrator/rework.js';
import { firstArtifactData, runReworkDags } from '../src/core/orchestrator/rework-driver.js';
import { ruleGate } from '../src/core/orchestrator/rule-gate.js';
import type { DagNode, DagSpec } from '../src/core/orchestrator/dag.js';
import type { DispatchPort } from '../src/core/orchestrator/types.js';
import type { DispatchRequest, DispatchResult } from '../src/dispatch/dispatcher.js';
import type { A2AEvent, Task } from '../src/a2a/types.js';

/**
 * The full loop, end to end: a gate rejects on a deterministic rule, its
 * rejection text travels back across the rework boundary, and the rewritten
 * node writes clean copy on attempt 2.
 *
 * The source product asserted the same chain in gate-prohibited-feedback
 * (`seenInputs[1]` must contain `[质检站退回原因]` and the hit count).
 */

const OFFENDING = '这是全网最好的产品。用过的人都说最好。可以闭眼入。';
const NOTE_PREFIX = '[质检站退回原因]';

function completed(data: Record<string, unknown>): DispatchResult {
  const task: Task = {
    kind: 'task',
    id: `t-${String(Math.random()).slice(2)}`,
    contextId: 'ctx',
    status: { state: 'completed' },
    artifacts: [{ artifactId: 'a', name: 'result', parts: [{ kind: 'data', data }] }],
  };
  const event: A2AEvent = {
    kind: 'status-update', taskId: task.id, contextId: 'ctx', status: { state: 'completed' }, final: true,
  };
  return { ok: true, task, events: [event], injectedHits: [] };
}

type Seen = {
  skill: string;
  note?: string | undefined;
  draft?: string | undefined;
  attempt?: number | undefined;
  verdict?: { passed: boolean; reason: string };
};

function ports(seen: Seen[]): DispatchPort {
  let translations = 0;
  return {
    async dispatch(req: DispatchRequest) {
      const params = (req.params ?? {}) as { note?: string; draft?: string; attempt?: number };
      if (req.skill === 'source') {
        seen.push({ skill: 'source' });
        return completed({ text: 'EN_SOURCE' });
      }
      if (req.skill === 'translate') {
        translations += 1;
        seen.push({ skill: 'translate', note: params.note });
        return completed({ draft: translations === 1 ? OFFENDING : '这瓶酱很香，可以用来拌饭。' });
      }
      const verdict = ruleGate({
        output: params.draft ?? '',
        attempt: params.attempt ?? 1,
        modelVerdict: { passed: true, reason: 'model ok' },
        prohibitedTerms: ['最'],
      });
      seen.push({ skill: 'gate', attempt: params.attempt ?? 1, verdict: { passed: verdict.passed, reason: verdict.reason } });
      return completed({ passed: verdict.passed, reason: verdict.reason });
    },
    async cancel() {},
  };
}

const nodes: DagNode[] = [
  { id: 'src', skill: 'source', executors: ['e'], params: { prohibited: '最' } },
  { id: 'translate', skill: 'translate', executors: ['e'], dependsOn: ['src'] },
  { id: 'gate', skill: 'gate', executors: ['e'], dependsOn: ['translate'] },
];

const spec = (): DagSpec => ({ dagId: 'copy', dataDomain: 'personal', nodes });

function run(seen: Seen[]) {
  const compiled = compileRework(spec(), [{ gateId: 'gate', entryId: 'translate', maxAttempts: 1 }]);
  return runReworkDags({
    overlay: compiled.overlays[0]!,
    spec: compiled.spec,
    lookup: { findBySkill: () => [] },
    dispatch: ports(seen),
    buildParams: (node, upstream, context) => {
      if (node.id === 'translate') {
        // The rejection from the previous attempt arrives here as a note.
        const gate = firstArtifactData(upstream.get('gate')) as { reason?: string } | undefined;
        return gate?.reason === undefined
          ? { source: firstArtifactData(upstream.get('src')) }
          : { source: firstArtifactData(upstream.get('src')), note: `${NOTE_PREFIX}${gate.reason}` };
      }
      if (node.id === 'gate') {
        const draft = firstArtifactData(upstream.get('translate')) as { draft?: string } | undefined;
        return { draft: draft?.draft ?? '', attempt: context.attempt };
      }
      return {};
    },
    newDagId: attempt => `copy#${String(attempt)}`,
    gatePassed: result => {
      const gate = result.nodes.find(node => node.nodeId === 'gate');
      return (firstArtifactData(gate?.fanOut) as { passed?: boolean } | undefined)?.passed === true;
    },
  });
}

describe('rework loop: deterministic gate rejection reaches the rewrite', () => {
  it('carries the rejection back, and attempt 2 passes with clean copy', async () => {
    const seen: Seen[] = [];
    const outcome = await run(seen);

    expect(outcome.loop.outcome).toBe('passed');
    expect(outcome.loop.attempts).toBe(1);

    const gates = seen.filter(entry => entry.skill === 'gate');
    expect(gates).toHaveLength(2);
    expect(gates[0]!.attempt).toBe(1);
    expect(gates[0]!.verdict?.passed).toBe(false);
    expect(gates[0]!.verdict?.reason).toContain('命中禁用词共 2 处');
    expect(gates[1]!.attempt).toBe(2);
    expect(gates[1]!.verdict?.passed).toBe(true);

    const rewrites = seen.filter(entry => entry.skill === 'translate');
    expect(rewrites).toHaveLength(2);
    expect(rewrites[1]!.note).toContain(NOTE_PREFIX);
    expect(rewrites[1]!.note).toContain('命中禁用词共 2 处');
    expect(rewrites[1]!.note).toContain('这是全网最好的产品');
    // Attempt 1 was not fed a rejection; there was nothing to reject yet.
    expect(rewrites[0]!.note).toBeUndefined();
  });
});
