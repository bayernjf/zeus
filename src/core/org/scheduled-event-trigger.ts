/**
 * Wakes event-triggered scheduled prompts through a durable delivery queue.
 *
 * The wall-clock runner owns `schedule` prompts; this owns `event` prompts.
 * Arriving events are persisted into `scheduled_event_deliveries` FIRST
 * (UNIQUE(prompt_id, event_key) for cross-restart idempotency), then drained
 * serially per prompt:
 *
 * - a busy prompt no longer drops the occurrence: the row stays `queued` with
 *   a short backoff (`busyRetryMs`), and the prompt's drain chain resumes it
 *   once the current fire releases `ScheduledFireGuard`;
 * - a per-prompt minimum spacing (`minIntervalMs`) throttles bursts into
 *   staggered `not_before` timestamps instead of parallel or back-to-back
 *   bursts;
 * - process restart recovery aligns a delivery with an existing run for the
 *   same `windowKey` (`findRunByWindowKey`) before deciding to call `fire`:
 *   `done` -> align done without re-running, `failed` (including an interrupted
 *   run reconciled at boot) -> align failed without blind replay, and only a
 *   delivery with NO run row (crash before `recordRun`) runs the runtime.
 *
 * Failures and interrupted runs themselves are still consumed (marked failed
 * with `failureKind` and `markFired`) and are never auto-replayed — re-running
 * an agent that may already have produced external side effects is an operator
 * decision, not a queue retry policy.
 *
 * Design: docs/design-scheduled-triggers.md (§九)
 */
