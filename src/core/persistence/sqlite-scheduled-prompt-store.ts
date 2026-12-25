/**
 * Persistence for operator-defined scheduled prompts.
 *
 * Kept in its own store rather than folded into `org_goals`: a goal schedules
 * org tasks, while a scheduled prompt produces a board card the operator can
 * read and review. Sharing one table would blur those two delivery models.
 */
import type { DatabaseSync } from 'node:sqlite';
import { isRunFailureKind, type RunFailureKind } from '../org/run-failure.js';
import {
  assertDayRule,
  normalizeCreateInput,
  normalizeCronExpression,
  normalizeDayOfMonth,
  normalizeGroup,
  normalizeIntervalMinutes,
  normalizeRuntime,
  normalizeTags,
  normalizeTimezone,
  normalizeWeekdays,
  type CreateScheduledPromptInput,
  type ScheduledPrompt,
  type UpdateScheduledPromptInput,
} from '../org/scheduled-prompts.js';
import {
  eventKey as computeEventKey,
  normalizeEventName,
  normalizeTriggerKind,
  type ScheduledEvent,
  type ScheduledTriggerKind,
} from '../org/scheduled-triggers.js';

type Row = Record<string, unknown>;

/**
 * How one run came about. `manual` is an operator pressing "run now", `event`
 * is a domain event and `webhook` is an inbound HTTP occurrence; none of those
 * is the wall clock.
 */
export type ScheduledPromptRunTrigger = 'schedule' | 'manual' | 'event' | 'webhook';

/**
 * Where one run stands.
 *
 * `running` is written when the fire starts, so the operator sees that
 * something is happening instead of an empty history until the runtime
 * answers. A process that dies mid-run leaves the row `running`; the boot
 * reconcile turns it into `failed` with the `interrupted` kind.
 */
export type ScheduledRunStatus = 'running' | 'done' | 'failed';

const parseWeekdays = (value: unknown): number[] | undefined => {
  if (typeof value !== 'string' || value === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    const days = parsed.filter((day): day is number => typeof day === 'number' && Number.isInteger(day));
    return days.length > 0 ? days : undefined;
  } catch {
    return undefined;
  }
};

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const optionalInt = (value: unknown): number | undefined =>
  value === null || value === undefined || value === '' ? undefined : Number(value);

const parseTags = (value: unknown): string[] | undefined => {
  if (typeof value !== 'string' || value === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    const tags = parsed.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '');
    return tags.length > 0 ? tags : undefined;
  } catch {
    return undefined;
  }
};

