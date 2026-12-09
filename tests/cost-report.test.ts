import { describe, expect, it } from 'vitest';
import { encodeNodeEvent } from '../src/execution/apollo/store/node-events.js';
import type { ApolloStoredEvent } from '../src/execution/apollo/store/run-reducer.js';
import {
  NO_MODEL, costForMonth, costReport, evalReport, weekKey,
} from '../src/ops/cost-report.js';

/**
 * Ported from the source product's cost/eval report tests (297 lines, 9 cases).
 * The source aggregated SQLite tables; the same facts here come from stored
 * node events, so every case is the same arithmetic over a different input.
 */

const DAY_MS = 86_400_000;
let sequence = 0;

function finished(
  runId: string,
  nodeId: string,
  attempt: number,
  costUsd: number,
  model?: string,
  tokensIn = 100,
): ApolloStoredEvent {
  sequence += 1;
  return {
    id: `e${String(sequence)}`,
    runId,
    seq: attempt,
    type: 'node.finished',
    at: new Date(0).toISOString(),
    data: encodeNodeEvent({
      type: 'node.finished',
      nodeId,
      attempt,
      output: 'out',
      usage: { inputTokens: tokensIn, outputTokens: 50, costUsd, ...(model === undefined ? {} : { model }) },
    }),
  };
}

function verdict(runId: string, attempt: number, score: number): ApolloStoredEvent {
  sequence += 1;
  return {
    id: `e${String(sequence)}`,
    runId,
    seq: attempt,
    type: 'gate.verdict',
    at: new Date(0).toISOString(),
    data: encodeNodeEvent({ type: 'gate.verdict', nodeId: 'critic', attempt, passed: true, reason: 'ok', score }),
  };
}

const NAMES = { n1: 'N1' };

describe('cost report', () => {
  it('aggregates totals, per graph, per node, attempt, day, week and month', () => {
    const runs = [
      {
        runId: 'r1', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: DAY_MS * 10, finishedAt: DAY_MS * 10 + 1000,
        nodeNames: NAMES,
        events: [finished('r1', 'n1', 1, 0.01), finished('r1', 'n1', 2, 0.005)],
      },
      {
        runId: 'r2', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: DAY_MS * 20, finishedAt: DAY_MS * 20 + 1000,
        nodeNames: NAMES,
        events: [finished('r2', 'n1', 1, 0.02)],
      },
    ];
    const report = costReport(runs);

    expect(report.totals.runs).toBe(2);
    expect(report.totals.costUsd).toBeCloseTo(0.035, 5);
    expect(report.totals.tokensIn).toBe(300);

    expect(report.byGraph).toHaveLength(1);
    expect(report.byGraph[0]!.costUsd).toBeCloseTo(0.035, 5);

    expect(report.byNode[0]!.nodeId).toBe('n1');
    expect(report.byNode[0]!.nodeName).toBe('N1');
    expect(report.byNode[0]!.attempts).toBe(3);
    expect(report.byNode[0]!.reworks).toBe(1);

    const reworkAttempt = report.byAttempt.find(entry => entry.attempt === 2)!;
    expect(reworkAttempt.costUsd).toBeCloseTo(0.005, 5);

    expect(report.byDay).toHaveLength(2);
    expect(report.byWeek).toHaveLength(2);
    expect(report.byWeek[0]!.week).toMatch(/^\d{4}-W\d{2}$/);
    expect(report.byWeek.reduce((sum, entry) => sum + entry.costUsd, 0)).toBeCloseTo(0.035, 5);

    expect(report.byMonth).toHaveLength(1);
    expect(report.byMonth[0]!.month).toMatch(/^\d{4}-\d{2}$/);
    expect(report.byMonth[0]!.costUsd).toBeCloseTo(0.035, 5);
    expect(report.byMonth[0]!.runs).toBe(2);
  });

  it('groups cost by model and buckets rows with no recorded model', () => {
    const runs = [{
      runId: 'r1', dagId: 'g1', status: 'done', startedAt: DAY_MS * 10,
      events: [
        finished('r1', 'n1', 1, 0.01, 'gpt-4o'),
        finished('r1', 'n1', 2, 0.03, 'claude-sonnet-5'),
        finished('r1', 'n1', 3, 0.005),
      ],
    }];
    const report = costReport(runs);

    expect(report.byModel.map(entry => entry.model)).toEqual(['claude-sonnet-5', 'gpt-4o', NO_MODEL]);
    const sonnet = report.byModel[0]!;
    expect(sonnet.costUsd).toBeCloseTo(0.03, 5);
    expect(sonnet.calls).toBe(1);
    expect(sonnet.runs).toBe(1);
    expect(sonnet.tokensIn).toBe(100);
    // Unattributed rows are bucketed, never dropped: buckets must reconcile.
    const modelTotal = report.byModel.reduce((sum, entry) => sum + entry.costUsd, 0);
    expect(modelTotal).toBeCloseTo(report.totals.costUsd, 5);
  });

  it('filters by time range and excludes running runs', () => {
    const runs = [
      {
        runId: 'r1', dagId: 'g1', status: 'done', startedAt: DAY_MS * 5, finishedAt: DAY_MS * 5 + 1000,
        events: [finished('r1', 'n1', 1, 0.01)],
      },
      { runId: 'r2', dagId: 'g1', status: 'running', startedAt: DAY_MS * 100, events: [finished('r2', 'n1', 1, 0.05)] },
    ];

    const recent = costReport(runs, { from: Date.now() });
    expect(recent.totals.runs).toBe(0);
    expect(recent.totals.costUsd).toBe(0);

    const all = costReport(runs);
    expect(all.totals.runs).toBe(1);
    expect(all.totals.costUsd).toBeCloseTo(0.01, 5);
  });

  it('sums cost for a specific calendar month', () => {
    const now = new Date();
    const thisMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) + 1000;
    const lastMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1) + 1000;
    const runs = [
      { runId: 'r1', dagId: 'g1', status: 'done', startedAt: thisMonth, events: [finished('r1', 'n1', 1, 0.01)] },
      { runId: 'r2', dagId: 'g1', status: 'done', startedAt: lastMonth, events: [finished('r2', 'n1', 1, 0.05)] },
    ];

    expect(costForMonth(runs, now.getUTCFullYear(), now.getUTCMonth() + 1)).toBeCloseTo(0.01, 5);
    const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    expect(costForMonth(runs, previous.getUTCFullYear(), previous.getUTCMonth() + 1)).toBeCloseTo(0.05, 5);
  });

  it('labels ISO weeks across a year boundary', () => {
    // 2026-01-01 (Thursday) belongs to week 1; 2025-12-29 (Monday) too.
    expect(weekKey(Date.UTC(2026, 0, 1))).toBe('2026-W01');
    expect(weekKey(Date.UTC(2025, 11, 29))).toBe('2026-W01');
    // 2025-12-28 is the Sunday of week 52 of 2025.
    expect(weekKey(Date.UTC(2025, 11, 28))).toBe('2025-W52');
  });
});

