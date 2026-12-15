/**
 * Drives scheduled prompts: every tick it looks for prompts whose local window
 * is now and fires them once.
 *
 * The runner owns no policy beyond "one fire per local window". The fire action
 * (spawn a runtime, read its answer) is injected, so this class stays testable
 * and the HTTP layer owns the runtime wiring.
 */
import {
  fireKey,
  isDue,
  type ScheduledPrompt,
} from './scheduled-prompts.js';
import { classifyRunFailure, type RunFailureKind } from './run-failure.js';
import type { ScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';

/** What one fire produced: the runtime's answer, not a card. */
export interface ScheduledPromptFireResult {
  output: string;
  runtime?: string | undefined;
  durationMs?: number | undefined;
}

export type ScheduledPromptFire = (prompt: ScheduledPrompt) => Promise<ScheduledPromptFireResult>;

export interface ScheduledPromptTickResult {
  fired: { id: string; name: string; runtime?: string | undefined; chars: number }[];
  failed: { id: string; name: string; error: string; failureKind: RunFailureKind }[];
}

export interface ScheduledPromptRunnerDeps {
  store: ScheduledPromptStore;
  fire: ScheduledPromptFire;
  onError?: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  clock?: (() => Date) | undefined;
  intervalMs?: number | undefined;
  setIntervalFn?: ((fn: () => void, ms: number) => ReturnType<typeof setInterval>) | undefined;
  clearIntervalFn?: ((handle: ReturnType<typeof setInterval>) => void) | undefined;
}

/** Default scan cadence. One minute matches the trigger resolution. */
export const DEFAULT_PROMPT_TICK_MS = 30_000;

export class ScheduledPromptRunner {
  private readonly store: ScheduledPromptStore;
  private readonly fire: ScheduledPromptFire;
  private readonly onError: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  private readonly clock: () => Date;
  private readonly intervalMs: number;
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private started = false;

  constructor(deps: ScheduledPromptRunnerDeps) {
    this.store = deps.store;
    this.fire = deps.fire;
    this.onError = deps.onError;
    this.clock = deps.clock ?? (() => new Date());
    this.intervalMs = deps.intervalMs ?? DEFAULT_PROMPT_TICK_MS;
    this.setIntervalFn = deps.setIntervalFn ?? setInterval;
    this.clearIntervalFn = deps.clearIntervalFn ?? clearInterval;
  }

  get isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    // Fire on boot as well: a restart at 20:00:30 must not lose the 20:00 window.
    this.timer = this.setIntervalFn(() => {
      void this.tick();
    }, this.intervalMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer !== undefined) {
      this.clearIntervalFn(this.timer);
      this.timer = undefined;
    }
    this.started = false;
  }

  /** Evaluate every enabled prompt once. Safe to call concurrently. */
  async tick(now: Date = this.clock()): Promise<ScheduledPromptTickResult> {
    const result: ScheduledPromptTickResult = { fired: [], failed: [] };
    if (this.running) return result;
    this.running = true;
    try {
      const due = this.store.list().filter(prompt => isDue(prompt, now));
      for (const prompt of due) {
        const key = fireKey(prompt, now);
        try {
          const fired = await this.fire(prompt);
          const at = now.toISOString();
          this.store.markFired(prompt.id, { key, at });
          this.store.recordRun({
            promptId: prompt.id,
            firedAt: at,
            windowKey: key,
            output: fired.output,
            ...(fired.runtime ? { runtime: fired.runtime } : {}),
            ...(fired.durationMs !== undefined ? { durationMs: fired.durationMs } : {}),
            trigger: 'schedule',
          });
          result.fired.push({
            id: prompt.id,
            name: prompt.name,
            ...(fired.runtime ? { runtime: fired.runtime } : {}),
            chars: fired.output.length,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const failureKind = classifyRunFailure(error);
          // Record the failure so a broken task does not retry every tick and
          // flood the board; the operator sees it on the row and next window.
          const at = now.toISOString();
          this.store.markFired(prompt.id, { key, at, error: message });
          this.store.recordRun({
            promptId: prompt.id,
            firedAt: at,
            windowKey: key,
            error: message,
            failureKind,
            trigger: 'schedule',
          });
          result.failed.push({ id: prompt.id, name: prompt.name, error: message, failureKind });
          this.onError?.(prompt, error);
        }
      }
    } finally {
      this.running = false;
    }
    return result;
  }
}