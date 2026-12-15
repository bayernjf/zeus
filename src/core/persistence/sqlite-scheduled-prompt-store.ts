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
  normalizeRuntime,
  normalizeTimezone,
  normalizeWeekdays,
  type CreateScheduledPromptInput,
  type ScheduledPrompt,
  type UpdateScheduledPromptInput,
} from '../org/scheduled-prompts.js';

type Row = Record<string, unknown>;

const parseWeekdays = (value: unknown): number[] | undefined => {
  if (typeof value !== 'string' || value === '') return undefined;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    const days = parsed.filter((day): day is number => typeof day === 'number' && Number.isInteger(day));
    return days.length > 0 ? days : undefined;
  } catch {
    return undefined;
  }
};

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

function rowToPrompt(row: Row): ScheduledPrompt {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    prompt: String(row.prompt),
    assignee: String(row.assignee),
    repo: optionalText(row.repo),
    runtime: optionalText(row.runtime),
    hourLocal: Number(row.hour_local),
    minuteLocal: Number(row.minute_local),
    timezone: String(row.timezone),
    weekdays: parseWeekdays(row.weekdays_json),
    enabled: Number(row.enabled) === 1,
    lastFiredKey: optionalText(row.last_fired_key),
    lastFiredAt: optionalText(row.last_fired_at),
    lastCardId: optionalText(row.last_card_id),
    lastError: optionalText(row.last_error),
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
  trigger: 'schedule' | 'manual';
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
  trigger: 'schedule' | 'manual';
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
  /** Newest first. */
  listRuns(promptId: string, limit?: number): ScheduledPromptRun[];
  /**
   * One run by id. Export needs it because listRuns is windowed: a run older
   * than the window would otherwise 404 on a perfectly valid id.
   */
  getRun(promptId: string, runId: string): ScheduledPromptRun | undefined;
}

let counter = 0;

function newId(now: Date): string {
  counter = (counter + 1) % 1_296_000;
  return `sp-${now.getTime().toString(36)}-${counter.toString(36).padStart(4, '0')}`;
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

  return {
    organizationId: current.organizationId,
    name,
    prompt,
    assignee,
    repo,
    runtime,
    hourLocal,
    minuteLocal,
    timezone: patch.timezone === undefined ? current.timezone : normalizeTimezone(patch.timezone),
    weekdays: patch.weekdays === undefined ? current.weekdays : normalizeWeekdays(patch.weekdays),
    enabled: patch.enabled === undefined ? current.enabled : Boolean(patch.enabled),
    lastFiredKey: current.lastFiredKey,
    lastFiredAt: current.lastFiredAt,
    lastCardId: current.lastCardId,
    lastError: current.lastError,
  };
}

export class SqliteScheduledPromptStore implements ScheduledPromptStore {
  constructor(private readonly db: DatabaseSync) {}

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
          hour_local, minute_local, timezone, weekdays_json, enabled,
          last_fired_key, last_fired_at, last_card_id, last_error,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        prompt.id,
        prompt.organizationId,
        prompt.name,
        prompt.prompt,
        prompt.assignee,
        prompt.repo ?? null,
        prompt.runtime ?? null,
        prompt.hourLocal,
        prompt.minuteLocal,
        prompt.timezone,
        prompt.weekdays ? JSON.stringify(prompt.weekdays) : null,
        prompt.enabled ? 1 : 0,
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
          hour_local = ?, minute_local = ?, timezone = ?, weekdays_json = ?,
          enabled = ?, last_fired_key = ?, last_fired_at = ?, last_card_id = ?,
          last_error = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        next.name,
        next.prompt,
        next.assignee,
        next.repo ?? null,
        next.runtime ?? null,
        next.hourLocal,
        next.minuteLocal,
        next.timezone,
        next.weekdays ? JSON.stringify(next.weekdays) : null,
        next.enabled ? 1 : 0,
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
    const result = this.db.prepare('DELETE FROM scheduled_prompts WHERE id = ?').run(id);
    return Number(result.changes) > 0;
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
          (id, prompt_id, fired_at, window_key, card_id, error, failure_kind, output, runtime, duration_ms, trigger)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      );
    return { id, ...run };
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
    trigger: row.trigger === 'manual' ? 'manual' : 'schedule',
  };
}

export class MemoryScheduledPromptStore implements ScheduledPromptStore {
  private readonly prompts = new Map<string, ScheduledPrompt>();
  private readonly runs: ScheduledPromptRun[] = [];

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
    return this.prompts.delete(id);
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

  recordRun(run: RecordRunInput): ScheduledPromptRun {
    const id = `spr-${Date.parse(run.firedAt).toString(36)}-${String(++counter).padStart(4, '0')}`;
    const record: ScheduledPromptRun = { id, ...run };
    this.runs.unshift(record);
    if (this.runs.length > 500) this.runs.length = 500;
    return record;
  }

  listRuns(promptId: string, limit = 20): ScheduledPromptRun[] {
    return this.runs.filter(run => run.promptId === promptId).slice(0, limit);
  }

  getRun(promptId: string, runId: string): ScheduledPromptRun | undefined {
    return this.runs.find(run => run.promptId === promptId && run.id === runId);
  }
}