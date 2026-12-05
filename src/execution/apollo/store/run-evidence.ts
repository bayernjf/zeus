/**
 * Apollo execution module — durable run evidence and budget evaluation.
 *
 * This is the run-evidence slice of apollo's `storage-core`, ported under S-1-c:
 * hand-written SQL on `node:sqlite`, no drizzle and no sql.js. It carries only
 * what zeus's arm can honestly produce — a run row with its bounded artifacts
 * and the usage/cost figures a budget is checked against, plus the append-only
 * lifecycle events.
 *
 * Deliberately not migrated: apollo's `tasks` table (zeus's `org_tasks` is the
 * task source of truth), `run_handoffs` (needs the team/step edges zeus does not
 * have yet), and `audit_events` (zeus already has a signed audit chain). The
 * roles/teams/profiles stores were ported separately in the follow-up P0 slice;
 * they live beside this file and are exported from the apollo module.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { TaskRunState } from '../workflow/index.js';
import type { CostBudget } from '../agent-runtime/roles.js';

/** Usage reported by the runtime; null means "not reported", never zero. */
export type ApolloRunUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
};

/**
 * Git evidence captured from the task worktree. `commitSha` is null until a
 * reviewer accepts the run; `baseCommit` is the commit the worktree started
 * from, so reject can reset to it.
 */
export type ApolloGitEvidence = {
  baseCommit: string | null;
  commitSha: string | null;
  diffStat: string | null;
  changedFiles: string[];
  dirty: boolean;
};

export type ApolloRunArtifacts = {
  output: string;
  outputTruncated: boolean;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  git?: ApolloGitEvidence | undefined;
};

export type ApolloRunRecord = {
  id: string;
  orgTaskId: string;
  runtimeId: string;
  roleId: string | null;
  status: TaskRunState;
  command: string;
  runtimeVersion: string | null;
  usage: ApolloRunUsage;
  artifacts: ApolloRunArtifacts;
  createdAt: string;
  updatedAt: string;
};

export type ApolloRunEventType =
  | 'started'
  | 'stdout'
  | 'stderr'
  | 'review'
  | 'completed'
  | 'accepted'
  | 'rejected'
  | 'failed'
  | 'cancelled';

export type ApolloRunEventRecord = {
  id: string;
  runId: string;
  /** Monotonic per run; the replay/subscribe ordering key. */
  seq: number;
  type: ApolloRunEventType;
  data: string | null;
  at: string;
};

/** Port the executor writes through; the host supplies the SQLite implementation. */
export interface ApolloRunStore {
  recordRun(run: ApolloRunRecord): void;
  appendEvent(event: ApolloRunEventRecord): void;
  getRun(runId: string): ApolloRunRecord | null;
  listRuns(orgTaskId: string): ApolloRunRecord[];
}

export type ApolloBudgetSpend = {
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Runs that reported at least one usage field; the basis of `spend`. */
  reportingRuns: number;
  totalRuns: number;
};

export type ApolloBudgetStatus = {
  configured: boolean;
  exceeded: boolean;
  reasons: string[];
  limits: CostBudget;
  spend: ApolloBudgetSpend;
};

function sumReported(values: readonly (number | null)[]): number | null {
  const reported = values.filter((value): value is number => value !== null);
  return reported.length > 0 ? reported.reduce((sum, value) => sum + value, 0) : null;
}

/**
 * Spending against a budget, computed from a task's runs. Port of apollo's
 * `budgetFor`, including its honesty rule: only reported usage is compared, so
 * a dimension the runtime never reported can never block on its own.
 */
export function evaluateBudget(
  runs: readonly ApolloRunRecord[],
  budget: CostBudget | null,
): ApolloBudgetStatus {
  const spend: ApolloBudgetSpend = {
    costUsd: sumReported(runs.map(run => run.usage.costUsd)),
    inputTokens: sumReported(runs.map(run => run.usage.inputTokens)),
    outputTokens: sumReported(runs.map(run => run.usage.outputTokens)),
    reportingRuns: runs.filter(
      run =>
        run.usage.inputTokens !== null || run.usage.outputTokens !== null || run.usage.costUsd !== null,
    ).length,
    totalRuns: runs.length,
  };
  if (!budget) {
    return { configured: false, exceeded: false, reasons: [], limits: {}, spend };
  }

  const reasons: string[] = [];
  if (budget.maxCostUsd !== undefined && spend.costUsd !== null && spend.costUsd >= budget.maxCostUsd) {
    reasons.push(`cost $${spend.costUsd.toFixed(4)} reached the limit of $${budget.maxCostUsd}`);
  }
  if (
    budget.maxInputTokens !== undefined &&
    spend.inputTokens !== null &&
    spend.inputTokens >= budget.maxInputTokens
  ) {
    reasons.push(`${spend.inputTokens} input tokens reached the limit of ${budget.maxInputTokens}`);
  }
  if (
    budget.maxOutputTokens !== undefined &&
    spend.outputTokens !== null &&
    spend.outputTokens >= budget.maxOutputTokens
  ) {
    reasons.push(`${spend.outputTokens} output tokens reached the limit of ${budget.maxOutputTokens}`);
  }
  return { configured: true, exceeded: reasons.length > 0, reasons, limits: budget, spend };
}