import { classifyRunFailure, type RunFailureKind } from './run-failure.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import { eventKey, type ScheduledEvent } from './scheduled-triggers.js';
import type { ScheduledFireGuard } from './scheduled-fire-guard.js';
import type { ScheduledPromptFire } from './scheduled-prompt-runner.js';
import type { ScheduledRunSettledHook } from './scheduled-run-notify.js';
import type { ScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';

export interface ScheduledEventTriggerDeps {
  store: ScheduledPromptStore;
  fire: ScheduledPromptFire;
  /**
   * One runtime per prompt at a time. Event deliveries that hit a busy prompt
   * stay `queued` (unlike schedule/manual paths, which keep skip / 409).
   */
  guard?: ScheduledFireGuard | undefined;
  /** Failure sink; the source path must not learn about a failed fire. */
  onError?: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  /** Called once a run settles (done or failed); fail-soft, never awaited (6.10). */
  onRunSettled?: ScheduledRunSettledHook | undefined;
  /** Clock injection for deterministic throttle / backoff tests. */
  clock?: (() => Date) | undefined;
  /** Minimum spacing between two event runs of the same prompt (default 10s; 0 disables). */
  minIntervalMs?: number | undefined;
  /** Maximum unfinished (`queued` + `running`) deliveries per prompt (default 50). */
  maxQueuedPerPrompt?: number | undefined;
  /** Delay before retrying a delivery deferred because the prompt was busy (default 2s). */
  busyRetryMs?: number | undefined;
  /** Period of the background drain timer started by `start()` (default 2s). */
  pollIntervalMs?: number | undefined;
  setIntervalFn?: ((fn: () => void, ms: number) => ReturnType<typeof setInterval>) | undefined;
  clearIntervalFn?: ((handle: ReturnType<typeof setInterval>) => void) | undefined;
}

export interface ScheduledEventTriggerResult {
  fired: { id: string; name: string; event: string; chars: number }[];
  failed: { id: string; name: string; event: string; error: string; failureKind: RunFailureKind }[];
  /** Matched prompts whose delivery was deduplicated by an existing event key. */
  skipped: { id: string; name: string; event: string }[];
  /** Deliveries created by THIS handle call that are still waiting in the queue. */
  queued: { id: string; name: string; event: string; eventKey: string }[];
  /** Deliveries explicitly dropped (queue depth cap or disabled prompt). */
  dropped: { id: string; name: string; event: string; eventKey: string; reason: string }[];
}

export const DEFAULT_EVENT_THROTTLE_MS = 10_000;
export const DEFAULT_EVENT_MAX_QUEUED = 50;
export const DEFAULT_EVENT_BUSY_RETRY_MS = 2_000;
export const DEFAULT_EVENT_POLL_MS = 2_000;

function nonNegativeInt(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export class ScheduledEventTrigger {
  private readonly store: ScheduledPromptStore;
  private readonly fire: ScheduledPromptFire;
  private readonly guard: ScheduledFireGuard | undefined;
  private readonly onError: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  private readonly onRunSettled: ScheduledRunSettledHook | undefined;
  private readonly clock: () => Date;
  private readonly minIntervalMs: number;
  private readonly maxQueuedPerPrompt: number;
  private readonly busyRetryMs: number;
  private readonly pollIntervalMs: number;
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void;

  /** Per-prompt serial Promise tail so one prompt's drain loops never overlap. */
  private readonly chains = new Map<string, Promise<void>>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private started = false;

  constructor(deps: ScheduledEventTriggerDeps) {
    this.store = deps.store;
    this.fire = deps.fire;
    this.guard = deps.guard;
    this.onError = deps.onError;
    this.onRunSettled = deps.onRunSettled;
    this.clock = deps.clock ?? (() => new Date());
    this.minIntervalMs = nonNegativeInt(deps.minIntervalMs, DEFAULT_EVENT_THROTTLE_MS);
    this.maxQueuedPerPrompt = Math.max(1, nonNegativeInt(deps.maxQueuedPerPrompt, DEFAULT_EVENT_MAX_QUEUED));
    this.busyRetryMs = nonNegativeInt(deps.busyRetryMs, DEFAULT_EVENT_BUSY_RETRY_MS);
    this.pollIntervalMs = nonNegativeInt(deps.pollIntervalMs, DEFAULT_EVENT_POLL_MS);
    this.setIntervalFn = deps.setIntervalFn ?? setInterval;
    this.clearIntervalFn = deps.clearIntervalFn ?? clearInterval;
  }

  /**
   * Start the background drain timer and kick an immediate catch-up pass.
   * Idempotent; timer is unref'd when supported so it never keeps Node alive.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.timer = this.setIntervalFn(() => {
      void this.drain().catch(() => undefined);
    }, this.pollIntervalMs);
    const maybeUnref = this.timer as unknown as { unref?: () => void };
    if (typeof maybeUnref.unref === 'function') maybeUnref.unref();
    void this.drain().catch(() => undefined);
  }

  /** Stop the background timer; an already-running fire still settles cleanly. */
  stop(): void {
    if (!this.started) return;
    if (this.timer !== undefined) this.clearIntervalFn(this.timer);
    this.timer = undefined;
    this.started = false;
  }

  /**
   * Prompts that answer this event: enabled, event-kind, matching eventName,
   * and same organization when the event carries an organization.
   */
  private matching(event: ScheduledEvent): ScheduledPrompt[] {
    return this.store.list().filter((prompt) => {
      if (!prompt.enabled) return false;
      if (prompt.triggerKind !== 'event') return false;
      if (prompt.eventName !== event.name) return false;
      if (event.organizationId !== undefined && prompt.organizationId !== event.organizationId) {
        return false;
      }
      return true;
    });
  }

  /**
   * Persist matching deliveries, then inline-drain the prompts just enqueued.
   * Never rejects for a prompt runtime failure (recorded as a failed run).
   */
  async handle(event: ScheduledEvent): Promise<ScheduledEventTriggerResult> {
    const result: ScheduledEventTriggerResult = {
      fired: [],
      failed: [],
      skipped: [],
      queued: [],
      dropped: [],
    };
    const key = eventKey(event);
    const nowIso = new Date(this.clock().getTime()).toISOString();
    const enqueued: { prompt: ScheduledPrompt; deliveryId: string }[] = [];
    const promptsToDrain = new Set<string>();

    for (const prompt of this.matching(event)) {
      try {
        if (prompt.lastFiredKey === key && !this.store.getEventDelivery(prompt.id, key)) {
          result.skipped.push({ id: prompt.id, name: prompt.name, event: event.name });
          continue;
        }
        const pending = this.store.countPendingEventDeliveries(prompt.id);
        if (pending >= this.maxQueuedPerPrompt) {
          const reason = `event queue depth limit reached (${this.maxQueuedPerPrompt})`;
          const { created } = this.store.enqueueEventDelivery({
            promptId: prompt.id,
            event,
            notBefore: nowIso,
            status: 'dropped',
            lastError: reason,
            nowIso,
          });
          if (created) {
            result.dropped.push({ id: prompt.id, name: prompt.name, event: event.name, eventKey: key, reason });
          } else {
            result.skipped.push({ id: prompt.id, name: prompt.name, event: event.name });
          }
          continue;
        }
        const { delivery, created } = this.store.enqueueEventDelivery({
          promptId: prompt.id,
          event,
          notBefore: this.initialNotBefore(prompt, nowIso),
          nowIso,
        });
        if (!created) {
          result.skipped.push({ id: prompt.id, name: prompt.name, event: event.name });
          continue;
        }
        enqueued.push({ prompt, deliveryId: delivery.id });
        if (delivery.status === 'queued') promptsToDrain.add(prompt.id);
      } catch (error) {
        this.onError?.(prompt, error);
      }
    }

    for (const promptId of promptsToDrain) {
      try {
        await this.schedulePromptDrain(promptId);
      } catch (error) {
        const prompt = this.store.get(promptId);
        if (prompt) this.onError?.(prompt, error);
      }
    }

    for (const entry of enqueued) {
      const current = this.store.listEventDeliveries(entry.prompt.id)
        .find(row => row.id === entry.deliveryId);
      if (!current) continue;
      if (current.status === 'done') {
        const run = this.store.findRunByWindowKey(entry.prompt.id, key);
        result.fired.push({
          id: entry.prompt.id,
          name: entry.prompt.name,
          event: event.name,
          chars: run?.output?.length ?? 0,
        });
      } else if (current.status === 'failed') {
        const run = this.store.findRunByWindowKey(entry.prompt.id, key);
        const message = current.lastError ?? run?.error ?? 'event delivery failed';
        result.failed.push({
          id: entry.prompt.id,
          name: entry.prompt.name,
          event: event.name,
          error: message,
          failureKind: run?.failureKind ?? classifyRunFailure(new Error(message)),
        });
      } else if (current.status === 'dropped') {
        result.dropped.push({
          id: entry.prompt.id,
          name: entry.prompt.name,
          event: event.name,
          eventKey: key,
          reason: current.lastError ?? 'delivery dropped',
        });
      } else if (current.status === 'cancelled') {
        // The operator cancelled this delivery while handle() was awaiting the
        // drain (6.5). It is no longer queued, so none of the result buckets
        // apply: not fired, not failed, not waiting.
        continue;
      } else {
        result.queued.push({
          id: entry.prompt.id,
          name: entry.prompt.name,
          event: event.name,
          eventKey: current.eventKey,
        });
      }
    }
    return result;
  }

  /** Background catch-up drain across all prompts with due deliveries. */
  async drain(): Promise<void> {
    const nowIso = new Date(this.clock().getTime()).toISOString();
    const due = this.store.listDueEventDeliveries(nowIso, 500);
    const promptIds = [...new Set(due.map(row => row.promptId))];
    for (const promptId of promptIds) {
      try {
        await this.schedulePromptDrain(promptId);
      } catch (error) {
        const prompt = this.store.get(promptId);
        if (prompt) this.onError?.(prompt, error);
      }
    }
  }

  private schedulePromptDrain(promptId: string): Promise<void> {
    const prev = this.chains.get(promptId);
    // Idle prompt starts synchronously (no extra microtask hop) so the
    // 'running' run row and running_since land before handle() yields.
    const next = prev === undefined
      ? this.drainPrompt(promptId)
      : prev.catch(() => undefined).then(() => this.drainPrompt(promptId));
    this.chains.set(promptId, next);
    void next.catch(() => undefined).finally(() => {
      if (this.chains.get(promptId) === next) this.chains.delete(promptId);
    });
    return next;
  }

  private initialNotBefore(prompt: ScheduledPrompt, nowIso: string): string {
    const nowMs = Date.parse(nowIso);
    if (this.minIntervalMs <= 0) return nowIso;
    let baseMs = nowMs;
    if (prompt.lastFiredAt) {
      const lastMs = Date.parse(prompt.lastFiredAt);
      if (Number.isFinite(lastMs)) baseMs = Math.max(baseMs, lastMs + this.minIntervalMs);
    }
    const pendingTimes = this.store.listEventDeliveries(prompt.id)
      .filter(row => row.status === 'queued' || row.status === 'running')
      .map(row => Date.parse(row.notBefore))
      .filter(Number.isFinite);
    if (pendingTimes.length > 0) {
      baseMs = Math.max(baseMs, Math.max(...pendingTimes) + this.minIntervalMs);
    }
    return new Date(baseMs).toISOString();
  }

  /**
   * Serial FIFO loop for one prompt. Strict head-of-line order: the oldest
   * queued delivery (by not_before, then insertion order) gates the rest; a
   * busy or throttled head defers and stops this turn without letting later
   * occurrences overtake it.
   */
  private async drainPrompt(promptId: string): Promise<void> {
    for (;;) {
      const nowMs = this.clock().getTime();
      const nowIso = new Date(nowMs).toISOString();
      // Insertion order (rowid ASC) is strict FIFO: a busy backoff pushes the
      // head's not_before forward but must never let a later item overtake it.
      const queued = this.store.listEventDeliveries(promptId)
        .filter(row => row.status === 'queued');
      const head = queued[0];
      if (!head || head.notBefore > nowIso) return;

      const prompt = this.store.get(promptId);
      if (!prompt || !prompt.enabled) {
        this.store.updateEventDelivery(head.id, {
          status: 'dropped',
          lastError: prompt ? 'prompt is disabled' : 'prompt no longer exists',
        }, nowIso);
        continue;
      }

      const existingRun = this.store.findRunByWindowKey(promptId, head.eventKey);
      if (existingRun?.status === 'done') {
        this.store.updateEventDelivery(head.id, { status: 'done', lastError: null }, nowIso);
        continue;
      }
      if (existingRun?.status === 'failed') {
        this.store.updateEventDelivery(head.id, {
          status: 'failed',
          lastError: existingRun.error ?? 'run failed before completion; not auto-replayed',
        }, nowIso);
        continue;
      }
      if (existingRun?.status === 'running') {
        this.store.updateEventDelivery(head.id, {
          notBefore: new Date(nowMs + this.busyRetryMs).toISOString(),
        }, nowIso);
        return;
      }
      if (prompt.lastFiredKey === head.eventKey) {
        this.store.updateEventDelivery(head.id, { status: 'done' }, nowIso);
        continue;
      }

      if (this.minIntervalMs > 0 && prompt.lastFiredAt) {
        const lastMs = Date.parse(prompt.lastFiredAt);
        if (Number.isFinite(lastMs) && lastMs + this.minIntervalMs > nowMs) {
          this.store.updateEventDelivery(head.id, {
            notBefore: new Date(lastMs + this.minIntervalMs).toISOString(),
          }, nowIso);
          return;
        }
      }

      if (this.guard && !this.guard.claim(prompt)) {
        this.store.updateEventDelivery(head.id, {
          notBefore: new Date(nowMs + this.busyRetryMs).toISOString(),
        }, nowIso);
        return;
      }

      let markedRunning = false;
      try {
        // Write the run row FIRST, then mark delivery running: a crash between
        // them leaves delivery queued + run running, which boot reconcile turns
        // into interrupted/failed and aligns without a blind replay.
        const run = this.store.recordRun({
          promptId: prompt.id,
          firedAt: head.event.at,
          windowKey: head.eventKey,
          status: 'running',
          trigger: 'event',
        });
        this.store.updateEventDelivery(head.id, {
          status: 'running',
          incrementAttempts: true,
          lastError: null,
        }, nowIso);
        this.store.markRunning(prompt.id, { at: head.event.at });
        markedRunning = true;
        try {
          const fired = await this.fire(prompt, head.event);
          this.store.finishRun(run.id, {
            status: 'done',
            output: fired.output,
            ...(fired.runtime ? { runtime: fired.runtime } : {}),
            ...(fired.durationMs !== undefined ? { durationMs: fired.durationMs } : {}),
          });
          this.store.markFired(prompt.id, { key: head.eventKey, at: head.event.at });
          this.store.updateEventDelivery(head.id, { status: 'done', lastError: null }, nowIso);
          this.notifySettled(prompt, run.id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const failureKind = classifyRunFailure(error);
          this.store.finishRun(run.id, { status: 'failed', error: message, failureKind });
          this.store.markFired(prompt.id, { key: head.eventKey, at: head.event.at, error: message });
          this.store.updateEventDelivery(head.id, { status: 'failed', lastError: message }, nowIso);
          this.notifySettled(prompt, run.id);
          this.onError?.(prompt, error);
        }
      } catch (error) {
        // Storage error outside runtime fire: revert delivery to queued with
        // backoff rather than leaving a phantom running row in this process.
        this.store.updateEventDelivery(head.id, {
          status: 'queued',
          notBefore: new Date(this.clock().getTime() + this.busyRetryMs).toISOString(),
          lastError: error instanceof Error ? error.message : String(error),
        }, this.nowIsoSafe());
        return;
      } finally {
        if (markedRunning) this.store.clearRunning(prompt.id);
        this.guard?.release(prompt.id);
      }
    }
  }

  /** 6.10: hand the settled row to the notification hook; never throws. */
  private notifySettled(prompt: ScheduledPrompt, runId: string): void {
    if (!this.onRunSettled) return;
    try {
      const run = this.store.getRun(prompt.id, runId);
      if (run) this.onRunSettled(prompt, run);
    } catch {
      // fail-soft by contract
    }
  }

  private nowIsoSafe(): string {
    try {
      return new Date(this.clock().getTime()).toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
}
