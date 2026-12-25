/**
 * HTTP face for scheduled prompts.
 *
 * These routes manage the saved instruction and its trigger. A fire spawns the
 * named runtime and answers with text; nothing here creates board cards, org
 * tasks or worktrees, because a scheduled question has nobody to review it.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  ScheduledEventDelivery,
  ScheduledEventDeliveryStatus,
  ScheduledPromptRun,
  ScheduledPromptStore,
} from '../core/persistence/sqlite-scheduled-prompt-store.js';
import type { ScheduledPromptFire } from '../core/org/scheduled-prompt-runner.js';
import type {
  CreateScheduledPromptInput,
  ScheduledPrompt,
  UpdateScheduledPromptInput,
} from '../core/org/scheduled-prompts.js';
import { nextRunAt, parseScheduleText } from '../core/org/scheduled-prompts.js';
import {
  SCHEDULED_EVENTS,
  normalizeWebhookIdempotencyKey,
  normalizeWebhookPayload,
} from '../core/org/scheduled-triggers.js';
import { RUN_FAILURE_HINTS, RUN_FAILURE_LABELS, classifyRunFailure } from '../core/org/run-failure.js';
import { contentDisposition, exportRunFilename, exportRunMarkdown } from '../core/org/scheduled-run-export.js';
import type { ScheduledFireGuard } from '../core/org/scheduled-fire-guard.js';
import type { ScheduledRunSettledHook } from '../core/org/scheduled-run-notify.js';
import {
  SCHEDULED_FAILURE_ESCALATION_THRESHOLD,
  consecutiveFailureStreak,
} from '../core/org/scheduled-failure-escalation.js';
import type { ScheduledWebhookTrigger } from '../core/org/scheduled-webhook-trigger.js';

export interface ScheduledPromptDeps {
  store: ScheduledPromptStore;
  fire: ScheduledPromptFire;
  defaultOrganizationId: string;
  /** Runtime ids the editor offers; the registry is the source of truth. */
  runtimes?: (() => string[]) | undefined;
  /**
   * One fire per prompt at a time. A manual run on a prompt that is already
   * running is refused (409) instead of queueing behind the other fire.
   */
  guard?: ScheduledFireGuard | undefined;
  /**
   * Inbound webhook face (P4-27). The face is only mounted when this token is
   * configured; it is checked with a constant-time compare and is independent
   * from ZEUS_INTERNAL_TOKEN on purpose.
   */
  webhookToken?: string | undefined;
  webhookTrigger?: ScheduledWebhookTrigger | undefined;
  /** Called once a manual run settles (done or failed); fail-soft, never awaited (6.10). */
  onRunSettled?: ScheduledRunSettledHook | undefined;
}

/**
 * A prompt plus the one field the UI cannot compute without re-implementing
 * zone arithmetic in the browser: when its next window opens.
 */
export interface ScheduledPromptView extends ScheduledPrompt {
  nextRunAt?: string | undefined;
  /**
   * 6.6: queued + running event deliveries for this prompt. Shipped on the list
   * route only, so a row can show a pending badge and keep polling without
   * opening the run history drawer.
   */
  pendingDeliveries?: number | undefined;
  /**
   * 6.13: newest consecutive failed runs, shipped on the list route only and
   * omitted while the streak is zero. The row shows a warning badge once it
   * reaches `failureEscalationThreshold`, matching the webhook escalation.
   */
  consecutiveFailures?: number | undefined;
}

function view(prompt: ScheduledPrompt, now: Date = new Date()): ScheduledPromptView {
  const next = nextRunAt(prompt, now);
  return { ...prompt, nextRunAt: next ? next.toISOString() : undefined };
}

function sendError(reply: FastifyReply, thrown: unknown): unknown {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  const status = /not found/i.test(message) ? 404 : 400;
  return reply.code(status).send({ code: status === 404 ? 'SCHEDULED_PROMPT_NOT_FOUND' : 'VALIDATION_FAILED', message });
}

