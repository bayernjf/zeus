/**
 * Apollo execution module — run handoff receipts.
 *
 * A handoff records what one pipeline step actually delivered to the next:
 * the accepted commit and the files it changed. The Team configures the edge;
 * this table records every traversal that really happened, so a delivery can
 * be audited after the worktree moves on.
 *
 * The pipeline producer lands with B03; this slice is the durable store and
 * read surface, so a future producer cannot invent a second handoff model.
 */
import type { DatabaseSync } from 'node:sqlite';

export type ApolloRunHandoff = {
  id: string;
  taskId: string;
  teamId: string | null;
  fromStepId: string;
  toStepId: string;
  fromRunId: string;
  toRunId: string;
  fromRoleId: string | null;
  toRoleId: string | null;
  fromCommitSha: string;
  artifacts: string[];
  createdAt: string;
};

export type AppendApolloRunHandoffInput = Omit<ApolloRunHandoff, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

export interface ApolloHandoffStore {
  recordHandoff(input: AppendApolloRunHandoffInput): ApolloRunHandoff;
  listHandoffs(orgTaskId: string): ApolloRunHandoff[];
  getHandoffForRun(runId: string): ApolloRunHandoff | null;
}

interface HandoffRow {
  id: string;
  task_id: string;
  team_id: string | null;
  from_step_id: string;
  to_step_id: string;
  from_run_id: string;
  to_run_id: string;
  from_role_id: string | null;
  to_role_id: string | null;
  from_commit_sha: string;
  artifacts_json: string;
  created_at: string;
}

function parseArtifacts(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function rowToHandoff(row: HandoffRow): ApolloRunHandoff {
  return {
    id: row.id,
    taskId: row.task_id,
    teamId: row.team_id || null,
    fromStepId: row.from_step_id,
    toStepId: row.to_step_id,
    fromRunId: row.from_run_id,
    toRunId: row.to_run_id,
    fromRoleId: row.from_role_id || null,
    toRoleId: row.to_role_id || null,
    fromCommitSha: row.from_commit_sha,
    artifacts: parseArtifacts(row.artifacts_json),
    createdAt: row.created_at,
  };
}

export class SqliteApolloHandoffStore implements ApolloHandoffStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  recordHandoff(input: AppendApolloRunHandoffInput): ApolloRunHandoff {
    const record: ApolloRunHandoff = {
      ...input,
      id: input.id ?? `${input.fromRunId}:${input.toRunId}`,
      createdAt: input.createdAt ?? this.now(),
    };
    this.db
      .prepare(
        `INSERT INTO apollo_run_handoffs (
          id, task_id, team_id, from_step_id, to_step_id, from_run_id, to_run_id,
          from_role_id, to_role_id, from_commit_sha, artifacts_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`,
      )
      .run(
        record.id,
        record.taskId,
        record.teamId,
        record.fromStepId,
        record.toStepId,
        record.fromRunId,
        record.toRunId,
        record.fromRoleId,
        record.toRoleId,
        record.fromCommitSha,
        JSON.stringify(record.artifacts),
        record.createdAt,
      );
    return record;
  }

  listHandoffs(orgTaskId: string): ApolloRunHandoff[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM apollo_run_handoffs
         WHERE task_id = ?
         ORDER BY created_at DESC, id DESC`,
      )
      .all(orgTaskId) as unknown as HandoffRow[];
    return rows.map(rowToHandoff);
  }

  getHandoffForRun(runId: string): ApolloRunHandoff | null {
    const row = this.db
      .prepare(
        `SELECT * FROM apollo_run_handoffs
         WHERE to_run_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
      )
      .get(runId) as unknown as HandoffRow | undefined;
    return row ? rowToHandoff(row) : null;
  }
}
