/**
 * Apollo review gate: a successful apollo run parks in `review`, then accepts
 * into a pinned commit or rejects back to `pending`. The test uses a real git
 * worktree so the evidence and commit paths are exercised, not mocked.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryOrgStore, OrgService } from '../src/core/org/index.js';
import type { OrgTaskExecutorV2 } from '../src/core/org/execution/contract.js';
import type { Employee } from '../src/core/org/roster.js';

const APOLLO_EMPLOYEE_ID = 'emp-apollo-1';
function apolloEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: APOLLO_EMPLOYEE_ID, organizationId,
    staffId: 'apl001', name: 'Apollo', nameNorm: 'apollo', type: 'agent', status: 'active',
    profile: { runtimeId: 'codex', allowedTools: ['apollo:run-codex'] },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
  }];
}
import { GitWorktreeManager } from '../src/core/org/workspace/git-worktree.js';
import { migrate, openSqlite } from '../src/core/persistence/index.js';
import { SqliteApolloRunStore, type ApolloRunRecord } from '../src/execution/apollo/store/run-evidence.js';
import { SqliteKernelAuditStore } from '../src/execution/apollo/control-plane/audit-store.js';
import { TaskLifecycleService } from '../src/execution/apollo/control-plane/task-lifecycle.js';
import { captureGitEvidence, resetWorktree } from '../src/execution/apollo/control-plane/worktree-git.js';
import { ApolloOrgTaskExecutor } from '../src/execution/apollo/executor.js';
import { ApolloToolInvoker } from '../src/execution/apollo/invoker.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';

const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo(): { repo: string; base: string } {
  const repo = tempDir('zeus-review-repo-');
  git(repo, ['init']);
  git(repo, ['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'config', 'user.name', 'test']);
  git(repo, ['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'config', 'user.email', 'test@example.com']);
  writeFileSync(join(repo, 'README.md'), 'base\n');
  git(repo, ['add', 'README.md']);
  git(repo, ['commit', '-m', 'base']);
  return { repo, base: git(repo, ['rev-parse', 'HEAD']) };
}

const executor: OrgTaskExecutorV2 = {
  run() {
    return Promise.resolve({ outcome: 'complete', result: { ok: true } });
  },
};

function setup(): {
  service: TaskLifecycleService;
  org: OrgService;
  organizationId: string;
  runs: SqliteApolloRunStore;
  audit: SqliteKernelAuditStore;
  repo: string;
  base: string;
} {
  const { repo, base } = makeRepo();
  const db = openSqlite(join(tempDir('zeus-review-db-'), 'zeus.sqlite'));
  migrate(db);
  let currentOrgId = '';
  let seq = 0;
  const org = new OrgService({
    store: new MemoryOrgStore(),
    workspaces: new GitWorktreeManager({ root: tempDir('zeus-review-worktrees-'), allowedRepos: [repo] }),
    toolInvoker: new ApolloToolInvoker(),
    clock: () => '2026-12-05T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => apolloEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => apolloEmployee(orgId),
    },
  });
  const organization = org.createOrganization({ name: 'Review', scaleTier: 'single' });
  currentOrgId = organization.id;
  const dir = tempDir('zeus-review-stores-');
  const roles = new RoleStore(dir);
  const teams = new TeamStore(dir, id => roles.getRole(id));
  const runs = new SqliteApolloRunStore(db);
  const audit = new SqliteKernelAuditStore(db);
  const service = new TaskLifecycleService({
    org,
    runs,
    audit,
    roles,
    teams,
  });
  return { service, org, organizationId: organization.id, runs, audit, repo, base };
}

function reviewedRun(taskId: string, workspacePath: string, base: string): ApolloRunRecord {
  return {
    id: `${taskId}:codex`,
    orgTaskId: taskId,
    runtimeId: 'codex',
    roleId: null,
    status: 'review',
    command: 'codex exec',
    runtimeVersion: null,
    usage: { inputTokens: 1, outputTokens: 2, costUsd: 0.01 },
    artifacts: {
      output: 'done',
      outputTruncated: false,
      exitCode: 0,
      signal: null,
      timedOut: false,
      cancelled: false,
      startedAt: '2026-12-05T00:00:00.000Z',
      completedAt: '2026-12-05T00:00:01.000Z',
      durationMs: 1000,
      git: captureGitEvidence(workspacePath, base),
    },
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:01.000Z',
  };
}

describe('apollo review gate', () => {
  it('parks a successful apollo task in review, then accepts it into a pinned commit', async () => {
    const { service, org, organizationId, runs, repo, base } = await setup();
    const task = service.getTask(
      (
        await service.createTask({
          organizationId,
          employeeId: APOLLO_EMPLOYEE_ID,
          title: 'Review me',
          runtimeId: 'codex',
          instruction: 'write a change',
          baseRepo: repo,
        })
      ).id,
    )!;
    const dispatched = await org.dispatch(task.id, executor);
    expect(dispatched.task.status).toBe('review');
    const workspacePath = dispatched.task.workspacePath!;
    expect(workspacePath).toBeTruthy();

    writeFileSync(join(workspacePath, 'README.md'), 'changed\n');
    writeFileSync(join(workspacePath, 'new.txt'), 'new\n');
    const run = reviewedRun(task.id, workspacePath, base);
    expect(run.artifacts.git?.changedFiles.sort()).toEqual(['README.md', 'new.txt']);
    runs.recordRun(run);

    const accepted = service.acceptRun(run.id);
    expect(accepted.run.status).toBe('done');
    expect(accepted.task.status).toBe('done');
    const commitSha = accepted.run.artifacts.git?.commitSha;
    expect(commitSha).toMatch(/^[0-9a-f]{40}$/);
    if (!commitSha) throw new Error('accepted run did not record a commit');
    expect(existsSync(workspacePath)).toBe(false);
    // The accepted commit stays reachable after the worktree is released.
    expect(git(repo, ['cat-file', '-e', `${commitSha}^{commit}`])).toBe('');
    expect(git(repo, ['show', '--name-only', '--format=', commitSha]).split('\n').sort()).toEqual([
      'README.md',
      'new.txt',
    ]);
  });

  it('leaves the run in review when the org task merge is blocked', async () => {
    const { service, org, organizationId, runs, audit, repo, base } = setup();
    const task = await service.createTask({
      organizationId,
      employeeId: APOLLO_EMPLOYEE_ID,
      title: 'Blocked accept',
      runtimeId: 'codex',
      instruction: 'write a change',
      baseRepo: repo,
    });
    const dispatched = await org.dispatch(task.id, executor);
    const workspacePath = dispatched.task.workspacePath!;
    writeFileSync(join(workspacePath, 'README.md'), 'changed\n');
    const run = reviewedRun(task.id, workspacePath, base);
    runs.recordRun(run);
    writeFileSync(join(repo, 'README.md'), 'dirty base\n');

    expect(() => service.acceptRun(run.id)).toThrow(/workspace merge blocked \(dirty/);
    expect(org.getTask(task.id)?.status).toBe('review');
    expect(runs.getRun(run.id)?.status).toBe('review');
    expect(service.listRunEvents(run.id).map(event => event.type)).not.toContain('accepted');
    expect(audit.list({ taskId: task.id, type: 'run.accepted' })).toHaveLength(0);

    writeFileSync(join(repo, 'README.md'), 'base\n');
    const accepted = service.acceptRun(run.id);
    expect(accepted.run.status).toBe('done');
    expect(accepted.task.status).toBe('done');
    expect(audit.list({ taskId: task.id, type: 'run.accepted' })).toHaveLength(1);
  });

  it('has the real executor record review state and git evidence', async () => {
    const { service, org, organizationId, runs, repo } = setup();
    const executorWithEvidence = new ApolloOrgTaskExecutor(
      (_command, opts) => {
        writeFileSync(join(opts.cwd, 'README.md'), 'executor changed\n');
        return Promise.resolve({
          exitCode: 0,
          signal: null,
          timedOut: false,
          output: 'done',
          startedAt: '2026-12-05T00:00:00.000Z',
          completedAt: '2026-12-05T00:00:01.000Z',
          runtimeVersion: 'test',
          usage: { inputTokens: 1, outputTokens: 2, costUsd: 0.01 },
        });
      },
      { runs },
    );
    const task = await service.createTask({
      organizationId,
      employeeId: APOLLO_EMPLOYEE_ID,
      title: 'Executor review',
      runtimeId: 'codex',
      instruction: 'change a file',
      baseRepo: repo,
    });
    const dispatched = await org.dispatch(task.id, executorWithEvidence);
    expect(dispatched.task.status).toBe('review');
    const run = runs.getRun(`${task.id}:codex`);
    expect(run?.status).toBe('review');
    expect(run?.artifacts.git?.changedFiles).toEqual(['README.md']);
    const accepted = service.acceptRun(`${task.id}:codex`);
    expect(accepted.task.status).toBe('done');
    expect(accepted.run.artifacts.git?.commitSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('exposes run review accept and reject over HTTP', async () => {
    const { service, org, organizationId, runs, repo, base } = setup();
    const app = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-review-test'),
      internalToken: 'review-token',
      orgService: org,
      apolloTaskLifecycle: service,
    });
    const headers = { authorization: 'Bearer review-token' };
    try {
      const acceptedTask = await service.createTask({
        organizationId,
        employeeId: APOLLO_EMPLOYEE_ID,
        title: 'HTTP accept',
        runtimeId: 'codex',
        instruction: 'accept me',
        baseRepo: repo,
      });
      const acceptedRun = `${acceptedTask.id}:codex`;
      const acceptedDispatch = await org.dispatch(acceptedTask.id, executor);
      const acceptedWorkspace = acceptedDispatch.task.workspacePath!;
      writeFileSync(join(acceptedWorkspace, 'README.md'), 'http changed\n');
      runs.recordRun(reviewedRun(acceptedTask.id, acceptedWorkspace, base));
      const fetched = await app.inject({ method: 'GET', url: `/api/v1/apollo/runs/${acceptedRun}`, headers });
      expect(fetched.statusCode).toBe(200);
      expect((fetched.json() as { run: { status: string } }).run.status).toBe('review');
      const accepted = await app.inject({ method: 'POST', url: `/api/v1/apollo/runs/${acceptedRun}/accept`, headers, payload: {} });
      expect(accepted.statusCode).toBe(200);
      expect((accepted.json() as { task: { status: string } }).task.status).toBe('done');
      expect(runs.getRun(acceptedRun)?.status).toBe('done');

      const rejectedTask = await service.createTask({
        organizationId,
        employeeId: APOLLO_EMPLOYEE_ID,
        title: 'HTTP reject',
        runtimeId: 'codex',
        instruction: 'reject me',
        baseRepo: repo,
      });
      const rejectedRun = `${rejectedTask.id}:codex`;
      const rejectedDispatch = await org.dispatch(rejectedTask.id, executor);
      const rejectedWorkspace = rejectedDispatch.task.workspacePath!;
      writeFileSync(join(rejectedWorkspace, 'README.md'), 'http rejected\n');
      runs.recordRun(reviewedRun(rejectedTask.id, rejectedWorkspace, base));
      const rejected = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/runs/${rejectedRun}/reject`,
        headers,
        payload: { note: 'try again' },
      });
      expect(rejected.statusCode).toBe(200);
      expect((rejected.json() as { task: { status: string } }).task.status).toBe('pending');
      expect(runs.getRun(rejectedRun)?.status).toBe('queued');
    } finally {
      await app.close();
    }
  });

  it('provisions, refuses dirty release, releases clean, and deletes without runs', async () => {
    const { service, organizationId, repo } = setup();
    const task = await service.createTask({
      organizationId,
      employeeId: APOLLO_EMPLOYEE_ID,
      title: 'Provision me',
      runtimeId: 'codex',
      instruction: 'provision',
      baseRepo: repo,
    });
    const provisioned = service.provisionTask(task.id);
    const workspacePath = provisioned.workspacePath!;
    expect(workspacePath).toBeTruthy();
    expect(existsSync(workspacePath)).toBe(true);
    expect(service.provisionTask(task.id).workspacePath).toBe(workspacePath);

    writeFileSync(join(workspacePath, 'dirty.txt'), 'dirty\n');
    expect(() => service.releaseTask(task.id)).toThrow(/uncommitted/i);
    resetWorktree(workspacePath);
    const released = service.releaseTask(task.id);
    expect(released.workspacePath).toBeNull();
    expect(existsSync(workspacePath)).toBe(false);

    const dirty = await service.createTask({
      organizationId,
      employeeId: APOLLO_EMPLOYEE_ID,
      title: 'Delete dirty',
      runtimeId: 'codex',
      instruction: 'provision then delete',
      baseRepo: repo,
    });
    const dirtyPath = service.provisionTask(dirty.id).workspacePath!;
    writeFileSync(join(dirtyPath, 'dirty.txt'), 'dirty\n');
    expect(service.deleteTask(dirty.id)).toBe(true);
    expect(existsSync(dirtyPath)).toBe(false);
    expect(service.getTask(dirty.id)).toBeNull();
  });

  it('rejects back to pending and discards the worktree changes', async () => {
    const { service, org, organizationId, runs, repo, base } = await setup();
    const created = await service.createTask({
      organizationId,
      employeeId: APOLLO_EMPLOYEE_ID,
      title: 'Reject me',
      runtimeId: 'codex',
      instruction: 'write a change',
      baseRepo: repo,
    });
    const dispatched = await org.dispatch(created.id, executor);
    expect(dispatched.task.status).toBe('review');
    const workspacePath = dispatched.task.workspacePath!;
    writeFileSync(join(workspacePath, 'README.md'), 'changed\n');
    const run = reviewedRun(created.id, workspacePath, base);
    runs.recordRun(run);

    const rejected = service.rejectRun(run.id, { note: 'not good enough' });
    expect(rejected.run.status).toBe('queued');
    expect(rejected.task.status).toBe('pending');
    expect(rejected.task.workspacePath).toBeNull();
    expect(existsSync(workspacePath)).toBe(false);
    expect(service.listRunEvents(run.id).map(event => event.type)).toContain('rejected');
  });
});
