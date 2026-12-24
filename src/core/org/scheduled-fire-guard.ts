/**
 * One fire per prompt at a time.
 *
 * The runtime CLI serializes concurrent invocations: a second fire for the
 * same prompt does not fail, it queues behind the first and the operator waits
 * twice as long for two answers they did not ask for. The guard turns that
 * queue into an explicit answer — the second fire is refused (manual) or
 * skipped (schedule, event) instead of silently waiting.
 *
 * Two levels of truth:
 *  - the in-process set below (race-free inside one process);
 *  - the prompt row's `running_since` (a fire another process started).
 *
 * Design: docs/design-scheduled-triggers.md
 */

/** The slice of a prompt the guard reads. */
export interface GuardedPrompt {
  id: string;
  /** Set when a fire is in flight (this process or another one). */
  runningSince?: string | undefined;
}

export class ScheduledFireGuard {
  private readonly inFlight = new Set<string>();

  /**
   * Take the prompt for a fire.
   *
   * Returns false when the prompt is already running — either in this process
   * or, according to its row, in another one. The caller decides what to do
   * with the refusal: a manual run refuses loudly, the automatic paths skip.
   */
  claim(prompt: GuardedPrompt): boolean {
    if (prompt.runningSince !== undefined) return false;
    if (this.inFlight.has(prompt.id)) return false;
    this.inFlight.add(prompt.id);
    return true;
  }

  /** Give the prompt back once the fire settled. */
  release(promptId: string): void {
    this.inFlight.delete(promptId);
  }

  /** Is this prompt firing right now, in this process? */
  isBusy(promptId: string): boolean {
    return this.inFlight.has(promptId);
  }
}
