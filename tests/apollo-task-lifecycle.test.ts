/**
 * Apollo control-plane P0 slice: kernel audit + task/run lifecycle.
 *
 * The org task is a real `OrgService` task in the in-memory store; run
 * evidence/audit are real `node:sqlite` tables. This keeps the test honest
 * about the boundary the service claims: zeus remains the task source of
 * truth, apollo adds the control-plane projection/audit/export around it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  MemoryOrgStore,
  OrgService,
} from '../src/core/org/index.js';
import { appliedMigrations, migrate, openSqlite } from '../src/core/persistence/index.js';
import { MIGRATION_0015_APOLLO_TASK_AUDIT } from '../src/core/persistence/schema.js';
import { SqliteApolloRunStore, type ApolloRunRecord } from '../src/execution/apollo/store/run-evidence.js';
import { SqliteKernelAuditStore } from '../src/execution/apollo/control-plane/audit-store.js';
import { TaskLifecycleService } from '../src/execution/apollo/control-plane/task-lifecycle.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';

const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function freshDb(): DatabaseSync {
  const db = openSqlite(join(tempDir('zeus-apollo-control-plane-'), 'zeus.sqlite'));
  migrate(db);
  return db;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeOrg(): { org: OrgService; organizationId: string } {
  let seq = 0;
  const org = new OrgService({
    store: new MemoryOrgStore(),
    clock: () => '2026-12-05T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
  });
  const organization = org.createOrganization({ name: 'Apollo Migration', scaleTier: 'single' });
  return { org, organizationId: organization.id };
}

function run(overrides: Partial<ApolloRunRecord> = {}): ApolloRunRecord {
  return {
    id: 'task-1:codex',
    orgTaskId: 'task-1',
    runtimeId: 'codex',
    roleId: 'builder',
    status: 'done',
    command: 'codex exec --json',
    runtimeVersion: '1.0.0',
    usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5 },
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

describe('apollo kernel audit store', () => {
  it('creates the audit table through the zeus migration list', () => {
    const db = freshDb();
    expect(appliedMigrations(db)).toContain(MIGRATION_0015_APOLLO_TASK_AUDIT);
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='apollo_audit_events'")
      .get() as { name?: string } | undefined;
    expect(table?.name).toBe('apollo_audit_events');
    db.close();
  });

  it('appends a store-wide sequence and filters by task/team/type', () => {
    const store = new SqliteKernelAuditStore(freshDb());
    const first = store.append({ type: 'task.created', taskId: 'task-1', data: { title: 'A' } });
    const second = store.append({
      type: 'run.accepted',
      taskId: 'task-1',
      teamId: 'team-1',
      actor: 'system',
      data: { runId: 'run-1' },
    });
    const third = store.append({ type: 'task.cancelled', taskId: 'task-2' });

    expect([first.seq, second.seq, third.seq]).toEqual([1, 2, 3]);
    expect(store.list({ taskId: 'task-1' }).map(event => event.type)).toEqual([
      'task.created',
      'run.accepted',
    ]);
    expect(store.list({ teamId: 'team-1' })[0]?.actor).toBe('system');
    expect(store.list({ type: 'task.cancelled' })[0]?.taskId).toBe('task-2');
    expect(store.list({ limit: 1 })[0]?.type).toBe('task.cancelled');
  });
});

describe('apollo task lifecycle service', () => {
  it('creates, projects, cancels and audits a task without duplicating org_tasks', async () => {
    const { org, organizationId } = makeOrg();
    const dir = tempDir('zeus-apollo-lifecycle-');
    const db = freshDb();
    const roles = new RoleStore(dir);
    const teams = new TeamStore(dir, id => roles.getRole(id));
    await roles.createRole({ name: 'Builder', baseAgentId: 'codex' });
    await teams.createTeam({ name: 'Delivery', roleIds: ['builder'], ownerRoleId: 'builder' });

    const service = new TaskLifecycleService({
      org,
      runs: new SqliteApolloRunStore(db),
      audit: new SqliteKernelAuditStore(db),
      roles,
      teams,
    });

    const task = await service.createTask({
      organizationId,
      title: 'Migrate apollo kernel',
      runtimeId: 'codex',
      instruction: 'port the control plane',
      objective: 'keep inherited capabilities',
      acceptanceCriteria: ['audit is append-only'],
      priority: 'high',
      roleId: 'builder',
      teamId: 'delivery',
      baseRepo: '/tmp/repo',
      baseRef: 'dev',
    });

    expect(task.id).toBe('task-1');
    expect(task.orgTaskId).toBe('task-1');
    expect(task.status).toBe('pending');
    expect(task.roleId).toBe('builder');
    expect(task.teamId).toBe('delivery');
    expect(task.repo).toBe('/tmp/repo');
    expect(org.listTasks()).toHaveLength(1);

    const audit = new SqliteKernelAuditStore(db);
    expect(audit.list({ taskId: 'task-1' }).map(event => event.type)).toEqual(['task.created']);

    const cancelled = service.cancelTask('task-1', 'owner stop');
    expect(cancelled.status).toBe('cancelled');
    expect(audit.list({ taskId: 'task-1' }).map(event => event.type)).toEqual([
      'task.created',
      'task.cancelled',
    ]);
    db.close();
  });

  it('updates role/project status, rejects a role outside the team, and deletes only runless tasks', async () => {
    const { org, organizationId } = makeOrg();
    const dir = tempDir('zeus-apollo-update-');
    const db = freshDb();
    const roles = new RoleStore(dir);
    const teams = new TeamStore(dir, id => roles.getRole(id));
    await roles.createRole({ name: 'Builder', baseAgentId: 'codex' });
    await roles.createRole({ name: 'Reviewer', baseAgentId: 'codex' });
    await teams.createTeam({ name: 'Delivery', roleIds: ['builder'], ownerRoleId: 'builder' });
    const audit = new SqliteKernelAuditStore(db);
    const service = new TaskLifecycleService({
      org,
      runs: new SqliteApolloRunStore(db),
      audit,
      roles,
      teams,
    });

    const task = await service.createTask({
      organizationId,
      title: 'Update me',
      runtimeId: 'codex',
      instruction: 'update fields',
      roleId: 'builder',
      teamId: 'delivery',
      projectStatus: 'todo',
    });
    expect(task.projectStatus).toBe('todo');

    const updated = await service.updateTask(task.id, { projectStatus: 'in_progress' });
    expect(updated.projectStatus).toBe('in_progress');
    expect(updated.roleId).toBe('builder');
    expect(audit.list({ taskId: task.id, type: 'task.updated' })[0]?.data).toMatchObject({
      projectStatus: 'in_progress',
      previousProjectStatus: 'todo',
    });

    await expect(service.updateTask(task.id, { roleId: 'reviewer' })).rejects.toThrow(/not on team/i);
    const detached = await service.updateTask(task.id, { roleId: null });
    expect(detached.roleId).toBeNull();

    expect(service.deleteTask(task.id)).toBe(true);
    expect(service.getTask(task.id)).toBeNull();
    expect(audit.list({ taskId: task.id, type: 'task.deleted' })).toHaveLength(1);

    const withRun = await service.createTask({
      organizationId,
      title: 'Has a run',
      runtimeId: 'codex',
      instruction: 'keep evidence',
    });
    const runs = new SqliteApolloRunStore(db);
    runs.recordRun(run({ id: `${withRun.id}:codex`, orgTaskId: withRun.id }));
    expect(() => service.deleteTask(withRun.id)).toThrow(/has runs/i);
    db.close();
  });

  it('computes role/team budget status, blocks with audit, and exports evidence', async () => {
    const { org, organizationId } = makeOrg();
    const dir = tempDir('zeus-apollo-budget-');
    const db = freshDb();
    const runs = new SqliteApolloRunStore(db);
    const audit = new SqliteKernelAuditStore(db);
    const roles = new RoleStore(dir);
    const teams = new TeamStore(dir, id => roles.getRole(id));
    await roles.createRole({
      name: 'Builder',
      baseAgentId: 'codex',
      budget: { maxInputTokens: 10 },
    });
    await teams.createTeam({
      name: 'Delivery',
      roleIds: ['builder'],
      ownerRoleId: 'builder',
      budget: { maxOutputTokens: 10 },
    });

    const service = new TaskLifecycleService({ org, runs, audit, roles, teams });
    await service.createTask({
      organizationId,
      title: 'Budgeted task',
      runtimeId: 'codex',
      instruction: 'run once',
      roleId: 'builder',
      teamId: 'delivery',
      baseRepo: '/tmp/repo',
    });

    runs.recordRun(run());
    runs.appendEvent({
      id: 'task-1:codex:started',
      runId: 'task-1:codex',
      seq: 1,
      type: 'started',
      data: null,
      at: '2026-12-05T00:00:00.000Z',
    });

    const status = await service.budgetStatus('task-1');
    expect(status?.role?.scope).toBe('role');
    expect(status?.role?.exceeded).toBe(true);
    expect(status?.team?.scope).toBe('team');
    expect(status?.team?.exceeded).toBe(true);

    await expect(service.assertBudget('task-1', 'builder', 'run')).rejects.toThrow(/Budget exceeded/i);
    expect(audit.list({ taskId: 'task-1', type: 'budget.blocked' })).toHaveLength(1);

    const exported = service.exportTask('task-1');
    expect(exported?.version).toBe(1);
    expect(exported?.task.id).toBe('task-1');
    expect(exported?.pipeline).toBeNull();
    expect(exported?.handoffs).toEqual([]);
    expect(exported?.runs).toHaveLength(1);
    expect(exported?.events[0]?.events[0]?.type).toBe('started');
    expect(exported?.audit.map(event => event.type)).toContain('budget.blocked');
    expect(exported?.totals).toMatchObject({
      runs: 1,
      acceptedRuns: 1,
      failedRuns: 0,
      cancelledRuns: 0,
      inputTokens: 10,
      outputTokens: 20,
      costUsd: 0.5,
      reportingRuns: 1,
      durationMs: 2000,
    });
    db.close();
  });
  it('aggregates kernel metrics over tasks, runs, usage, rework and team scope', async () => {
    const { org, organizationId } = makeOrg();
    const dir = tempDir('zeus-apollo-metrics-');
    const db = freshDb();
    const runs = new SqliteApolloRunStore(db);
    const audit = new SqliteKernelAuditStore(db);
    const roles = new RoleStore(dir);
    const teams = new TeamStore(dir, id => roles.getRole(id));
    await roles.createRole({ name: 'Builder', baseAgentId: 'codex' });
    await teams.createTeam({ name: 'Delivery', roleIds: ['builder'], ownerRoleId: 'builder' });

    const service = new TaskLifecycleService({ org, runs, audit, roles, teams });
    const first = await service.createTask({
      organizationId,
      title: 'Measured task',
      runtimeId: 'codex',
      instruction: 'run once',
      roleId: 'builder',
      teamId: 'delivery',
    });
    const second = await service.createTask({
      organizationId,
      title: 'Cancelled task',
      runtimeId: 'codex',
      instruction: 'never run',
    });
    service.cancelTask(second.id, 'owner stop');

    runs.recordRun(run({
      id: `${first.id}:done`,
      orgTaskId: first.id,
      status: 'done',
      createdAt: '2026-12-05T00:00:00.000Z',
    }));
    runs.recordRun(run({
      id: `${first.id}:failed`,
      orgTaskId: first.id,
      status: 'failed',
      usage: { inputTokens: null, outputTokens: null, costUsd: null },
      createdAt: '2026-12-05T00:00:01.000Z',
      artifacts: {
        output: 'boom',
        outputTruncated: false,
        exitCode: 1,
        signal: null,
        timedOut: false,
        cancelled: false,
        startedAt: '2026-12-05T00:00:01.000Z',
        completedAt: '2026-12-05T00:00:02.000Z',
        durationMs: 1000,
      },
    }));
    runs.recordRun(run({
      id: `${second.id}:review`,
      orgTaskId: second.id,
      runtimeId: 'claude',
      roleId: null,
      status: 'review',
      usage: { inputTokens: 5, outputTokens: 0, costUsd: 0.1 },
      createdAt: '2026-12-05T00:00:02.000Z',
      artifacts: {
        output: 'review me',
        outputTruncated: false,
        exitCode: 0,
        signal: null,
        timedOut: false,
        cancelled: false,
        startedAt: '2026-12-05T00:00:02.000Z',
        completedAt: '2026-12-05T00:00:05.000Z',
        durationMs: 3000,
      },
    }));
    audit.append({ type: 'pipeline.retried', taskId: first.id, teamId: 'delivery' });
    audit.append({ type: 'run.rejected', taskId: first.id });

    const metrics = service.getMetrics();
    expect(metrics.tasks).toEqual({ total: 2, done: 0, failed: 0, cancelled: 1, open: 1 });
    expect(metrics.runs).toEqual({
      total: 3,
      executed: 3,
      succeeded: 2,
      failed: 1,
      cancelled: 0,
      inFlight: 0,
      successRate: 2 / 3,
    });
    expect(metrics.rework).toEqual({ retries: 1, rejections: 1, reworkRate: 2 / 3 });
    expect(metrics.usage).toEqual({
      reportingRuns: 2,
      inputTokens: 15,
      outputTokens: 20,
      costUsd: 0.6,
    });
    expect(metrics.timing).toEqual({ totalDurationMs: 6000, averageDurationMs: 2000 });
    expect(metrics.byRuntime).toEqual([
      expect.objectContaining({ runtimeId: 'codex', runs: 2, succeeded: 1, failed: 1, costUsd: 0.5 }),
      expect.objectContaining({ runtimeId: 'claude', runs: 1, succeeded: 1, failed: 0, costUsd: 0.1 }),
    ]);
    expect(metrics.byRole).toEqual([
      expect.objectContaining({ roleId: 'builder', runs: 2, succeeded: 1, failed: 1 }),
      expect.objectContaining({ roleId: 'unassigned', runs: 1, succeeded: 1, failed: 0 }),
    ]);

    const scoped = service.getMetrics({ teamId: 'delivery' });
    expect(scoped.tasks).toEqual({ total: 1, done: 0, failed: 0, cancelled: 0, open: 1 });
    expect(scoped.runs.total).toBe(2);
    expect(scoped.rework).toEqual({ retries: 1, rejections: 0, reworkRate: 0.5 });

    expect(service.getMetrics({ since: '2026-12-06T00:00:00.000Z' }).tasks.total).toBe(0);
    expect(() => service.getMetrics({ since: 'not-a-date' })).toThrow(/valid date/i);
    db.close();
  });

});
