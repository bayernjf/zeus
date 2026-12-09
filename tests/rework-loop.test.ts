// G1 rework overlay — spike Day 2: end-to-end against the REAL DagRunner.
//
// Proves the three acceptance points in the migration方案 §1.4 against zeus as
// it actually ships (no fork of dag-runner.ts, no second DAG implementation):
//
//   1. compile: a graph with a rework edge compiles into an overlay and
//      validateDag does not see a cycle (covered in rework.test.ts, re-asserted
//      here through the runner accepting the flow spec);
//   2. run: a rejected gate re-dispatches the body under a NEW dagId and a
//      second (passing) verdict ends the loop; an exhausted loop exits through
//      exhaustedPolicy;
//   3. net-new vs chainRecovery: the rework loop and the existing retry->switch
//      ->degrade->escalate chain coexist without either one firing on the other.
//
// Everything is a stub dispatch port, so this is a pure graph/runner test.

import { describe, expect, it } from 'vitest';
import { DagRunner } from '../src/core/orchestrator/dag-runner.js';
import { buildChainPlan } from '../src/core/orchestrator/discovery.js';
import {
  compileRework,
  reworkSubgraph,
  runReworkLoop,
  type ReworkAudit,
  type ReworkExhaustedPolicy,
} from '../src/core/orchestrator/rework.js';
import type { DagNode, DagSpec } from '../src/core/orchestrator/dag.js';
import type { Orchestrator } from '../src/core/orchestrator/orchestrator.js';
import type { DispatchPort, FanOutResult } from '../src/core/orchestrator/types.js';
import { encodeNodeEvent, type ApolloNodeEvent } from '../src/execution/apollo/store/node-events.js';
import { createReworkObserver } from '../src/execution/apollo/store/rework-events.js';
import { projectRun, type ApolloStoredEvent } from '../src/execution/apollo/store/run-reducer.js';

const lookup = { findBySkill: () => [] };
const noopPort: DispatchPort = {
  dispatch() { return Promise.reject(new Error('unused dispatch')); },
  cancel() { return Promise.resolve(); },
};

/** The acceptance fixture: source -> textGen -> gate -> sink, rework back to textGen. */
const pipeline: DagNode[] = [
  { id: 'source', skill: 'source' },
  { id: 'textGen', skill: 'textGen', dependsOn: ['source'] },
  { id: 'gate', skill: 'gate', dependsOn: ['textGen'] },
  { id: 'sink', skill: 'sink', dependsOn: ['gate'] },
];

const spec: DagSpec = { dagId: 'dag-flow', dataDomain: 'personal', nodes: pipeline };

function fanOut(intentId: string, conclusion: string): FanOutResult {
  return {
    intentId,
    runId: 'r',
    skill: 's',
    dataDomain: 'personal',
    branches: [],
    stream: [],
    positions: [],
    decision: { rule: 'unanimous', conclusion, positions: [], reason: 'ok' },
    conflicts: [],
    status: 'completed',
    createdAt: 't',
  };
}

/**
 * A stand-in orchestrator whose gate verdicts are scripted per call. Gate
 * verdicts are the interesting axis: the gate node always *completes*, so
 * chainRecovery (which only reacts to a failed node) must never engage.
 */
function scriptedOrchestrator(
  verdicts: string[],
  calls: Array<{ intentId: string; skill: string }> = [],
): Orchestrator {
  let gateCalls = 0;
  return {
    fanOut(req: { intentId?: string; skill: string }) {
      const intentId = req.intentId ?? 'none';
      calls.push({ intentId, skill: req.skill });
      if (req.skill !== 'gate') return Promise.resolve(fanOut(intentId, 'go'));
      const verdict = verdicts[Math.min(gateCalls, verdicts.length - 1)]!;
      gateCalls += 1;
      return Promise.resolve(fanOut(intentId, verdict));
    },
    cancelIntent() { return Promise.resolve(); },
  } as unknown as Orchestrator;
}

/** Read the gate's verdict off the run's node results. */
function gateVerdict(result: { nodes: Array<{ nodeId: string; fanOut?: FanOutResult }> }): string | undefined {
  return result.nodes.find(node => node.nodeId === 'gate')?.fanOut?.decision.conclusion ?? undefined;
}

