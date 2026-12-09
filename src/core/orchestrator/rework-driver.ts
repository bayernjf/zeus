import type { DagNode, DagSpec } from './dag.js';
import { DagRunner, type DagResult, type DagRunnerOptions } from './dag-runner.js';
import type { Orchestrator } from './orchestrator.js';
import type { DispatchPort, FanOutResult, TargetLookup } from './types.js';
import {
  runReworkLoop,
  type ReworkLoopOptions,
  type ReworkLoopOutcome,
  type ReworkOverlay,
} from './rework.js';

/**
 * Wire a rework overlay to a real DAG runner.
 *
 * `runReworkLoop` is deliberately port-agnostic: it takes a `runDag` function
 * and knows nothing about how a sub-graph executes. `reworkSubgraph` drops every
 * node outside the body, which is correct for *execution* but creates exactly
 * the failure the source product fixed in `translation-review-rework`: after a
 * rework, the body node can no longer see the artifact of an ancestor outside
 * the body (the English source), so the gate is fed a draft with no source and
 * rejects it as VALIDATION.
 *
 * The source solved this by keeping the intake node's artifact on the graph.
 * Here a rework attempt is a fresh DAG with a fresh, empty upstream map, so the
 * same guarantee has to be carried explicitly: everything a completed node
 * produced is snapshotted, and each attempt merges it under its own upstream
 * values — this attempt's values win on conflict.
 *
 * Without this the overlay compiles and the loop converges, but the second
 * attempt runs blind: the counts look right and the translation is wrong.
 */

export type ReworkDriverOptions = {
  overlay: ReworkOverlay;
  /** Flow-only spec (the full graph, as `compileRework` returned it). */
  spec: DagSpec;
  lookup: TargetLookup;
  dispatch: DispatchPort;
  /** Runner options except `resolveParams`, which this driver owns. */
  runner?: Omit<DagRunnerOptions, 'resolveParams'>;
  /** Share the runtime's orchestrator so node intents persist with the run. */
  orchestrator?: Orchestrator;
  /**
   * Params for one node: this attempt's upstream values plus carried ones,
   * and the 1-based attempt number (a gate needs it to vary its rejection).
   */
  buildParams?: (
    node: DagNode,
    upstream: Map<string, FanOutResult>,
    context: { attempt: number },
  ) => Record<string, unknown>;
  /** Must return a distinct id per attempt; the runner refuses a reused one. */
  newDagId: (attempt: number) => string;
  /** Whether the gate accepted, given the attempt's result and its 1-based number. */
  gatePassed: (result: DagResult, attempt: number) => boolean;
  observe?: ReworkLoopOptions<DagResult>['observe'];
  audit?: ReworkLoopOptions<DagResult>['audit'];
  now?: () => Date;
};

export type ReworkDriverOutcome = {
  loop: ReworkLoopOutcome;
  /** Node id -> the last fan-out it produced, across every attempt. */
  carried: Map<string, FanOutResult>;
  /** Every attempt's result, first attempt at index 0. */
  results: DagResult[];
};

export async function runReworkDags(options: ReworkDriverOptions): Promise<ReworkDriverOutcome> {
  const carried = new Map<string, FanOutResult>();
  const results: DagResult[] = [];
  let attempt = 0;

  const buildParams = options.buildParams;
  const runner = new DagRunner(
    options.lookup,
    options.dispatch,
    {
      ...options.runner,
      ...(buildParams !== undefined
        ? {
            resolveParams: (node: DagNode, upstream: Map<string, FanOutResult>) =>
              // Carried first, this attempt's values last: a node that re-ran
              // in the body must present its new output, not the previous one.
              buildParams(node, new Map([...carried, ...upstream]), { attempt }),
          }
        : {}),
    },
    options.orchestrator,
  );

  const runDag = async (spec: DagSpec): Promise<DagResult> => {
    attempt += 1;
    const result = await runner.run(spec);
    results.push(result);
    for (const node of result.nodes) {
      if (node.fanOut !== undefined) carried.set(node.nodeId, node.fanOut);
    }
    return result;
  };

  const loop = await runReworkLoop<DagResult>({
    overlay: options.overlay,
    spec: options.spec,
    runDag,
    gatePassed: result => options.gatePassed(result, attempt),
    newDagId: options.newDagId,
    ...(options.observe !== undefined ? { observe: options.observe } : {}),
    ...(options.audit !== undefined ? { audit: options.audit } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  return { loop, carried, results };
}

/** The first artifact's data payload of a node's fan-out, or undefined. */
export function firstArtifactData(fanOut: FanOutResult | undefined): unknown {
  const branch = fanOut?.branches.find(candidate => candidate.ok) ?? fanOut?.branches[0];
  const part = branch?.task?.artifacts?.[0]?.parts?.[0];
  return part !== undefined && part.kind === 'data' ? part.data : undefined;
}
