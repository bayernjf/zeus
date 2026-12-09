/**
 * Cost and eval reports over finished runs.
 *
 * Ported from the source product's `costReport()` / `evalReport()` / the
 * per-month spend helper, which aggregated SQLite `run` and `node_runs` tables.
 * zeus keeps the same facts as appended node events, so the numbers are
 * computed here from a run list instead of a database, which also makes every
 * bucket testable without a store.
 *
 * Three behaviours are worth stating because they are easy to get wrong and the
 * source pinned them with tests:
 *
 * - `status: 'running'` is excluded. An unfinished run has spent money that is
 *   still moving; reporting it would make two reads of the same window disagree.
 * - `byModel` sorts by cost descending and buckets rows with no recorded model
 *   under a sentinel rather than dropping them, so buckets always reconcile
 *   with `totals`.
 * - `avgScore` averages gate scores per run FIRST, then across runs. Averaging
 *   every verdict instead would weight a run that needed five attempts five
 *   times against a run that passed first time.
 */

import type { ApolloStoredEvent } from '../execution/apollo/store/run-reducer.js';
import { decodeNodeEvent } from '../execution/apollo/store/node-events.js';

export type OpsRun = {
  runId: string;
  dagId: string;
  dagName?: string | undefined;
  status: string;
  /** Epoch ms. Day/week/month buckets use this, not the event timestamps. */
  startedAt: number;
  finishedAt?: number | null;
  /** Released prompt version, e.g. "v1"; grouped verbatim. */
  promptVersion?: string | undefined;
  /** Optional display names for nodes; ids are used when absent. */
  nodeNames?: Record<string, string>;
  events: readonly ApolloStoredEvent[];
};

/** Bucket label for node.finished rows that reported no model. */
export const NO_MODEL = '(未记录模型)';

export type CostTotals = { runs: number; costUsd: number; tokensIn: number; tokensOut: number };
export type CostByGraph = { dagId: string; runs: number; costUsd: number; tokensIn: number };
export type CostByNode = {
  nodeId: string; nodeName: string; attempts: number; reworks: number; costUsd: number; tokensIn: number;
};
export type CostByAttempt = { attempt: number; calls: number; costUsd: number };
export type CostByModel = { model: string; calls: number; runs: number; costUsd: number; tokensIn: number };
export type CostByDay = { day: string; runs: number; costUsd: number };
export type CostByWeek = { week: string; costUsd: number };
export type CostByMonth = { month: string; runs: number; costUsd: number };

export type CostReport = {
  totals: CostTotals;
  byGraph: CostByGraph[];
  byNode: CostByNode[];
  byAttempt: CostByAttempt[];
  byModel: CostByModel[];
  byDay: CostByDay[];
  byWeek: CostByWeek[];
  byMonth: CostByMonth[];
};

export type EvalTotals = {
  runs: number;
  passed: number;
  passRate: number;
  avgRework: number;
  avgDurationMs: number;
  avgScore: number;
};

export type EvalByGraph = {
  dagId: string; dagName: string; runs: number; passed: number;
  passRate: number; avgRework: number; avgDurationMs: number; avgScore: number;
};
export type EvalByDay = { day: string; runs: number; passed: number };
export type EvalByPrompt = { version: string; runs: number; passRate: number; fingerprint: string };

export type EvalReport = {
  totals: EvalTotals;
  byGraph: EvalByGraph[];
  byDay: EvalByDay[];
  byPrompt: EvalByPrompt[];
};

export type ReportFilter = { from?: number; to?: number; dagId?: string };

type FinishedNode = {
  runId: string;
  dagId: string;
  nodeId: string;
  attempt: number;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  model: string;
  startedAt: number;
};

const DAY_MS = 86_400_000;

function reportable(runs: readonly OpsRun[]): OpsRun[] {
  return runs.filter(run => run.status !== 'running');
}