interface RunRow {
  id: string;
  org_task_id: string;
  runtime_id: string;
  role_id: string | null;
  status: string;
  command: string;
  runtime_version: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  artifacts_json: string;
  created_at: string;
  updated_at: string;
}

const EMPTY_ARTIFACTS: ApolloRunArtifacts = {
  output: '',
  outputTruncated: false,
  exitCode: null,
  signal: null,
  timedOut: false,
  cancelled: false,
  startedAt: '',
  completedAt: '',
  durationMs: 0,
};

function parseGitEvidence(raw: unknown): ApolloGitEvidence | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Partial<ApolloGitEvidence>;
  return {
    baseCommit: typeof value.baseCommit === 'string' ? value.baseCommit : null,
    commitSha: typeof value.commitSha === 'string' ? value.commitSha : null,
    diffStat: typeof value.diffStat === 'string' ? value.diffStat : null,
    changedFiles: Array.isArray(value.changedFiles)
      ? value.changedFiles.filter((file): file is string => typeof file === 'string')
      : [],
    dirty: value.dirty === true,
  };
}

function parseArtifacts(raw: string): ApolloRunArtifacts {
  if (!raw) return { ...EMPTY_ARTIFACTS };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY_ARTIFACTS };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...EMPTY_ARTIFACTS };
  const value = parsed as Partial<ApolloRunArtifacts>;
  const git = parseGitEvidence(value.git);
  return {
    output: typeof value.output === 'string' ? value.output : '',
    outputTruncated: value.outputTruncated === true,
    exitCode: typeof value.exitCode === 'number' ? value.exitCode : null,
    signal: typeof value.signal === 'string' ? value.signal : null,
    timedOut: value.timedOut === true,
    cancelled: value.cancelled === true,
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : '',
    completedAt: typeof value.completedAt === 'string' ? value.completedAt : '',
    durationMs: typeof value.durationMs === 'number' ? value.durationMs : 0,
    ...(git ? { git } : {}),
  };
}

function rowToRun(row: RunRow): ApolloRunRecord {
  return {
    id: row.id,
    orgTaskId: row.org_task_id,
    runtimeId: row.runtime_id,
    roleId: row.role_id,
    status: row.status as TaskRunState,
    command: row.command,
    runtimeVersion: row.runtime_version,
    usage: {
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      costUsd: row.cost_usd,
    },
    artifacts: parseArtifacts(row.artifacts_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** `node:sqlite` implementation of the run-evidence port. */
export class SqliteApolloRunStore implements ApolloRunStore {
  constructor(private readonly db: DatabaseSync) {}

  recordRun(run: ApolloRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO apollo_runs (
          id, org_task_id, runtime_id, role_id, status, command, runtime_version,
          input_tokens, output_tokens, cost_usd, artifacts_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          command = excluded.command,
          runtime_version = excluded.runtime_version,
          input_tokens = excluded.input_tokens,
          output_tokens = excluded.output_tokens,
          cost_usd = excluded.cost_usd,
          artifacts_json = excluded.artifacts_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        run.id,
        run.orgTaskId,
        run.runtimeId,
        run.roleId,
        run.status,
        run.command,
        run.runtimeVersion,
        run.usage.inputTokens,
        run.usage.outputTokens,
        run.usage.costUsd,
        JSON.stringify(run.artifacts),
        run.createdAt,
        run.updatedAt,
      );
  }

  appendEvent(event: ApolloRunEventRecord): void {
    // Append-only: a replayed event with the same id must not duplicate.
    this.db
      .prepare(
        `INSERT INTO apollo_run_events (id, run_id, seq, type, data, at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .run(event.id, event.runId, event.seq, event.type, event.data, event.at);
  }

  getRun(runId: string): ApolloRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM apollo_runs WHERE id = ?')
      .get(runId) as unknown as RunRow | undefined;
    return row ? rowToRun(row) : null;
  }

  listRuns(orgTaskId: string): ApolloRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM apollo_runs WHERE org_task_id = ? ORDER BY created_at, id')
      .all(orgTaskId) as unknown as RunRow[];
    return rows.map(rowToRun);
  }

  listEvents(runId: string): ApolloRunEventRecord[] {
    const rows = this.db
      .prepare('SELECT id, run_id, seq, type, data, at FROM apollo_run_events WHERE run_id = ? ORDER BY seq')
      .all(runId) as unknown as { id: string; run_id: string; seq: number; type: string; data: string | null; at: string }[];
    return rows.map(row => ({
      id: row.id,
      runId: row.run_id,
      seq: row.seq,
      type: row.type as ApolloRunEventType,
      data: row.data,
      at: row.at,
    }));
  }
}
