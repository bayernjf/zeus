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
  normalizeCreateInput,
  normalizeGroup,
  normalizeRuntime,
  normalizeTags,
  normalizeTimezone,
  normalizeWeekdays,
  type CreateScheduledPromptInput,
  type ScheduledPrompt,
  type UpdateScheduledPromptInput,
} from '../org/scheduled-prompts.js';
import {
  normalizeEventName,
  normalizeTriggerKind,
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
    weekdays: patch.weekdays === undefined ? current.weekdays : normalizeWeekdays(patch.weekdays),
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
          hour_local, minute_local, timezone, weekdays_json, enabled,
          group_name, tags_json, skip_holidays,
          last_fired_key, last_fired_at, last_card_id, last_error,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`,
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
          hour_local = ?, minute_local = ?, timezone = ?, weekdays_json = ?,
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
}