export function listScheduledPromptsRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { organizationId } = (request.query ?? {}) as { organizationId?: string };
  const now = new Date();
  return reply.send({
    prompts: deps.store.list(organizationId).map(prompt => {
      const streak = consecutiveFailureStreak(deps.store.listRuns(prompt.id));
      return {
        ...view(prompt, now),
        pendingDeliveries: deps.store.countPendingEventDeliveries(prompt.id),
        ...(streak ? { consecutiveFailures: streak.length } : {}),
      };
    }),
    failureEscalationThreshold: SCHEDULED_FAILURE_ESCALATION_THRESHOLD,
    runtimes: deps.runtimes?.() ?? [],
    // The event catalog travels with the list so the console can offer the
    // events that actually exist instead of hard-coding names in the page.
    events: Object.values(SCHEDULED_EVENTS).map(event => ({
      name: event.name,
      label: event.label,
      description: event.description,
    })),
  });
}

export function getScheduledPromptRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const prompt = deps.store.get(id);
  if (!prompt) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  return reply.send(view(prompt));
}

export function createScheduledPromptRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  try {
    const body = (request.body ?? {}) as Partial<CreateScheduledPromptInput>;
    const created = deps.store.create(
      {
        organizationId: body.organizationId?.trim() || deps.defaultOrganizationId,
        name: String(body.name ?? ''),
        prompt: String(body.prompt ?? ''),
        assignee: String(body.assignee ?? ''),
        ...(body.repo !== undefined ? { repo: body.repo } : {}),
        // P4-03 added per-prompt runtimes, but create forgot to forward it:
        // a new prompt saved in the editor silently ran on the server default.
        ...(body.runtime !== undefined ? { runtime: body.runtime } : {}),
        // Trigger model v2: `schedule` keeps the wall clock, `event` waits for
        // the named domain event and needs no time at all.
        ...(body.triggerKind !== undefined ? { triggerKind: body.triggerKind } : {}),
        ...(body.eventName !== undefined ? { eventName: body.eventName } : {}),
        ...(body.hourLocal !== undefined ? { hourLocal: Number(body.hourLocal) } : {}),
        ...(body.minuteLocal !== undefined ? { minuteLocal: Number(body.minuteLocal) } : {}),
        ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
        ...(body.weekdays !== undefined ? { weekdays: body.weekdays } : {}),
        ...(body.dayOfMonth !== undefined ? { dayOfMonth: body.dayOfMonth } : {}),
        ...(body.intervalMinutes !== undefined ? { intervalMinutes: body.intervalMinutes } : {}),
        ...(body.cronExpression !== undefined ? { cronExpression: body.cronExpression } : {}),
        ...(body.group !== undefined ? { group: body.group as string | undefined } : {}),
        ...(body.tags !== undefined ? { tags: body.tags as string[] | undefined } : {}),
        ...(body.skipHolidays !== undefined ? { skipHolidays: Boolean(body.skipHolidays) } : {}),
        ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      },
      new Date(),
    );
    return reply.code(201).send(view(created));
  } catch (thrown) {
    return sendError(reply, thrown);
  }
}

export function patchScheduledPromptRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  try {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as UpdateScheduledPromptInput;
    return reply.send(view(deps.store.update(id, body, new Date())));
  } catch (thrown) {
    return sendError(reply, thrown);
  }
}

export function deleteScheduledPromptRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  if (!deps.store.delete(id)) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  return reply.code(204).send();
}

/**
 * Fire once, now: spawn the runtime, keep the answer. The window key is left
 * untouched so an ad-hoc run does not swallow the scheduled one later the same day.
 *
 * The default is 202 + `pending: true`: a runtime may think for minutes and a
 * browser tab will not wait that long. Callers that genuinely want the answer in
 * the same response (scripts, tests) pass `{ wait: true }` and keep the old shape.
 */
