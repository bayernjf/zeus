/**
 * Git evidence for Apollo's human review gate.
 *
 * Apollo's review flow commits a reviewed worktree and pins the resulting
 * commit before the worktree is released. Zeus's workspace manager already
 * creates one worktree per task; this module supplies the missing git side of
 * that contract: capture the diff, commit on accept, pin the commit, and reset
 * on reject.
 */
import { execFileSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
import type { ApolloGitEvidence } from '../store/run-evidence.js';

function gitRaw(cwd: string, args: string[]): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    throw error;
  }
}

function git(cwd: string, args: string[], allowFailure = false): string {
  try {
    return gitRaw(cwd, args).trim();
  } catch (error) {
    if (allowFailure) return '';
    throw error;
  }
}

export function readGitHead(worktreePath: string): string | null {
  const sha = git(worktreePath, ['rev-parse', 'HEAD'], true);
  return sha || null;
}

type ChangedEntry = { code: string; path: string };

function listChanged(worktreePath: string): ChangedEntry[] {
  const raw = (() => {
    try {
      return gitRaw(worktreePath, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    } catch {
      return '';
    }
  })();
  if (!raw) return [];
  const parts = raw.split('\0').filter(Boolean);
  const entries: ChangedEntry[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    entries.push({ code, path });
    // `-z` rename/copy records carry the original path as the next NUL field.
    if (code.includes('R') || code.includes('C')) i += 1;
  }
  return entries;
}

/** Refuse to release a worktree that still holds uncommitted work. */
export function assertWorktreeClean(worktreePath: string): void {
  const entries = listChanged(worktreePath);
  if (entries.length > 0) {
    throw new Error(
      `worktree has uncommitted changes: ${entries.map(entry => entry.path).join(', ')}`,
    );
  }
}

/** Capture what a reviewer needs to see before accepting or rejecting. */
export function captureGitEvidence(worktreePath: string, baseCommit: string | null = null): ApolloGitEvidence {
  const entries = listChanged(worktreePath);
  const trackedStat = git(worktreePath, ['diff', 'HEAD', '--stat'], true);
  const untracked = entries.filter(entry => entry.code === '??').length;
  const diffStat = [trackedStat, untracked > 0 ? `${untracked} untracked file(s)` : '']
    .filter(Boolean)
    .join('\n') || null;
  return {
    baseCommit: baseCommit ?? readGitHead(worktreePath),
    commitSha: null,
    diffStat,
    changedFiles: entries.map(entry => entry.path),
    dirty: entries.length > 0,
  };
}

function normalizeFiles(files: readonly string[] | undefined): string[] {
  if (!files) return [];
  const normalized: string[] = [];
  for (const raw of files) {
    const file = raw.trim();
    if (!file) continue;
    if (isAbsolute(file) || file.split('/').includes('..')) {
      throw new Error(`accept file must be a relative path inside the worktree: ${raw}`);
    }
    if (!normalized.includes(file)) normalized.push(file);
  }
  return normalized;
}

export type WorktreeCommit = {
  commitSha: string;
  changedFiles: string[];
  committed: boolean;
};

/**
 * Commit the reviewed worktree. With `files`, only those paths are committed
 * and the remainder is discarded; without it, all changes are committed.
 */
export function commitWorktree(worktreePath: string, message: string, files?: readonly string[]): WorktreeCommit {
  const selected = normalizeFiles(files);
  const allChanged = listChanged(worktreePath).map(entry => entry.path);
  if (files !== undefined && selected.length === 0) {
    throw new Error('select at least one changed file to accept');
  }
  if (selected.length > 0) {
    const changed = new Set(allChanged);
    const unknown = selected.filter(file => !changed.has(file));
    if (unknown.length > 0) {
      throw new Error(`these files are not part of the review: ${unknown.join(', ')}`);
    }
    git(worktreePath, ['add', '--', ...selected]);
  } else {
    git(worktreePath, ['add', '-A']);
  }

  let staged = true;
  try {
    git(worktreePath, ['diff', '--cached', '--quiet']);
    staged = false;
  } catch {
    // exit 1 means there are staged changes
  }

  let commitSha = readGitHead(worktreePath) ?? '';
  if (staged) {
    git(worktreePath, ['-c', 'user.name=zeus', '-c', 'user.email=zeus@localhost', 'commit', '-m', message]);
    commitSha = readGitHead(worktreePath) ?? '';
  }
  if (selected.length > 0) {
    // A partial accept keeps only the selected paths; this matches apollo's
    // "commit selected, discard the rest" behavior so release leaves a clean tree.
    git(worktreePath, ['reset', '--hard', 'HEAD']);
  }
  if (!commitSha) throw new Error('could not resolve the reviewed worktree commit');
  return {
    commitSha,
    changedFiles: selected.length > 0 ? selected : allChanged,
    committed: staged,
  };
}

/** Keep an accepted commit reachable after its worktree is removed. */
export function pinRunCommit(repoPath: string, runId: string, commitSha: string): void {
  const ref = `refs/zeus/runs/${runId.replace(/[^A-Za-z0-9._-]/g, '-')}`;
  git(repoPath, ['update-ref', ref, commitSha]);
}

/** Reject: reset tracked changes and remove untracked files. */
/**
 * Merge earlier dependency commits into a lane that is already checked out at
 * the last dependency commit. The resulting merge commit is the run's base, so
 * its diff excludes inherited dependency changes. Returns the current HEAD.
 */
export function mergeWorktreeCommits(worktreePath: string, commits: readonly string[]): string {
  for (const commit of commits) {
    git(worktreePath, ['rev-parse', '--verify', `${commit}^{commit}`]);
    git(worktreePath, [
      '-c', 'user.name=zeus',
      '-c', 'user.email=zeus@localhost',
      'merge', '--no-ff', '--no-edit',
      '-m', `merge dependency ${commit.slice(0, 12)}`,
      commit,
    ]);
  }
  return readGitHead(worktreePath) ?? '';
}

export function resetWorktree(worktreePath: string, commit?: string | null): void {
  const target = commit?.trim() || readGitHead(worktreePath) || 'HEAD';
  git(worktreePath, ['rev-parse', '--verify', `${target}^{commit}`]);
  git(worktreePath, ['reset', '--hard', target]);
  git(worktreePath, ['clean', '-fd']);
}
