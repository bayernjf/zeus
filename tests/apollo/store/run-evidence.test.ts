/**
 * Apollo run evidence store and budget evaluation (S-1-c port).
 *
 * Runs against a real `node:sqlite` file so the migration, the SQL and the row
 * mapping are exercised as the host will use them.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openSqlite, migrate, appliedMigrations } from '../../../src/core/persistence/index.js';
import { MIGRATION_0011_APOLLO_RUN_EVIDENCE } from '../../../src/core/persistence/schema.js';
import {
  SqliteApolloRunStore,
  evaluateBudget,
  type ApolloRunRecord,
} from '../../../src/execution/apollo/store/run-evidence.js';

const dirs: string[] = [];

function freshDb(): DatabaseSync {
  const dir = mkdtempSync(join(tmpdir(), 'zeus-apollo-runs-'));
  dirs.push(dir);
  const db = openSqlite(join(dir, 'zeus.sqlite'));
  migrate(db);
  return db;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function run(overrides: Partial<ApolloRunRecord> = {}): ApolloRunRecord {
  return {
    id: 'task-1:codex',
    orgTaskId: 'task-1',
    runtimeId: 'codex',
    roleId: null,
    status: 'done',
    command: 'codex exec --json',
    runtimeVersion: null,
    usage: { inputTokens: null, outputTokens: null, costUsd: null },
    artifacts: {
      output: 'ok',
      outputTruncated: false,
      exitCode: 0,
      signal: null,
      timedOut: false,
      cancelled: false,
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:02.000Z',
      durationMs: 2000,
    },
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:02.000Z',
    ...overrides,
  };
}

describe('apollo run evidence store', () => {
  it('creates the evidence tables through the zeus migration list', () => {
    const db = freshDb();
    expect(appliedMigrations(db)).toContain(MIGRATION_0011_APOLLO_RUN_EVIDENCE);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'apollo_%' ORDER BY name")
      .all() as { name: string }[];
    expect(tables.map(row => row.name)).toEqual(['apollo_audit_events', 'apollo_run_events', 'apollo_run_handoffs', 'apollo_runs']);
    db.close();
  });

  it('round-trips a run with its artifacts and nullable usage', () => {
    const db = freshDb();
    const store = new SqliteApolloRunStore(db);
    store.recordRun(
      run({
        roleId: 'role-1',
        runtimeVersion: '1.2.3',
        usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5 },
      }),
    );
    const [stored] = store.listRuns('task-1');
    expect(stored).toEqual(
      run({
        roleId: 'role-1',
        runtimeVersion: '1.2.3',
        usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5 },
      }),
    );
    expect(store.listRuns('task-2')).toEqual([]);
    db.close();
  });

  it('round-trips git evidence and exposes it through getRun', () => {
    const db = freshDb();
    const store = new SqliteApolloRunStore(db);
    const withGit = run({
      artifacts: {
        ...run().artifacts,
        git: {
          baseCommit: 'a'.repeat(40),
          commitSha: 'b'.repeat(40),
          diffStat: ' README.md | 1 +',
          changedFiles: ['README.md'],
          dirty: false,
        },
      },
    });
    store.recordRun(withGit);
    expect(store.getRun('task-1:codex')).toEqual(withGit);
    expect(store.listRuns('task-1')[0]?.artifacts.git?.changedFiles).toEqual(['README.md']);
    db.close();
  });

  it('updates a re-recorded run in place instead of duplicating it', () => {
    const db = freshDb();
    const store = new SqliteApolloRunStore(db);
    store.recordRun(run());
    store.recordRun(run({ status: 'failed', updatedAt: '2026-12-05T00:01:00.000Z' }));
    const runs = store.listRuns('task-1');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('failed');
    db.close();
  });

  it('keeps events append-only and ordered by seq', () => {
    const db = freshDb();
    const store = new SqliteApolloRunStore(db);
    store.recordRun(run());
    store.appendEvent({ id: 'task-1:codex:completed', runId: 'task-1:codex', seq: 2, type: 'completed', data: null, at: 'b' });
    store.appendEvent({ id: 'task-1:codex:started', runId: 'task-1:codex', seq: 1, type: 'started', data: null, at: 'a' });
    // A replayed event must not duplicate.
    store.appendEvent({ id: 'task-1:codex:started', runId: 'task-1:codex', seq: 1, type: 'started', data: 'late', at: 'a' });
    const events = store.listEvents('task-1:codex');
    expect(events.map(event => event.type)).toEqual(['started', 'completed']);
    expect(events[0]?.data).toBeNull();
    db.close();
  });
});

describe('apollo budget evaluation', () => {
  it('reports no spend and never blocks when no budget is configured', () => {
    const status = evaluateBudget([run({ usage: { inputTokens: 5, outputTokens: 5, costUsd: 1 } })], null);
    expect(status.configured).toBe(false);
    expect(status.exceeded).toBe(false);
    expect(status.reasons).toEqual([]);
    expect(status.spend).toEqual({ costUsd: 1, inputTokens: 5, outputTokens: 5, reportingRuns: 1, totalRuns: 1 });
  });

  it('sums only reported dimensions and counts reporting runs', () => {
    const status = evaluateBudget(
      [
        run({ id: 'a', usage: { inputTokens: 10, outputTokens: null, costUsd: null } }),
        run({ id: 'b', usage: { inputTokens: null, outputTokens: 7, costUsd: null } }),
        run({ id: 'c', usage: { inputTokens: null, outputTokens: null, costUsd: null } }),
      ],
      { maxInputTokens: 1_000 },
    );
    expect(status.spend).toEqual({ costUsd: null, inputTokens: 10, outputTokens: 7, reportingRuns: 2, totalRuns: 3 });
    expect(status.exceeded).toBe(false);
  });

  it('treats reaching the limit as exceeded', () => {
    const status = evaluateBudget([run({ usage: { inputTokens: 100, outputTokens: null, costUsd: null } })], {
      maxInputTokens: 100,
    });
    expect(status.exceeded).toBe(true);
    expect(status.reasons).toEqual(['100 input tokens reached the limit of 100']);
  });

  it('never blocks on a dimension the runtime did not report', () => {
    const status = evaluateBudget([run({ usage: { inputTokens: null, outputTokens: null, costUsd: null } })], {
      maxCostUsd: 0.0001,
      maxInputTokens: 1,
      maxOutputTokens: 1,
    });
    expect(status.configured).toBe(true);
    expect(status.exceeded).toBe(false);
    expect(status.reasons).toEqual([]);
  });

  it('reports every exceeded dimension', () => {
    const status = evaluateBudget(
      [run({ usage: { inputTokens: 20, outputTokens: 30, costUsd: 2 } })],
      { maxCostUsd: 1, maxInputTokens: 10, maxOutputTokens: 10 },
    );
    expect(status.exceeded).toBe(true);
    expect(status.reasons).toEqual([
      'cost $2.0000 reached the limit of $1',
      '20 input tokens reached the limit of 10',
      '30 output tokens reached the limit of 10',
    ]);
  });
});
