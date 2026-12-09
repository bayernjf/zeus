// G1 rework overlay — spike implementation (2026-12-08).
//
// Source of the idea: agent-world `packages/core/src/compile.ts` (ReworkLoop /
// exhaustedPolicy) — the bayjf migration方案 §1 (`docs/2026-12-08-agent-world-
// 功能迁移落地与验收方案.md`). The question this spike answers is whether
// agent-world's rework edge can live beside zeus's DAG without breaking it.
//
// Two zeus invariants force the shape:
//
//   1. `validateDag` rejects any cycle (`DAG contains a cycle involving`), so a
//      rework edge (gate -> entry) can never be written as `dependsOn`. Flow
//      edges keep living in `dependsOn`; the rework edge compiles into an
//      overlay that never enters the DagSpec.
//   2. `DagIdInUseError` refuses to re-run a settled dagId in place (node
//      intents are keyed by dagId), so every rework attempt must be dispatched
//      as a NEW dagId holding only the body sub-graph.
//
// Everything here is pure: no dispatch, no store, no database, no network. The
// runner is injected by the caller (`runReworkLoop`), which keeps this module
// unit-testable and keeps dag-runner.ts untouched (zero regression).
//
// Deliberately NOT net-new vs the existing `chainRecovery` (dag-runner S11 V3
// slice 2: retry -> switch -> degrade -> escalate, which already re-dispatches
// a failed node under a fresh intent id `::r{N}`):
//
//   - a chain step re-runs ONE node; a rework loop re-runs the WHOLE body
//     sub-graph (entry .. gate's ancestor chain), so "changed the draft but
//     never re-ran the polish" cannot happen;
//   - a chain step is driven by a node FAILING; a rework loop is driven by a
//     GATE VERDICT on a node that completed successfully — quality, not liveness;
//   - a chain step spends a per-node retry budget; a rework loop spends
//     `maxAttempts` and then must exit through `exhaustedPolicy`
//     (pass/scrap/halt), so it can never loop forever.
//
// Those three differences are the acceptance bar in §1.4; if at most one holds,
// the overlay is not worth its abstraction and G1 degrades to a task-level
// rework policy or `no-migrate`.

import { topologicalOrder, validateDag, type DagNode, type DagSpec } from './dag.js';

/** How a rework loop exits once `maxAttempts` is spent (agent-world semantics). */
export type ReworkExhaustedPolicy = 'pass' | 'scrap' | 'halt';

/**
 * One rework edge in agent-world terms: the quality gate `gateId` sends work
 * back to `entryId`. In a zeus DagSpec `gateId` already `dependsOn` (directly or
 * transitively) an ancestor chain rooted at `entryId` — that chain IS the body.
 */
export type ReworkEdge = {
  gateId: string;
  entryId: string;
  /** Max number of re-dispatches of the body before `exhaustedPolicy` applies. */
  maxAttempts?: number;
  exhaustedPolicy?: ReworkExhaustedPolicy;
};

/** The compiled form of one rework edge; pure data, safe to persist/serialize. */
export type ReworkOverlay = {
  gateId: string;
  entryId: string;
  /** Body sub-graph node ids in topological order — includes `entryId`, never
   *  the gate (the gate is re-judged on the next attempt, never re-run inside
   *  the body). */
  body: string[];
  maxAttempts: number;
  exhaustedPolicy: ReworkExhaustedPolicy;
};

export type ReworkCompileIssueCode =
  | 'unknown-gate'
  | 'unknown-entry'
  | 'gate-not-downstream-of-entry'
  | 'gate-has-no-upstream'
  | 'duplicate-gate';

export type ReworkCompileIssue = {
  code: ReworkCompileIssueCode;
  detail: string;
};

