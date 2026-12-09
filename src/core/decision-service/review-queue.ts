/**
 * Review queue — the read side of pending halts.
 *
 * agent-world's `reviews.ts` exposed `listPendingReviews(db, userId, {limit,
 * offset, now})`: FIFO by halt time, `waitingMs` measured against the caller's
 * clock, a full `total` alongside the page, and each row carrying the graph and
 * node names so an operator can tell what they are looking at.
 *
 * zeus already had the queue's storage half (`DecisionService.listHalts`), but
 * it returns every blocked halt with no paging, no wait time, no names, and no
 * kind grouping. This module is only that pure layer: given the records, order
 * them, page them, time them, and name them. It writes nothing and owns no
 * store, so the same function serves an HTTP route, a CLI, or a test.
 */

import type { DecisionRecord, HaltKind } from './types.js';

/** Row as an operator sees it in the queue. */
export interface ReviewQueueRow {
  decisionId: string;
  runId: string;
  dagId: string;
  nodeId: string | null;
  kind: HaltKind;
  /** Why the run parked; empty string rather than null, so tables never show "null". */
  reason: string;
  /** Truncated text awaiting the decision, or null when the halt carried none. */
  content: string | null;
  /** How long this has waited, against the caller's clock. Never negative. */
  waitingMs: number;
  /** ISO timestamp the halt was recorded. */
  createdAt: string;
  dagName?: string;
  nodeName?: string;
}

export interface ReviewQueuePage {
  rows: ReviewQueueRow[];
  /** Pending halts after kind filtering, before paging. */
  total: number;
  /** Pending halts per kind before kind filtering — the badge counts. */
  byKind: Record<HaltKind, number>;
  /** Clamped paging actually applied, so a caller can echo it back. */
  limit: number;
  offset: number;
}

export interface ReviewQueueOptions {
  /** Caller's clock: ISO string or epoch ms. Defaults to `Date.now()`. */
  now?: string | number;
  /** Page size, default 50, clamped to 1..200. */
  limit?: number;
  /** Rows to skip, default 0. */
  offset?: number;
  /** Only this kind. */
  kind?: HaltKind;
  /** Resolve display names; the store has ids only. */
  names?: (halt: { dagId: string; nodeId: string | null }) => { dagName?: string; nodeName?: string };
}

export const REVIEW_QUEUE_DEFAULT_LIMIT = 50;
export const REVIEW_QUEUE_MAX_LIMIT = 200;

function toMillis(value: string | number | undefined): number {
  if (value === undefined) return Date.now();
  if (typeof value === 'number') return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

const EMPTY_BY_KIND: Record<HaltKind, number> = { human: 0, tool: 0, gate: 0, degraded: 0 };

/**
 * Build one page of the pending-review queue.
 *
 * Oldest first, because the run that has waited longest is the one blocking a
 * delivery. Two halts recorded in the same millisecond fall back to decision id
 * so paging is stable and never skips or repeats a row.
 */
export function buildReviewQueue(
  records: readonly DecisionRecord[],
  opts: ReviewQueueOptions = {},
): ReviewQueuePage {
  const pending = records
    .filter((record) => record.kind === 'halt' && record.status === 'blocked' && record.halt !== undefined)
    .sort((a, b) => {
      const delta = toMillis(a.createdAt) - toMillis(b.createdAt);
      return delta !== 0 ? delta : a.id.localeCompare(b.id);
    });

  const byKind: Record<HaltKind, number> = { ...EMPTY_BY_KIND };
  for (const record of pending) {
    const halt = record.halt;
    if (halt) byKind[halt.kind] = (byKind[halt.kind] ?? 0) + 1;
  }

  const selected = opts.kind === undefined ? pending : pending.filter((record) => record.halt?.kind === opts.kind);

  const limit = Math.min(
    REVIEW_QUEUE_MAX_LIMIT,
    Math.max(1, Math.floor(opts.limit ?? REVIEW_QUEUE_DEFAULT_LIMIT)),
  );
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const nowMs = toMillis(opts.now);

  const rows: ReviewQueueRow[] = [];
  for (const record of selected.slice(offset, offset + limit)) {
    const halt = record.halt;
    if (!halt) continue;
    const row: ReviewQueueRow = {
      decisionId: record.id,
      runId: halt.runId,
      dagId: halt.dagId,
      nodeId: halt.nodeId,
      kind: halt.kind,
      reason: halt.reason ?? '',
      content: halt.preview ?? null,
      waitingMs: Math.max(0, nowMs - toMillis(record.createdAt)),
      createdAt: record.createdAt,
    };
    const names = opts.names?.({ dagId: halt.dagId, nodeId: halt.nodeId });
    if (names?.dagName !== undefined) row.dagName = names.dagName;
    if (names?.nodeName !== undefined) row.nodeName = names.nodeName;
    rows.push(row);
  }

  return { rows, total: selected.length, byKind, limit, offset };
}

/** One-line badge text, e.g. `4 待审 · human 2 / gate 1 / tool 1`. */
export function describeReviewQueue(page: ReviewQueuePage): string {
  const parts = (Object.keys(page.byKind) as HaltKind[])
    .filter((kind) => (page.byKind[kind] ?? 0) > 0)
    .map((kind) => `${kind} ${String(page.byKind[kind])}`);
  return parts.length === 0 ? `${String(page.total)} 待审` : `${String(page.total)} 待审 · ${parts.join(' / ')}`;
}
