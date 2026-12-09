import { describe, expect, it } from 'vitest';
import {
  compileRework,
  planReworkStep,
  reworkSubgraph,
  ReworkCompileError,
  DEFAULT_EXHAUSTED_POLICY,
  DEFAULT_REWORK_MAX_ATTEMPTS,
  type ReworkEdge,
  type ReworkOverlay,
} from '../src/core/orchestrator/rework.js';
import { validateDag, DagValidationError, type DagNode, type DagSpec } from '../src/core/orchestrator/dag.js';

const spec = (nodes: DagNode[], dagId: string | undefined = 'dag-flow'): DagSpec => ({
  ...(dagId !== undefined ? { dagId } : {}),
  dataDomain: 'personal',
  nodes,
});

/**
 * The acceptance fixture from the migration方案 §1.4: source -> textGen -> gate
 * (rework back to textGen) -> sink. The rework edge is NOT a dependsOn, so the
 * flow graph stays a DAG.
 */
const contentPipeline: DagNode[] = [
  { id: 'source', skill: 'source' },
  { id: 'textGen', skill: 'textGen', dependsOn: ['source'] },
  { id: 'gate', skill: 'gate', dependsOn: ['textGen'] },
  { id: 'sink', skill: 'sink', dependsOn: ['gate'] },
];

const contentEdge: ReworkEdge = {
  gateId: 'gate',
  entryId: 'textGen',
  maxAttempts: 2,
  exhaustedPolicy: 'halt',
};

describe('compileRework — flow graph stays acyclic', () => {
  it('compiles the acceptance fixture without a cycle', () => {
    const compiled = compileRework(spec(contentPipeline), [contentEdge]);

    // The whole point of the overlay: the rework edge never reaches DagSpec.
    expect(() => validateDag(compiled.spec.nodes)).not.toThrow();
    expect(compiled.spec.nodes.find(n => n.id === 'gate')?.dependsOn).toEqual(['textGen']);

    expect(compiled.overlays).toHaveLength(1);
    // entry is textGen, so the body is textGen alone: source sits ABOVE the
    // entry and is never re-run — the raw input is preserved, only the work
    // that produced the rejected draft is redone.
    expect(compiled.overlays[0]).toMatchObject({
      gateId: 'gate',
      entryId: 'textGen',
      body: ['textGen'],
      maxAttempts: 2,
      exhaustedPolicy: 'halt',
    });
  });

  it('a rework edge written as dependsOn is still refused by validateDag', () => {
    // Sanity check on the invariant we build on: if someone tries the naive
    // compile (gate dependsOn entry AND entry dependsOn gate), zeus rejects it.
    const naive: DagNode[] = [
      { id: 'textGen', skill: 'textGen', dependsOn: ['source', 'gate'] },
      { id: 'source', skill: 'source' },
      { id: 'gate', skill: 'gate', dependsOn: ['textGen'] },
    ];
    expect(() => validateDag(naive)).toThrow(DagValidationError);
    expect(() => validateDag(naive)).toThrow(/cycle/);
  });

  it('body is the ancestor chain from entry to gate, ordered topologically', () => {
    // source -> textGen -> polish -> gate, rework back to textGen: the body is
    // the whole chain (textGen, polish), not just the entry — the "changed the
    // draft but never re-ran the polish" failure this design exists to prevent.
    const nodes: DagNode[] = [
      { id: 'source', skill: 'source' },
      { id: 'textGen', skill: 'textGen', dependsOn: ['source'] },
      { id: 'polish', skill: 'polish', dependsOn: ['textGen'] },
      { id: 'gate', skill: 'gate', dependsOn: ['polish'] },
    ];
    const compiled = compileRework(spec(nodes), [{ gateId: 'gate', entryId: 'textGen' }]);
    expect(compiled.overlays[0]!.body).toEqual(['textGen', 'polish']);
  });

  it('drops a sibling branch feeding the gate without passing through entry', () => {
    // source and sideFeed both feed gate; rework back to source must not
    // re-run sideFeed (it is outside the entry's descendant set).
    const nodes: DagNode[] = [
      { id: 'source', skill: 'source' },
      { id: 'sideFeed', skill: 'sideFeed' },
      { id: 'textGen', skill: 'textGen', dependsOn: ['source'] },
      { id: 'gate', skill: 'gate', dependsOn: ['textGen', 'sideFeed'] },
    ];
    const compiled = compileRework(spec(nodes), [{ gateId: 'gate', entryId: 'source' }]);
    expect(compiled.overlays[0]!.body).toEqual(['source', 'textGen']);
    expect(compiled.overlays[0]!.body).not.toContain('sideFeed');
  });

  it('applies the documented defaults when the edge omits config', () => {
    const compiled = compileRework(spec(contentPipeline), [{ gateId: 'gate', entryId: 'textGen' }]);
    expect(compiled.overlays[0]!.maxAttempts).toBe(DEFAULT_REWORK_MAX_ATTEMPTS);
    expect(compiled.overlays[0]!.exhaustedPolicy).toBe(DEFAULT_EXHAUSTED_POLICY);
  });
});

