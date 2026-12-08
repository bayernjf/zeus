import { describe, expect, it } from 'vitest';
import {
  REVIEW_QUEUE_DEFAULT_LIMIT,
  REVIEW_QUEUE_MAX_LIMIT,
  buildReviewQueue,
  describeReviewQueue,
} from '../src/core/decision-service/review-queue.js';
import type { DecisionRecord, DecisionStatus, HaltKind } from '../src/core/decision-service/types.js';

/**
 * G3 review queue — the read side.
 *
 * The first four cases answer the source's `listPendingReviews` behaviour one
 * for one: longest-waiting first against the caller's clock, FIFO preserved
 * across pages with a full `total`, non-halted runs excluded, and kinds split
 * so each halt type is countable. The rest pin the paging clamps, the stable
 * tie-break, and the "no halt info" row, which the source answered from its
 * event log and zeus cannot (it has no such legacy rows).
 */

const T = 1_700_000_000_000;

function rec(over: {
  id: string;
  createdAt: string;
  kind?: HaltKind | null;
  nodeId?: string | null;
  reason?: string | null;
  preview?: string;
  status?: DecisionStatus;
}): DecisionRecord {
  const isHalt = over.kind !== null;
  const haltKind = over.kind ?? 'human';
  return {
    id: over.id,
    intent: 'halt',
    domain: 'content',
    impact: 'team',
    reversibility: 'reversible',
    grade: 'D1',
    mode: 'approve-async',
    status: over.status ?? 'blocked',
    ruleId: 'rule-1',
    gradeReason: 'test',
    policyVersion: 1,
    createdAt: over.createdAt,
    updatedAt: over.createdAt,
    auditSeq: 1,
    approvals: [],
    ...(isHalt
      ? {
          kind: 'halt' as const,
          halt: {
            kind: haltKind,
            runId: `run-${over.id}`,
            dagId: 'dag-1',
            nodeId: over.nodeId ?? 'rev',
            reason: over.reason ?? `${haltKind}: needs review`,
            ...(over.preview === undefined
              ? {}
              : { preview: over.preview, previewTruncated: false }),
          },
        }
      : {}),
  };
}

