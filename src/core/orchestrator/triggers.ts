/**
 * Run triggers — what starts a DAG run without a human clicking "run".
 *
 * Migrated from the source product's `TriggerService` (server/src/triggers.ts,
 * 259 lines plus its 23-test suite). Five trigger kinds: manual, webhook, cron,
 * event, batch. Configuration lives **inside the dag document** (`dag.triggers`)
 * exactly as it lived inside `graph.triggers` there, so there is one source of
 * truth and no second table to keep in sync; this class only keeps an in-memory
 * index for lookup and rebuilds it from storage on boot.
 *
 * Three behaviours come from security audits and are kept on purpose:
 *
 * - A webhook trigger persisted with an empty or blank secret is never indexed
 *   (`restore` skips it). Such a row is anonymously triggerable, and create-time
 *   validation does not retroactively clean old rows.
 * - A presented webhook secret is compared in constant time over fixed-width
 *   digests, so a wrong-length secret cannot be told apart by how fast it fails.
 * - A webhook timestamp, when present, must sit inside a 5-minute window so a
 *   captured request cannot be replayed later.
 *
 * Where this is deliberately stronger than the source: a trigger with
 * `enabled: false` is neither indexed nor firable. The source stored the flag
 * but never consulted it, so a "disabled" webhook kept firing.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { nextRunAfter } from './cron.js';

/** Allowed clock skew / replay window for a webhook timestamp. */
export const WEBHOOK_TIMESTAMP_WINDOW_MS = 5 * 60 * 1000;

/**
 * Constant-time secret comparison. Both sides are hashed to a fixed-width
 * digest first, so `timingSafeEqual` never sees differing lengths and cannot
 * leak length through an early throw.
 */
export function secretEqual(left: string, right: string): boolean {
  const digestLeft = createHash('sha256').update(left).digest();
  const digestRight = createHash('sha256').update(right).digest();
  return timingSafeEqual(digestLeft, digestRight);
}

/** Thrown by the trigger service; carries an HTTP status for the route layer. */
export class TriggerError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'TriggerError';
    this.status = status;
  }
}

export type TriggerType = 'manual' | 'webhook' | 'cron' | 'event' | 'batch';
export const TRIGGER_TYPES: readonly TriggerType[] = ['manual', 'webhook', 'cron', 'event', 'batch'];

/** For `type: 'event'`: which dag or artifact event starts this run. */
export type TriggerEventSource = { kind: 'graph' | 'artifact'; id: string };

/** For `type: 'batch'`: how the input rows are sourced. */
export type TriggerBatch = {
  source: 'csv' | 'rows';
  path?: string;
  rows?: Record<string, string>[];
};

export type TriggerConfig = {
  id: string;
  type: TriggerType;
  /** Cron expression; required when `type === 'cron'`. */
  cron?: string;
  /** Shared secret compared by the webhook entry; required when `type === 'webhook'`. */
  webhookSecret?: string;
  eventSource?: TriggerEventSource;
  batch?: TriggerBatch;
  /** Defaults to true. A disabled trigger is neither indexed nor firable. */
  enabled?: boolean;
};

/**
 * The container triggers attach to. Only the fields this service touches are
 * named; everything else on the document is carried through untouched on save.
 */
export type TriggerDagDocument = {
  dagId: string;
  name?: string;
  triggers?: TriggerConfig[];
} & Record<string, unknown>;

/** Minimal dag store surface the service needs, so it stays testable. */
export type TriggerDagStore = {
  listDags(): Promise<Array<{ dagId: string }>>;
  getDag(dagId: string): Promise<TriggerDagDocument | null>;
  saveDag(dag: TriggerDagDocument, at: number): Promise<unknown>;
};

export type StartRunFn = (
  dag: TriggerDagDocument,
  opts: { trigger: string; input?: string },
) => Promise<{ runId: string }>;

