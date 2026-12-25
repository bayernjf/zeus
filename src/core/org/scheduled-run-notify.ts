/**
 * Scheduled run notifications (6.10 / P4-43).
 *
 * Until now the only "a scheduled prompt finished" signal was the unread dot
 * in the /scheduled page, kept in localStorage — if nobody opens the page,
 * nobody learns that the 20:00 run failed. This module pushes one small JSON
 * event to every active subscription that already receives decision lifecycle
 * events, so a receiver needs no new registration: it tells the two channels
 * apart by the body's `type` field (`scheduled.run` vs decision types).
 *
 * Contract:
 *  - Same signing and replay-defense headers as the decision dispatcher —
 *    `deliverSignedWebhook()` owns them; here we only build the body and the
 *    deterministic id `scheduled:<runId>:<status>`.
 *  - One notification per settled run (`done` or `failed`), whichever trigger
 *    path fired it (`schedule` / `event` / `webhook` / `manual`); the payload
 *    carries `trigger` so a receiver can filter.
 *  - 6.13 / P4-47: when a failed settle brings the prompt's consecutive-failure
 *    streak to the threshold (and `listRuns` was given), one additional
 *    `scheduled.failure-escalation` event goes out on the same subscriptions.
 *    The per-run event still fires for every settle, so receivers that only
 *    read `scheduled.run` see no change.
 *  - Fail-soft: `notify()` never throws into the run path and never blocks it
 *    (delivery is fired in the background). No subscriptions = no-op.
 *
 * Design: docs/design-scheduled-triggers.md §9.13 / §9.15
 */
import type { DecisionWebhookStore, DecisionWebhookSubscription } from '../decision-service/webhook.js';
import { deliverSignedWebhook } from '../decision-service/webhook.js';
import type { RunFailureKind } from './run-failure.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import {
  SCHEDULED_FAILURE_ESCALATION_THRESHOLD,
  scheduledFailureDeliveryId,
  scheduledFailureEscalation,
  type ScheduledFailureEscalationNotification,
} from './scheduled-failure-escalation.js';
import type {
  ScheduledPromptRun,
  ScheduledPromptRunTrigger,
} from '../persistence/sqlite-scheduled-prompt-store.js';

/** Longest answer excerpt carried in the payload; receivers fetch the run for the rest. */
export const SCHEDULED_RUN_OUTPUT_PREVIEW_CHARS = 200;
/** Longest failure message carried in the payload. */
export const SCHEDULED_RUN_ERROR_MAX_CHARS = 500;

/** The JSON body pushed to webhook subscribers when a scheduled run settles. */
export interface ScheduledRunNotification {
  type: 'scheduled.run';
  runId: string;
  promptId: string;
  promptName: string;
  organizationId: string;
  trigger: ScheduledPromptRunTrigger;
  status: 'done' | 'failed';
  firedAt: string;
  settledAt: string;
  runtime?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: RunFailureKind | undefined;
  error?: string | undefined;
  outputPreview?: string | undefined;
}

/**
 * Build the payload for a settled run, or undefined while it is still running.
 * Pure: the tests pin the shape without a network or a store.
 */
export function scheduledRunNotification(
  prompt: Pick<ScheduledPrompt, 'id' | 'name' | 'organizationId'>,
  run: ScheduledPromptRun,
  settledAt: string,
): ScheduledRunNotification | undefined {
  if (run.status !== 'done' && run.status !== 'failed') return undefined;
  return {
    type: 'scheduled.run',
    runId: run.id,
    promptId: prompt.id,
    promptName: prompt.name,
    organizationId: prompt.organizationId,
    trigger: run.trigger,
    status: run.status,
    firedAt: run.firedAt,
    settledAt,
    ...(run.runtime !== undefined ? { runtime: run.runtime } : {}),
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
    ...(run.failureKind !== undefined ? { failureKind: run.failureKind } : {}),
    ...(run.error !== undefined ? { error: run.error.slice(0, SCHEDULED_RUN_ERROR_MAX_CHARS) } : {}),
    ...(run.output !== undefined && run.output !== ''
      ? { outputPreview: run.output.slice(0, SCHEDULED_RUN_OUTPUT_PREVIEW_CHARS) }
      : {}),
  };
}

/** Deterministic per-run-settlement idempotency key for `x-zeus-delivery-id`. */
export function scheduledRunDeliveryId(notification: Pick<ScheduledRunNotification, 'runId' | 'status'>): string {
  return `scheduled:${notification.runId}:${notification.status}`;
}

/**
 * Callback shared by every settlement path (clock runner, event queue, inbound
 * webhook, manual run). Implementations must be synchronous and fail-soft.
 */
export type ScheduledRunSettledHook = (
  prompt: Pick<ScheduledPrompt, 'id' | 'name' | 'organizationId'>,
  run: ScheduledPromptRun,
) => void;

