/**
 * Apollo execution module — node-level run events.
 *
 * zeus's existing `ApolloRunEventType` (nine cases) records the *task run*
 * lifecycle: started, terminal, review, cancel. It says nothing about what a
 * single node did inside a DAG run. agent-world had 24 node-level events plus a
 * pure reducer and timeline built on them; this file ports the subset the
 * orchestrator can honestly produce today.
 *
 * Kept separate from `ApolloRunEventType` on purpose. Widening that union would
 * leak into `ApolloRunStore` and the executor's terminal-event switch, which
 * reason about a task run reaching a state, not about a node streaming tokens.
 *
 * ## Storage contract
 *
 * Events live in the same `apollo_run_events` table, append-only, ordered by
 * `seq`. No second store, no migration of the column: `data` stays TEXT.
 *
 * - Legacy lifecycle events keep `data` as a bare string or null.
 * - Node events store a JSON envelope: `{"v":1, ...payload}`. The `type`
 *   column carries the discriminant; the envelope does not repeat it.
 * - `v` is required in the envelope. A missing or unknown `v` decodes to null
 *   rather than throwing, so a corrupt tail never hides earlier history.
 *
 * ## Version policy
 *
 * `NODE_EVENT_SCHEMA_VERSION` only moves forward, and only when a *field's
 * meaning* changes or a required field is removed. Adding an optional field
 * does not bump it — readers already tolerate unknown keys. Old rows are never
 * rewritten; readers dispatch on `v` when a second version exists. Until then
 * `v` must equal 1.
 */

/** Current wire version of the node-event payload envelope. */
export const NODE_EVENT_SCHEMA_VERSION = 1;

/**
 * The node-level event kinds zeus consumes. Deliberately narrower than
 * agent-world's 24: `packet.*`, `variants.*`, `power.*` and `run.*` are left
 * out until something in zeus consumes them (migration rule: a goal is not
 * migrated until it has a consumer).
 */
export type ApolloNodeEventType =
  | 'node.started'
  | 'node.delta'
  | 'node.reasoning'
  | 'node.finished'
  | 'node.failed'
  | 'node.degraded'
  | 'node.degradedAccepted'
  | 'node.skipped'
  | 'tool.called'
  | 'tool.result'
  | 'artifact.produced'
  | 'gate.verdict'
  | 'gate.exhausted'
  | 'human.review'
  | 'human.decision';

const NODE_EVENT_TYPES: readonly ApolloNodeEventType[] = [
  'node.started',
  'node.delta',
  'node.reasoning',
  'node.finished',
  'node.failed',
  'node.degraded',
  'node.degradedAccepted',
  'node.skipped',
  'tool.called',
  'tool.result',
  'artifact.produced',
  'gate.verdict',
  'gate.exhausted',
  'human.review',
  'human.decision',
];

/** A usage figure a node reported. Null means "not reported", never zero. */
export type ApolloNodeUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  model?: string | undefined;
};

/**
 * `attempt` is part of a node execution's identity, not a mutable counter.
 * Attempt 2 of the same node is a different execution with its own output and
 * cost — which is exactly what a rework re-dispatch is, so the rework loop
 * numbers its re-dispatches 2, 3, ... here.
 */
export type ApolloNodeRunKey = {
  nodeId: string;
  /** 1-based. */
  attempt: number;
  /** Variant lane id; absent on the main path. */
  variant?: string | undefined;
};

/** What a typed artifact produced by a node points at. */
export type ApolloNodeArtifact = {
  id: string;
  /** Free-form kind ("json" | "file" | "image" | ...); zeus has no artifact registry yet. */
  kind: string;
  /** Opaque locator: a path, URL or content hash. Absent when `content` is the payload. */
  ref?: string | undefined;
  /** Inline text/json payload. The source product carried this instead of a locator. */
  content?: string | undefined;
  /** Human-readable label (filename, title). */
  label?: string | undefined;
  mediaType?: string | undefined;
};

export type ApolloGateVerdict = {
  passed: boolean;
  reason: string;
  /** Optional 0-10 judge score. */
  score?: number | undefined;
  /** Present when an operator rather than the model judge decided. */
  decision?: 'approved' | 'rejected' | 'edited' | undefined;
  by?: string | undefined;
};

/**
 * The payload of a node event. The record wrapper (`id`, `runId`, `seq`, `at`)
 * lives in `ApolloRunEventRecord`, so it is not repeated here.
 */