export type TriggerServiceDeps = {
  store: TriggerDagStore;
  startRun: StartRunFn;
  /** Read a CSV file for a batch trigger. Omitted → CSV batches yield no rows. */
  readCsvText?: (path: string) => string;
  /** Clock injection; defaults to `Date.now`. */
  now?: () => number;
};

/**
 * Validates a trigger at creation time. Returns every issue found rather than
 * the first one, so a form can show them all at once. The source relied on a
 * schema parse; this keeps the same guarantees without pulling the schema in.
 */
export function validateTriggerConfig(value: unknown): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return ['trigger: expected an object'];
  }
  const body = value as Record<string, unknown>;
  const issues: string[] = [];
  if (typeof body['id'] !== 'string' || body['id'].length === 0) issues.push('trigger.id: expected a non-empty string');
  const type = body['type'];
  if (typeof type !== 'string' || !TRIGGER_TYPES.includes(type as TriggerType)) {
    issues.push(`trigger.type: expected one of ${TRIGGER_TYPES.join(' / ')}`);
    return issues;
  }
  if (type === 'cron') {
    if (typeof body['cron'] !== 'string') issues.push('trigger.cron: required for a cron trigger');
    else if (nextRunAfter(body['cron'], new Date(0)) === null) issues.push('trigger.cron: not a valid 5-field expression');
  }
  if (type === 'webhook') {
    const secret = body['webhookSecret'];
    if (typeof secret !== 'string' || secret.trim() === '') {
      issues.push('trigger.webhookSecret: required for a webhook trigger');
    }
  }
  if (type === 'event') {
    const source = body['eventSource'] as Record<string, unknown> | undefined;
    if (!source || typeof source !== 'object') issues.push('trigger.eventSource: required for an event trigger');
    else if (source['kind'] !== 'graph' && source['kind'] !== 'artifact') issues.push('trigger.eventSource.kind: expected graph or artifact');
    else if (typeof source['id'] !== 'string' || source['id'].length === 0) issues.push('trigger.eventSource.id: expected a non-empty string');
  }
  if (type === 'batch') {
    const batch = body['batch'] as Record<string, unknown> | undefined;
    if (!batch || typeof batch !== 'object') issues.push('trigger.batch: required for a batch trigger');
    else if (batch['source'] !== 'csv' && batch['source'] !== 'rows') issues.push('trigger.batch.source: expected csv or rows');
    else if (batch['source'] === 'rows' && !Array.isArray(batch['rows'])) issues.push('trigger.batch.rows: expected an array for source rows');
    else if (batch['source'] === 'csv' && typeof batch['path'] !== 'string') issues.push('trigger.batch.path: required for source csv');
  }
  return issues;
}

/**
 * Manages automatic run triggers. Triggers persist inside the dag document;
 * this service keeps an in-memory index and rebuilds it with `restore()`.
 */
export class TriggerService {
  private readonly index = new Map<string, { dagId: string; trigger: TriggerConfig }>();

  constructor(private readonly deps: TriggerServiceDeps) {}

