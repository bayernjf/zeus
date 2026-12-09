/**
 * Apollo run handoff receipts (B07 slice).
 *
 * The store is exercised against a real `node:sqlite` file so the migration,
 * the SQL and the row mapping are the same ones the host will use. The service
 * assertion proves a receipt reaches task export without inventing a second
 * handoff model.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { MemoryOrgStore, OrgService } from '../../src/core/org/index.js';
import { migrate, openSqlite } from '../../src/core/persistence/index.js';
import { MIGRATION_0016_APOLLO_RUN_HANDOFFS } from '../../src/core/persistence/schema.js';
import { SqliteApolloHandoffStore } from '../../src/execution/apollo/store/handoff-store.js';
import { SqliteApolloRunStore, type ApolloRunRecord } from '../../src/execution/apollo/store/run-evidence.js';
import { SqliteKernelAuditStore } from '../../src/execution/apollo/control-plane/audit-store.js';
import { TaskLifecycleService } from '../../src/execution/apollo/control-plane/task-lifecycle.js';

const dirs: string[] = [];

function freshDb(): DatabaseSync {
  const dir = mkdtempSync(join(tmpdir(), 'zeus-apollo-handoffs-'));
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

describe('apollo handoff store', () => {
  it('creates the receipt table through the zeus migration list', () => {
    const db = freshDb();
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'apollo_run_handoffs'")
      .get() as { name?: string } | undefined;
    expect(row?.name).toBe('apollo_run_handoffs');
    expect(
      db.prepare('SELECT id FROM schema_migrations WHERE id = ?').get(MIGRATION_0016_APOLLO_RUN_HANDOFFS),
    ).toBeTruthy();
    db.close();
  });

  it('round-trips a receipt and is idempotent per edge traversal', () => {
    const db = freshDb();
    const store = new SqliteApolloHandoffStore(db, () => '2026-12-05T01:00:00.000Z');
    const input = {
      taskId: 'task-1',
      teamId: 'team-1',
      fromStepId: 'plan',
      toStepId: 'build',
      fromRunId: 'task-1:run-1',
      toRunId: 'task-1:run-2',
      fromRoleId: 'role-1',
      toRoleId: 'role-2',
      fromCommitSha: 'a'.repeat(40),
      artifacts: ['src/a.ts', 'README.md'],
    };
    const first = store.recordHandoff(input);
    const second = store.recordHandoff(input);
    expect(second.id).toBe(first.id);
    expect(store.listHandoffs('task-1')).toEqual([first]);
    expect(store.getHandoffForRun('task-1:run-2')).toEqual(first);
    expect(store.getHandoffForRun('task-1:run-1')).toBeNull();
    expect(store.listHandoffs('task-2')).toEqual([]);
    db.close();
  });

  it('projects handoffs into task export and onto the receiving run', async () => {
    const db = freshDb();
    const runs = new SqliteApolloRunStore(db);
    const handoffs = new SqliteApolloHandoffStore(db);
    let seq = 0;
    const org = new OrgService({
      store: new MemoryOrgStore(),
      clock: () => '2026-12-05T00:00:00.000Z',
      newId: prefix => `${prefix}-${++seq}`,
    });
    const organization = org.createOrganization({ name: 'Apollo handoffs', scaleTier: 'single' });
    const service = new TaskLifecycleService({
      org,
      runs,
      audit: new SqliteKernelAuditStore(db),
      handoffs,
    });
    const task = await service.createTask({
      organizationId: organization.id,
      title: 'Handoff export',
      runtimeId: 'codex',
      instruction: 'build it',
      baseRepo: '/tmp/repo',
    });
    runs.recordRun(run({ id: 'run-1', orgTaskId: task.id, roleId: 'role-1' }));
    runs.recordRun(run({ id: 'run-2', orgTaskId: task.id, roleId: 'role-2' }));
    handoffs.recordHandoff({
      taskId: task.id,
      teamId: null,
      fromStepId: 'plan',
      toStepId: 'build',
      fromRunId: 'run-1',
      toRunId: 'run-2',
      fromRoleId: 'role-1',
      toRoleId: 'role-2',
      fromCommitSha: 'b'.repeat(40),
      artifacts: ['src/b.ts'],
    });

    const exported = service.exportTask(task.id);
    expect(exported?.handoffs).toHaveLength(1);
    const receiving = exported?.runs.find(candidate => candidate.id === 'run-2');
    expect(receiving?.handoff?.fromCommitSha).toBe('b'.repeat(40));
    db.close();
  });
});
