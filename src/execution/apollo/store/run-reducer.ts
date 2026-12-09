/**
 * Apollo execution module — pure run projection and timeline.
 *
 * Ported from agent-world's `runtime.ts` + `trace.ts`, narrowed to the event
 * kinds zeus actually stores. Both functions are pure folds over the event
 * history: no DB handle, no clock, no IO. That is what makes replay work —
 * replaying a prefix is just folding a shorter array.
 *
 * Two rules carried over from the source, both about honesty:
 *
 * 1. The fold is total. An unreadable or unknown row is skipped and counted,
 *    never thrown on. A corrupt tail must not hide the history before it.
 * 2. Null means "not reported", never zero. A node that reported no usage
 *    contributes null, and totals stay null when nothing was reported.
 */
import {
  type ApolloGateVerdict,
  type ApolloNodeArtifact,
  type ApolloNodeEvent,
  type ApolloNodeUsage,
  decodeNodeEvent,
} from './node-events.js';

/** A stored row, typed loosely: the table holds both lifecycle and node events. */
export type ApolloStoredEvent = {
  id: string;
  runId: string;
  seq: number;
  type: string;
  data: string | null;
  at: string;
};

/** Default cap for a node output preview, matching agent-world's timeline. */
export const OUTPUT_PREVIEW_LEN = 280;

export type ApolloRunStatus =
  | 'idle'
  | 'running'
  | 'reviewing'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'halted';

export type ApolloAttemptStatus =
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped'
  | 'degraded'
  | 'degradedAccepted';

export type ApolloToolCallProjection = {
  callId: string;
  name: string;
  args: unknown;
  result?: unknown;
  error?: string | undefined;
};

export type ApolloAttemptProjection = {
  attempt: number;
  variant: string;
  status: ApolloAttemptStatus;
  startedAt: string | null;
  finishedAt: string | null;
  /** Streamed deltas plus the final output when one arrived. */
  output: string;
  outputPreview: string;
  outputTruncated: boolean;
  reasoning: string;
  usage: ApolloNodeUsage | null;
  gate: ApolloGateVerdict | null;
  error: string | null;
  errorCode: string | null;
  skipReason: string | null;
  degradedReason: string | null;
  toolCalls: ApolloToolCallProjection[];
  artifacts: ApolloNodeArtifact[];
};

export type ApolloNodeProjection = {
  nodeId: string;
  /** Attempts in first-seen order; the latest one carries the live status. */
  attempts: ApolloAttemptProjection[];
  status: ApolloAttemptStatus;
};

export type ApolloRunTotals = {
  nodes: number;
  done: number;
  failed: number;
  skipped: number;
  running: number;
  degraded: number;
  /** Null when no node reported a figure — not zero. */
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
};

export type ApolloRunProjection = {
  runId: string;
  status: ApolloRunStatus;
  /** Set when the run stopped waiting on a human or a gate halt. */
  haltedNodeId: string | null;
  reason: string | null;
  /** Nodes in the order they first appeared. */
  nodes: ApolloNodeProjection[];
  totals: ApolloRunTotals;
  /** Rows that could not be decoded. Surfaced so a damaged stream is visible. */
  unreadableEvents: number;
};

function summarizeOutput(
  output: string,
  maxLen: number = OUTPUT_PREVIEW_LEN,
): { preview: string; truncated: boolean } {
  if (output.length <= maxLen) return { preview: output, truncated: false };
  return { preview: output.slice(0, maxLen), truncated: true };
}