export interface ScheduledRunNotifierDeps {
  store: DecisionWebhookStore;
  /**
   * 6.13: newest-first run history for a prompt (usually
   * `listRuns(promptId)`). Only read on a failed settle, to decide whether the
   * streak just reached the escalation threshold; omitted = no escalation.
   */
  listRuns?: ((promptId: string) => ScheduledPromptRun[]) | undefined;
  /** Overrides `SCHEDULED_FAILURE_ESCALATION_THRESHOLD` (tests / tuning). */
  escalationThreshold?: number | undefined;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  baseBackoffMs?: number;
  clock?: () => Date;
}

export class ScheduledRunNotifier {
  private readonly store: DecisionWebhookStore;
  private readonly listRuns: ((promptId: string) => ScheduledPromptRun[]) | undefined;
  private readonly escalationThreshold: number;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly sleepImpl: ((ms: number) => Promise<void>) | undefined;
  private readonly maxAttempts: number | undefined;
  private readonly baseBackoffMs: number | undefined;
  private readonly clock: () => Date;

  constructor(deps: ScheduledRunNotifierDeps) {
    this.store = deps.store;
    this.listRuns = deps.listRuns;
    this.escalationThreshold = deps.escalationThreshold ?? SCHEDULED_FAILURE_ESCALATION_THRESHOLD;
    this.fetchImpl = deps.fetch;
    this.sleepImpl = deps.sleep;
    this.maxAttempts = deps.maxAttempts;
    this.baseBackoffMs = deps.baseBackoffMs;
    this.clock = deps.clock ?? (() => new Date());
  }

  /**
   * Entry point for the settlement paths: builds the payload and dispatches to
   * active subscribers in the background. Never throws and never returns a
   * promise the caller could be tempted to await on the run path.
   */
  notify(
    prompt: Pick<ScheduledPrompt, 'id' | 'name' | 'organizationId'>,
    run: ScheduledPromptRun,
  ): void {
    try {
      const nowIso = this.clock().toISOString();
      const notification = scheduledRunNotification(prompt, run, nowIso);
      if (!notification) return;
      void this.deliver(notification).catch(() => {
        // fail-soft: delivery failures never surface into the run path
      });
      this.maybeEscalate(prompt, run, nowIso);
    } catch {
      // fail-soft by contract
    }
  }

  /**
   * 6.13: a failed settle is the only moment a streak can cross the threshold.
   * Reading the run history is fail-soft and never changes the run outcome.
   */
  private maybeEscalate(
    prompt: Pick<ScheduledPrompt, 'id' | 'name' | 'organizationId'>,
    run: ScheduledPromptRun,
    nowIso: string,
  ): void {
    if (!this.listRuns || run.status !== 'failed') return;
    let runs: ScheduledPromptRun[];
    try {
      runs = this.listRuns(prompt.id);
    } catch {
      return; // a broken run history never costs the per-run notification
    }
    const escalation = scheduledFailureEscalation(prompt, runs, nowIso, this.escalationThreshold);
    if (!escalation) return;
    void this.deliverEscalation(escalation).catch(() => {
      // fail-soft: delivery failures never surface into the run path
    });
  }

  private async deliverEscalation(escalation: ScheduledFailureEscalationNotification): Promise<void> {
    let subscriptions: DecisionWebhookSubscription[];
    try {
      subscriptions = await this.store.list();
    } catch {
      return;
    }
    const active = subscriptions.filter(subscription => subscription.active);
    if (active.length === 0) return;
    const body = JSON.stringify(escalation);
    const deliveryId = scheduledFailureDeliveryId(escalation);
    await Promise.all(
      active.map(subscription =>
        deliverSignedWebhook(subscription, body, deliveryId, {
          ...(this.fetchImpl !== undefined ? { fetchImpl: this.fetchImpl } : {}),
          ...(this.sleepImpl !== undefined ? { sleepImpl: this.sleepImpl } : {}),
          ...(this.maxAttempts !== undefined ? { maxAttempts: this.maxAttempts } : {}),
          ...(this.baseBackoffMs !== undefined ? { baseBackoffMs: this.baseBackoffMs } : {}),
        }),
      ),
    );
  }

  private async deliver(notification: ScheduledRunNotification): Promise<void> {
    let subscriptions: DecisionWebhookSubscription[];
    try {
      subscriptions = await this.store.list();
    } catch {
      return; // a broken registry never breaks notifications for others
    }
    const active = subscriptions.filter(subscription => subscription.active);
    if (active.length === 0) return;
    const body = JSON.stringify(notification);
    const deliveryId = scheduledRunDeliveryId(notification);
    await Promise.all(
      active.map(subscription =>
        deliverSignedWebhook(subscription, body, deliveryId, {
          ...(this.fetchImpl !== undefined ? { fetchImpl: this.fetchImpl } : {}),
          ...(this.sleepImpl !== undefined ? { sleepImpl: this.sleepImpl } : {}),
          ...(this.maxAttempts !== undefined ? { maxAttempts: this.maxAttempts } : {}),
          ...(this.baseBackoffMs !== undefined ? { baseBackoffMs: this.baseBackoffMs } : {}),
        }),
      ),
    );
  }
}