describe('eval report', () => {
  const passRun = {
    runId: 'r1', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: 1000, finishedAt: 2000, nodeNames: NAMES,
    events: [finished('r1', 'n1', 1, 0.001), finished('r1', 'n1', 2, 0.001)],
  };
  const failRun = {
    runId: 'r2', dagId: 'g1', dagName: 'G1', status: 'failed', startedAt: 3000, finishedAt: 3500, nodeNames: NAMES,
    events: [finished('r2', 'n1', 1, 0.001)],
  };

  it('aggregates pass rate, rework and duration', () => {
    const report = evalReport([passRun, failRun]);

    expect(report.totals.runs).toBe(2);
    expect(report.totals.passed).toBe(1);
    expect(report.totals.passRate).toBeCloseTo(0.5, 5);
    // r1 needed one rework, r2 none: (1 + 0) / 2.
    expect(report.totals.avgRework).toBeCloseTo(0.5, 5);
    // Durations 1000 and 500.
    expect(report.totals.avgDurationMs).toBeCloseTo(750, 1);
    expect(report.byGraph).toHaveLength(1);
    expect(report.byGraph[0]!.dagName).toBe('G1');
    expect(report.byDay).toHaveLength(1);
  });

  it('filters by graph id', () => {
    const other = {
      runId: 'r2', dagId: 'g2', dagName: 'G2', status: 'failed', startedAt: 2000, finishedAt: 2500, events: [],
    };
    const plain = {
      runId: 'r1', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: 1000, finishedAt: 1500, events: [],
    };

    const report = evalReport([plain, other], { dagId: 'g1' });
    expect(report.totals.runs).toBe(1);
    expect(report.totals.passRate).toBe(1);
  });

  it('groups runs by prompt version, with distinct fingerprints', () => {
    const v1 = {
      runId: 'r1', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: 1000, finishedAt: 1500, promptVersion: 'v1',
      events: [finished('r1', 'n1', 1, 0)],
    };
    const v2 = {
      runId: 'r2', dagId: 'g1', dagName: 'G1', status: 'failed', startedAt: 2000, finishedAt: 2500, promptVersion: 'v2',
      events: [finished('r2', 'n1', 1, 0)],
    };

    const report = evalReport([v1, v2]);
    expect(report.byPrompt).toHaveLength(2);
    const first = report.byPrompt.find(entry => entry.version === 'v1')!;
    const second = report.byPrompt.find(entry => entry.version === 'v2')!;
    expect(first.passRate).toBe(1);
    expect(second.passRate).toBe(0);
    expect(first.fingerprint).not.toBe(second.fingerprint);
  });

  it('averages gate scores per run, then across runs', () => {
    const r1 = {
      runId: 'r1', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: 1000, finishedAt: 2000,
      events: [verdict('r1', 1, 7), verdict('r1', 2, 9)],
    };
    const r2 = {
      runId: 'r2', dagId: 'g1', dagName: 'G1', status: 'done', startedAt: 3000, finishedAt: 4000,
      events: [verdict('r2', 1, 4)],
    };

    const report = evalReport([r1, r2]);
    // r1 = 8, r2 = 4. Averaging all three verdicts would give 6.67 and
    // double-count the run that needed a second try.
    expect(report.totals.avgScore).toBeCloseTo(6, 5);
    expect(report.byGraph[0]!.avgScore).toBeCloseTo(6, 5);
  });

  it('reports zero when no gate was scored', () => {
    const report = evalReport([{
      runId: 'r1', dagId: 'g1', status: 'done', startedAt: 1000, finishedAt: 2000, nodeNames: NAMES,
      events: [finished('r1', 'n1', 1, 0.01)],
    }]);
    expect(report.totals.avgScore).toBe(0);
  });
});