  private nowMs(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private static isEnabled(trigger: TriggerConfig): boolean {
    return trigger.enabled !== false;
  }

  /** Rebuild the index from persisted dags. Call once at boot. */
  async restore(): Promise<void> {
    let skippedEmptySecret = 0;
    let skippedDisabled = 0;
    for (const summary of await this.deps.store.listDags()) {
      const dag = await this.deps.store.getDag(summary.dagId);
      if (!dag) continue;
      for (const trigger of dag.triggers ?? []) {
        if (!TriggerService.isEnabled(trigger)) {
          skippedDisabled += 1;
          continue;
        }
        // An empty secret is anonymously triggerable — never index it.
        if (trigger.type === 'webhook' && !(trigger.webhookSecret ?? '').trim()) {
          skippedEmptySecret += 1;
          continue;
        }
        this.index.set(trigger.id, { dagId: summary.dagId, trigger });
      }
    }
    // Counts only; no secrets or ids in the log line.
    this.lastRestoreSkips = { skippedEmptySecret, skippedDisabled };
  }

  /** Diagnostics for the boot log: how many triggers were refused, and why. */
  lastRestoreSkips: { skippedEmptySecret: number; skippedDisabled: number } = {
    skippedEmptySecret: 0,
    skippedDisabled: 0,
  };

  list(): TriggerConfig[] {
    return [...this.index.values()].map((entry) => entry.trigger);
  }

  get(triggerId: string): TriggerConfig | undefined {
    return this.index.get(triggerId)?.trigger;
  }

  listByGraph(dagId: string): TriggerConfig[] {
    return this.list().filter((trigger) => this.index.get(trigger.id)?.dagId === dagId);
  }

  /** Alias kept for callers migrating from the source product's naming. */
  listByDag(dagId: string): TriggerConfig[] {
    return this.listByGraph(dagId);
  }

  /**
   * Cron trigger id → next fire time (epoch ms), for the UI. Only cron triggers
   * appear; an empty or invalid expression maps to null.
   */
  nextRunMap(dagId?: string): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    const list = dagId === undefined ? this.list() : this.listByGraph(dagId);
    const from = new Date(this.nowMs());
    for (const trigger of list) {
      if (trigger.type === 'cron' && trigger.cron) {
        out[trigger.id] = nextRunAfter(trigger.cron, from)?.getTime() ?? null;
      }
    }
    return out;
  }

  /** Create or update a trigger on a dag, persisting the dag document. */
  async upsert(dagId: string, trigger: TriggerConfig): Promise<TriggerConfig> {
    const dag = await this.deps.store.getDag(dagId);
    if (!dag) throw new TriggerError('dag not found', 404);
    const triggers = (dag.triggers ?? []).filter((entry) => entry.id !== trigger.id);
    triggers.push(trigger);
    await this.deps.store.saveDag({ ...dag, triggers }, this.nowMs());
    // A disabled or secretless webhook never enters the index, so it also can
    // never be fired by id afterwards.
    const indexable =
      TriggerService.isEnabled(trigger) &&
      !(trigger.type === 'webhook' && !(trigger.webhookSecret ?? '').trim());
    if (indexable) this.index.set(trigger.id, { dagId, trigger });
    else this.index.delete(trigger.id);
    return trigger;
  }

  async remove(dagId: string, triggerId: string): Promise<void> {
    const dag = await this.deps.store.getDag(dagId);
    if (!dag) return;
    const triggers = (dag.triggers ?? []).filter((entry) => entry.id !== triggerId);
    await this.deps.store.saveDag({ ...dag, triggers }, this.nowMs());
    this.index.delete(triggerId);
  }

  /** Fire a trigger by id, optionally with a payload (string → input verbatim). */
  async fire(triggerId: string, payload?: unknown, dagId?: string): Promise<{ runId: string }> {
    const entry = this.index.get(triggerId);
    if (!entry || (dagId !== undefined && entry.dagId !== dagId)) {
      throw new TriggerError('trigger not found', 404);
    }
    const dag = await this.deps.store.getDag(entry.dagId);
    if (!dag) throw new TriggerError('dag not found', 404);
    const input = payloadToInput(payload);
    return this.deps.startRun(dag, input === undefined ? { trigger: triggerId } : { trigger: triggerId, input });
  }

  /**
   * Validate a webhook secret for a dag, then fire the matching webhook
   * trigger. `timestampMs` (from the request header) is checked against the
   * replay window when supplied. Empty secrets are rejected outright so they
   * can never match.
   */
  async fireWebhook(
    dagId: string,
    secret: string,
    payload?: unknown,
    timestampMs?: number,
  ): Promise<{ runId: string }> {
    if (!secret || !secret.trim()) throw new TriggerError('invalid webhook secret', 401);
    if (timestampMs !== undefined) {
      const age = this.nowMs() - timestampMs;
      if (!Number.isFinite(age) || Math.abs(age) > WEBHOOK_TIMESTAMP_WINDOW_MS) {
        throw new TriggerError('webhook timestamp missing or outside the allowed replay window', 401);
      }
    }
    const candidate = this.listByGraph(dagId).find(
      (trigger) => trigger.type === 'webhook' && secretEqual(trigger.webhookSecret ?? '', secret),
    );
    if (!candidate) throw new TriggerError('invalid webhook secret', 401);
    return this.fire(candidate.id, payload, dagId);
  }