describe('runReworkLoop against DagRunner', () => {
  it('redispatches the body under a fresh dagId and ends on a passing verdict', async () => {
    const compiled = compileRework(spec, [{ gateId: 'gate', entryId: 'textGen', maxAttempts: 2, exhaustedPolicy: 'halt' }]);
    const overlay = compiled.overlays[0]!;
    const calls: Array<{ intentId: string; skill: string }> = [];
    const orchestrator = scriptedOrchestrator(['reject', 'go'], calls);
    const runner = new DagRunner(lookup, noopPort, { newRunId: () => 'r1' }, orchestrator);
    const dispatched: DagSpec[] = [];
    const audits: ReworkAudit[] = [];

    const outcome = await runReworkLoop({
      overlay,
      spec: compiled.spec,
      runDag: async dagSpec => { dispatched.push(dagSpec); return runner.run(dagSpec); },
      gatePassed: result => gateVerdict(result) === 'go',
      newDagId: attempt => `dag-flow-r${attempt}`,
      audit: entry => audits.push(entry),
    });

    expect(outcome).toEqual({
      attempts: 1,
      outcome: 'passed',
      dagIds: ['dag-flow', 'dag-flow-r1'],
    });

    // Attempt 1 ran the whole flow graph; attempt 2 ran ONLY body + gate.
    expect(dispatched[0]!.nodes.map(n => n.id)).toEqual(['source', 'textGen', 'gate', 'sink']);
    expect(dispatched[1]!.nodes.map(n => n.id)).toEqual(['textGen', 'gate']);
    expect(dispatched[1]!.dagId).toBe('dag-flow-r1');

    // The re-dispatched nodes really ran again (fresh intent ids, so the
    // runner's idempotency table could not replay the first attempt).
    expect(calls.map(c => c.intentId)).toEqual([
      'dag-flow::source',
      'dag-flow::textGen',
      'dag-flow::gate',
      'dag-flow::sink',
      'dag-flow-r1::textGen',
      'dag-flow-r1::gate',
    ]);

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ attempt: 1, dagId: 'dag-flow-r1', body: ['textGen'] });
    expect(typeof audits[0]!.at).toBe('string');

    // The body sub-graph is valid on its own (the runner validated it to run it).
    expect(() => reworkSubgraph(overlay, compiled.spec, 'dag-flow-r1')).not.toThrow();
  });

  it('stops at maxAttempts and exits through each exhaustedPolicy', async () => {
    for (const policy of ['halt', 'scrap', 'pass'] as ReworkExhaustedPolicy[]) {
      const compiled = compileRework(spec, [{ gateId: 'gate', entryId: 'textGen', maxAttempts: 2, exhaustedPolicy: policy }]);
      const runner = new DagRunner(lookup, noopPort, { newRunId: () => 'r1' }, scriptedOrchestrator(['reject']));
      const outcome = await runReworkLoop({
        overlay: compiled.overlays[0]!,
        spec: compiled.spec,
        runDag: dagSpec => runner.run(dagSpec),
        gatePassed: result => gateVerdict(result) === 'go',
        newDagId: attempt => `dag-flow-r${attempt}`,
      });

      expect(outcome.attempts).toBe(2);
      expect(outcome.dagIds).toEqual(['dag-flow', 'dag-flow-r1', 'dag-flow-r2']);
      expect(outcome.outcome).toBe(policy === 'pass' ? 'passed-on-exhaust' : policy === 'scrap' ? 'scrapped' : 'halted');
    }
  });

  it('never redispatches when the gate passes first time', async () => {
    const compiled = compileRework(spec, [{ gateId: 'gate', entryId: 'textGen' }]);
    const runner = new DagRunner(lookup, noopPort, { newRunId: () => 'r1' }, scriptedOrchestrator(['go']));
    const outcome = await runReworkLoop({
      overlay: compiled.overlays[0]!,
      spec: compiled.spec,
      runDag: dagSpec => runner.run(dagSpec),
      gatePassed: result => gateVerdict(result) === 'go',
      newDagId: attempt => `dag-flow-r${attempt}`,
    });
    expect(outcome).toMatchObject({ attempts: 0, outcome: 'passed', dagIds: ['dag-flow'] });
  });

  it('coexists with chainRecovery — a completed-but-rejected gate never triggers the chain', async () => {
    // The net-new argument in one test: with the S11 chain recovery configured,
    // a gate that completes but rejects is still rework's job (quality), and a
    // rework redispatch is not a chain retry (liveness). Neither layer fires on
    // the other's trigger.
    const compiled = compileRework(spec, [{ gateId: 'gate', entryId: 'textGen', maxAttempts: 1 }]);
    const audits: string[] = [];
    const face = (skillId: string) => [{ provider: 'p1', skillId, mode: 'plan' as const }];
    const runner = new DagRunner(
      lookup,
      noopPort,
      {
        newRunId: () => 'r1',
        chainRecovery: {
          buildPlan: dagSpec => buildChainPlan(dagSpec, face),
          maxRetries: 1,
          audit: entry => audits.push(entry.action),
        },
      },
      scriptedOrchestrator(['reject', 'go']),
    );

    const outcome = await runReworkLoop({
      overlay: compiled.overlays[0]!,
      spec: compiled.spec,
      runDag: dagSpec => runner.run(dagSpec),
      gatePassed: result => gateVerdict(result) === 'go',
      newDagId: attempt => `dag-flow-r${attempt}`,
    });

    expect(outcome).toMatchObject({ attempts: 1, outcome: 'passed' });
    // Chain recovery never engaged: every node completed, so there was no
    // failed branch for retry/switch/degrade to resolve.
    expect(audits).toEqual([]);
  });
});

