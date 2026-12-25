/**
 * Handles inbound webhook occurrences for webhook-triggered scheduled prompts.
 *
 * Unlike the event dispatcher (one event wakes every matching prompt), a
 * webhook is addressed to one fixed prompt id. The caller supplies an
 * Idempotency-Key; a repeated key returns the run it already produced instead
 * of firing again. The partial unique index on (prompt_id, window_key) is the
 * concurrency backstop behind the application-level lookup.
 *
 * Failure semantics match the event path: a run that was accepted (202) and
 * later fails still consumes its key and is not replayed. Requests refused
 * before acceptance (401/400/404/409) do not write a run and do not consume
 * the key.
 *
 * Design: docs/design-scheduled-triggers.md §8
 */
import { classifyRunFailure } from './run-failure.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import {
  webhookWindowKey,
  type ScheduledWebhookContext,
  type ScheduledWebhookPayload,
} from './scheduled-triggers.js';
import type { ScheduledFireGuard } from './scheduled-fire-guard.js';
import type { ScheduledPromptFire } from './scheduled-prompt-runner.js';
import type { ScheduledRunSettledHook } from './scheduled-run-notify.js';
import type {
  ScheduledPromptRun,
  ScheduledPromptStore,
} from '../persistence/sqlite-scheduled-prompt-store.js';

export interface ScheduledWebhookTriggerDeps {
  store: ScheduledPromptStore;
  fire: ScheduledPromptFire;
  /** One fire per prompt at a time; a busy prompt yields 409 without consuming the key. */
  guard?: ScheduledFireGuard | undefined;
  /** Failure sink; the caller already received 202 and must not learn of it here. */
  onError?: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  /** Called once a run settles (done or failed); fail-soft, never awaited (6.10). */
  onRunSettled?: ScheduledRunSettledHook | undefined;
  clock?: (() => Date) | undefined;
}

export type ScheduledWebhookReceiveOutcome =
  | { kind: 'accepted'; run: ScheduledPromptRun }
  | { kind: 'duplicate'; run: ScheduledPromptRun }
  | { kind: 'busy' };

export class ScheduledWebhookTrigger {
  private readonly store: ScheduledPromptStore;
  private readonly fire: ScheduledPromptFire;
  private readonly guard: ScheduledFireGuard | undefined;
  private readonly onError: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  private readonly onRunSettled: ScheduledRunSettledHook | undefined;
  private readonly clock: () => Date;

  constructor(deps: ScheduledWebhookTriggerDeps) {
    this.store = deps.store;
    this.fire = deps.fire;
    this.guard = deps.guard;
    this.onError = deps.onError;
    this.onRunSettled = deps.onRunSettled;
    this.clock = deps.clock ?? (() => new Date());
  }

  /**
   * Accept (or dedupe) one webhook occurrence.
   *
   * Returns as soon as the `running` row is written; the runtime call settles
   * in the background exactly like the event path.
   */
  async handle(
    prompt: ScheduledPrompt,
    key: string,
    payload: ScheduledWebhookPayload,
    now: Date = this.clock(),
  ): Promise<ScheduledWebhookReceiveOutcome> {
    const windowKey = webhookWindowKey(key);
    const existing = this.store.findRunByWindowKey(prompt.id, windowKey);
    if (existing) return { kind: 'duplicate', run: existing };

    if (this.guard && !this.guard.claim(prompt)) return { kind: 'busy' };

    // Re-check after taking the guard: two requests can both pass the first
    // lookup, and only one of them may proceed.
    const raced = this.store.findRunByWindowKey(prompt.id, windowKey);
    if (raced) {
      this.guard?.release(prompt.id);
      return { kind: 'duplicate', run: raced };
    }

    const at = now.toISOString();
    let run: ScheduledPromptRun;
    try {
      run = this.store.recordRun({
        promptId: prompt.id,
        firedAt: at,
        windowKey,
        status: 'running',
        trigger: 'webhook',
      });
    } catch (error) {
      this.guard?.release(prompt.id);
      const duplicate = this.store.findRunByWindowKey(prompt.id, windowKey);
      if (duplicate) return { kind: 'duplicate', run: duplicate };
      throw error;
    }

    this.store.markRunning(prompt.id, { at });
    const context: ScheduledWebhookContext = {
      trigger: 'webhook',
      key,
      at,
      ...(payload.summary !== undefined ? { summary: payload.summary } : {}),
      ...(payload.details !== undefined ? { details: payload.details } : {}),
    };
    void this.settle(prompt, run, context);
    return { kind: 'accepted', run };
  }

  private async settle(
    prompt: ScheduledPrompt,
    run: ScheduledPromptRun,
    context: ScheduledWebhookContext,
  ): Promise<void> {
    const key = webhookWindowKey(context.key);
    try {
      const fired = await this.fire(prompt, context);
      this.store.finishRun(run.id, {
        status: 'done',
        output: fired.output,
        ...(fired.runtime ? { runtime: fired.runtime } : {}),
        ...(fired.durationMs !== undefined ? { durationMs: fired.durationMs } : {}),
      });
      this.store.markFired(prompt.id, { key, at: context.at });
      this.notifySettled(prompt, run.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failureKind = classifyRunFailure(error);
      this.store.finishRun(run.id, { status: 'failed', error: message, failureKind });
      // The occurrence is still consumed: a failed webhook run is not replayed,
      // and a retry with the same key gets the failed run rather than a second fire.
      this.store.markFired(prompt.id, { key, at: context.at, error: message });
      this.notifySettled(prompt, run.id);
      this.onError?.(prompt, error);
    } finally {
      this.store.clearRunning(prompt.id);
      this.guard?.release(prompt.id);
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
}
