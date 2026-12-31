/**
 * F1.2 workspace isolation tests: a real git worktree is created for a task,
 * settles into archive/discard, disallowed repos fail closed, and tasks
 * without a workspace keep the pre-F1.2 behaviour.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitWorktreeManager } from './git-worktree.js';
import { WorkspaceError } from './manager.js';
import { OrgService, type OrgTaskExecutor } from '../index.js';
import type { Employee } from '../roster.js';

const WS_EMPLOYEE_ID = 'emp-ws-1';
function wsEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: WS_EMPLOYEE_ID, organizationId,
    staffId: 'ws001', name: 'WS', nameNorm: 'ws', type: 'agent', status: 'active',
    profile: { runtimeId: 'agent-1' },
    createdAt: '2026-11-17T00:00:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z',
  }];
}

const created: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeRepo(): string {
  const dir = tempDir('zeus-ws-repo-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(dir, 'README.md'), 'base\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  return dir;
}

function setupService(workspaces?: GitWorktreeManager) {
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    ...(workspaces ? { workspaces } : {}),
    clock: () => '2026-11-17T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => wsEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => wsEmployee(orgId),
    },
  });
  const org = service.createOrganization({ name: '工作区', scaleTier: 'small' });
  currentOrgId = org.id;
  return { service, org };
}

const completeExecutor: OrgTaskExecutor = { run: async () => ({ outcome: 'complete' }) };

describe('GitWorktreeManager (F1.2)', () => {
  it('acquires a clean worktree and releases it', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });

    const { path } = manager.acquire({ organizationId: 'org-1', taskId: 'task-1', baseRepo: repo });
    expect(existsSync(path)).toBe(true);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: path }).toString().trim()).toBe('');
    expect(execFileSync('git', ['worktree', 'list'], { cwd: repo }).toString()).toContain('task-1');

    manager.release(path);
    expect(existsSync(path)).toBe(false);
  });

  it('archives the worktree into a tarball and removes the directory', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });

    const { path } = manager.acquire({ organizationId: 'org-1', taskId: 'task-2', baseRepo: repo });
    writeFileSync(join(path, 'result.txt'), 'artifact\n');
    const artifact = manager.archive(path);

    expect(existsSync(artifact)).toBe(true);
    expect(existsSync(path)).toBe(false);
  });

  it('prunes archives older than the retention window and keeps fresh ones', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const orgDir = join(root, 'org-1');
    mkdirSync(orgDir, { recursive: true });
    const oldArchive = join(orgDir, 'task-old.tar.gz');
    const freshArchive = join(orgDir, 'task-fresh.tar.gz');
    writeFileSync(oldArchive, 'old\n');
    writeFileSync(freshArchive, 'fresh\n');
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    utimesSync(oldArchive, tenDaysAgo, tenDaysAgo);
    // Pin the fresh archive to the *active* clock: under the +2y wall-clock
    // gate Date.now() is shifted, and a real-time mtime would read as older
    // than the shifted cutoff, so the sweep would prune it as well.
    const now = new Date(Date.now());
    utimesSync(freshArchive, now, now);

    // The boot sweep runs in the constructor, so an idle service still sheds
    // archives from previous runs.
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo], archiveRetentionDays: 7 });

    expect(existsSync(oldArchive)).toBe(false);
    expect(existsSync(freshArchive)).toBe(true);
    expect(manager.pruneArchives()).toEqual([]);
  });

  it('keeps every archive when retention is disabled', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const orgDir = join(root, 'org-1');
    mkdirSync(orgDir, { recursive: true });
    const archive = join(orgDir, 'task-old.tar.gz');
    writeFileSync(archive, 'old\n');
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    utimesSync(archive, tenDaysAgo, tenDaysAgo);

    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });

    expect(manager.pruneArchives()).toEqual([]);
    expect(existsSync(archive)).toBe(true);
  });

  it('slugs path-hostile ids so child PATH entries stay intact', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });

    const { path } = manager.acquire({ organizationId: 'org:m1', taskId: 'task:1', baseRepo: repo });

    expect(path.includes(':')).toBe(false);
    manager.release(path);
  });

  it('fails closed for a repo outside the allow-list', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });

    expect(() =>
      manager.acquire({ organizationId: 'org-1', taskId: 'task-3', baseRepo: '/etc' }),
    ).toThrow(WorkspaceError);
  });
});

describe('OrgService workspace wiring (F1.2)', () => {
  it('runs the task inside the worktree and discards it by default', async () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });
    const { service, org } = setupService(manager);

    const task = service.createTask({
      organizationId: org.id,
      title: '在隔离区跑',
      payload: {},
      employeeId: WS_EMPLOYEE_ID,
      workspace: { baseRepo: repo, policy: 'discard' },
    });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('done');
    expect(result.task.workspacePath).toBeDefined();
    expect(existsSync(result.task.workspacePath!)).toBe(false);
  });
  it('keeps a tarball when the policy is archive', async () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });
    const { service, org } = setupService(manager);

    const task = service.createTask({
      organizationId: org.id,
      title: '归档',
      payload: {},
      employeeId: WS_EMPLOYEE_ID,
      workspace: { baseRepo: repo, policy: 'archive' },
    });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('done');
    const artifact = (result.task.result as { workspaceArtifact?: string } | undefined)?.workspaceArtifact;
    expect(artifact).toBeDefined();
    expect(existsSync(artifact!)).toBe(true);
    expect(existsSync(result.task.workspacePath!)).toBe(false);
  });

  it('fails the task as business when the repo is not allow-listed', async () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });
    const { service, org } = setupService(manager);

    const task = service.createTask({
      organizationId: org.id,
      title: '越界',
      payload: {},
      employeeId: WS_EMPLOYEE_ID,
      workspace: { baseRepo: '/etc' },
    });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('failed');
    expect(result.task.failedKind).toBe('business');
    expect(result.task.error).toMatch(/allowed roots/);
  });

  it('runs tasks without a workspace in place (pre-F1.2 behaviour)', async () => {
    const { service, org } = setupService();
    const task = service.createTask({ organizationId: org.id, title: '原地', payload: {}, employeeId: WS_EMPLOYEE_ID });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('done');
    expect(result.task.workspacePath).toBeUndefined();
  });
});


describe('OrgService workspace input validation and manager probe', () => {
  it('rejects malformed workspace inputs at createTask and reports manager presence', () => {
    const repo = makeRepo();
    const root = tempDir('zeus-ws-root-');
    const manager = new GitWorktreeManager({ root, allowedRepos: [repo] });
    const bare = setupService();
    expect(bare.service.hasWorkspaceManager()).toBe(false);
    const { service, org } = setupService(manager);
    expect(service.hasWorkspaceManager()).toBe(true);

    for (const bad of [
      { baseRepo: '' },
      { baseRepo: '   ' },
      { baseRepo: 123 },
      { baseRepo: repo, baseRef: '  ' },
      { baseRepo: repo, policy: 'delete' },
    ]) {
      expect(() => service.createTask({
        organizationId: org.id, title: 'bad', payload: {}, employeeId: WS_EMPLOYEE_ID,
        workspace: bad as never,
      })).toThrowError(/workspace/);
    }
    expect(service.listTasks(org.id)).toHaveLength(0);

    const okTask = service.createTask({
      organizationId: org.id, title: 'ok', payload: {}, employeeId: WS_EMPLOYEE_ID,
      workspace: { baseRepo: ` ${repo} ` },
    });
    expect(okTask.workspaceBaseRepo).toBe(repo);
  });
});