/** Turn observed node events into stored rows, so the projection is fed real data. */
function toStoredRows(events: ApolloNodeEvent[]): ApolloStoredEvent[] {
  return events.map((event, index) => ({
    id: `e${String(index)}`,
    runId: 'run-1',
    seq: index + 1,
    type: event.type,
    data: encodeNodeEvent(event),
    at: `2026-12-08T00:00:0${String(index)}.000Z`,
  }));
}

describe('rework loop -> node event stream (G1 x G2 seam)', () => {
  it('replays a reworked run as one gate node with two attempts', async () => {
    const compiled = compileRework(spec, [{ gateId: 'gate', entryId: 'textGen', maxAttempts: 2 }]);
    const runner = new DagRunner(lookup, noopPort, { newRunId: () => 'r1' }, scriptedOrchestrator(['reject', 'go']));
    const observed: ApolloNodeEvent[] = [];

    await runReworkLoop({
      overlay: compiled.overlays[0]!,
      spec: compiled.spec,
      runDag: dagSpec => runner.run(dagSpec),
      gatePassed: result => gateVerdict(result) === 'go',
      newDagId: attempt => `dag-flow-r${attempt}`,
      observe: createReworkObserver('gate', event => observed.push(event)),
    });

    expect(observed.map(event => event.type)).toEqual([
      'node.started',
      'gate.verdict',
      'node.started',
      'gate.verdict',
    ]);

    const projection = projectRun(toStoredRows(observed));
    const gate = projection.nodes[0];
    expect(gate?.nodeId).toBe('gate');
    // Two attempts under one node, not two unrelated nodes.
    expect(gate?.attempts.map(a => a.attempt)).toEqual([1, 2]);
    expect(gate?.attempts.map(a => a.gate?.passed)).toEqual([false, true]);
    // No lifecycle row was written, so the run has no terminal state of its own.
    expect(projection.unreadableEvents).toBe(0);
  });

  it('emits a halt on an exhausted loop, which the projection surfaces', async () => {
    const compiled = compileRework(spec, [
      { gateId: 'gate', entryId: 'textGen', maxAttempts: 1, exhaustedPolicy: 'halt' },
    ]);
    const runner = new DagRunner(lookup, noopPort, { newRunId: () => 'r1' }, scriptedOrchestrator(['reject']));
    const observed: ApolloNodeEvent[] = [];

    const outcome = await runReworkLoop({
      overlay: compiled.overlays[0]!,
      spec: compiled.spec,
      runDag: dagSpec => runner.run(dagSpec),
      gatePassed: result => gateVerdict(result) === 'go',
      newDagId: attempt => `dag-flow-r${attempt}`,
      observe: createReworkObserver('gate', event => observed.push(event)),
    });

    expect(outcome.outcome).toBe('halted');
    expect(observed.at(-1)).toEqual({ type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'halt' });

    const projection = projectRun(toStoredRows(observed));
    expect(projection.status).toBe('halted');
    expect(projection.haltedNodeId).toBe('gate');
  });
});
