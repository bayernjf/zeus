/**
 * Server-sent event stream for one intent's progress: wires a hijacked
 * response socket to a `ProgressHub` subscription with a keepalive, an attach
 * grace when the intent has no backlog yet, and idempotent teardown.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2); `server.ts`
 * re-exports `EventStreamSocket`, `StreamIntentProgressOptions` and
 * `streamIntentProgress` so existing importers are unchanged.
 */
import type { ProgressHub } from '../core/orchestrator/progress.js';

/**
 * Live SSE attachment counter shared by the intent-progress stream and the
 * chat-turn stream (`event-stream-routes.ts`). A finished intent or turn is
 * replayed inline and never occupies a slot, so a capped process still serves
 * stored replays.
 */
export const liveSseStreams = { count: 0 };

/** The subset of a hijacked response socket the live SSE stream touches. */
export interface EventStreamSocket {
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
  write(chunk: string): boolean;
  end(): void;
  destroy(): void;
  on(event: 'close' | 'error', listener: (error?: Error) => void): unknown;
}

/** Options for {@link streamIntentProgress}. */
export interface StreamIntentProgressOptions {
  /**
   * Attach grace in milliseconds: when the intent has no backlog at attach
   * time, the stream waits this long for the first live event. With no event
   * before expiry it sends `event: error` ({ reason: 'intent_unknown' }) and
   * closes, so an unknown intent can no longer hold the socket open forever.
   */
  attachGraceMs?: number;
  /**
   * Invoked exactly once when the stream tears down (terminal event, grace
   * expiry or peer reset). Lets the caller release the live-stream slot.
   */
  onTeardown?: () => void;
}

/**
 * Wire a hijacked response to one intent's progress stream.
 *
 * Once `reply.hijack()` runs the socket is outside Fastify's error handling, so
 * two hazards are handled here rather than by the framework: (1) a peer reset
 * emits 'error', and an 'error' with no listener rethrows as an uncaught
 * exception that takes the whole process down; (2) a write after the peer is
 * gone (`writableEnded`/`destroyed`) throws. Teardown is idempotent so a normal
 * finish and a later 'close' do not double-unsubscribe.
 */
export function streamIntentProgress(
  raw: EventStreamSocket,
  hub: ProgressHub,
  id: string,
  options: StreamIntentProgressOptions = {},
): void {
  let closed = false;
  const write = (chunk: string): void => {
    if (closed || raw.writableEnded || raw.destroyed) return;
    raw.write(chunk);
  };
  const send = (event: string, data: unknown): void => {
    write(`event: ${event}\n`);
    write(`data: ${JSON.stringify(data)}\n\n`);
  };
  // Created before the replay so `stop` can always clear it: a backlog that
  // already holds the terminal event ends the stream in this same tick.
  // unref(): a keepalive timer must never keep the process (or the test run)
  // alive on its own after every stream and handle are gone.
  const keepalive = setInterval(() => write(': ping\n\n'), 15_000);
  keepalive.unref();
  // Attach-grace timer, armed only when the backlog is empty. Cleared by the
  // first live event or any teardown; unref'd for the same reason as keepalive.
  let grace: NodeJS.Timeout | undefined;
  const clearGrace = (): void => {
    if (grace !== undefined) {
      clearTimeout(grace);
      grace = undefined;
    }
  };
  const stop = (end: boolean): void => {
    if (closed) return;
    closed = true;
    clearInterval(keepalive);
    clearGrace();
    unsubscribe();
    if (end) raw.end();
    else raw.destroy();
    options.onTeardown?.();
  };
  // Capture and subscribe in the same tick so no event can slip between them, then
  // replay what this intent already published. Without the backlog a client that
  // attaches mid-run starts from a false "nothing yet": branches that settled
  // before it arrived would be invisible until the terminal event (S15 V3).
  const backlog = hub.eventsOf(id);
  const unsubscribe = hub.subscribe(id, event => {
    clearGrace();
    send(event.type, event);
    if (event.type === 'intent-finished') stop(true);
  });
  for (const event of backlog) {
    if (closed) return;
    send(event.type, event);
    if (event.type === 'intent-finished') {
      stop(true);
      return;
    }
  }
  // A non-empty backlog already proves the intent exists (its fan-out published
  // before this socket attached), so only an empty backlog needs the grace:
  // until the first live event arrives it is indistinguishable from an unknown
  // id, which previously parked the socket open indefinitely.
  if (backlog.length === 0 && options.attachGraceMs !== undefined) {
    grace = setTimeout(() => {
      if (closed) return;
      send('error', { reason: 'intent_unknown' });
      stop(true);
    }, options.attachGraceMs);
    grace.unref();
  }
  raw.on('close', () => stop(false));
  raw.on('error', () => stop(false));
}