/** Compile failure that carries every issue found, not just the first. */
export class ReworkCompileError extends Error {
  readonly issues: ReworkCompileIssue[];
  constructor(issues: ReworkCompileIssue[]) {
    super(`rework overlay compile failed: ${issues.map(issue => `${issue.code} (${issue.detail})`).join('; ')}`);
    this.name = 'ReworkCompileError';
    this.issues = issues;
  }
}

export type ReworkCompileResult = {
  /** The flow-only spec handed back unchanged: rework edges never enter it, so
   *  `validateDag` keeps rejecting real cycles only. */
  spec: DagSpec;
  overlays: ReworkOverlay[];
};

/** Spike default; production wiring should read it from the gate's own config. */
export const DEFAULT_REWORK_MAX_ATTEMPTS = 2;
/** Safe default: an exhausted loop stops and asks a human rather than passing. */
export const DEFAULT_EXHAUSTED_POLICY: ReworkExhaustedPolicy = 'halt';

function forwardClosure(entryId: string, byId: Map<string, DagNode>): Set<string> {
  const dependents = new Map<string, string[]>();
  for (const node of byId.values()) {
    for (const dep of node.dependsOn ?? []) {
      const list = dependents.get(dep) ?? [];
      list.push(node.id);
      dependents.set(dep, list);
    }
  }
  const seen = new Set<string>([entryId]);
  const stack = [entryId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const next of dependents.get(id) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

function backwardAncestors(gateId: string, byId: Map<string, DagNode>): Set<string> {
  const seen = new Set<string>();
  const stack = [gateId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (!seen.has(dep)) {
        seen.add(dep);
        stack.push(dep);
      }
    }
  }
  return seen;
}

/**
 * Compile rework edges into overlays against a flow-only DagSpec.
 *
 * Body rule (agent-world's "rework body is the whole ancestor chain, not just
 * the entry and the gate"): body = (ancestors of gate) ∩ (entry plus every
 * descendant of entry). The intersection drops sibling branches that feed the
 * gate without passing through the entry, so rework never silently re-runs
 * unrelated upstream work.
 *
 * Fails loud on a malformed edge rather than guessing. `validateDag` runs first
 * on the flow graph, so a genuine cycle is still reported as a DagValidationError.
 */
export function compileRework(spec: DagSpec, edges: readonly ReworkEdge[]): ReworkCompileResult {
  validateDag(spec.nodes);
  const byId = new Map(spec.nodes.map(node => [node.id, node]));
  const issues: ReworkCompileIssue[] = [];
  const overlays: ReworkOverlay[] = [];
  const seenGates = new Set<string>();

  for (const edge of edges) {
    const gate = byId.get(edge.gateId);
    const entry = byId.get(edge.entryId);

    if (seenGates.has(edge.gateId)) {
      issues.push({ code: 'duplicate-gate', detail: `gate '${edge.gateId}' has more than one rework edge` });
      continue;
    }
    seenGates.add(edge.gateId);

    if (gate === undefined) {
      issues.push({ code: 'unknown-gate', detail: `gate '${edge.gateId}' is not a node of this DAG` });
      continue;
    }
    if (entry === undefined) {
      issues.push({ code: 'unknown-entry', detail: `entry '${edge.entryId}' is not a node of this DAG` });
      continue;
    }
    const upstream = gate.dependsOn ?? [];
    // A self-loop rework edge (gate === entry) is agent-world's legal "re-run
    // myself" pattern, used by output-contract skills, so a gate with no
    // upstream is only a problem when the edge actually points back.
    if (upstream.length === 0 && edge.gateId !== edge.entryId) {
      issues.push({ code: 'gate-has-no-upstream', detail: `gate '${edge.gateId}' declares no dependency, so it has no body to rework` });
      continue;
    }

    const descendants = forwardClosure(edge.entryId, byId);
    if (!descendants.has(edge.gateId)) {
      issues.push({
        code: 'gate-not-downstream-of-entry',
        detail: `gate '${edge.gateId}' is not reachable from entry '${edge.entryId}' (rework must point back along the flow)`,
      });
      continue;
    }

    const ancestors = backwardAncestors(edge.gateId, byId);
    const bodyIds = new Set([edge.entryId]);
    for (const id of ancestors) if (descendants.has(id)) bodyIds.add(id);

    // Order the body by the flow graph, with dependencies narrowed to the body
    // itself: a body node whose every upstream sits outside the body becomes a
    // root of the re-dispatched sub-graph.
    const bodyNodes = [...bodyIds].map(id => {
      const node = byId.get(id)!;
      const kept = (node.dependsOn ?? []).filter(dep => bodyIds.has(dep));
      return kept.length > 0 ? { ...node, dependsOn: kept } : { id: node.id, skill: node.skill };
    });
    const body = topologicalOrder(bodyNodes);

    overlays.push({
      gateId: edge.gateId,
      entryId: edge.entryId,
      body,
      maxAttempts: edge.maxAttempts ?? DEFAULT_REWORK_MAX_ATTEMPTS,
      exhaustedPolicy: edge.exhaustedPolicy ?? DEFAULT_EXHAUSTED_POLICY,
    });
  }

  if (issues.length > 0) throw new ReworkCompileError(issues);
  return { spec, overlays };
}

/**
 * Build the re-dispatchable sub-graph under a FRESH dagId (invariant 2).
 *
 * The sub-graph is `body + gate`, not body alone: the gate has to judge the new
 * product, so it must run again on every attempt (agent-world emits a fresh
 * `gate.verdict` per pass). Dependencies are narrowed to sub-graph members, so
 * the sub-graph also passes `validateDag` on its own; values from upstream
 * nodes outside it stay reachable through the caller's `resolveParams`.
 */
export function reworkSubgraph(overlay: ReworkOverlay, spec: DagSpec, dagId: string): DagSpec {
  const bodyIds = new Set(overlay.body);
  const byId = new Map(spec.nodes.map(node => [node.id, node]));
  const nodes: DagNode[] = [];

  for (const id of overlay.body) {
    const node = byId.get(id);
    if (node === undefined) throw new RangeError(`rework body node '${id}' is not part of the DAG`);
    const { dependsOn, ...rest } = node;
    const kept = (dependsOn ?? []).filter(dep => bodyIds.has(dep));
    nodes.push(kept.length > 0 ? { ...rest, dependsOn: kept } : rest);
  }

  // The gate closes the sub-graph: its dependencies narrow to body members
  // (a sibling branch that fed the gate keeps its value in the outer run, and
  // reaches the gate through `resolveParams`).
  const gate = byId.get(overlay.gateId);
  if (gate === undefined) throw new RangeError(`rework gate '${overlay.gateId}' is not part of the DAG`);
  const { dependsOn: gateDeps, ...gateRest } = gate;
  const keptGateDeps = (gateDeps ?? []).filter(dep => bodyIds.has(dep));
  nodes.push(keptGateDeps.length > 0 ? { ...gateRest, dependsOn: keptGateDeps } : gateRest);

  return {
    dagId,
    dataDomain: spec.dataDomain,
    nodes,
    ...(spec.branchTimeoutMs !== undefined ? { branchTimeoutMs: spec.branchTimeoutMs } : {}),
  };
}

/** One step decision for an in-flight rework loop. */
export type ReworkStep =
  | { action: 'redispatch'; attempt: number; body: string[] }
  | { action: 'exhausted'; policy: ReworkExhaustedPolicy };

/**
 * Decide what to do after a gate failure. `attemptsSoFar` counts the
 * re-dispatches already spent (0 on the first failure), so `maxAttempts` is the
 * number of extra body runs, not a total-attempt cap — matching agent-world,
 * where a gate configured with `maxAttempts: 2` allows two rewrites.
 */
export function planReworkStep(overlay: ReworkOverlay, attemptsSoFar: number): ReworkStep {
  if (attemptsSoFar < overlay.maxAttempts) {
    return { action: 'redispatch', attempt: attemptsSoFar + 1, body: overlay.body };
  }
  return { action: 'exhausted', policy: overlay.exhaustedPolicy };
}

/** Audit record for one executed rework attempt. */
export type ReworkAudit = {
  attempt: number;
  dagId: string;
  body: string[];
  at: string;
};

export type ReworkLoopOutcome = {
  /** Number of body re-dispatches actually spent. */
  attempts: number;
  /** `passed` = gate accepted; the other three come from `exhaustedPolicy`
   *  (`passed-on-exhaust` keeps a gate that never passed from reading as a pass). */
  outcome: 'passed' | 'passed-on-exhaust' | 'scrapped' | 'halted';
  /** Every dagId dispatched, first attempt first — audit trail of the loop. */
  dagIds: string[];
};

/**
 * What the loop did, in a layer-neutral form.
 *
 * Deliberately not `ApolloNodeEvent`: `core/` must not import from
 * `execution/`. The caller adapts these into its own event schema; the
 * `attempt` numbering is already the one node events use, so an adapter is a
 * straight mapping.
 */
export type ReworkObservation =
  | { kind: 'attempt-started'; attempt: number; dagId: string; body: string[] }
  | { kind: 'gate-verdict'; attempt: number; passed: boolean; evidence?: string | undefined }
  | { kind: 'exhausted'; totalAttempts: number; policy: ReworkExhaustedPolicy };

export type ReworkLoopOptions<R> = {
  overlay: ReworkOverlay;
  /** Flow-only spec produced by `compileRework`. */
  spec: DagSpec;
  runDag: (spec: DagSpec) => Promise<R>;
  gatePassed: (result: R) => boolean;
  /** Must return a distinct id per attempt (invariant 2). */
  newDagId: (attempt: number) => string;
  audit?: (entry: ReworkAudit) => void;
  /** Optional observer; the loop stays silent when it is absent. */
  observe?: (observation: ReworkObservation) => void;
  now?: () => Date;
};

/**
 * Drive one rework loop end to end. Pure orchestration over injected ports: the
 * caller supplies `runDag` (spike wires it to `DagRunner.run`) and `gatePassed`
 * (the gate's verdict projection). No store is touched here.
 */
export async function runReworkLoop<R>(options: ReworkLoopOptions<R>): Promise<ReworkLoopOutcome> {
  const { overlay, spec, runDag, gatePassed, newDagId } = options;
  const now = options.now ?? (() => new Date());
  const dagIds: string[] = [];
  let attempts = 0;

  const firstDagId = spec.dagId ?? newDagId(0);
  dagIds.push(firstDagId);
  options.observe?.({ kind: 'attempt-started', attempt: 1, dagId: firstDagId, body: overlay.body });
  let result = await runDag({ ...spec, dagId: firstDagId });

  for (;;) {
    const passed = gatePassed(result);
    options.observe?.({ kind: 'gate-verdict', attempt: attempts + 1, passed });
    if (passed) return { attempts, outcome: 'passed', dagIds };

    const step = planReworkStep(overlay, attempts);
    if (step.action === 'exhausted') {
      options.observe?.({ kind: 'exhausted', totalAttempts: attempts + 1, policy: step.policy });
      const outcome = step.policy === 'pass' ? 'passed-on-exhaust' : step.policy === 'scrap' ? 'scrapped' : 'halted';
      return { attempts, outcome, dagIds };
    }

    attempts = step.attempt;
    const dagId = newDagId(attempts);
    dagIds.push(dagId);
    options.audit?.({ attempt: attempts, dagId, body: step.body, at: now().toISOString() });
    options.observe?.({ kind: 'attempt-started', attempt: attempts + 1, dagId, body: step.body });
    result = await runDag(reworkSubgraph(overlay, spec, dagId));
  }
}