describe('compileRework — diagnostics', () => {
  it('reports every malformed edge at once instead of the first', () => {
    const nodes: DagNode[] = [
      { id: 'source', skill: 'source' },
      { id: 'gate', skill: 'gate', dependsOn: ['source'] },
      { id: 'sink', skill: 'sink', dependsOn: ['gate'] },
      { id: 'isolated', skill: 'isolated' },
    ];
    let caught: ReworkCompileError | undefined;
    try {
      compileRework(spec(nodes), [
        { gateId: 'ghost', entryId: 'source' },
        { gateId: 'gate', entryId: 'missing' },
        { gateId: 'sink', entryId: 'source' }, // sink is downstream of source, not upstream of gate
        { gateId: 'isolated', entryId: 'source' }, // no upstream at all
        { gateId: 'gate', entryId: 'source' },
        { gateId: 'gate', entryId: 'source' },
      ]);
    } catch (error) {
      if (error instanceof ReworkCompileError) caught = error;
      else throw error;
    }
    expect(caught).toBeDefined();
    const codes = caught!.issues.map(issue => issue.code);
    expect(codes).toContain('unknown-gate');
    expect(codes).toContain('unknown-entry');
    expect(codes).toContain('duplicate-gate');
    expect(codes).toContain('gate-has-no-upstream');
  });

  it('refuses a gate that is not downstream of the entry', () => {
    const nodes: DagNode[] = [
      { id: 'source', skill: 'source' },
      { id: 'gate', skill: 'gate', dependsOn: ['source'] },
      { id: 'upstreamGap', skill: 'x' },
    ];
    // entry is a sibling of gate, not an ancestor: pointing "back" here would
    // re-run a branch the gate never consumed.
    expect(() =>
      compileRework(spec(nodes), [{ gateId: 'gate', entryId: 'upstreamGap' }]),
    ).toThrow(/gate-not-downstream-of-entry/);
  });

  it('surfaces a real flow cycle as a DagValidationError, not as an overlay issue', () => {
    const cyclic: DagNode[] = [
      { id: 'a', skill: 'a', dependsOn: ['b'] },
      { id: 'b', skill: 'b', dependsOn: ['a'] },
    ];
    expect(() => compileRework(spec(cyclic), [])).toThrow(DagValidationError);
  });
});

