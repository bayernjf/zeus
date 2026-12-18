/**
 * T0-M10a a4: the real-time SSE surface for one chat turn.
 *
 * The body of an agent reply streams as `delta` events; the accumulated text is
 * folded into the in-memory hub so a reconnect can send one `status` snapshot
 * and then only the deltas that come after. Non-body events (thinking, tool
 * calls, permission cards) are retained separately because they are never part
 * of `messages.content`. The terminal `done`/`error` event closes the stream.
 *
 * This mirrors the `ProgressHub` + `streamIntentProgress` pair used by intents
 * (`src/core/orchestrator/progress.ts`, `src/http/server.ts`): subscribe before
 * replay, never trust `Last-Event-ID`.
 */
import type { ChatStore, ChatTurn } from './chat-store.js';

/** One option a permission card offers the operator (mirrors the ACP shape). */
export interface ChatPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface ChatPermissionDetail {
  toolName?: string;
  toolKind?: string;
  title?: string;
  command?: string;
  path?: string;
  reason?: string;
  grantKey?: string;
  /** M10c: set when the backend resolved the request without a card (policy / session grant). */
  auto?: 'allowed' | 'denied' | 'session-grant';
}

export type ChatStreamEvent =
  | {
      type: 'status';
      turnId: string;
      attempt?: number;
      status: string;
      /** Full accumulated body on reconnect; absent on a live transition. */
      snapshot?: string;
      requestedRuntime?: string;
      runtime?: string;
    }
  | { type: 'delta'; turnId: string; attempt: number; text: string }
  | { type: 'thought'; turnId: string; attempt: number; text: string }
  | {
      type: 'tool_call';
      turnId: string;
      attempt: number;
      toolCallId: string;
      title?: string;
      kind?: string;
      status?: string;
    }
  | { type: 'tool_update'; turnId: string; attempt: number; toolCallId: string; status?: string }
  | {
      type: 'permission';
      turnId: string;
      attempt: number;
      permissionId: string;
      toolCallId: string;
      options: ChatPermissionOption[];
      /** M10c: `pending` (needs an answer) / `answered` / `cancelled` / `expired`. */
      status?: string;
      /** M10c: readable tool/command/path/reason for the confirmation card. */
      detail?: ChatPermissionDetail;
    }
  | {
      type: 'done';
      turnId: string;
      attempt: number;
      durationMs?: number;
      runtime?: string;
      requestedRuntime?: string;
    }
  | {
      /** M10b b1: the operator stopped this turn (not a failure). */
      type: 'cancelled';
      turnId: string;
      attempt: number;
      durationMs?: number;
      runtime?: string;
      requestedRuntime?: string;
    }
  | { type: 'error'; turnId: string; attempt: number; kind: string; message: string; retryable: boolean };

/** The subset of a hijacked response socket the stream touches. */
export interface ChatStreamSocket {
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
  write(chunk: string): boolean;
  end(): void;
  destroy(): void;
  on(event: 'close' | 'error', listener: (error?: Error) => void): unknown;
}

/** Per-turn in-memory state the reconnect reads to rebuild the live view. */
export interface ChatStreamSnapshot {
  accumulatedText: string;
  /** Non-body events (thought/tool/permission) in publish order. */
  events: ChatStreamEvent[];
  terminal?: ChatStreamEvent;
}

/**
 * Per-turn pub/sub with a retained snapshot. Delta events are folded into
 * `accumulatedText` and never retained individually; non-body events are kept in
 * a bounded list; the terminal event is remembered so a late subscriber that
 * attaches after settle still sees `done`/`error`.
 */
export class ChatTurnEventHub {
  private readonly listeners = new Map<string, Set<(event: ChatStreamEvent) => void>>();
  private readonly states = new Map<string, ChatStreamSnapshot>();

  /** Upper bound on retained non-body events per turn (a turn can emit many tool updates). */
  static readonly MAX_EVENTS_PER_TURN = 500;
  /** Upper bound on distinct turns retained; oldest evicted first. */
  static readonly MAX_RETAINED_TURNS = 200;