function rowToPrompt(row: Row): ScheduledPrompt {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    prompt: String(row.prompt),
    assignee: String(row.assignee),
    repo: optionalText(row.repo),
    runtime: optionalText(row.runtime),
    triggerKind: row.trigger_kind === 'event' ? 'event' : row.trigger_kind === 'webhook' ? 'webhook' : 'schedule',
    eventName: optionalText(row.event_name),
    hourLocal: Number(row.hour_local),
    minuteLocal: Number(row.minute_local),
    timezone: String(row.timezone),
    weekdays: parseWeekdays(row.weekdays_json),
    dayOfMonth: optionalInt(row.day_of_month),
    intervalMinutes: optionalInt(row.interval_minutes),
    cronExpression: optionalText(row.cron_expression),
    group: optionalText(row.group_name),
    tags: parseTags(row.tags_json),
    skipHolidays: Number(row.skip_holidays) === 1 ? true : undefined,
    enabled: Number(row.enabled) === 1,
    lastFiredKey: optionalText(row.last_fired_key),
    lastFiredAt: optionalText(row.last_fired_at),
    lastCardId: optionalText(row.last_card_id),
    lastError: optionalText(row.last_error),
    runningSince: optionalText(row.running_since),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** One fire of a prompt, scheduled or manual. The card is the result. */
export interface ScheduledPromptRun {
  id: string;
  promptId: string;
  firedAt: string;
  windowKey?: string | undefined;
  /** Legacy card id from before 0029; scheduled runs answer with text now. */
  cardId?: string | undefined;
  error?: string | undefined;
  /** Why it failed, so two failures that need opposite fixes look different. */
  failureKind?: RunFailureKind | undefined;
  /** The answer the runtime printed. Empty for failures and legacy card runs. */
  output?: string | undefined;
  runtime?: string | undefined;
  durationMs?: number | undefined;
  trigger: ScheduledPromptRunTrigger;
  /** `running` while the runtime works; `done`/`failed` once it settles. */
  status: ScheduledRunStatus;
}

export interface RecordRunInput {
  promptId: string;
  firedAt: string;
  windowKey?: string | undefined;
  cardId?: string | undefined;
  error?: string | undefined;
  failureKind?: RunFailureKind | undefined;
  output?: string | undefined;
  runtime?: string | undefined;
  durationMs?: number | undefined;
  trigger: ScheduledPromptRunTrigger;
  /** Defaults to `done`; a fire writes `running` first and settles the row later. */
  status?: ScheduledRunStatus | undefined;
}

export const SCHEDULED_EVENT_DELIVERY_STATUSES = ['queued', 'running', 'done', 'failed', 'dropped', 'cancelled'] as const;
export type ScheduledEventDeliveryStatus = (typeof SCHEDULED_EVENT_DELIVERY_STATUSES)[number];

export const DEFAULT_EVENT_SETTLED_RETENTION_MS = 86_400_000;

export interface ScheduledEventDelivery {
  id: string;
  promptId: string;
  eventKey: string;
  eventName: string;
  event: ScheduledEvent;
  status: ScheduledEventDeliveryStatus;
  notBefore: string;
  attempts: number;
  enqueuedAt: string;
  updatedAt: string;
  settledAt?: string | undefined;
  lastError?: string | undefined;
}

export interface EnqueueEventDeliveryInput {
  promptId: string;
  event: ScheduledEvent;
  notBefore: string;
  status?: 'queued' | 'dropped' | undefined;
  lastError?: string | undefined;
  nowIso: string;
}

export interface UpdateEventDeliveryPatch {
  status?: ScheduledEventDeliveryStatus | undefined;
  notBefore?: string | undefined;
  lastError?: string | null | undefined;
  incrementAttempts?: boolean | undefined;
}

/**
 * Outcome of cancelling one delivery (6.5). Only a `queued` row can be
 * cancelled: a `running` delivery already has a runtime call in flight and
 * terminal rows are immutable history.
 */
export type CancelEventDeliveryOutcome =
  | { kind: 'cancelled'; delivery: ScheduledEventDelivery }
  | { kind: 'not-cancellable'; delivery: ScheduledEventDelivery }
  | { kind: 'not-found' };

export interface ScheduledPromptStore {
  list(organizationId?: string): ScheduledPrompt[];
  get(id: string): ScheduledPrompt | undefined;
  create(input: CreateScheduledPromptInput, now: Date): ScheduledPrompt;
  update(id: string, patch: UpdateScheduledPromptInput, now: Date): ScheduledPrompt;
  delete(id: string): boolean;
  markFired(
    id: string,
    fired: { key: string; at: string; cardId?: string; error?: string },
  ): void;
  /**
   * Record a manual run. Unlike markFired it leaves `last_fired_key` alone:
   * pressing "run now" must not swallow the scheduled window later that day.
   */
  recordManualRun(id: string, ran: { at: string; cardId?: string; error?: string }): void;
  /** Append to the prompt's run history. Never throws on a missing prompt. */
  recordRun(run: RecordRunInput): ScheduledPromptRun;
  /**
   * Settle a run that was written as `running`: the answer and the timing on
   * success, the error and its class on failure. Returns false when the row is
   * gone (the prompt was deleted while the runtime was still working).
   */
  finishRun(
    runId: string,
    settled: {
      status: 'done' | 'failed';
      output?: string | undefined;
      runtime?: string | undefined;
      durationMs?: number | undefined;
      error?: string | undefined;
      failureKind?: RunFailureKind | undefined;
    },
  ): boolean;
  /** Mark the prompt as having a fire in flight, so the list can say "running". */
  markRunning(id: string, running: { at: string }): void;
  /** Clear the in-flight marker when the fire settles. */
  clearRunning(id: string): void;
  /**
   * Runs left `running` by a process that died cannot finish. Turn them into
   * failed runs with the `interrupted` class and clear the in-flight markers.
   * Returns how many rows were reconciled; boot calls it once.
   */
  reconcileInterruptedRuns(): number;
  /**
   * Drop run rows whose prompt no longer exists; returns how many went away.
   * Deleting a prompt already cascades, so this only repairs damage from before
   * that existed — but it is cheap and idempotent, so boot calls it once.
   */
  deleteOrphans(): number;
  /** Newest first. */
  listRuns(promptId: string, limit?: number): ScheduledPromptRun[];
  /**
   * One run by id. Export needs it because listRuns is windowed: a run older
   * than the window would otherwise 404 on a perfectly valid id.
   */
  getRun(promptId: string, runId: string): ScheduledPromptRun | undefined;
  /**
   * Find a run by its prompt-level window key. Inbound webhooks use this to
   * answer a repeated Idempotency-Key with the run it already produced.
   */
  findRunByWindowKey(promptId: string, windowKey: string): ScheduledPromptRun | undefined;
  /**
   * Durable event delivery queue (6.3 / P4-36). One row per (prompt, occurrence)
   * keyed by UNIQUE(prompt_id, event_key): repeated arrivals return the existing
   * row with `created: false` and never re-arm a settled delivery.
   */
  enqueueEventDelivery(input: EnqueueEventDeliveryInput): { delivery: ScheduledEventDelivery; created: boolean };
  getEventDelivery(promptId: string, eventKey: string): ScheduledEventDelivery | undefined;
  /** Insertion order (rowid ASC on SQLite). */
  listEventDeliveries(promptId?: string): ScheduledEventDelivery[];
  listDueEventDeliveries(nowIso: string, limit?: number): ScheduledEventDelivery[];
  countPendingEventDeliveries(promptId: string): number;
  updateEventDelivery(id: string, patch: UpdateEventDeliveryPatch, nowIso: string): void;
  /**
   * Cancel one queued delivery (6.5): it settles as `cancelled` with
   * `settled_at = nowIso`, is never picked by a later drain, and frees its
   * queue slot. A `running`/terminal row is reported as not cancellable.
   */
  cancelEventDelivery(promptId: string, deliveryId: string, nowIso: string): CancelEventDeliveryOutcome;
  /** Cancel every `queued` delivery of one prompt; returns how many moved. */
  cancelQueuedEventDeliveries(promptId: string, nowIso: string): number;
  /**
   * Boot recovery AFTER `reconcileInterruptedRuns()`: requeue `running` rows,
   * drop orphan rows and prune settled rows older than retention.
   */
  reconcileEventDeliveries(nowIso: string, settledRetentionMs?: number): { requeued: number; pruned: number };
}

let counter = 0;

function newId(now: Date): string {
  counter = (counter + 1) % 1_296_000;
  return `sp-${now.getTime().toString(36)}-${counter.toString(36).padStart(4, '0')}`;
}

/**
 * The event name a patched prompt ends up with.
 *
 * Switching the trigger type has to move the name with it: a prompt that turns
 * into an event prompt without a name would never fire, and one that turns
 * back into a schedule prompt would keep a name nothing reads.
 */
function resolveEventName(
  current: ScheduledPrompt,
  patch: UpdateScheduledPromptInput,
  triggerKind: ScheduledTriggerKind,
): string | undefined {
  if (patch.eventName === null) {
    if (triggerKind === 'event') throw new Error('eventName is required for event triggers');
    return undefined;
  }
  if (patch.eventName !== undefined) return normalizeEventName(patch.eventName, triggerKind);
  if (triggerKind !== current.triggerKind) {
    if (triggerKind === 'event') throw new Error('eventName is required for event triggers');
    return undefined;
  }
  return current.eventName;
}

function applyUpdate(current: ScheduledPrompt, patch: UpdateScheduledPromptInput): Omit<ScheduledPrompt, 'id' | 'createdAt' | 'updatedAt'> {
  const name = patch.name === undefined ? current.name : String(patch.name).trim();
  if (name === '') throw new Error('name is required');
  const prompt = patch.prompt === undefined ? current.prompt : String(patch.prompt).trim();
  if (prompt === '') throw new Error('prompt is required');
  const assignee = patch.assignee === undefined ? current.assignee : String(patch.assignee).trim();

  const runtime = patch.runtime === undefined
    ? current.runtime
    : patch.runtime === null || String(patch.runtime).trim() === ''
      ? undefined
      : normalizeRuntime(patch.runtime);

  const repo = patch.repo === undefined
    ? current.repo
    : patch.repo === null || String(patch.repo).trim() === ''
      ? undefined
      : String(patch.repo).trim();

  const hourLocal = patch.hourLocal === undefined ? current.hourLocal : Number(patch.hourLocal);
  if (!Number.isInteger(hourLocal) || hourLocal < 0 || hourLocal > 23) {
    throw new Error('hourLocal must be an integer between 0 and 23');
  }
  const minuteLocal = patch.minuteLocal === undefined ? current.minuteLocal : Number(patch.minuteLocal);
  if (!Number.isInteger(minuteLocal) || minuteLocal < 0 || minuteLocal > 59) {
    throw new Error('minuteLocal must be an integer between 0 and 59');
  }

  const triggerKind = patch.triggerKind === undefined
    ? current.triggerKind
    : normalizeTriggerKind(patch.triggerKind);
  const weekdays = patch.weekdays === undefined ? current.weekdays : normalizeWeekdays(patch.weekdays);
  const dayOfMonth = patch.dayOfMonth === undefined ? current.dayOfMonth : normalizeDayOfMonth(patch.dayOfMonth);
  const intervalMinutes = patch.intervalMinutes === undefined
    ? current.intervalMinutes
    : normalizeIntervalMinutes(patch.intervalMinutes);
  const cronExpression = patch.cronExpression === undefined
    ? current.cronExpression
    : normalizeCronExpression(patch.cronExpression);
  assertDayRule(weekdays, dayOfMonth, intervalMinutes, cronExpression);

  return {
    organizationId: current.organizationId,
    name,
    prompt,
    assignee,
    repo,
    runtime,
    triggerKind,
    eventName: resolveEventName(current, patch, triggerKind),
    hourLocal,
    minuteLocal,
    timezone: patch.timezone === undefined ? current.timezone : normalizeTimezone(patch.timezone),
    weekdays,
    dayOfMonth,
    intervalMinutes,
    cronExpression,
    group: patch.group === undefined ? current.group : normalizeGroup(patch.group),
    tags: patch.tags === undefined ? current.tags : normalizeTags(patch.tags),
    skipHolidays: patch.skipHolidays === undefined
      ? current.skipHolidays
      : patch.skipHolidays === true ? true : undefined,
    enabled: patch.enabled === undefined ? current.enabled : Boolean(patch.enabled),
    lastFiredKey: current.lastFiredKey,
    lastFiredAt: current.lastFiredAt,
    lastCardId: current.lastCardId,
    lastError: current.lastError,
    // An in-flight fire is not something a patch may clear.
    runningSince: current.runningSince,
  };
}

/**
 * Runs kept per prompt. A daily prompt writes ~365 rows a year at under 1 KB
 * each, so this is a leak stopper rather than a capacity lever — but a run row
 * is only interesting while the answer is still something you might compare
 * against, and nobody scrolls 500 entries.
 */
export const DEFAULT_PROMPT_RUN_KEEP = 200;

export interface ScheduledPromptStoreOptions {
  /**
   * How many runs to keep per prompt. Older rows are trimmed on write, so the
   * table cannot grow without bound on an unattended process.
   */
  keepRuns?: number | undefined;
}

export class SqliteScheduledPromptStore implements ScheduledPromptStore {
  private readonly keepRuns: number;

  constructor(
    private readonly db: DatabaseSync,
    options: ScheduledPromptStoreOptions = {},
  ) {
    this.keepRuns =
      options.keepRuns !== undefined && Number.isFinite(options.keepRuns) && options.keepRuns > 0
        ? Math.floor(options.keepRuns)
        : DEFAULT_PROMPT_RUN_KEEP;
  }

  list(organizationId?: string): ScheduledPrompt[] {
    const rows = organizationId
      ? this.db
        .prepare('SELECT * FROM scheduled_prompts WHERE organization_id = ? ORDER BY hour_local, minute_local, name')
        .all(organizationId)
      : this.db
        .prepare('SELECT * FROM scheduled_prompts ORDER BY hour_local, minute_local, name')
        .all();
    return (rows as Row[]).map(rowToPrompt);
  }

  get(id: string): ScheduledPrompt | undefined {
    const row = this.db.prepare('SELECT * FROM scheduled_prompts WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToPrompt(row) : undefined;
  }

  create(input: CreateScheduledPromptInput, now: Date): ScheduledPrompt {
    const normalized = normalizeCreateInput(input);
    const timestamp = now.toISOString();
    const prompt: ScheduledPrompt = {
      ...normalized,
      id: newId(now),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.db
      .prepare(
        `INSERT INTO scheduled_prompts (
          id, organization_id, name, prompt, assignee, repo, runtime,
          trigger_kind, event_name,
          hour_local, minute_local, timezone, weekdays_json, day_of_month, interval_minutes, cron_expression, enabled,
          group_name, tags_json, skip_holidays,
          last_fired_key, last_fired_at, last_card_id, last_error,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        prompt.id,
        prompt.organizationId,
        prompt.name,
        prompt.prompt,
        prompt.assignee,
        prompt.repo ?? null,
        prompt.runtime ?? null,
        prompt.triggerKind,
        prompt.eventName ?? null,
        prompt.hourLocal,
        prompt.minuteLocal,
        prompt.timezone,
        prompt.weekdays ? JSON.stringify(prompt.weekdays) : null,
        prompt.dayOfMonth ?? null,
        prompt.intervalMinutes ?? null,
        prompt.cronExpression ?? null,
        prompt.enabled ? 1 : 0,
        prompt.group ?? null,
        prompt.tags ? JSON.stringify(prompt.tags) : null,
        prompt.skipHolidays ? 1 : 0,
        timestamp,
        timestamp,
      );
    return prompt;
  }

  update(id: string, patch: UpdateScheduledPromptInput, now: Date): ScheduledPrompt {
    const current = this.get(id);
    if (!current) throw new Error(`scheduled prompt not found: ${id}`);
    const next = applyUpdate(current, patch);
    const timestamp = now.toISOString();
    this.db
      .prepare(
        `UPDATE scheduled_prompts SET
          name = ?, prompt = ?, assignee = ?, repo = ?, runtime = ?,
          trigger_kind = ?, event_name = ?,
          hour_local = ?, minute_local = ?, timezone = ?, weekdays_json = ?, day_of_month = ?, interval_minutes = ?, cron_expression = ?,
          enabled = ?, group_name = ?, tags_json = ?, skip_holidays = ?,
          last_fired_key = ?, last_fired_at = ?, last_card_id = ?,
          last_error = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        next.name,
        next.prompt,
        next.assignee,
        next.repo ?? null,
        next.runtime ?? null,
        next.triggerKind,
        next.eventName ?? null,
        next.hourLocal,
        next.minuteLocal,
        next.timezone,
        next.weekdays ? JSON.stringify(next.weekdays) : null,
        next.dayOfMonth ?? null,
        next.intervalMinutes ?? null,
        next.cronExpression ?? null,
        next.enabled ? 1 : 0,
        next.group ?? null,
        next.tags ? JSON.stringify(next.tags) : null,
        next.skipHolidays ? 1 : 0,
        next.lastFiredKey ?? null,
        next.lastFiredAt ?? null,
        next.lastCardId ?? null,
        next.lastError ?? null,
        timestamp,
        id,
      );
    return { ...next, id, createdAt: current.createdAt, updatedAt: timestamp } as ScheduledPrompt;
  }

  delete(id: string): boolean {
    // Cascade: a run row without its prompt is unreachable from every surface
    // (the page lists runs per prompt), so leaving it is a table that only
    // grows. Three such rows had already accumulated before this existed.
    this.db.prepare('DELETE FROM scheduled_prompt_runs WHERE prompt_id = ?').run(id);
    this.db.prepare('DELETE FROM scheduled_event_deliveries WHERE prompt_id = ?').run(id);
    const result = this.db.prepare('DELETE FROM scheduled_prompts WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  /**
   * Drop run rows whose prompt no longer exists. Cheap, idempotent, and safe to
   * call on boot: it repairs damage done before the cascade existed.
   */
  deleteOrphans(): number {
    const result = this.db
      .prepare('DELETE FROM scheduled_prompt_runs WHERE prompt_id NOT IN (SELECT id FROM scheduled_prompts)')
      .run();
    return Number(result.changes) || 0;
  }

  markFired(
    id: string,
    fired: { key: string; at: string; cardId?: string; error?: string },
  ): void {
    this.db
      .prepare(
        `UPDATE scheduled_prompts SET
          last_fired_key = ?, last_fired_at = ?, last_card_id = ?, last_error = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        fired.key,
        fired.at,
        fired.cardId ?? null,
        fired.error ?? null,
        fired.at,
        id,
      );
  }

  recordManualRun(id: string, ran: { at: string; cardId?: string; error?: string }): void {
    this.db
      .prepare(
        `UPDATE scheduled_prompts SET
          last_fired_at = ?, last_card_id = ?, last_error = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(ran.at, ran.cardId ?? null, ran.error ?? null, ran.at, id);
  }

  recordRun(run: RecordRunInput): ScheduledPromptRun {
    const id = `spr-${Date.parse(run.firedAt).toString(36)}-${String(++counter).padStart(4, '0')}`;
    this.db
      .prepare(
        `INSERT INTO scheduled_prompt_runs
          (id, prompt_id, fired_at, window_key, card_id, error, failure_kind, output, runtime, duration_ms, trigger, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        run.promptId,
        run.firedAt,
        run.windowKey ?? null,
        run.cardId ?? null,
        run.error ?? null,
        run.failureKind ?? null,
        run.output ?? null,
        run.runtime ?? null,
        run.durationMs ?? null,
        run.trigger,
        run.status ?? 'done',
      );
    this.trimRuns(run.promptId);
    return { id, ...run, status: run.status ?? 'done' };
  }

  finishRun(
    runId: string,
    settled: {
      status: 'done' | 'failed';
      output?: string | undefined;
      runtime?: string | undefined;
      durationMs?: number | undefined;
      error?: string | undefined;
      failureKind?: RunFailureKind | undefined;
    },
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE scheduled_prompt_runs SET
          status = ?, output = ?, runtime = ?, duration_ms = ?, error = ?, failure_kind = ?
        WHERE id = ?`,
      )
      .run(
        settled.status,
        settled.output ?? null,
        settled.runtime ?? null,
        settled.durationMs ?? null,
        settled.error ?? null,
        settled.failureKind ?? null,
        runId,
      );
    return Number(result.changes) > 0;
  }

  markRunning(id: string, running: { at: string }): void {
    this.db
      .prepare('UPDATE scheduled_prompts SET running_since = ?, updated_at = ? WHERE id = ?')
      .run(running.at, running.at, id);
  }

  clearRunning(id: string): void {
    this.db
      .prepare('UPDATE scheduled_prompts SET running_since = NULL WHERE id = ?')
      .run(id);
  }

  reconcileInterruptedRuns(): number {
    const message = '进程在运行时退出了，这次运行没有跑完';
    const result = this.db
      .prepare(
        `UPDATE scheduled_prompt_runs SET
          status = 'failed', error = ?, failure_kind = 'interrupted'
        WHERE status = 'running'`,
      )
      .run(message);
    this.db.prepare('UPDATE scheduled_prompts SET running_since = NULL').run();
    return Number(result.changes) || 0;
  }

  /** Keep the newest `keepRuns` rows of one prompt; ties break on insertion order. */
  private trimRuns(promptId: string): void {
    this.db
      .prepare(
        `DELETE FROM scheduled_prompt_runs
         WHERE prompt_id = ?
           AND id NOT IN (
             SELECT id FROM scheduled_prompt_runs
             WHERE prompt_id = ?
             ORDER BY fired_at DESC, rowid DESC
             LIMIT ?
           )`,
      )
      .run(promptId, promptId, this.keepRuns);
  }

  listRuns(promptId: string, limit = 20): ScheduledPromptRun[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduled_prompt_runs
        WHERE prompt_id = ?
        ORDER BY fired_at DESC
        LIMIT ?`,
      )
      .all(promptId, limit) as Row[];
    return rows.map(runFromRow);
  }

  getRun(promptId: string, runId: string): ScheduledPromptRun | undefined {
    const row = this.db
      .prepare('SELECT * FROM scheduled_prompt_runs WHERE prompt_id = ? AND id = ?')
      .get(promptId, runId) as Row | undefined;
    return row ? runFromRow(row) : undefined;
  }

  findRunByWindowKey(promptId: string, windowKey: string): ScheduledPromptRun | undefined {
    const row = this.db
      .prepare('SELECT * FROM scheduled_prompt_runs WHERE prompt_id = ? AND window_key = ? LIMIT 1')
      .get(promptId, windowKey) as Row | undefined;
    return row ? runFromRow(row) : undefined;
  }
  enqueueEventDelivery(input: EnqueueEventDeliveryInput): { delivery: ScheduledEventDelivery; created: boolean } {
    const key = computeEventKey(input.event);
    const status = input.status ?? 'queued';
    const settledAt = status === 'dropped' ? input.nowIso : null;
    const id = newDeliveryId(input.nowIso);
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO scheduled_event_deliveries
          (id, prompt_id, event_key, event_name, event_json, status, not_before, attempts, enqueued_at, updated_at, settled_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.promptId,
        key,
        input.event.name,
        JSON.stringify(input.event),
        status,
        input.notBefore,
        input.nowIso,
        input.nowIso,
        settledAt,
        input.lastError ?? null,
      );
    if (Number(result.changes) > 0) {
      const delivery = this.getEventDeliveryById(id);
      if (!delivery) throw new Error('inserted event delivery row missing');
      return { delivery, created: true };
    }
    const existing = this.getEventDelivery(input.promptId, key);
    if (!existing) throw new Error('existing event delivery row missing');
    return { delivery: existing, created: false };
  }

  private getEventDeliveryById(id: string): ScheduledEventDelivery | undefined {
    const row = this.db
      .prepare('SELECT * FROM scheduled_event_deliveries WHERE id = ?')
      .get(id) as Row | undefined;
    return row ? deliveryFromRow(row) : undefined;
  }

  getEventDelivery(promptId: string, eventKey: string): ScheduledEventDelivery | undefined {
    const row = this.db
      .prepare('SELECT * FROM scheduled_event_deliveries WHERE prompt_id = ? AND event_key = ?')
      .get(promptId, eventKey) as Row | undefined;
    return row ? deliveryFromRow(row) : undefined;
  }

  listEventDeliveries(promptId?: string): ScheduledEventDelivery[] {
    const rows = (promptId === undefined
      ? this.db.prepare('SELECT * FROM scheduled_event_deliveries ORDER BY rowid ASC').all()
      : this.db.prepare('SELECT * FROM scheduled_event_deliveries WHERE prompt_id = ? ORDER BY rowid ASC').all(promptId)) as Row[];
    return rows.map(deliveryFromRow);
  }

  listDueEventDeliveries(nowIso: string, limit = 100): ScheduledEventDelivery[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduled_event_deliveries
         WHERE status = 'queued' AND not_before <= ?
         ORDER BY not_before ASC, enqueued_at ASC, rowid ASC
         LIMIT ?`,
      )
      .all(nowIso, limit) as Row[];
    return rows.map(deliveryFromRow);
  }

  countPendingEventDeliveries(promptId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM scheduled_event_deliveries
         WHERE prompt_id = ? AND status IN ('queued', 'running')`,
      )
      .get(promptId) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  updateEventDelivery(id: string, patch: UpdateEventDeliveryPatch, nowIso: string): void {
    const current = this.getEventDeliveryById(id);
    if (!current) return;
    const status = patch.status ?? current.status;
    const terminal = isTerminalDeliveryStatus(status);
    const lastError = patch.lastError === null
      ? null
      : patch.lastError !== undefined
        ? patch.lastError
        : current.lastError ?? null;
    this.db
      .prepare(
        `UPDATE scheduled_event_deliveries SET
          status = ?, not_before = ?, attempts = ?, updated_at = ?, settled_at = ?, last_error = ?
         WHERE id = ?`,
      )
      .run(
        status,
        patch.notBefore ?? current.notBefore,
        current.attempts + (patch.incrementAttempts ? 1 : 0),
        nowIso,
        terminal ? nowIso : null,
        lastError,
        id,
      );
  }

  cancelEventDelivery(promptId: string, deliveryId: string, nowIso: string): CancelEventDeliveryOutcome {
    const current = this.getEventDeliveryById(deliveryId);
    if (!current || current.promptId !== promptId) return { kind: 'not-found' };
    if (current.status !== 'queued') return { kind: 'not-cancellable', delivery: current };
    // The WHERE clause repeats status = 'queued' so a cancel can never clobber
    // a delivery that a concurrent drain already moved to running.
    const changed = this.db
      .prepare(
        `UPDATE scheduled_event_deliveries
         SET status = 'cancelled', updated_at = ?, settled_at = ?
         WHERE id = ? AND prompt_id = ? AND status = 'queued'`,
      )
      .run(nowIso, nowIso, deliveryId, promptId).changes;
    const after = this.getEventDeliveryById(deliveryId);
    if (!after) return { kind: 'not-found' };
    if (Number(changed) > 0) return { kind: 'cancelled', delivery: after };
    return { kind: 'not-cancellable', delivery: after };
  }

  cancelQueuedEventDeliveries(promptId: string, nowIso: string): number {
    const changed = this.db
      .prepare(
        `UPDATE scheduled_event_deliveries
         SET status = 'cancelled', updated_at = ?, settled_at = ?
         WHERE prompt_id = ? AND status = 'queued'`,
      )
      .run(nowIso, nowIso, promptId).changes;
    return Number(changed) || 0;
  }

  reconcileEventDeliveries(
    nowIso: string,
    settledRetentionMs = DEFAULT_EVENT_SETTLED_RETENTION_MS,
  ): { requeued: number; pruned: number } {
    const requeued = this.db
      .prepare(
        `UPDATE scheduled_event_deliveries
         SET status = 'queued', not_before = ?, updated_at = ?, settled_at = NULL
         WHERE status = 'running'`,
      )
      .run(nowIso, nowIso).changes;
    const orphanDeleted = this.db
      .prepare('DELETE FROM scheduled_event_deliveries WHERE prompt_id NOT IN (SELECT id FROM scheduled_prompts)')
      .run().changes;
    const cutoff = new Date(Date.parse(nowIso) - settledRetentionMs).toISOString();
    const expiredDeleted = this.db
      .prepare('DELETE FROM scheduled_event_deliveries WHERE settled_at IS NOT NULL AND settled_at < ?')
      .run(cutoff).changes;
    return {
      requeued: Number(requeued) || 0,
      pruned: (Number(orphanDeleted) || 0) + (Number(expiredDeleted) || 0),
    };
  }
}

function isDeliveryStatus(value: unknown): value is ScheduledEventDeliveryStatus {
  return value === 'queued' || value === 'running' || value === 'done' || value === 'failed' || value === 'dropped' || value === 'cancelled';
}

/** Settled rows: history, never re-armed and never picked up by a drain. */
function isTerminalDeliveryStatus(status: ScheduledEventDeliveryStatus): boolean {
  return status === 'done' || status === 'failed' || status === 'dropped' || status === 'cancelled';
}

function deliveryFromRow(row: Row): ScheduledEventDelivery {
  return {
    id: String(row.id),
    promptId: String(row.prompt_id),
    eventKey: String(row.event_key),
    eventName: String(row.event_name),
    event: JSON.parse(String(row.event_json)) as ScheduledEvent,
    status: isDeliveryStatus(row.status) ? row.status : 'queued',
    notBefore: String(row.not_before),
    attempts: typeof row.attempts === 'number' ? row.attempts : 0,
    enqueuedAt: String(row.enqueued_at),
    updatedAt: String(row.updated_at),
    settledAt: optionalText(row.settled_at),
    lastError: optionalText(row.last_error),
  };
}

function newDeliveryId(nowIso: string): string {
  counter = (counter + 1) % 1_296_000;
  return `sed-${new Date(nowIso).getTime().toString(36)}-${counter.toString(36).padStart(4, '0')}`;
}

function runFromRow(row: Row): ScheduledPromptRun {
  return {
    id: String(row.id),
    promptId: String(row.prompt_id),
    firedAt: String(row.fired_at),
    windowKey: optionalText(row.window_key),
    cardId: optionalText(row.card_id),
    error: optionalText(row.error),
    failureKind: isRunFailureKind(row.failure_kind) ? row.failure_kind : undefined,
    output: optionalText(row.output),
    runtime: optionalText(row.runtime),
    durationMs: typeof row.duration_ms === 'number' ? row.duration_ms : undefined,
    trigger: row.trigger === 'manual'
    ? 'manual'
    : row.trigger === 'event'
      ? 'event'
      : row.trigger === 'webhook'
        ? 'webhook'
        : 'schedule',
    status: row.status === 'running' ? 'running' : row.status === 'failed' ? 'failed' : 'done',
  };
}

export class MemoryScheduledPromptStore implements ScheduledPromptStore {
  private readonly prompts = new Map<string, ScheduledPrompt>();
  private readonly runs: ScheduledPromptRun[] = [];
  private readonly deliveries: ScheduledEventDelivery[] = [];
  private readonly keepRuns: number;

  constructor(options: ScheduledPromptStoreOptions = {}) {
    this.keepRuns =
      options.keepRuns !== undefined && Number.isFinite(options.keepRuns) && options.keepRuns > 0
        ? Math.floor(options.keepRuns)
        : DEFAULT_PROMPT_RUN_KEEP;
  }

  list(organizationId?: string): ScheduledPrompt[] {
    const all = [...this.prompts.values()];
    return all
      .filter(prompt => organizationId === undefined || prompt.organizationId === organizationId)
      .sort((a, b) => a.hourLocal - b.hourLocal || a.minuteLocal - b.minuteLocal);
  }

  get(id: string): ScheduledPrompt | undefined {
    return this.prompts.get(id);
  }

  create(input: CreateScheduledPromptInput, now: Date): ScheduledPrompt {
    const normalized = normalizeCreateInput(input);
    const timestamp = now.toISOString();
    const prompt: ScheduledPrompt = {
      ...normalized,
      id: newId(now),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.prompts.set(prompt.id, prompt);
    return prompt;
  }

  update(id: string, patch: UpdateScheduledPromptInput, now: Date): ScheduledPrompt {
    const current = this.prompts.get(id);
    if (!current) throw new Error(`scheduled prompt not found: ${id}`);
    const next = applyUpdate(current, patch);
    const timestamp = now.toISOString();
    const prompt: ScheduledPrompt = { ...next, id, createdAt: current.createdAt, updatedAt: timestamp };
    this.prompts.set(id, prompt);
    return prompt;
  }

  delete(id: string): boolean {
    const existed = this.prompts.delete(id);
    // Cascade, same as the SQLite store: a run without its prompt is
    // unreachable from the page, which lists runs one prompt at a time.
    for (let at = this.runs.length - 1; at >= 0; at -= 1) {
      if (this.runs[at]?.promptId === id) this.runs.splice(at, 1);
    }
    for (let at = this.deliveries.length - 1; at >= 0; at -= 1) {
      if (this.deliveries[at]?.promptId === id) this.deliveries.splice(at, 1);
    }
    return existed;
  }

  deleteOrphans(): number {
    const before = this.runs.length;
    for (let at = this.runs.length - 1; at >= 0; at -= 1) {
      const run = this.runs[at];
      if (run && !this.prompts.has(run.promptId)) this.runs.splice(at, 1);
    }
    return before - this.runs.length;
  }

  markFired(
    id: string,
    fired: { key: string; at: string; cardId?: string; error?: string },
  ): void {
    const current = this.prompts.get(id);
    if (!current) return;
    this.prompts.set(id, {
      ...current,
      lastFiredKey: fired.key,
      lastFiredAt: fired.at,
      lastCardId: fired.cardId ?? current.lastCardId,
      lastError: fired.error ?? undefined,
      updatedAt: fired.at,
    });
  }

  recordManualRun(id: string, ran: { at: string; cardId?: string; error?: string }): void {
    const current = this.prompts.get(id);
    if (!current) return;
    this.prompts.set(id, {
      ...current,
      lastFiredAt: ran.at,
      lastCardId: ran.cardId ?? current.lastCardId,
      lastError: ran.error ?? undefined,
      updatedAt: ran.at,
    });
  }

  finishRun(
    runId: string,
    settled: {
      status: 'done' | 'failed';
      output?: string | undefined;
      runtime?: string | undefined;
      durationMs?: number | undefined;
      error?: string | undefined;
      failureKind?: RunFailureKind | undefined;
    },
  ): boolean {
    const at = this.runs.findIndex(run => run.id === runId);
    if (at < 0) return false;
    const current = this.runs[at]!;
    this.runs[at] = {
      ...current,
      status: settled.status,
      output: settled.output ?? current.output,
      runtime: settled.runtime ?? current.runtime,
      durationMs: settled.durationMs ?? current.durationMs,
      error: settled.error ?? undefined,
      failureKind: settled.failureKind ?? undefined,
    };
    return true;
  }

  markRunning(id: string, running: { at: string }): void {
    const current = this.prompts.get(id);
    if (!current) return;
    this.prompts.set(id, { ...current, runningSince: running.at, updatedAt: running.at });
  }

  clearRunning(id: string): void {
    const current = this.prompts.get(id);
    if (!current) return;
    this.prompts.set(id, { ...current, runningSince: undefined });
  }

  reconcileInterruptedRuns(): number {
    const message = '进程在运行时退出了，这次运行没有跑完';
    let reconciled = 0;
    for (let at = 0; at < this.runs.length; at += 1) {
      const run = this.runs[at];
      if (!run || run.status !== 'running') continue;
      this.runs[at] = { ...run, status: 'failed', error: message, failureKind: 'interrupted' };
      reconciled += 1;
    }
    for (const [id, prompt] of this.prompts) {
      if (prompt.runningSince === undefined) continue;
      this.prompts.set(id, { ...prompt, runningSince: undefined });
    }
    return reconciled;
  }

  recordRun(run: RecordRunInput): ScheduledPromptRun {
    const id = `spr-${Date.parse(run.firedAt).toString(36)}-${String(++counter).padStart(4, '0')}`;
    const record: ScheduledPromptRun = { id, ...run, status: run.status ?? 'done' };
    this.runs.unshift(record);
    // Trim per prompt, not globally: one busy prompt must not evict another's
    // history (the old global cap of 500 did exactly that).
    const mine = this.runs.filter(candidate => candidate.promptId === run.promptId);
    if (mine.length > this.keepRuns) {
      const doomed = new Set(mine.slice(this.keepRuns).map(candidate => candidate.id));
      for (let at = this.runs.length - 1; at >= 0; at -= 1) {
        const candidate = this.runs[at];
        if (candidate && doomed.has(candidate.id)) this.runs.splice(at, 1);
      }
    }
    return record;
  }

  listRuns(promptId: string, limit = 20): ScheduledPromptRun[] {
    return this.runs.filter(run => run.promptId === promptId).slice(0, limit);
  }

  getRun(promptId: string, runId: string): ScheduledPromptRun | undefined {
    return this.runs.find(run => run.promptId === promptId && run.id === runId);
  }

  findRunByWindowKey(promptId: string, windowKey: string): ScheduledPromptRun | undefined {
    return this.runs.find(run => run.promptId === promptId && run.windowKey === windowKey);
  }

  enqueueEventDelivery(input: EnqueueEventDeliveryInput): { delivery: ScheduledEventDelivery; created: boolean } {
    const key = computeEventKey(input.event);
    const existing = this.deliveries.find(row => row.promptId === input.promptId && row.eventKey === key);
    if (existing) return { delivery: copyDelivery(existing), created: false };
    const status = input.status ?? 'queued';
    const row: ScheduledEventDelivery = {
      id: newDeliveryId(input.nowIso),
      promptId: input.promptId,
      eventKey: key,
      eventName: input.event.name,
      event: JSON.parse(JSON.stringify(input.event)) as ScheduledEvent,
      status,
      notBefore: input.notBefore,
      attempts: 0,
      enqueuedAt: input.nowIso,
      updatedAt: input.nowIso,
      settledAt: status === 'dropped' ? input.nowIso : undefined,
      lastError: input.lastError,
    };
    this.deliveries.push(row);
    return { delivery: copyDelivery(row), created: true };
  }

  getEventDelivery(promptId: string, eventKey: string): ScheduledEventDelivery | undefined {
    const row = this.deliveries.find(item => item.promptId === promptId && item.eventKey === eventKey);
    return row ? copyDelivery(row) : undefined;
  }

  listEventDeliveries(promptId?: string): ScheduledEventDelivery[] {
    return this.deliveries
      .filter(item => promptId === undefined || item.promptId === promptId)
      .map(copyDelivery);
  }

  listDueEventDeliveries(nowIso: string, limit = 100): ScheduledEventDelivery[] {
    return this.deliveries
      .filter(item => item.status === 'queued' && item.notBefore <= nowIso)
      .sort((a, b) => a.notBefore.localeCompare(b.notBefore) || a.enqueuedAt.localeCompare(b.enqueuedAt))
      .slice(0, limit)
      .map(copyDelivery);
  }

  countPendingEventDeliveries(promptId: string): number {
    return this.deliveries.filter(item => item.promptId === promptId && (item.status === 'queued' || item.status === 'running')).length;
  }

  updateEventDelivery(id: string, patch: UpdateEventDeliveryPatch, nowIso: string): void {
    const at = this.deliveries.findIndex(item => item.id === id);
    if (at < 0) return;
    const current = this.deliveries[at]!;
    const status = patch.status ?? current.status;
    const terminal = isTerminalDeliveryStatus(status);
    this.deliveries[at] = {
      ...current,
      status,
      notBefore: patch.notBefore ?? current.notBefore,
      attempts: current.attempts + (patch.incrementAttempts ? 1 : 0),
      updatedAt: nowIso,
      settledAt: terminal ? nowIso : undefined,
      lastError: patch.lastError === null ? undefined : patch.lastError !== undefined ? patch.lastError : current.lastError,
    };
  }

  cancelEventDelivery(promptId: string, deliveryId: string, nowIso: string): CancelEventDeliveryOutcome {
    const at = this.deliveries.findIndex(item => item.id === deliveryId && item.promptId === promptId);
    if (at < 0) return { kind: 'not-found' };
    const current = this.deliveries[at]!;
    if (current.status !== 'queued') return { kind: 'not-cancellable', delivery: copyDelivery(current) };
    const next: ScheduledEventDelivery = {
      ...current,
      status: 'cancelled',
      updatedAt: nowIso,
      settledAt: nowIso,
    };
    this.deliveries[at] = next;
    return { kind: 'cancelled', delivery: copyDelivery(next) };
  }

  cancelQueuedEventDeliveries(promptId: string, nowIso: string): number {
    let cancelled = 0;
    for (let at = 0; at < this.deliveries.length; at += 1) {
      const row = this.deliveries[at];
      if (!row || row.promptId !== promptId || row.status !== 'queued') continue;
      this.deliveries[at] = { ...row, status: 'cancelled', updatedAt: nowIso, settledAt: nowIso };
      cancelled += 1;
    }
    return cancelled;
  }

  reconcileEventDeliveries(
    nowIso: string,
    settledRetentionMs = DEFAULT_EVENT_SETTLED_RETENTION_MS,
  ): { requeued: number; pruned: number } {
    let requeued = 0;
    for (let at = 0; at < this.deliveries.length; at += 1) {
      const row = this.deliveries[at];
      if (!row || row.status !== 'running') continue;
      this.deliveries[at] = { ...row, status: 'queued', notBefore: nowIso, updatedAt: nowIso, settledAt: undefined };
      requeued += 1;
    }
    const cutoff = new Date(Date.parse(nowIso) - settledRetentionMs).toISOString();
    let pruned = 0;
    for (let at = this.deliveries.length - 1; at >= 0; at -= 1) {
      const row = this.deliveries[at];
      if (!row) continue;
      const orphan = !this.prompts.has(row.promptId);
      const expired = row.settledAt !== undefined && row.settledAt < cutoff;
      if (orphan || expired) {
        this.deliveries.splice(at, 1);
        pruned += 1;
      }
    }
    return { requeued, pruned };
  }
}

function copyDelivery(row: ScheduledEventDelivery): ScheduledEventDelivery {
  return { ...row, event: { ...row.event } };
}