describe('buildReviewQueue', () => {
  it('orders longest-waiting first and times each row against the caller clock', () => {
    const now = new Date(T + 10_000).toISOString();
    const records = [
      rec({ id: 'new', createdAt: new Date(T + 3_000).toISOString() }),
      rec({ id: 'old', createdAt: new Date(T + 1_000).toISOString() }),
      rec({ id: 'mid', createdAt: new Date(T + 2_000).toISOString() }),
    ];
    const page = buildReviewQueue(records, {
      now,
      names: ({ dagId, nodeId }) => ({ dagName: `产线 ${dagId}`, nodeName: nodeId ?? '' }),
    });
    expect(page.total).toBe(3);
    expect(page.rows.map((row) => row.decisionId)).toEqual(['old', 'mid', 'new']);
    expect(page.rows[0]?.waitingMs).toBe(9_000);
    expect(page.rows[0]?.dagName).toBe('产线 dag-1');
    expect(page.rows[0]?.nodeName).toBe('rev');
    expect(page.rows[0]?.content).toBeNull();
  });

  it('keeps FIFO order across pages and still reports the full total', () => {
    const now = new Date(T + 10_000).toISOString();
    const records = [
      rec({ id: 'a', createdAt: new Date(T + 1_000).toISOString() }),
      rec({ id: 'b', createdAt: new Date(T + 2_000).toISOString() }),
      rec({ id: 'c', createdAt: new Date(T + 3_000).toISOString() }),
    ];
    const page = buildReviewQueue(records, { now, limit: 1, offset: 1 });
    expect(page.total).toBe(3);
    expect(page.rows.map((row) => row.decisionId)).toEqual(['b']);
    expect(page.limit).toBe(1);
    expect(page.offset).toBe(1);
  });

  it('keeps settled runs and graded decisions out of the queue', () => {
    const records = [
      rec({ id: 'waiting', createdAt: new Date(T).toISOString() }),
      rec({ id: 'approved', createdAt: new Date(T).toISOString(), status: 'decided' }),
      rec({ id: 'graded', createdAt: new Date(T).toISOString(), kind: null }),
    ];
    const page = buildReviewQueue(records, { now: T + 5_000 });
    expect(page.total).toBe(1);
    expect(page.rows.map((row) => row.decisionId)).toEqual(['waiting']);
  });

  it('splits tool and gate halts into their own kinds and counts every kind', () => {
    const records = [
      rec({ id: 'r-human', createdAt: new Date(T).toISOString(), kind: 'human', preview: '草稿' }),
      rec({ id: 'r-tool', createdAt: new Date(T + 1).toISOString(), kind: 'tool', reason: 'dangerous-tool: shell' }),
      rec({ id: 'r-gate', createdAt: new Date(T + 2).toISOString(), kind: 'gate', reason: 'gate: too short' }),
      rec({ id: 'r-degraded', createdAt: new Date(T + 3).toISOString(), kind: 'degraded' }),
    ];
    const all = buildReviewQueue(records, { now: T + 1_000 });
    expect(all.byKind).toEqual({ human: 1, tool: 1, gate: 1, degraded: 1 });
    expect(all.rows.find((row) => row.decisionId === 'r-tool')?.reason).toBe('dangerous-tool: shell');
    expect(all.rows.find((row) => row.decisionId === 'r-human')?.content).toBe('草稿');

    // Kind filtering narrows the page but the badge counts stay whole — a tab
    // that says "2" must not read 1 when you are looking at it.
    const onlyGate = buildReviewQueue(records, { now: T + 1_000, kind: 'gate' });
    expect(onlyGate.total).toBe(1);
    expect(onlyGate.rows.map((row) => row.decisionId)).toEqual(['r-gate']);
    expect(onlyGate.byKind).toEqual({ human: 1, tool: 1, gate: 1, degraded: 1 });
  });

  it('breaks a same-millisecond tie by id so paging cannot skip or repeat', () => {
    const at = new Date(T).toISOString();
    const records = [
      rec({ id: 'z', createdAt: at }),
      rec({ id: 'a', createdAt: at }),
      rec({ id: 'm', createdAt: at }),
    ];
    expect(buildReviewQueue(records).rows.map((row) => row.decisionId)).toEqual(['a', 'm', 'z']);
  });

  it('clamps the page size and treats a past-the-end offset as an empty page', () => {
    const records = [rec({ id: 'a', createdAt: new Date(T).toISOString() })];
    expect(buildReviewQueue(records).limit).toBe(REVIEW_QUEUE_DEFAULT_LIMIT);
    expect(buildReviewQueue(records, { limit: 9_999 }).limit).toBe(REVIEW_QUEUE_MAX_LIMIT);
    expect(buildReviewQueue(records, { limit: 0 }).limit).toBe(1);
    const beyond = buildReviewQueue(records, { offset: 5 });
    expect(beyond.rows).toEqual([]);
    expect(beyond.total).toBe(1);
  });

  it('never reports a negative wait', () => {
    const records = [rec({ id: 'future', createdAt: new Date(T + 60_000).toISOString() })];
    expect(buildReviewQueue(records, { now: T }).rows[0]?.waitingMs).toBe(0);
  });

  it('ignores a blocked record that carries no halt info', () => {
    const blockedGraded = rec({ id: 'no-halt', createdAt: new Date(T).toISOString(), kind: null });
    expect(buildReviewQueue([blockedGraded]).total).toBe(0);
  });

  it('summarises the badge line', () => {
    const records = [
      rec({ id: 'h1', createdAt: new Date(T).toISOString(), kind: 'human' }),
      rec({ id: 'h2', createdAt: new Date(T).toISOString(), kind: 'human' }),
      rec({ id: 'g1', createdAt: new Date(T).toISOString(), kind: 'gate' }),
    ];
    const page = buildReviewQueue(records);
    expect(describeReviewQueue(page)).toBe('3 待审 · human 2 / gate 1');
    expect(describeReviewQueue(buildReviewQueue([]))).toBe('0 待审');
  });
});

describe('public export surface', () => {
  it('is reachable from the zeus/core entry, next to the rest of the decision face', async () => {
    const core = await import('../src/core/index.js');
    expect(typeof core.buildReviewQueue).toBe('function');
    expect(typeof core.describeReviewQueue).toBe('function');
    expect(core.REVIEW_QUEUE_DEFAULT_LIMIT).toBe(REVIEW_QUEUE_DEFAULT_LIMIT);
    expect(core.REVIEW_QUEUE_MAX_LIMIT).toBe(REVIEW_QUEUE_MAX_LIMIT);
  });
});