  publish(turnId: string, event: ChatStreamEvent): void {
    const listeners = this.listeners.get(turnId);
    if (listeners) for (const listener of listeners) listener(event);

    if (event.type === 'status') return; // lifecycle transitions are never retained
    let state = this.states.get(turnId);
    if (state === undefined) {
      if (this.states.size >= ChatTurnEventHub.MAX_RETAINED_TURNS) {
        const oldest = this.states.keys().next().value;
        if (oldest !== undefined) this.states.delete(oldest);
      }
      state = { accumulatedText: '', events: [] };
      this.states.set(turnId, state);
    }
    if (event.type === 'delta') {
      state.accumulatedText += event.text;
    } else if (event.type === 'done' || event.type === 'error' || event.type === 'cancelled') {
      state.terminal = event;
    } else {
      state.events.push(event);
      if (state.events.length > ChatTurnEventHub.MAX_EVENTS_PER_TURN) {
        state.events.splice(0, state.events.length - ChatTurnEventHub.MAX_EVENTS_PER_TURN);
      }
    }
  }

  subscribe(turnId: string, listener: (event: ChatStreamEvent) => void): () => void {
    let set = this.listeners.get(turnId);
    if (!set) {
      set = new Set();
      this.listeners.set(turnId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(turnId);
    };
  }

  snapshot(turnId: string): ChatStreamSnapshot | undefined {
    const state = this.states.get(turnId);
    if (!state) return undefined;
    return { accumulatedText: state.accumulatedText, events: [...state.events], ...(state.terminal ? { terminal: state.terminal } : {}) };
  }

  release(turnId: string): void {
    this.states.delete(turnId);
  }
}

/** The agent message holding this turn's accumulated body (current attempt, or the last agent row). */
function snapshotContent(store: ChatStore, turn: ChatTurn): string {
  if (turn.currentAttemptId) {
    const attempt = store.getTurnAttempt(turn.currentAttemptId);
    if (attempt?.agentMessageId) {
      const message = store.getMessage(attempt.agentMessageId);
      if (message) return message.content;
    }
  }
  const messages = store.listMessages(turn.conversationId);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && message.turnId === turn.id && message.role === 'agent') return message.content;
  }
  return '';
}

/** Runtime metadata for the terminal event (the agent row knows the fallback result). */
function terminalRuntime(store: ChatStore, turn: ChatTurn): { runtime?: string; requestedRuntime?: string; durationMs?: number } {
  if (turn.currentAttemptId) {
    const attempt = store.getTurnAttempt(turn.currentAttemptId);
    if (attempt?.agentMessageId) {
      const message = store.getMessage(attempt.agentMessageId);
      if (message) {
        return {
          ...(message.runtime !== undefined ? { runtime: message.runtime } : {}),
          ...(message.requestedRuntime !== undefined ? { requestedRuntime: message.requestedRuntime } : {}),
          ...(message.durationMs !== undefined ? { durationMs: message.durationMs } : {}),
        };
      }
    }
  }
  return {
    ...(turn.runtime !== undefined ? { runtime: turn.runtime } : {}),
    ...(turn.requestedRuntime !== undefined ? { requestedRuntime: turn.requestedRuntime } : {}),
    ...(turn.durationMs !== undefined ? { durationMs: turn.durationMs } : {}),
  };
}

/** Human reason for a terminal turn whose in-memory event was evicted. */
function terminalErrorMessage(status: ChatTurn['status'], kind: string): string {
  switch (status) {
    case 'cancelled':
      return '这一轮已停止';
    case 'interrupted':
      return '服务重启，这一轮中断了，可以重试';
    case 'failed':
      return kind === 'timeout'
        ? '运行时超时，没有按时答完'
        : kind === 'rate_limit'
          ? '运行时被限流'
          : kind === 'runtime_missing'
            ? '运行时未注册'
            : '运行时没有答上来';
    default:
      return '这一轮结束';
  }
}

function terminalEventFromTurn(store: ChatStore, turn: ChatTurn): ChatStreamEvent | undefined {
  const attempt = turn.attemptCount || 1;
  const meta = terminalRuntime(store, turn);
  if (turn.status === 'completed') {
    return { type: 'done', turnId: turn.id, attempt, ...meta };
  }
  if (turn.status === 'cancelled') {
    // b1: a stopped turn is not an error - replay it as its own terminal type
    // so the client never renders an error card for an operator's own stop.
    return { type: 'cancelled', turnId: turn.id, attempt, ...meta };
  }
  if (turn.status === 'failed' || turn.status === 'interrupted') {
    const kind = turn.failureKind ?? 'unknown';
    return {
      type: 'error',
      turnId: turn.id,
      attempt,
      kind,
      message: terminalErrorMessage(turn.status, kind),
      retryable: kind !== 'auth',
    };
  }
  return undefined;
}