function applyFilter(runs: readonly OpsRun[], filter: ReportFilter): OpsRun[] {
  return reportable(runs).filter(run => {
    if (filter.dagId !== undefined && run.dagId !== filter.dagId) return false;
    if (filter.from !== undefined && run.startedAt < filter.from) return false;
    if (filter.to !== undefined && run.startedAt > filter.to) return false;
    return true;
  });
}

function finishedNodes(run: OpsRun): FinishedNode[] {
  const rows: FinishedNode[] = [];
  for (const event of run.events) {
    const decoded = decodeNodeEvent(event.type, event.data);
    if (decoded === null || decoded.type !== 'node.finished') continue;
    const usage = decoded.usage;
    rows.push({
      runId: run.runId,
      dagId: run.dagId,
      nodeId: decoded.nodeId,
      attempt: decoded.attempt,
      costUsd: usage.costUsd ?? 0,
      tokensIn: usage.inputTokens ?? 0,
      tokensOut: usage.outputTokens ?? 0,
      model: usage.model ?? NO_MODEL,
      startedAt: run.startedAt,
    });
  }
  return rows;
}

/** One run's gate score: the mean of its verdicts, or null when unscored. */
function runScore(run: OpsRun): number | null {
  const scores: number[] = [];
  for (const event of run.events) {
    const decoded = decodeNodeEvent(event.type, event.data);
    if (decoded !== null && decoded.type === 'gate.verdict' && decoded.score !== undefined) {
      scores.push(decoded.score);
    }
  }
  return scores.length === 0 ? null : scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

/** Attempt counts per (run, node) — the basis of both `attempts` and `reworks`. */
function attemptsByNode(rows: readonly FinishedNode[]): Map<string, Map<string, number>> {
  const counts = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const perNode = counts.get(row.runId) ?? new Map<string, number>();
    perNode.set(row.nodeId, (perNode.get(row.nodeId) ?? 0) + 1);
    counts.set(row.runId, perNode);
  }
  return counts;
}

/** Reworks in one run: every attempt after the first, summed over its nodes. */
function reworksOfRun(run: OpsRun): number {
  let total = 0;
  for (const perNode of attemptsByNode(finishedNodes(run)).values()) {
    for (const count of perNode.values()) total += Math.max(0, count - 1);
  }
  return total;
}

/** `YYYY-MM-DD`, UTC, so a report does not shift with the reader's zone. */
export function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** `YYYY-MM`, UTC. */
export function monthKey(at: number): string {
  return new Date(at).toISOString().slice(0, 7);
}

/**
 * `YYYY-Www` following ISO 8601: the week belongs to the year of its Thursday,
 * and week 1 is the one containing January 4th. A year boundary can therefore
 * land on week 52/53 of the previous year or week 1 of the next.
 */