export type ApolloNodeEvent =
  | ({ type: 'node.started' } & ApolloNodeRunKey)
  | ({ type: 'node.delta' } & ApolloNodeRunKey & { text: string })
  | ({ type: 'node.reasoning' } & ApolloNodeRunKey & { text: string })
  | ({ type: 'node.finished' } & ApolloNodeRunKey & {
        output: string;
        usage: ApolloNodeUsage;
      })
  | ({ type: 'node.failed' } & ApolloNodeRunKey & {
        error: string;
        errorCode?: string | undefined;
      })
  | ({ type: 'node.degraded' } & ApolloNodeRunKey & {
        reason: string;
        errorCode?: string | undefined;
      })
  | ({ type: 'node.degradedAccepted' } & ApolloNodeRunKey)
  | ({ type: 'node.skipped' } & ApolloNodeRunKey & {
        reason?: string | undefined;
      })
  | ({ type: 'tool.called' } & ApolloNodeRunKey & {
        callId: string;
        name: string;
        args: unknown;
      })
  | ({ type: 'tool.result' } & ApolloNodeRunKey & {
        callId: string;
        name: string;
        result?: unknown;
        error?: string | undefined;
      })
  | {
      type: 'artifact.produced';
      nodeId: string;
      attempt?: number | undefined;
      artifact: ApolloNodeArtifact;
    }
  | ({ type: 'gate.verdict' } & ApolloNodeRunKey & ApolloGateVerdict)
  | {
      type: 'gate.exhausted';
      nodeId: string;
      /** Total attempts spent, including the first one. */
      attempts: number;
      policy: 'pass' | 'scrap' | 'halt';
    }
  | ({ type: 'human.review' } & ApolloNodeRunKey & { content: string })
  | ({ type: 'human.decision' } & ApolloNodeRunKey & {
        decision: 'approved' | 'edited' | 'rejected';
      });

/** Whether a stored event type is a node event rather than a run-lifecycle event. */
export function isNodeEventType(type: string): type is ApolloNodeEventType {
  return (NODE_EVENT_TYPES as readonly string[]).includes(type);
}

/** The node id an event is about, for routing and indexing. */
export function nodeEventNodeId(event: ApolloNodeEvent): string {
  return event.nodeId;
}

/** The attempt an event belongs to; 1 when the kind does not carry one. */
export function nodeEventAttempt(event: ApolloNodeEvent): number {
  return 'attempt' in event && typeof event.attempt === 'number' ? event.attempt : 1;
}

/**
 * Serialize a node event into the `data` column. The type goes in its own
 * column, so the envelope holds only the version and the payload fields.
 */