export interface StreamChatTurnOptions {
  turnId: string;
  store: ChatStore;
  hub: ChatTurnEventHub;
  /** Invoked exactly once when the stream tears down (release the live-stream slot). */
  onTeardown?: () => void;
}

/**
 * Wire a hijacked response to one turn's event stream. Subscribe-before-replay:
 * the hub snapshot is read after the live listener is attached, so no delta can
 * slip between them (single-threaded, same tick). A turn whose in-memory state
 * is gone (evicted, or `interrupted` after a restart) is rebuilt from the store.
 */
export function streamChatTurnEvents(raw: ChatStreamSocket, options: StreamChatTurnOptions): void {
  const { turnId, store, hub } = options;
  let closed = false;
  const write = (chunk: string): void => {
    if (closed || raw.writableEnded || raw.destroyed) return;
    raw.write(chunk);
  };
  const send = (event: ChatStreamEvent): void => {
    write(`event: ${event.type}\n`);
    write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const stop = (end: boolean): void => {
    if (closed) return;
    closed = true;
    clearInterval(keepalive);
    unsubscribe();
    if (end) raw.end();
    else raw.destroy();
    options.onTeardown?.();
  };
  const keepalive = setInterval(() => write(': ping\n\n'), 15_000);
  keepalive.unref();

  // Subscribe first so no event between snapshot-read and live-attach is lost.
  const unsubscribe = hub.subscribe(turnId, event => {
    send(event);
    if (event.type === 'done' || event.type === 'error' || event.type === 'cancelled') stop(true);
  });

  const turn = store.getTurn(turnId);
  if (!turn) {
    // Deleted after the route's existence check; nothing to stream.
    stop(true);
    return;
  }

  const snapshot = hub.snapshot(turnId);
  const accumulated = snapshot?.accumulatedText ?? snapshotContent(store, turn);
  const meta = terminalRuntime(store, turn);

  send({
    type: 'status',
    turnId,
    ...(turn.attemptCount > 0 ? { attempt: turn.attemptCount } : {}),
    status: turn.status,
    snapshot: accumulated,
    ...meta,
  });

  // M10c: permission rows live in `chat_events` (status pending/answered/...).
  // A reconnect must re-render cards that are still pending and never replay
  // ones another tab already answered, expired or cancelled.
  const storedPermissions = new Map<string, Extract<ChatStreamEvent, { type: 'permission' }>>();
  for (const row of store.listEvents(turnId)) {
    if (row.kind !== 'permission') continue;
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(row.payloadJson);
      if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const permissionId = typeof payload.permissionId === 'string' ? payload.permissionId : '';
    if (!permissionId) continue;
    storedPermissions.set(permissionId, {
      type: 'permission',
      turnId,
      attempt: turn.attemptCount || 1,
      permissionId,
      toolCallId: typeof payload.toolCallId === 'string' ? payload.toolCallId : '',
      options: Array.isArray(payload.options) ? (payload.options as ChatPermissionOption[]) : [],
      status: row.status ?? 'pending',
      ...(payload.detail && typeof payload.detail === 'object'
        ? { detail: payload.detail as ChatPermissionDetail }
        : {}),
    });
  }
  const sentPermissions = new Set<string>();
  for (const event of snapshot?.events ?? []) {
    if (closed) return;
    if (event.type === 'permission') {
      const stored = storedPermissions.get(event.permissionId);
      // Only pending cards matter on replay; a resolved row may still sit in the
      // in-memory hub snapshot from when it was first raised.
      if (stored && stored.status !== 'pending') continue;
      if (event.status && event.status !== 'pending') continue;
      sentPermissions.add(event.permissionId);
    }
    send(event);
  }
  for (const [permissionId, event] of storedPermissions) {
    if (closed) return;
    if ((event.type === 'permission' ? event.status : undefined) !== 'pending') continue;
    if (sentPermissions.has(permissionId)) continue;
    send(event);
  }

  const terminal = snapshot?.terminal ?? terminalEventFromTurn(store, turn);
  if (terminal) {
    send(terminal);
    stop(true);
    return;
  }

  raw.on('close', () => stop(false));
  raw.on('error', () => stop(false));
}