export function weekKey(at: number): string {
  const date = new Date(at);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const isoDay = target.getUTCDay() === 0 ? 7 : target.getUTCDay();
  target.setUTCDate(target.getUTCDate() + 4 - isoDay);
  const yearStart = Date.UTC(target.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((target.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${String(target.getUTCFullYear())}-W${String(week).padStart(2, '0')}`;
}

function bump(map: Map<string, number>, key: string, value: number): void {
  map.set(key, (map.get(key) ?? 0) + value);
}

export function costReport(runs: readonly OpsRun[], filter: ReportFilter = {}): CostReport {
  const included = applyFilter(runs, filter);
  const rows = included.flatMap(finishedNodes);

  const totals: CostTotals = { runs: included.length, costUsd: 0, tokensIn: 0, tokensOut: 0 };
  for (const row of rows) {
    totals.costUsd += row.costUsd;
    totals.tokensIn += row.tokensIn;
    totals.tokensOut += row.tokensOut;
  }

  const names = new Map<string, string>();
  for (const run of included) {
    for (const [id, name] of Object.entries(run.nodeNames ?? {})) names.set(id, name);
  }

  const graphCost = new Map<string, { costUsd: number; tokensIn: number }>();
  const nodeCost = new Map<string, { costUsd: number; tokensIn: number }>();
  const attemptCost = new Map<number, { calls: number; costUsd: number }>();
  const modelCost = new Map<string, { calls: number; runs: Set<string>; costUsd: number; tokensIn: number }>();
  const dayCost = new Map<string, number>();
  const weekCost = new Map<string, number>();
  const monthCost = new Map<string, number>();

  for (const row of rows) {
    const graph = graphCost.get(row.dagId) ?? { costUsd: 0, tokensIn: 0 };
    graphCost.set(row.dagId, { costUsd: graph.costUsd + row.costUsd, tokensIn: graph.tokensIn + row.tokensIn });

    const node = nodeCost.get(row.nodeId) ?? { costUsd: 0, tokensIn: 0 };
    nodeCost.set(row.nodeId, { costUsd: node.costUsd + row.costUsd, tokensIn: node.tokensIn + row.tokensIn });

    const attempt = attemptCost.get(row.attempt) ?? { calls: 0, costUsd: 0 };
    attemptCost.set(row.attempt, { calls: attempt.calls + 1, costUsd: attempt.costUsd + row.costUsd });

    const model = modelCost.get(row.model) ?? { calls: 0, runs: new Set<string>(), costUsd: 0, tokensIn: 0 };
    model.calls += 1;
    model.runs.add(row.runId);
    model.costUsd += row.costUsd;
    model.tokensIn += row.tokensIn;
    modelCost.set(row.model, model);

    bump(dayCost, dayKey(row.startedAt), row.costUsd);
    bump(weekCost, weekKey(row.startedAt), row.costUsd);
    bump(monthCost, monthKey(row.startedAt), row.costUsd);
  }

  const graphRuns = new Map<string, number>();
  const dayRuns = new Map<string, number>();
  const monthRuns = new Map<string, number>();
  for (const run of included) {
    bump(graphRuns, run.dagId, 1);
    bump(dayRuns, dayKey(run.startedAt), 1);
    bump(monthRuns, monthKey(run.startedAt), 1);
  }

  const byGraph = [...graphRuns.entries()]
    .map(([dagId, count]) => ({
      dagId,
      runs: count,
      costUsd: graphCost.get(dagId)?.costUsd ?? 0,
      tokensIn: graphCost.get(dagId)?.tokensIn ?? 0,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || a.dagId.localeCompare(b.dagId));

  const nodeAttempts = new Map<string, { attempts: number; reworks: number }>();
  for (const perNode of attemptsByNode(rows).values()) {
    for (const [nodeId, count] of perNode) {
      const bucket = nodeAttempts.get(nodeId) ?? { attempts: 0, reworks: 0 };
      nodeAttempts.set(nodeId, {
        attempts: bucket.attempts + count,
        reworks: bucket.reworks + Math.max(0, count - 1),
      });
    }
  }

  const byNode = [...nodeCost.entries()]
    .map(([nodeId, bucket]) => ({
      nodeId,
      nodeName: names.get(nodeId) ?? nodeId,
      attempts: nodeAttempts.get(nodeId)?.attempts ?? 0,
      reworks: nodeAttempts.get(nodeId)?.reworks ?? 0,
      costUsd: bucket.costUsd,
      tokensIn: bucket.tokensIn,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || a.nodeId.localeCompare(b.nodeId));

  const byAttempt = [...attemptCost.entries()]
    .map(([attempt, bucket]) => ({ attempt, calls: bucket.calls, costUsd: bucket.costUsd }))
    .sort((a, b) => a.attempt - b.attempt);

  const byModel = [...modelCost.entries()]
    .map(([model, bucket]) => ({
      model, calls: bucket.calls, runs: bucket.runs.size, costUsd: bucket.costUsd, tokensIn: bucket.tokensIn,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || a.model.localeCompare(b.model));

  const byDay = [...new Set([...dayCost.keys(), ...dayRuns.keys()])]
    .map(day => ({ day, runs: dayRuns.get(day) ?? 0, costUsd: dayCost.get(day) ?? 0 }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const byWeek = [...weekCost.entries()]
    .map(([week, costUsd]) => ({ week, costUsd }))
    .sort((a, b) => a.week.localeCompare(b.week));

  const byMonth = [...new Set([...monthCost.keys(), ...monthRuns.keys()])]
    .map(month => ({ month, runs: monthRuns.get(month) ?? 0, costUsd: monthCost.get(month) ?? 0 }))
    .sort((a, b) => a.month.localeCompare(b.month));

  return { totals, byGraph, byNode, byAttempt, byModel, byDay, byWeek, byMonth };
}

/** Spend inside one calendar month (1-based), running runs excluded. */
export function costForMonth(runs: readonly OpsRun[], year: number, month: number): number {
  const prefix = `${String(year)}-${String(month).padStart(2, '0')}`;
  return costReport(runs).byMonth.find(bucket => bucket.month === prefix)?.costUsd ?? 0;
}

/** Stable short fingerprint: differing prompt versions must differ. */
export function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function groupSummary(list: readonly OpsRun[]): Omit<EvalByGraph, 'dagId' | 'dagName'> {
  const passed = list.filter(run => run.status === 'done').length;
  const durations = list
    .filter(run => run.finishedAt !== undefined && run.finishedAt !== null)
    .map(run => (run.finishedAt as number) - run.startedAt);
  const scores = list.map(runScore).filter((score): score is number => score !== null);
  return {
    runs: list.length,
    passed,
    passRate: list.length === 0 ? 0 : passed / list.length,
    avgRework: mean(list.map(reworksOfRun)),
    avgDurationMs: mean(durations),
    avgScore: mean(scores),
  };
}

export function evalReport(runs: readonly OpsRun[], filter: ReportFilter = {}): EvalReport {
  const included = applyFilter(runs, filter);
  const summary = groupSummary(included);

  const groups = new Map<string, OpsRun[]>();
  for (const run of included) {
    const list = groups.get(run.dagId) ?? [];
    list.push(run);
    groups.set(run.dagId, list);
  }
  const byGraph = [...groups.entries()]
    .map(([dagId, list]) => ({
      dagId,
      dagName: list[0]?.dagName ?? dagId,
      ...groupSummary(list),
    }))
    .sort((a, b) => b.runs - a.runs || a.dagId.localeCompare(b.dagId));

  const dayGroups = new Map<string, OpsRun[]>();
  for (const run of included) {
    const day = dayKey(run.startedAt);
    const list = dayGroups.get(day) ?? [];
    list.push(run);
    dayGroups.set(day, list);
  }
  const byDay = [...dayGroups.entries()]
    .map(([day, list]) => ({ day, runs: list.length, passed: list.filter(run => run.status === 'done').length }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const promptGroups = new Map<string, OpsRun[]>();
  for (const run of included) {
    if (run.promptVersion === undefined) continue;
    const list = promptGroups.get(run.promptVersion) ?? [];
    list.push(run);
    promptGroups.set(run.promptVersion, list);
  }
  const byPrompt = [...promptGroups.entries()]
    .map(([version, list]) => ({
      version,
      runs: list.length,
      passRate: list.length === 0 ? 0 : list.filter(run => run.status === 'done').length / list.length,
      fingerprint: fingerprint(version),
    }))
    .sort((a, b) => a.version.localeCompare(b.version));

  return {
    totals: {
      runs: summary.runs,
      passed: summary.passed,
      passRate: summary.passRate,
      avgRework: summary.avgRework,
      avgDurationMs: summary.avgDurationMs,
      avgScore: summary.avgScore,
    },
    byGraph,
    byDay,
    byPrompt,
  };
}