function addReported(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

/** Narrative form of a single event, for replay UIs and audits. */
export function describeEvent(event: ApolloNodeEvent): string {
  switch (event.type) {
    case 'node.started':
      return `attempt ${String(event.attempt)} started`;
    case 'node.delta':
      return `${String(event.text.length)} chars streamed`;
    case 'node.reasoning':
      return `${String(event.text.length)} reasoning chars`;
    case 'node.finished':
      return `finished (${event.output.length} chars output)`;
    case 'node.failed':
      return `failed: ${event.error}`;
    case 'node.degraded':
      return `degraded: ${event.reason}`;
    case 'node.degradedAccepted':
      return 'degraded result accepted by operator';
    case 'node.skipped':
      return event.reason ? `skipped: ${event.reason}` : 'skipped';
    case 'tool.called':
      return `called ${event.name}`;
    case 'tool.result':
      return event.error ? `${event.name} errored: ${event.error}` : `${event.name} returned`;
    case 'artifact.produced':
      return `produced ${event.artifact.kind} artifact`;
    case 'gate.verdict':
      return event.passed ? `gate passed: ${event.reason}` : `gate rejected: ${event.reason}`;
    case 'gate.exhausted':
      return `gate exhausted after ${String(event.attempts)} attempts (${event.policy})`;
    case 'human.review':
      return 'waiting on operator';
    case 'human.decision':
      return `operator ${event.decision}`;
  }
}

type AttemptBuilder = ApolloAttemptProjection;

type NodeGroup = {
  nodeId: string;
  attempts: AttemptBuilder[];
  status: ApolloAttemptStatus;
};

function touchAttempt(
  path: Map<string, NodeGroup>,
  nodeId: string,
  attempt: number,
  variant: string,
): AttemptBuilder {
  const existing = path.get(nodeId);
  const last = existing?.attempts[existing.attempts.length - 1];
  if (last && last.attempt === attempt && last.variant === variant) return last;
  const found = existing?.attempts.find(a => a.attempt === attempt && a.variant === variant);
  if (found) return found;
  const fresh: AttemptBuilder = {
    attempt,
    variant,
    status: 'running',
    startedAt: null,
    finishedAt: null,
    output: '',
    outputPreview: '',
    outputTruncated: false,
    reasoning: '',
    usage: null,
    gate: null,
    error: null,
    errorCode: null,
    skipReason: null,
    degradedReason: null,
    toolCalls: [],
    artifacts: [],
  };
  if (existing) {
    existing.attempts.push(fresh);
  } else {
    path.set(nodeId, { nodeId, attempts: [fresh], status: 'running' });
  }
  return fresh;
}

/**
 * Fold the stored history into a run projection.
 *
 * Lifecycle rows drive the run status; node rows drive per-node state. Both
 * kinds share the table, so a single ordered pass handles them together.
 */
export function projectRun(events: readonly ApolloStoredEvent[]): ApolloRunProjection {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  let status: ApolloRunStatus = 'idle';
  let haltedNodeId: string | null = null;
  let reason: string | null = null;
  let unreadable = 0;

  const nodes = new Map<string, NodeGroup>();
  /** Gates that halted, in order; the last one owns `haltedNodeId`. */
  const pendingHuman = new Set<string>();

  for (const row of ordered) {
    const nodeEvent = decodeNodeEvent(row.type, row.data);
    if (row.type === 'started') {
      status = 'running';
      continue;
    }
    if (row.type === 'review') {
      status = 'reviewing';
      continue;
    }
    if (row.type === 'completed' || row.type === 'accepted') {
      status = 'done';
      continue;
    }
    if (row.type === 'rejected' || row.type === 'failed') {
      status = 'failed';
      continue;
    }
    if (row.type === 'cancelled') {
      status = 'cancelled';
      continue;
    }
    // stdout / stderr are run output, not node events; they carry no node state.
    if (row.type === 'stdout' || row.type === 'stderr') continue;

    if (!nodeEvent) {
      unreadable += 1;
      continue;
    }

    const nodeId = nodeEvent.nodeId;
    const attempt = 'attempt' in nodeEvent && typeof nodeEvent.attempt === 'number' ? nodeEvent.attempt : 1;
    const variant = 'variant' in nodeEvent && typeof nodeEvent.variant === 'string' ? nodeEvent.variant : 'main';
    const view = touchAttempt(nodes, nodeId, attempt, variant);
    const group = nodes.get(nodeId);

    switch (nodeEvent.type) {
      case 'node.started':
        view.status = 'running';
        view.startedAt = row.at;
        break;
      case 'node.delta':
        view.output += nodeEvent.text;
        break;
      case 'node.reasoning':
        view.reasoning += nodeEvent.text;
        break;
      case 'node.finished': {
        view.status = 'done';
        view.finishedAt = row.at;
        // The final output supersedes anything streamed before it.
        view.output = nodeEvent.output;
        view.usage = nodeEvent.usage;
        break;
      }
      case 'node.failed':
        view.status = 'failed';
        view.finishedAt = row.at;
        view.error = nodeEvent.error;
        view.errorCode = nodeEvent.errorCode ?? null;
        break;
      case 'node.degraded':
        view.status = 'degraded';
        view.degradedReason = nodeEvent.reason;
        view.errorCode = nodeEvent.errorCode ?? null;
        break;
      case 'node.degradedAccepted':
        view.status = 'degradedAccepted';
        break;
      case 'node.skipped':
        view.status = 'skipped';
        view.skipReason = nodeEvent.reason ?? null;
        break;
      case 'tool.called':
        view.toolCalls.push({ callId: nodeEvent.callId, name: nodeEvent.name, args: nodeEvent.args });
        break;
      case 'tool.result': {
        const call = view.toolCalls.find(c => c.callId === nodeEvent.callId);
        if (call) {
          if ('result' in nodeEvent) call.result = nodeEvent.result;
          if (nodeEvent.error !== undefined) call.error = nodeEvent.error;
        } else {
          // A result whose call was pruned or lost: keep it rather than drop it.
          view.toolCalls.push({
            callId: nodeEvent.callId,
            name: nodeEvent.name,
            args: undefined,
            ...(nodeEvent.error === undefined ? {} : { error: nodeEvent.error }),
            ...('result' in nodeEvent ? { result: nodeEvent.result } : {}),
          });
        }
        break;
      }
      case 'artifact.produced':
        view.artifacts.push(nodeEvent.artifact);
        break;
      case 'gate.verdict':
        view.gate = {
          passed: nodeEvent.passed,
          reason: nodeEvent.reason,
          ...(nodeEvent.score === undefined ? {} : { score: nodeEvent.score }),
          ...(nodeEvent.decision === undefined ? {} : { decision: nodeEvent.decision }),
          ...(nodeEvent.by === undefined ? {} : { by: nodeEvent.by }),
        };
        break;
      case 'gate.exhausted':
        if (nodeEvent.policy === 'halt') {
          status = 'halted';
          haltedNodeId = nodeId;
          reason = `gate exhausted after ${String(nodeEvent.attempts)} attempts`;
        }
        break;
      case 'human.review':
        pendingHuman.add(nodeId);
        status = 'halted';
        haltedNodeId = nodeId;
        reason = 'waiting on operator decision';
        break;
      case 'human.decision':
        pendingHuman.delete(nodeId);
        if (haltedNodeId === nodeId && pendingHuman.size === 0) {
          // The block is resolved; the run resumes unless something else halted it.
          status = 'running';
          haltedNodeId = null;
          reason = null;
        }
        break;
    }

    if (group) {
      group.status = view.status;
    }
  }

  const projected = [...nodes.values()].map(node => ({
    nodeId: node.nodeId,
    attempts: node.attempts.map(attempt => {
      const preview = summarizeOutput(attempt.output);
      return { ...attempt, outputPreview: preview.preview, outputTruncated: preview.truncated };
    }),
    status: node.status,
  }));

  const totals: ApolloRunTotals = {
    nodes: projected.length,
    done: 0,
    failed: 0,
    skipped: 0,
    running: 0,
    degraded: 0,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
  };
  for (const node of projected) {
    if (node.status === 'done') totals.done += 1;
    else if (node.status === 'failed') totals.failed += 1;
    else if (node.status === 'skipped') totals.skipped += 1;
    else if (node.status === 'degraded' || node.status === 'degradedAccepted') totals.degraded += 1;
    else if (node.status === 'running') totals.running += 1;
    for (const attempt of node.attempts) {
      if (!attempt.usage) continue;
      totals.inputTokens = addReported(totals.inputTokens, attempt.usage.inputTokens);
      totals.outputTokens = addReported(totals.outputTokens, attempt.usage.outputTokens);
      totals.costUsd = addReported(totals.costUsd, attempt.usage.costUsd);
    }
  }

  return {
    runId: ordered[0]?.runId ?? '',
    status,
    haltedNodeId,
    reason,
    nodes: projected,
    totals,
    unreadableEvents: unreadable,
  };
}

/**
 * Replay a prefix of the history. `untilSeq` is inclusive; Infinity replays all.
 * Same fold, shorter input — nothing about the projection is stateful.
 */
export function replayRun(
  events: readonly ApolloStoredEvent[],
  untilSeq = Infinity,
): ApolloRunProjection {
  return projectRun(events.filter(event => event.seq <= untilSeq));
}

/** A flat, human-readable timeline: one entry per event, in order. */
export type ApolloTimelineEntry = {
  seq: number;
  at: string;
  /** Node id, or null for run-lifecycle rows. */
  nodeId: string | null;
  attempt: number | null;
  label: string;
  unreadable: boolean;
};

export function buildTimeline(events: readonly ApolloStoredEvent[]): ApolloTimelineEntry[] {
  return [...events]
    .sort((a, b) => a.seq - b.seq)
    .map(row => {
      const nodeEvent = decodeNodeEvent(row.type, row.data);
      if (!nodeEvent) {
        return {
          seq: row.seq,
          at: row.at,
          nodeId: null,
          attempt: null,
          label: row.type,
          unreadable: row.type !== 'started' &&
            row.type !== 'stdout' &&
            row.type !== 'stderr' &&
            row.type !== 'review' &&
            row.type !== 'completed' &&
            row.type !== 'accepted' &&
            row.type !== 'rejected' &&
            row.type !== 'failed' &&
            row.type !== 'cancelled',
        };
      }
      return {
        seq: row.seq,
        at: row.at,
        nodeId: nodeEvent.nodeId,
        attempt: 'attempt' in nodeEvent && typeof nodeEvent.attempt === 'number' ? nodeEvent.attempt : null,
        label: `${nodeEvent.nodeId}: ${describeEvent(nodeEvent)}`,
        unreadable: false,
      };
    });
}