export async function runScheduledPromptRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const prompt = deps.store.get(id);
  if (!prompt) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  const wait = ((request.body ?? {}) as { wait?: unknown }).wait === true;
  // One fire per prompt: a second run on a busy prompt would queue behind the
  // first one and make the operator wait for an answer they did not ask for.
  if (deps.guard && !deps.guard.claim(prompt)) {
    return reply.code(409).send({
      code: 'SCHEDULED_PROMPT_RUNNING',
      message: '这个任务正在跑，等它结束再手动跑一次',
    });
  }
  const firedAt = new Date().toISOString();

  const runOnce = async (): Promise<{ ok: boolean; run: unknown; error?: string }> => {
    // The row lands before the runtime is spawned: "run now" is answered with
    // 202, and the history must show the run while it is still working.
    const run = deps.store.recordRun({
      promptId: prompt.id,
      firedAt,
      status: 'running',
      trigger: 'manual',
    });
    deps.store.markRunning(prompt.id, { at: firedAt });
    try {
      const fired = await deps.fire(prompt);
      deps.store.recordManualRun(prompt.id, { at: firedAt });
      deps.store.finishRun(run.id, {
        status: 'done',
        output: fired.output,
        ...(fired.runtime ? { runtime: fired.runtime } : {}),
        ...(fired.durationMs !== undefined ? { durationMs: fired.durationMs } : {}),
      });
      const settled = deps.store.getRun(prompt.id, run.id) ?? run;
      notifyManualRunSettled(deps, prompt, settled);
      return { ok: true, run: settled };
    } catch (thrown) {
      const message = thrown instanceof Error ? thrown.message : String(thrown);
      deps.store.recordManualRun(prompt.id, { at: firedAt, error: message });
      deps.store.finishRun(run.id, {
        status: 'failed',
        error: message,
        failureKind: classifyRunFailure(thrown),
      });
      const settled = deps.store.getRun(prompt.id, run.id) ?? run;
      notifyManualRunSettled(deps, prompt, settled);
      return { ok: false, run: settled, error: message };
    } finally {
      deps.store.clearRunning(prompt.id);
      deps.guard?.release(prompt.id);
    }
  };

  if (!wait) {
    // Detached on purpose: the answer lands on the run row, and the UI polls.
    void runOnce().catch(() => undefined);
    return reply.code(202).send({ id: prompt.id, firedAt, pending: true });
  }

  const outcome = await runOnce();
  if (!outcome.ok) {
    return reply.code(400).send({ code: 'SCHEDULED_PROMPT_FIRE_FAILED', message: outcome.error ?? 'failed' });
  }
  return reply.code(202).send({ id: prompt.id, firedAt, run: outcome.run });
}

/**
 * 6.10: hand a settled manual run to the notification hook. Fail-soft: a
 * notification problem must never flip the run result in the catch block.
 */
function notifyManualRunSettled(
  deps: ScheduledPromptDeps,
  prompt: ScheduledPrompt,
  run: ScheduledPromptRun,
): void {
  if (!deps.onRunSettled) return;
  try {
    deps.onRunSettled(prompt, run);
  } catch {
    // fail-soft by contract
  }
}

/**
 * One event delivery as the run-history drawer reads it (6.4).
 *
 * The full `event` object (details, organizationId) stays on the server; the
 * drawer needs the event label, its one-line summary and where the delivery
 * sits in the queue — queued (waiting on the throttle), running, done, failed
 * or dropped (queue cap / disabled prompt).
 */
export interface ScheduledEventDeliveryView {
  id: string;
  eventKey: string;
  eventName: string;
  summary?: string | undefined;
  status: ScheduledEventDeliveryStatus;
  attempts: number;
  enqueuedAt: string;
  notBefore: string;
  settledAt?: string | undefined;
  lastError?: string | undefined;
}

function deliveryView(delivery: ScheduledEventDelivery): ScheduledEventDeliveryView {
  return {
    id: delivery.id,
    eventKey: delivery.eventKey,
    eventName: delivery.eventName,
    ...(delivery.event.summary ? { summary: delivery.event.summary } : {}),
    status: delivery.status,
    attempts: delivery.attempts,
    enqueuedAt: delivery.enqueuedAt,
    notBefore: delivery.notBefore,
    ...(delivery.settledAt ? { settledAt: delivery.settledAt } : {}),
    ...(delivery.lastError ? { lastError: delivery.lastError } : {}),
  };
}

