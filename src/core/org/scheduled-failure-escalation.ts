/**
 * Scheduled consecutive-failure escalation (6.13 / P4-47).
 *
 * A prompt that failed once and a prompt that has been failing for days used
 * to look the same: one red line on /scheduled plus a `scheduled.run` webhook
 * per settle. This module turns the run history into a streak and builds one
 * extra notification at the moment the streak reaches the threshold, so a
 * receiver can tell "this task has been down for N runs" apart from a single
 * failure.
 *
 * Contract:
 *  - Runs come newest-first, exactly what `ScheduledPromptStore.listRuns`
 *    returns. Only the leading run of `failed` rows counts; any other status
 *    (`done`, or an in-flight `running`) ends the streak.
 *  - The escalation is built only at the exact crossing (streak length equals
 *    the threshold). A longer streak does not re-send, so one outage sends one
 *    alert; the next streak starts at a new first-failed run id and therefore
 *    gets a fresh delivery id.
 *  - Every trigger participates: a manual run that fails extends the streak
 *    and a manual run that succeeds resets it, because both are real evidence
 *    about whether the prompt currently works.
 *
 * Design: docs/design-scheduled-triggers.md §9.15
 */
import type { RunFailureKind } from './run-failure.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import type { ScheduledPromptRun } from '../persistence/sqlite-scheduled-prompt-store.js';

/** Consecutive failed runs that turn a single failure into an escalation. */
export const SCHEDULED_FAILURE_ESCALATION_THRESHOLD = 3;
/** Longest error text carried in an escalation payload. */
export const SCHEDULED_FAILURE_ERROR_MAX_CHARS = 500;
/** The `type` discriminant a receiver checks to tell escalation apart. */
export const SCHEDULED_FAILURE_ESCALATION_TYPE = 'scheduled.failure-escalation' as const;

export interface ScheduledFailureEscalationNotification {
  type: typeof SCHEDULED_FAILURE_ESCALATION_TYPE;
  promptId: string;
  promptName: string;
  organizationId: string;
  consecutiveFailures: number;
  threshold: number;
  /** Oldest failed run of the streak: the anchor that makes one alert per streak. */
  firstFailedRunId: string;
  firstFailedAt: string;
  /** Newest failed run (the one whose settlement crossed the threshold). */
  lastRunId: string;
  lastFiredAt: string;
  escalatedAt: string;
  failureKind?: RunFailureKind | undefined;
  error?: string | undefined;
  runtime?: string | undefined;
}

export interface ScheduledFailureStreak {
  /** How many newest runs are `failed`. */
  length: number;
  firstFailedRunId: string;
  firstFailedAt: string;
  lastFailedRunId: string;
  lastFiredAt: string;
  failureKind?: RunFailureKind | undefined;
  error?: string | undefined;
  runtime?: string | undefined;
}

/** Count the leading `failed` runs of a newest-first run list. */
export function consecutiveFailureStreak(runs: readonly ScheduledPromptRun[]): ScheduledFailureStreak | undefined {
  let length = 0;
  for (const run of runs) {
    if (run.status !== 'failed') break;
    length += 1;
  }
  if (length === 0) return undefined;
  const newest = runs[0]!;
  const oldest = runs[length - 1]!;
  return {
    length,
    firstFailedRunId: oldest.id,
    firstFailedAt: oldest.firedAt,
    lastFailedRunId: newest.id,
    lastFiredAt: newest.firedAt,
    ...(newest.failureKind !== undefined ? { failureKind: newest.failureKind } : {}),
    ...(newest.error !== undefined && newest.error !== ''
      ? { error: newest.error.slice(0, SCHEDULED_FAILURE_ERROR_MAX_CHARS) }
      : {}),
    ...(newest.runtime !== undefined ? { runtime: newest.runtime } : {}),
  };
}

/**
 * Build the escalation payload, or undefined unless this settle is exactly the
 * one that brings the consecutive-failure streak to `threshold`.
 */
export function scheduledFailureEscalation(
  prompt: Pick<ScheduledPrompt, 'id' | 'name' | 'organizationId'>,
  runs: readonly ScheduledPromptRun[],
  escalatedAt: string,
  threshold: number = SCHEDULED_FAILURE_ESCALATION_THRESHOLD,
): ScheduledFailureEscalationNotification | undefined {
  if (!Number.isInteger(threshold) || threshold < 1) return undefined;
  const streak = consecutiveFailureStreak(runs);
  if (!streak || streak.length !== threshold) return undefined;
  return {
    type: SCHEDULED_FAILURE_ESCALATION_TYPE,
    promptId: prompt.id,
    promptName: prompt.name,
    organizationId: prompt.organizationId,
    consecutiveFailures: streak.length,
    threshold,
    firstFailedRunId: streak.firstFailedRunId,
    firstFailedAt: streak.firstFailedAt,
    lastRunId: streak.lastFailedRunId,
    lastFiredAt: streak.lastFiredAt,
    escalatedAt,
    ...(streak.failureKind !== undefined ? { failureKind: streak.failureKind } : {}),
    ...(streak.error !== undefined ? { error: streak.error } : {}),
    ...(streak.runtime !== undefined ? { runtime: streak.runtime } : {}),
  };
}

/** Deterministic idempotency key per streak for `x-zeus-delivery-id`. */
export function scheduledFailureDeliveryId(
  notification: Pick<ScheduledFailureEscalationNotification, 'firstFailedRunId'>,
): string {
  return `scheduled:${notification.firstFailedRunId}:failure-escalation`;
}