export function encodeNodeEvent(event: ApolloNodeEvent): string {
  const payload: Record<string, unknown> = { ...event };
  // The type has its own column; keeping it out of the envelope avoids two
  // sources of truth that could disagree.
  delete payload['type'];
  return JSON.stringify({ v: NODE_EVENT_SCHEMA_VERSION, ...payload });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asUsage(value: unknown): ApolloNodeUsage {
  const record = asRecord(value) ?? {};
  const model = asString(record['model']);
  return {
    inputTokens: asNumber(record['inputTokens']) ?? asNumber(record['tokensIn']) ?? null,
    outputTokens: asNumber(record['outputTokens']) ?? asNumber(record['tokensOut']) ?? null,
    costUsd: asNumber(record['costUsd']) ?? null,
    ...(model === undefined ? {} : { model }),
  };
}

function asArtifact(value: unknown): ApolloNodeArtifact | null {
  const record = asRecord(value);
  if (!record) return null;
  const id = asString(record['id']);
  const kind = asString(record['kind']);
  if (id === undefined || kind === undefined) return null;
  // agent-world wrote `uri` for a locator and `content` for inline text/JSON,
  // and named the MIME type `mimeType`. zeus names the locator `ref` and the
  // MIME type `mediaType`. Both spellings are accepted so a source-product
  // history replays instead of decoding to nothing; `ref` keeps precedence.
  const ref = asString(record['ref']) ?? asString(record['uri']);
  const content = asString(record['content']);
  if (ref === undefined && content === undefined) return null;
  const label = asString(record['label']);
  const mediaType = asString(record['mediaType']) ?? asString(record['mimeType']);
  return {
    id,
    kind,
    ...(ref === undefined ? {} : { ref }),
    ...(content === undefined ? {} : { content }),
    ...(label === undefined ? {} : { label }),
    ...(mediaType === undefined ? {} : { mediaType }),
  };
}

/**
 * Decode the `data` column back into a typed event.
 *
 * Deliberately tolerant: an unknown version, a non-JSON payload, a legacy bare
 * string, or a missing required field all decode to null. Replay is a pure fold
 * over history, so one unreadable row must degrade to "skip it", never to a
 * thrown error that hides everything before it.
 */
export function decodeNodeEvent(
  type: string,
  data: string | null,
): ApolloNodeEvent | null {
  if (!isNodeEventType(type)) return null;
  if (data === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  const record = asRecord(parsed);
  if (!record) return null;
  if (asNumber(record['v']) !== NODE_EVENT_SCHEMA_VERSION) return null;

  const nodeId = asString(record['nodeId']);
  if (nodeId === undefined) return null;
  const attempt = asNumber(record['attempt']);
  const variant = asString(record['variant']);
  const key = {
    nodeId,
    attempt: attempt ?? 1,
    ...(variant === undefined ? {} : { variant }),
  };

  switch (type) {
    case 'node.started':
      return { type, ...key };
    case 'node.delta':
    case 'node.reasoning': {
      const text = asString(record['text']);
      return text === undefined ? null : { type, ...key, text };
    }
    case 'node.finished': {
      const output = asString(record['output']);
      if (output === undefined) return null;
      return { type, ...key, output, usage: asUsage(record['usage']) };
    }
    case 'node.failed':
    case 'node.degraded': {
      const field = type === 'node.failed' ? 'error' : 'reason';
      const message = asString(record[field]);
      if (message === undefined) return null;
      const errorCode = asString(record['errorCode']);
      return type === 'node.failed'
        ? { type, ...key, error: message, ...(errorCode === undefined ? {} : { errorCode }) }
        : { type, ...key, reason: message, ...(errorCode === undefined ? {} : { errorCode }) };
    }
    case 'node.degradedAccepted':
      return { type, ...key };
    case 'node.skipped': {
      const reason = asString(record['reason']);
      return { type, ...key, ...(reason === undefined ? {} : { reason }) };
    }
    case 'tool.called': {
      const callId = asString(record['callId']);
      const name = asString(record['name']);
      if (callId === undefined || name === undefined) return null;
      return { type, ...key, callId, name, args: record['args'] };
    }
    case 'tool.result': {
      const callId = asString(record['callId']);
      const name = asString(record['name']);
      if (callId === undefined || name === undefined) return null;
      const error = asString(record['error']);
      return {
        type,
        ...key,
        callId,
        name,
        result: record['result'],
        ...(error === undefined ? {} : { error }),
      };
    }
    case 'artifact.produced': {
      const artifact = asArtifact(record['artifact']);
      if (!artifact) return null;
      const eventAttempt = asNumber(record['attempt']);
      return {
        type,
        nodeId,
        artifact,
        ...(eventAttempt === undefined ? {} : { attempt: eventAttempt }),
      };
    }
    case 'gate.verdict': {
      const passed = asBoolean(record['passed']);
      const reason = asString(record['reason']);
      if (passed === undefined || reason === undefined) return null;
      const score = asNumber(record['score']);
      const decision = asString(record['decision']);
      const by = asString(record['by']);
      return {
        type,
        ...key,
        passed,
        reason,
        ...(score === undefined ? {} : { score }),
        ...(decision === 'approved' || decision === 'rejected' || decision === 'edited'
          ? { decision }
          : {}),
        ...(by === undefined ? {} : { by }),
      };
    }
    case 'gate.exhausted': {
      const attempts = asNumber(record['attempts']);
      const policy = asString(record['policy']);
      if (attempts === undefined) return null;
      if (policy !== 'pass' && policy !== 'scrap' && policy !== 'halt') return null;
      return { type, nodeId, attempts, policy };
    }
    case 'human.review': {
      const content = asString(record['content']);
      return content === undefined ? null : { type, ...key, content };
    }
    case 'human.decision': {
      const decision = asString(record['decision']);
      if (decision !== 'approved' && decision !== 'edited' && decision !== 'rejected') {
        return null;
      }
      return { type, ...key, decision };
    }
  }
}
