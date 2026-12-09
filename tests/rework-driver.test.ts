import { describe, expect, it } from 'vitest';
import { compileRework } from '../src/core/orchestrator/rework.js';
import { firstArtifactData, runReworkDags } from '../src/core/orchestrator/rework-driver.js';
import type { DagNode, DagSpec } from '../src/core/orchestrator/dag.js';
import type { DispatchPort } from '../src/core/orchestrator/types.js';
import type { DispatchRequest, DispatchResult } from '../src/dispatch/dispatcher.js';
import type { A2AEvent, Task } from '../src/a2a/types.js';

/**
 * End-to-end rework, mirroring the source product's regression
 * (`translation-review-rework.test.ts`, 84 lines): after the gate sends work
 * back, the re-translated node must still receive the ORIGINAL source, and the
 * gate must be judged on the FRESH draft — not on a draft with no source.
 *
 * That file is 84 lines and one `it()`, but it is the whole point of the
 * overlay: the loop converging proves nothing if attempt 2 runs blind.
 */

function completed(executor: string, data: Record<string, unknown>): DispatchResult {
  const task: Task = {
    kind: 'task',
    id: `${executor}-${String(Math.random()).slice(2)}`,
    contextId: 'ctx',
    status: { state: 'completed' },
    artifacts: [{ artifactId: 'a', name: 'result', parts: [{ kind: 'data', data }] }],
  };
  const event: A2AEvent = {
    kind: 'status-update', taskId: task.id, contextId: 'ctx', status: { state: 'completed' }, final: true,
  };
  return { ok: true, task, events: [event], injectedHits: [] };
}

type Seen = { skill: string; source: unknown; draft: unknown };

/** A translate/gate pair whose numbers show which draft the gate judged. */
function ports(verdicts: boolean[], seen: Seen[]): DispatchPort {
  let translations = 0;
  return {
    async dispatch(req: DispatchRequest) {
      const params = (req.params ?? {}) as { source?: unknown; draft?: unknown };
      seen.push({ skill: req.skill, source: params.source, draft: params.draft });
      if (req.skill === 'source') return completed('e', { text: 'EN_SOURCE' });
      if (req.skill === 'translate') {
        translations += 1;
        return completed('e', { draft: `ZH_DRAFT#${String(translations)}`, hadSource: params.source !== undefined });
      }
      const passed = verdicts.shift() ?? true;
      return completed('e', { passed });
    },
    async cancel() {},
  };
}

const nodes: DagNode[] = [
  { id: 'src', skill: 'source', executors: ['e'] },
  { id: 'translate', skill: 'translate', executors: ['e'], dependsOn: ['src'] },
  { id: 'gate', skill: 'gate', executors: ['e'], dependsOn: ['translate'] },
];

const spec = (): DagSpec => ({ dagId: 'translation', dataDomain: 'personal', nodes });

function driver(verdicts: boolean[], seen: Seen[]) {
  const compiled = compileRework(spec(), [{ gateId: 'gate', entryId: 'translate', maxAttempts: 1 }]);
  expect(compiled.overlays).toHaveLength(1);
  const overlay = compiled.overlays[0]!;
  expect(overlay.body).toEqual(['translate']);

  return runReworkDags({
    overlay,
    spec: compiled.spec,
    lookup: { findBySkill: () => [] },
    dispatch: ports(verdicts, seen),
    buildParams: (node, upstream) => {
      if (node.id === 'translate') return { source: firstArtifactData(upstream.get('src')) };
      if (node.id === 'gate') return { draft: firstArtifactData(upstream.get('translate')) };
      return {};
    },
    newDagId: attempt => `translation#${String(attempt)}`,
    gatePassed: result => {
      const gate = result.nodes.find(node => node.nodeId === 'gate');
      return (firstArtifactData(gate?.fanOut) as { passed?: boolean } | undefined)?.passed === true;
    },
    now: () => new Date('2026-12-08T00:00:00.000Z'),
  });
}

describe('rework driver: review context across a rework', () => {
  it('gives attempt 2 the original source, carried across the sub-graph boundary', async () => {
    const seen: Seen[] = [];
    const outcome = await driver([false, true], seen);

    expect(outcome.loop.outcome).toBe('passed');
    expect(outcome.loop.attempts).toBe(1);
    expect(outcome.loop.dagIds).toEqual(['translation', 'translation#1']);
    expect(outcome.results).toHaveLength(2);

    const translations = seen.filter(s => s.skill === 'translate');
    expect(translations).toHaveLength(2);
    // The regression: attempt 2's translate node must still see the English
    // source, which lives OUTSIDE the rework body and never re-ran.
    expect(translations[1]!.source).toEqual({ text: 'EN_SOURCE' });
  });

  it('judges the gate on the fresh draft, not the first one', async () => {
    const seen: Seen[] = [];
    await driver([false, true], seen);

    const gates = seen.filter(s => s.skill === 'gate');
    expect(gates).toHaveLength(2);
    expect(gates[0]!.draft).toEqual({ draft: 'ZH_DRAFT#1', hadSource: true });
    expect(gates[1]!.draft).toEqual({ draft: 'ZH_DRAFT#2', hadSource: true });
    // The draft the gate rejected is not the draft it then passed.
    expect(gates[0]!.draft).not.toEqual(gates[1]!.draft);
  });

  it('carries every completed node, so a later attempt can reach any of them', async () => {
    const seen: Seen[] = [];
    const outcome = await driver([true], seen);
    expect([...outcome.carried.keys()].sort()).toEqual(['gate', 'src', 'translate']);
  });
});
