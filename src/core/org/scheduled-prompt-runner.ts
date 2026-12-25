/**
 * Drives scheduled prompts: every tick it looks for prompts whose local window
 * is now and fires them once.
 *
 * The runner owns no policy beyond "one fire per local window". The fire action
 * (spawn a runtime, read its answer) is injected, so this class stays testable
 * and the HTTP layer owns the runtime wiring.
 *
 * Sibling scheduler (6.14 boundary, docs/design-scheduled-triggers.md §9.16):
 * `CronOrgScheduler` scans `org_goals` and creates org tasks that go through
 * dispatch and the review gate. This runner drives `/scheduled` prompts that
 * answer directly with no board card and no gate; the two share no store.
 */
import {
  fireKey,
  isDue,
  localParts,
  type ScheduledPrompt,
} from './scheduled-prompts.js';
import { classifyRunFailure, type RunFailureKind } from './run-failure.js';
import { cnCalendarCovers } from './cn-work-calendar.js';
import type { ScheduledRunSettledHook } from './scheduled-run-notify.js';
import type { ScheduledTriggerContext } from './scheduled-triggers.js';
import type { ScheduledFireGuard } from './scheduled-fire-guard.js';
import type { ScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';

/** What one fire produced: the runtime's answer, not a card. */
export interface ScheduledPromptFireResult {
  output: string;
  runtime?: string | undefined;
  durationMs?: number | undefined;
}

/**
 * The fire action. `context` is the event or webhook occurrence that woke the
 * prompt (trigger model v2); schedule and manual fires leave it undefined.
 */
export type ScheduledPromptFire = (
  prompt: ScheduledPrompt,
  context?: ScheduledTriggerContext,
) => Promise<ScheduledPromptFireResult>;

export interface ScheduledPromptTickResult {
  fired: { id: string; name: string; runtime?: string | undefined; chars: number }[];
  failed: { id: string; name: string; error: string; failureKind: RunFailureKind }[];
  /** Prompts left alone because a fire for them was already running. */
  skipped: { id: string; name: string }[];
}

export interface ScheduledPromptRunnerDeps {
  store: ScheduledPromptStore;
  fire: ScheduledPromptFire;
  /** Called once a run settles (done or failed); fail-soft, never awaited (6.10). */
  onRunSettled?: ScheduledRunSettledHook | undefined;
  /**
   * One fire per prompt at a time. When a prompt is already running (here or
   * in another process), this tick leaves it alone: the same window is still
   * open, so the next tick picks it up.
   */
  guard?: ScheduledFireGuard | undefined;
  onError?: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  /**
   * Warn sink for a `skipHolidays` prompt whose local year has no statutory
   * calendar entries (the notice has not been extended into `cn-work-calendar.ts`
   * yet). Fired once per uncovered year per process, not once per tick.
   */
  onCalendarCoverageGap?: ((message: string) => void) | undefined;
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
  private readonly guard: ScheduledFireGuard | undefined;
  private readonly onError: ((prompt: ScheduledPrompt, error: unknown) => void) | undefined;
  private readonly onCalendarCoverageGap: ((message: string) => void) | undefined;
  private readonly onRunSettled: ScheduledRunSettledHook | undefined;
  private readonly clock: () => Date;
  private readonly intervalMs: number;
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void;
  private readonly warnedYears = new Set<number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private started = false;

  constructor(deps: ScheduledPromptRunnerDeps) {
    this.store = deps.store;
    this.fire = deps.fire;
    this.guard = deps.guard;
    this.onError = deps.onError;
    this.onCalendarCoverageGap = deps.onCalendarCoverageGap;
    this.onRunSettled = deps.onRunSettled;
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
    const result: ScheduledPromptTickResult = { fired: [], failed: [], skipped: [] };
    if (this.running) return result;
    this.running = true;
    try {
      const all = this.store.list();
      this.warnCalendarCoverageGap(all, now);
      const due = all.filter(prompt => isDue(prompt, now));
      for (const prompt of due) {
        // One fire per prompt: a prompt that is already running is left for
        // the next tick. Its window is still open, so nothing is lost.
        if (this.guard && !this.guard.claim(prompt)) {
          result.skipped.push({ id: prompt.id, name: prompt.name });
          continue;
        }
        const key = fireKey(prompt, now);
        const at = now.toISOString();
        // The run row goes down as `running` before the runtime is spawned, so
        // the operator sees that something is happening instead of an empty
        // history until the answer lands.
        const run = this.store.recordRun({
          promptId: prompt.id,
          firedAt: at,
          windowKey: key,
          status: 'running',
          trigger: 'schedule',
        });
        this.store.markRunning(prompt.id, { at });
        try {
          const fired = await this.fire(prompt);
          this.store.finishRun(run.id, {
            status: 'done',
            output: fired.output,
            ...(fired.runtime ? { runtime: fired.runtime } : {}),
            ...(fired.durationMs !== undefined ? { durationMs: fired.durationMs } : {}),
          });
          this.store.markFired(prompt.id, { key, at });
          this.notifySettled(prompt, run.id);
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
          this.store.finishRun(run.id, { status: 'failed', error: message, failureKind });
          this.store.markFired(prompt.id, { key, at, error: message });
          this.notifySettled(prompt, run.id);
          result.failed.push({ id: prompt.id, name: prompt.name, error: message, failureKind });
          this.onError?.(prompt, error);
        } finally {
          this.store.clearRunning(prompt.id);
          this.guard?.release(prompt.id);
        }
      }
    } finally {
      this.running = false;
    }
    return result;
  }

  /**
   * 6.10: hand the settled row to the notification hook. Reads the settled run
   * back (it now carries the answer / failure class) and swallows every error:
   * a notification problem must never change the run outcome.
   */
  private notifySettled(prompt: ScheduledPrompt, runId: string): void {
    if (!this.onRunSettled) return;
    try {
      const run = this.store.getRun(prompt.id, runId);
      if (run) this.onRunSettled(prompt, run);
    } catch {
      // fail-soft by contract
    }
  }

  /**
   * `skipHolidays` is only as good as the statutory calendar it reads. When the
   * prompt's local year has no entries (the notice has not been extended into
   * `cn-work-calendar.ts`), the flag silently degrades to the plain weekday rule
   * and the prompt will fire on holidays. Surface that gap once per uncovered
   * year instead of letting it fail open in silence.
   */
  private warnCalendarCoverageGap(prompts: readonly ScheduledPrompt[], now: Date): void {
    if (!this.onCalendarCoverageGap) return;
    for (const prompt of prompts) {
      if (!prompt.enabled || prompt.skipHolidays !== true) continue;
      let year: number;
      try {
        year = Number(localParts(now, prompt.timezone).day.slice(0, 4));
      } catch {
        // An unknown zone surfaces elsewhere; this guard only reads years.
        continue;
      }
      if (cnCalendarCovers(year) || this.warnedYears.has(year)) continue;
      this.warnedYears.add(year);
      this.onCalendarCoverageGap(
        `statutory holiday calendar has no entries for ${year}; skipHolidays prompts will run on holidays until cn-work-calendar.ts is extended`,
      );
    }
  }
}