/**
 * Newest-first run history; the UI opens it as a drawer per prompt.
 *
 * 6.4: the event delivery queue snapshot rides along (recent rows in the same
 * window as the runs list, newest first). Folding it into this response keeps
 * the route census unchanged and gives the drawer one fetch for both.
 */
export function listScheduledPromptRunsRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  if (!deps.store.get(id)) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  const { limit } = (request.query ?? {}) as { limit?: string };
  const parsed = Number(limit);
  const bounded = Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 100) : 20;
  // The label and the "what to do" hint ride along with the row: the page is a
  // single inline script and cannot import the taxonomy, and duplicating seven
  // strings there guarantees they drift.
  return reply.send({
    runs: deps.store.listRuns(id, bounded).map(withFailureHelp),
    deliveries: deps.store
      .listEventDeliveries(id)
      .slice(-bounded)
      .reverse()
      .map(deliveryView),
    pendingDeliveries: deps.store.countPendingEventDeliveries(id),
  });
}

function withFailureHelp(run: ScheduledPromptRun): ScheduledPromptRun & {
  failureLabel?: string;
  failureHint?: string;
} {
  if (!run.failureKind) return run;
  return {
    ...run,
    failureLabel: RUN_FAILURE_LABELS[run.failureKind],
    failureHint: RUN_FAILURE_HINTS[run.failureKind],
  };
}

/**
 * Cancel one queued event delivery (6.5).
 *
 * Only a delivery still waiting in the queue can be cancelled: a `running`
 * one already has a runtime call in flight, and terminal rows are history. A
 * cancelled row settles as `cancelled`, is skipped by every later drain and
 * frees its queue slot; the event occurrence stays deduped by its event key.
 */
export function cancelScheduledEventDeliveryRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { id, deliveryId } = request.params as { id: string; deliveryId: string };
  if (!deps.store.get(id)) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  const outcome = deps.store.cancelEventDelivery(id, deliveryId, new Date().toISOString());
  if (outcome.kind === 'not-found') {
    return reply.code(404).send({
      code: 'SCHEDULED_DELIVERY_NOT_FOUND',
      message: `scheduled delivery not found: ${deliveryId}`,
    });
  }
  if (outcome.kind === 'not-cancellable') {
    return reply.code(409).send({
      code: 'SCHEDULED_DELIVERY_NOT_CANCELLABLE',
      message: `只有排队中的投递可以取消（当前状态：${outcome.delivery.status}）`,
    });
  }
  return reply.send({ delivery: deliveryView(outcome.delivery) });
}

/**
 * Cancel every `queued` delivery of one prompt at once (6.5) — the way out
 * after an event burst filled the queue: no need to click each row, and the
 * prompt's enabled state stays untouched. Running and settled rows are kept.
 */
export function cancelQueuedScheduledEventDeliveriesRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  if (!deps.store.get(id)) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  const cancelled = deps.store.cancelQueuedEventDeliveries(id, new Date().toISOString());
  return reply.send({ cancelled });
}

/**
 * One run as a downloadable markdown file.
 *
 * The answer only ever existed as text in SQLite and on the clipboard; the
 * daily word list is the obvious thing to keep. Rendering lives in
 * `scheduled-run-export` so the file shape is pinned by tests.
 *
 * Failure runs export too: the header carries the error, which beats a file
 * with an empty body and no explanation.
 */
