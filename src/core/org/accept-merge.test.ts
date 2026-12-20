/**
 * T0-M3 follow-up: review acceptance folds the worktree HEAD back into the
 * base branch. The worktree is detached, so before this the agent's commit
 * vanished with the workspace and the product repo never saw the card's work.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitWorktreeManager } from './workspace/git-worktree.js';
import { OrgService, type OrgTaskExecutor } from './index.js';
import type { Employee } from './roster.js';

const created: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();
}

function makeRepo(): string {
  const dir = tempDir('zeus-merge-repo-');
  git(dir, 'init', '-q');
  writeFileSync(join(dir, 'README.md'), 'base\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'init');
  return dir;
}

const MERGE_EMPLOYEE_ID = 'emp-merge-1';
function mergeEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: MERGE_EMPLOYEE_ID, organizationId,
    staffId: 'mrg001', name: 'Merge', nameNorm: 'merge', type: 'agent', status: 'active',
    profile: { runtimeId: 'agent-1' },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
  }];
}

function setupService(workspaces: GitWorktreeManager) {
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    workspaces,
    clock: () => new Date().toISOString(),
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => mergeEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => mergeEmployee(orgId),
    },
  });
  const org = service.createOrganization({ name: '合并', scaleTier: 'small' });
  currentOrgId = org.id;
  return { service, org };
}

function committingExecutor(file: string, content: string): OrgTaskExecutor {
  return {
    run: async ctx => {
      const ws = ctx.task.workspacePath!;
      writeFileSync(join(ws, file), content);
      git(ws, 'add', file);
      git(ws, 'commit', '-qm', `work: ${file}`);
      return { outcome: 'complete' };
    },
  };
}

describe('acceptTaskReview merges the worktree (T0-M3 follow-up)', () => {
  it('lands the agent commit on the base branch before settling', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-merge-root-'), allowedRepos: [repo] });
    const { service, org } = setupService(manager);
    const task = service.createTask({
      organizationId: org.id,
      title: '写日报',
      payload: {},
      employeeId: MERGE_EMPLOYEE_ID,
      reviewRequired: true,
      workspace: { baseRepo: repo, policy: 'archive' },
    });

    const dispatched = await service.dispatch(task.id, committingExecutor('daily.md', 'day 1\n'));
    expect(dispatched.task.status).toBe('review');
    expect(existsSync(join(repo, 'daily.md'))).toBe(false);

    const done = service.acceptTaskReview(task.id);
    const result = done.result as { workspaceArtifact?: string; workspaceMerge?: { status?: string; commit?: string } };

    expect(done.status).toBe('done');
    expect(result.workspaceMerge?.status).toBe('merged');
    expect(result.workspaceMerge?.commit).toBe(git(repo, 'rev-parse', 'HEAD^2'));
    expect(readFileSync(join(repo, 'daily.md'), 'utf8')).toBe('day 1\n');
    expect(existsSync(result.workspaceArtifact!)).toBe(true);
  });

  it('blocks accept when the agent left untracked work but made no commit (deferred #48)', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-merge-root-'), allowedRepos: [repo] });
    const { service, org } = setupService(manager);
    const task = service.createTask({
      organizationId: org.id,
      title: '只留未跟踪文件',
      payload: {},
      employeeId: MERGE_EMPLOYEE_ID,
      reviewRequired: true,
      workspace: { baseRepo: repo, policy: 'archive' },
    });

    // The agent writes a deliverable but never commits it: the worktree HEAD
    // stays equal to the base ref while untracked files sit behind it. That is
    // exactly the case a review must not settle as done, because the work would
    // never reach the base repo.
    await service.dispatch(task.id, {
      run: async ctx => {
        writeFileSync(join(ctx.task.workspacePath!, 'deliverable.txt'), 'uncommitted work\n');
        return { outcome: 'complete' };
      },
    });

    let thrown: unknown;
    try {
      service.acceptTaskReview(task.id);
    } catch (err) {
      thrown = err;
    }
    const still = service.getTask(task.id);

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain('workspace merge blocked (no-commit: worktree has untracked files but no commit beyond the base ref)');
    expect(still.status).toBe('review');
    expect(still.result).toBeUndefined();
  });

  it('blocks accept on a conflicting merge, keeps the worktree and reports the files', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo, 'note.md'), 'base-0\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'add note');
    const manager = new GitWorktreeManager({ root: tempDir('zeus-merge-root-'), allowedRepos: [repo] });
    const { service, org } = setupService(manager);
    const task = service.createTask({
      organizationId: org.id,
      title: '冲突',
      payload: {},
      employeeId: MERGE_EMPLOYEE_ID,
      reviewRequired: true,
      workspace: { baseRepo: repo, policy: 'archive' },
    });

    const dispatched = await service.dispatch(task.id, committingExecutor('note.md', 'worktree\n'));
    const worktree = dispatched.task.workspacePath!;
    writeFileSync(join(repo, 'note.md'), 'base-1\n');
    git(repo, 'commit', '-qam', 'base moved');
    const baseHead = git(repo, 'rev-parse', 'HEAD');

    let thrown: unknown;
    try {
      service.acceptTaskReview(task.id);
    } catch (err) {
      thrown = err;
    }
    const details = (thrown as { details?: { workspaceMerge?: { status?: string; files?: string[] } } })?.details;
    const still = service.getTask(task.id);

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain('workspace merge blocked (conflict (note.md))');
    expect(details?.workspaceMerge?.status).toBe('conflict');
    expect(details?.workspaceMerge?.files).toEqual(['note.md']);
    expect(still.status).toBe('review');
    expect(still.result).toBeUndefined();
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(baseHead);
    expect(readFileSync(join(repo, 'note.md'), 'utf8')).toBe('base-1\n');
    expect(existsSync(worktree)).toBe(true);
  });

  it('blocks accept when the base checkout is dirty instead of settling silently', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-merge-root-'), allowedRepos: [repo] });
    const { service, org } = setupService(manager);
    const task = service.createTask({
      organizationId: org.id,
      title: '脏仓',
      payload: {},
      employeeId: MERGE_EMPLOYEE_ID,
      reviewRequired: true,
      workspace: { baseRepo: repo, policy: 'archive' },
    });

    const dispatched = await service.dispatch(task.id, committingExecutor('daily.md', 'day 1\n'));
    writeFileSync(join(repo, 'README.md'), 'uncommitted\n');

    let thrown: unknown;
    try {
      service.acceptTaskReview(task.id);
    } catch (err) {
      thrown = err;
    }
    const details = (thrown as { details?: { workspaceMerge?: { status?: string; detail?: string } } })?.details;
    const still = service.getTask(task.id);

    expect((thrown as Error).message).toContain('workspace merge blocked (dirty: base checkout has uncommitted tracked changes)');
    expect(details?.workspaceMerge?.status).toBe('dirty');
    expect(still.status).toBe('review');
    expect(still.result).toBeUndefined();
    expect(existsSync(join(repo, 'daily.md'))).toBe(false);
    expect(existsSync(dispatched.task.workspacePath!)).toBe(true);
  });
});
