import { randomUUID } from 'node:crypto';
import type { DagNodeEvent } from '../../../core/orchestrator/dag-runner.js';
import { encodeNodeEvent, type ApolloNodeEvent } from './node-events.js';
import type { ApolloStoredEvent } from './run-reducer.js';

/**
 * Adapter: DAG runner observations -> storable node events.
 *
 * The same seam shape as `rework-events.ts`, for the same reason: `core/` owns
 * the DAG and knows nothing about storage; `execution/` owns the event schema
 * and knows nothing about DAGs.
 *
 * Why this exists at all: the projection side (`run-reducer.ts`) can fold a
 * node event stream, but folding needs a stream. Before this, the only producer
 * was the rework loop, so a plain DAG run — the common case — wrote nothing
 * and `projectRun` had no node history to replay. The source product emitted
 * node.started / node.finished / node.failed for every node from its single
 * runtime loop; this is that emission, one layer down.
 *
 * Not yet mapped here: `node.delta` / `node.reasoning` / `tool.called` /
 * `tool.result`. Those are observations of a node's *interior* (token
 * streaming, tool calls), which the DAG runner never sees — they belong to the
 * executor that runs the node, and are left for it rather than invented from
 * information this layer does not have.
 */

/** Shape of the row a sink writes; loose on `type` because one table holds both
 *  lifecycle and node events (that is what `ApolloStoredEvent` documents). */
export type AppendStoredEvent = (event: ApolloStoredEvent) => void;

/** One runner observation, as the event payload the store keeps. */
export function dagNodeEventToApollo(event: DagNodeEvent): ApolloNodeEvent {
  switch (event.type) {
    case 'node.started':
      return { type: 'node.started', nodeId: event.nodeId, attempt: 1 };
    case 'node.skipped':
      return { type: 'node.skipped', nodeId: event.nodeId, attempt: 1, reason: event.reason };
    case 'node.finished':
      // The runner does not carry the node's output text (the fan-out result
      // lives on DagResult), and it never sees token usage. Both are reported
      // as empty/not-reported rather than filled with a guess.
      return {
        type: 'node.finished',
        nodeId: event.nodeId,
        attempt: 1,
        output: '',
        usage: { inputTokens: null, outputTokens: null, costUsd: null },
      };
    case 'node.degraded':
      return {
        type: 'node.degraded',
        nodeId: event.nodeId,
        attempt: 1,
        reason: event.reason ?? 'degraded',
      };
    case 'node.failed':
      return {
        type: 'node.failed',
        nodeId: event.nodeId,
        attempt: 1,
        error: event.error ?? event.state,
        ...(event.state === 'needs-operator' ? { errorCode: 'NEEDS_OPERATOR' } : {}),
      };
  }
}

export type SinkOptions = {
  runId: string;
  /** First sequence number; defaults to 1. */
  startSeq?: number;
  now?: () => Date;
  newId?: () => string;
};

/**
 * Build the observer `DagRunner.onNodeEvent` expects. Sequence numbers are
 * allocated per sink, so one run keeps one monotonic order; nothing is
 * buffered, so a sink wired to `ApolloRunStore` writes as the run progresses.
 */
export function createDagNodeEventSink(
  append: AppendStoredEvent,
  options: SinkOptions,
): (event: DagNodeEvent & { dagId: string; runId: string }) => void {
  let seq = options.startSeq ?? 1;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => randomUUID());
  return event => {
    const payload = dagNodeEventToApollo(event);
    append({
      id: newId(),
      runId: options.runId,
      seq: seq++,
      type: payload.type,
      data: encodeNodeEvent(payload),
      at: now().toISOString(),
    });
  };
}