export function exportScheduledPromptRunRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { id, runId } = request.params as { id: string; runId: string };
  const prompt = deps.store.get(id);
  if (!prompt) {
    return reply.code(404).send({ code: 'SCHEDULED_PROMPT_NOT_FOUND', message: `scheduled prompt not found: ${id}` });
  }
  const run = deps.store.getRun(id, runId);
  if (!run) {
    return reply.code(404).send({ code: 'SCHEDULED_RUN_NOT_FOUND', message: `scheduled run not found: ${runId}` });
  }
  // A run that is still working has no answer to export yet.
  if (run.status === 'running') {
    return reply.code(409).send({
      code: 'SCHEDULED_RUN_RUNNING',
      message: '这次运行还在进行中，结束后再来导出',
    });
  }
  const filename = exportRunFilename(prompt, run);
  reply.header('content-type', 'text/markdown; charset=utf-8');
  reply.header('content-disposition', contentDisposition(filename));
  return reply.send(exportRunMarkdown(prompt, run));
}
/**
 * Preview-only parse of "每天晚上八点" into the same fields the form submits.
 * The browser never re-implements this, so the server stays the only reader.
 */
export function parseScheduledPromptTextRoute(
  _deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const body = (request.body ?? {}) as { text?: string };
  const parsed = parseScheduleText(String(body.text ?? ''));
  if (!parsed) {
    return reply.code(422).send({
      code: 'SCHEDULE_NOT_PARSED',
      message: '没从这句话里认出时间，请写成「每天晚上八点」或「工作日早上 9:00」',
    });
  }
  return reply.send(parsed);
}


function constantTimeTokenEqual(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function headerValue(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  if (Array.isArray(value)) return value[0];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Inbound webhook face (P4-27): POST /api/v1/scheduled-webhooks/:promptId.
 *
 * Authentication is deliberately checked before the prompt lookup, so an
 * unauthenticated caller cannot probe which prompt ids exist. The body is
 * optional and strictly whitelisted; it cannot override prompt/runtime/org/repo.
 * A repeated Idempotency-Key returns 200 with the original run; a busy prompt
 * returns 409 without consuming the key.
 */
export async function receiveScheduledWebhookRoute(
  deps: ScheduledPromptDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const expected = deps.webhookToken?.trim() ?? '';
  if (!expected || !deps.webhookTrigger) {
    return reply.code(404).send({ code: 'NOT_FOUND', message: 'not found' });
  }

  const presented = headerValue(request, 'x-zeus-scheduled-webhook-token') ?? '';
  if (!presented || !constantTimeTokenEqual(presented, expected)) {
    return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'invalid scheduled webhook token' });
  }

  const { promptId } = request.params as { promptId?: string };
  const prompt = promptId ? deps.store.get(promptId) : undefined;
  if (!prompt || prompt.triggerKind !== 'webhook') {
    return reply.code(404).send({
      code: 'SCHEDULED_WEBHOOK_NOT_FOUND',
      message: 'scheduled webhook prompt not found',
    });
  }
  if (!prompt.enabled) {
    return reply.code(409).send({
      code: 'SCHEDULED_PROMPT_DISABLED',
      message: '这个定时任务已停用，启用后再调用 webhook',
    });
  }

  let key: string;
  try {
    key = normalizeWebhookIdempotencyKey(request.headers['idempotency-key']);
  } catch (thrown) {
    return reply.code(400).send({
      code: 'VALIDATION_FAILED',
      message: thrown instanceof Error ? thrown.message : String(thrown),
    });
  }

  let payload;
  try {
    payload = normalizeWebhookPayload(request.body);
  } catch (thrown) {
    return reply.code(400).send({
      code: 'VALIDATION_FAILED',
      message: thrown instanceof Error ? thrown.message : String(thrown),
    });
  }

  const outcome = await deps.webhookTrigger.handle(prompt, key, payload);
  if (outcome.kind === 'busy') {
    return reply.code(409).send({
      code: 'SCHEDULED_PROMPT_RUNNING',
      message: '这个任务正在跑，等它结束再用同一个 Idempotency-Key 重试',
    });
  }
  if (outcome.kind === 'duplicate') {
    return reply.code(200).send({
      accepted: false,
      duplicate: true,
      promptId: prompt.id,
      key,
      runId: outcome.run.id,
      status: outcome.run.status,
    });
  }
  return reply.code(202).send({
    accepted: true,
    duplicate: false,
    promptId: prompt.id,
    key,
    runId: outcome.run.id,
    status: outcome.run.status,
    firedAt: outcome.run.firedAt,
  });
}