describe('reworkSubgraph — fresh dagId, body plus gate, narrowed dependencies', () => {
  it('builds a sub-graph (body + gate) that validates on its own under a new id', () => {
    const compiled = compileRework(spec(contentPipeline), [contentEdge]);
    const sub = reworkSubgraph(compiled.overlays[0]!, compiled.spec, 'dag-flow-r1');

    expect(sub.dagId).toBe('dag-flow-r1');
    // The gate is re-run too: it must judge the new product on every attempt.
    expect(sub.nodes.map(n => n.id)).toEqual(['textGen', 'gate']);
    // source is above the entry, so inside the sub-graph textGen is a root.
    expect(sub.nodes[0]!.dependsOn).toBeUndefined();
    expect(sub.nodes.find(n => n.id === 'gate')?.dependsOn).toEqual(['textGen']);
    expect(() => validateDag(sub.nodes)).not.toThrow();
  });

  it('a body node whose upstreams all sit outside the body becomes a root', () => {
    // entry=textGen: its upstream `source` is outside the body, so inside the
    // re-dispatched sub-graph textGen must be a root, or validateDag would
    // reject an unknown dependency.
    const nodes: DagNode[] = [
      { id: 'source', skill: 'source' },
      { id: 'textGen', skill: 'textGen', dependsOn: ['source'] },
      { id: 'gate', skill: 'gate', dependsOn: ['textGen'] },
    ];
    const compiled = compileRework(spec(nodes), [{ gateId: 'gate', entryId: 'textGen', maxAttempts: 1 }]);
    const sub = reworkSubgraph(compiled.overlays[0]!, compiled.spec, 'dag-r1');
    expect(sub.nodes.map(n => n.id)).toEqual(['textGen', 'gate']);
    expect(sub.nodes[0]!.dependsOn).toBeUndefined();
    expect(sub.nodes[1]!.dependsOn).toEqual(['textGen']);
    expect(() => validateDag(sub.nodes)).not.toThrow();
  });

  it('keeps the dataDomain and optional branch timeout of the parent spec', () => {
    const parent: DagSpec = { dagId: 'd', dataDomain: 'personal', nodes: contentPipeline, branchTimeoutMs: 1500 };
    const compiled = compileRework(parent, [contentEdge]);
    const sub = reworkSubgraph(compiled.overlays[0]!, compiled.spec, 'd-r1');
    expect(sub.dataDomain).toBe('personal');
    expect(sub.branchTimeoutMs).toBe(1500);
  });
});

describe('planReworkStep — bounded attempts, explicit exit', () => {
  const overlay = compileRework(spec(contentPipeline), [contentEdge]).overlays[0]!;

  it('redispatches while attempts remain, then exits through exhaustedPolicy', () => {
    expect(planReworkStep(overlay, 0)).toEqual({ action: 'redispatch', attempt: 1, body: ['textGen'] });
    expect(planReworkStep(overlay, 1)).toEqual({ action: 'redispatch', attempt: 2, body: ['textGen'] });
    expect(planReworkStep(overlay, 2)).toEqual({ action: 'exhausted', policy: 'halt' });
  });

  it('maxAttempts counts re-dispatches, so 0 attempts spent always means one is available', () => {
    const zero: ReworkOverlay = { ...overlay, maxAttempts: 0 };
    expect(planReworkStep(zero, 0)).toEqual({ action: 'exhausted', policy: overlay.exhaustedPolicy });
  });

  it('honours each exhausted policy verbatim', () => {
    expect(planReworkStep({ ...overlay, maxAttempts: 1, exhaustedPolicy: 'pass' }, 1)).toEqual({
      action: 'exhausted',
      policy: 'pass',
    });
    expect(planReworkStep({ ...overlay, maxAttempts: 1, exhaustedPolicy: 'scrap' }, 1)).toEqual({
      action: 'exhausted',
      policy: 'scrap',
    });
  });

  it('allows a self-loop rework edge, the source "re-run myself" pattern', () => {
    // agent-world permits from === to for output-contract skills; the body is
    // then just the gate, and it must not be rejected for having no body.
    const single = compileRework(
      { dataDomain: 'personal', nodes: [{ id: 'g', skill: 'gate' }] },
      [{ gateId: 'g', entryId: 'g' }],
    );
    expect(single.overlays[0]!.body).toEqual(['g']);

    // With an upstream flow node the body stays just the gate: the upstream
    // is neither reachable downstream from it nor part of the re-run.
    const withUpstream = compileRework(
      { dataDomain: 'personal', nodes: [{ id: 'a', skill: 's' }, { id: 'g', skill: 'gate', dependsOn: ['a'] }] },
      [{ gateId: 'g', entryId: 'g' }],
    );
    expect(withUpstream.overlays[0]!.body).toEqual(['g']);
  });
});