  /**
   * Fire event triggers subscribed to a dag finishing. Only a successful finish
   * counts; the engine's success state is `done`, and the source product used
   * the same string rather than a nominal "completed".
   */
  async onDagFinished(dagId: string, status: string): Promise<void> {
    if (status !== 'done') return;
    const matches = this.list().filter(
      (trigger) => trigger.type === 'event' && trigger.eventSource?.kind === 'graph' && trigger.eventSource.id === dagId,
    );
    await Promise.all(matches.map((trigger) => this.fire(trigger.id)));
  }

  /** Alias kept for callers migrating from the source product's naming. */
  async onGraphFinished(dagId: string, status: string): Promise<void> {
    return this.onDagFinished(dagId, status);
  }

  /** Fire event triggers subscribed to a produced artifact. */
  async onArtifact(artifactId: string): Promise<void> {
    const matches = this.list().filter(
      (trigger) =>
        trigger.type === 'event' && trigger.eventSource?.kind === 'artifact' && trigger.eventSource.id === artifactId,
    );
    await Promise.all(matches.map((trigger) => this.fire(trigger.id)));
  }

  /**
   * Batch trigger: one dag run per input row. Rows come from the trigger's
   * `batch` config, or an explicit payload array (a webhook body, say).
   * Concurrency is bounded so a large batch cannot flood the worker pool.
   */
  async fireBatch(triggerId: string, payload?: unknown, concurrency = 4): Promise<string[]> {
    const entry = this.index.get(triggerId);
    if (!entry) throw new TriggerError('trigger not found', 404);
    const trigger = entry.trigger;
    if (trigger.type !== 'batch') throw new TriggerError('trigger is not a batch trigger', 400);
    const dag = await this.deps.store.getDag(entry.dagId);
    if (!dag) throw new TriggerError('dag not found', 404);

    const rows = this.resolveRows(trigger, payload);
    const runIds: string[] = [];
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < rows.length) {
        const row = rows[cursor];
        cursor += 1;
        if (!row) continue;
        const { runId } = await this.deps.startRun(dag, { trigger: triggerId, input: JSON.stringify(row) });
        runIds.push(runId);
      }
    };
    const poolSize = Math.min(Math.max(concurrency, 1), rows.length || 1);
    await Promise.all(Array.from({ length: poolSize }, () => worker()));
    return runIds;
  }

  private resolveRows(trigger: TriggerConfig, payload: unknown): Record<string, string>[] {
    if (Array.isArray(payload)) return payload as Record<string, string>[];
    const batch = trigger.batch;
    if (!batch) return [];
    if (batch.rows) return batch.rows;
    if (batch.source === 'csv' && batch.path && this.deps.readCsvText) {
      try {
        // The path is operator-authored: the caller owns the fs guard, this
        // service only parses what it is handed.
        return parseCsv(this.deps.readCsvText(batch.path));
      } catch {
        return [];
      }
    }
    return [];
  }
}

function payloadToInput(payload: unknown): string | undefined {
  if (payload === null || payload === undefined) return undefined;
  return typeof payload === 'string' ? payload : JSON.stringify(payload);
}

/**
 * Minimal CSV reader: the first line is the header, each later line becomes a
 * record keyed by it. No quoted-comma handling — the same limitation the source
 * product shipped with, kept explicit rather than silently "fixed" halfway.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  const headerLine = lines[0];
  if (!headerLine) return [];
  const headers = headerLine.split(',').map((header) => header.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split(',');
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = (cells[index] ?? '').trim();
    });
    return row;
  });
}
