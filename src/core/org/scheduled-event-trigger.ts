/**
 * Wakes event-triggered scheduled prompts.
 *
 * The wall-clock runner owns `schedule` prompts; this owns `event` prompts.
 * The split is deliberate: a clock prompt is due at a time, an event prompt is
 * due when something happens, and the two have different failure semantics
 * (a missed minute is not back-filled, a missed event is not replayed).
 *
 * The dispatcher does three things and nothing else: find the prompts that
 * answer this event, make sure the same occurrence does not fire twice, and
 * run them. It never decides *when* an event happened — that is the source's
 * job — and it never touches the source's path.
 *
 * Design: docs/design-scheduled-triggers.md
 */
import { classifyRunFailure, type RunFailureKind } from './run-failure.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import { eventKey, type ScheduledEvent } from './scheduled-triggers.js';
import type { ScheduledFireGuard } from './scheduled-fire-guard.js';
import type { ScheduledPromptFire } from './scheduled-prompt-runner.js';
import type { ScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';

export interface ScheduledEventTriggerDeps {
  store: ScheduledPromptStore;
  fire: ScheduledPromptFire;
  /**
   * One fire per prompt at a time. An event that arrives while the prompt is
   * still running is dropped, not queued: the runtime CLI would only make the
   * operator wait longer.
   */
  guard?: ScheduledFireGuard | undefined;
  /** Failure sink; the source path must not learn about a failed fire. */
  onError?: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  /**
   * How many recently fired event keys to remember in this process. A
   * redelivered event must not fire a prompt twice; the persisted
   * `last_fired_key` only remembers the newest one, so the dispatcher keeps a
   * small in-process window as well.
   */
  recentKeyLimit?: number | undefined;
}

export interface ScheduledEventTriggerResult {
  fired: { id: string; name: string; event: string; chars: number }[];
  failed: { id: string; name: string; event: string; error: string; failureKind: RunFailureKind }[];
  /** Prompts left alone because a fire for them was already running. */
  skipped: { id: string; name: string; event: string }[];
}

/** Default size of the in-process dedupe window. */
export const DEFAULT_EVENT_KEY_WINDOW = 500;

export class ScheduledEventTrigger {
  private readonly store: ScheduledPromptStore;
  private readonly fire: ScheduledPromptFire;
  private readonly guard: ScheduledFireGuard | undefined;
  private readonly onError: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  private readonly recentKeyLimit: number;
  /**
   * Insertion-ordered window of (prompt, event key) pairs already handled by
   * this process. It is keyed by prompt too: one event can wake several
   * prompts, and each of them has to run.
   */
  private readonly recentKeys = new Set<string>();

  constructor(deps: ScheduledEventTriggerDeps) {
    this.store = deps.store;
    this.fire = deps.fire;
    this.guard = deps.guard;
    this.onError = deps.onError;
    this.recentKeyLimit =
      deps.recentKeyLimit !== undefined && Number.isFinite(deps.recentKeyLimit) && deps.recentKeyLimit > 0
        ? Math.floor(deps.recentKeyLimit)
        : DEFAULT_EVENT_KEY_WINDOW;
  }

  /**
   * Prompts that answer this event.
   *
   * An event carrying an organization only reaches that organization's
   * prompts; an event without one (a future global event) reaches all of
   * them. Disabled prompts never answer.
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
   * Run every prompt that answers this event.
   *
   * Never throws: a failing prompt is recorded as a failed run and reported
   * through `onError`, because the source that delivered the event must not
   * turn into an error just because one prompt's runtime was throttled.
   */
  async handle(event: ScheduledEvent): Promise<ScheduledEventTriggerResult> {
    const result: ScheduledEventTriggerResult = { fired: [], failed: [], skipped: [] };
    const key = eventKey(event);
    for (const prompt of this.matching(event)) {
      // Same occurrence, already handled: either this process saw it, or the
      // prompt row remembers it from before a restart.
      const handled = `${prompt.id}::${key}`;
      if (this.recentKeys.has(handled) || prompt.lastFiredKey === key) continue;
      // One fire per prompt: a prompt that is still running does not take a
      // second one. The occurrence is dropped rather than queued — the CLI
      // would only make the operator wait longer.
      if (this.guard && !this.guard.claim(prompt)) {
        result.skipped.push({ id: prompt.id, name: prompt.name, event: event.name });
        continue;
      }
      this.recentKeys.add(handled);
      this.trimRecentKeys();
      // Same as the clock path: the row lands as `running` before the runtime
      // starts, so the operator can see the event did something.
      const run = this.store.recordRun({
        promptId: prompt.id,
        firedAt: event.at,
        windowKey: key,
        status: 'running',
        trigger: 'event',
      });
      this.store.markRunning(prompt.id, { at: event.at });
      try {
        const fired = await this.fire(prompt, event);
        this.store.finishRun(run.id, {
          status: 'done',
          output: fired.output,
          ...(fired.runtime ? { runtime: fired.runtime } : {}),
          ...(fired.durationMs !== undefined ? { durationMs: fired.durationMs } : {}),
        });
        this.store.markFired(prompt.id, { key, at: event.at });
        result.fired.push({
          id: prompt.id,
          name: prompt.name,
          event: event.name,
          chars: fired.output.length,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const failureKind = classifyRunFailure(error);
        this.store.finishRun(run.id, { status: 'failed', error: message, failureKind });
        // The occurrence is still consumed: a failed event run is not replayed,
        // the operator re-runs it by hand like any other failed run.
        this.store.markFired(prompt.id, { key, at: event.at, error: message });
        result.failed.push({ id: prompt.id, name: prompt.name, event: event.name, error: message, failureKind });
        this.onError?.(prompt, error);
      } finally {
        this.store.clearRunning(prompt.id);
        this.guard?.release(prompt.id);
      }
    }
    return result;
  }

  /** Forget the oldest keys once the window is full. */
  private trimRecentKeys(): void {
    while (this.recentKeys.size > this.recentKeyLimit) {
      const oldest = this.recentKeys.values().next();
      if (oldest.done) return;
      this.recentKeys.delete(oldest.value);
    }
  }
}
