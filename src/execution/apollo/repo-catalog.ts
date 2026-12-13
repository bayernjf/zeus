/**
 * The base repos a task may be branched from.
 *
 * `ZEUS_WORKSPACE_ALLOWED_REPOS` is the only authority: the worktree manager
 * refuses any path outside it, so a picker anywhere else (the board's create
 * dialog, nudge's card form) must read this list rather than keep a copy that
 * drifts. A repo configured but missing on disk is reported as such instead of
 * being dropped — the operator needs to see the typo, not an empty menu.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';

export type WorkspaceRepoDescriptor = {
  /** Absolute path as configured. */
  path: string;
  /** Last path segment, what a picker shows. */
  name: string;
  exists: boolean;
  /** Null when the path is not a usable git repo. */
  branch: string | null;
  head: string | null;
  /** Uncommitted files in the base repo; a worktree is cut from HEAD, so they will not travel. */
  dirty: boolean | null;
  /** Why the repo is unusable, or a short summary when it is. */
  detail: string;
};

const GIT_TIMEOUT_MS = 3_000;

/** Read the allow-list exactly the way the workspace manager does. */
export function allowedReposFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.ZEUS_WORKSPACE_ALLOWED_REPOS ?? '')
    .split(',')
    .map(repo => repo.trim())
    .filter(repo => repo.length > 0);
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise(resolve => {
    execFile('git', args, { cwd, encoding: 'utf8', timeout: GIT_TIMEOUT_MS }, (error, stdout) => {
      resolve(error ? null : String(stdout).trim());
    });
  });
}

async function describe(path: string): Promise<WorkspaceRepoDescriptor> {
  const name = basename(path) || path;
  if (!existsSync(path)) {
    return { path, name, exists: false, branch: null, head: null, dirty: null, detail: 'Path does not exist.' };
  }
  const [branch, head, status] = await Promise.all([
    git(path, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(path, ['rev-parse', '--short', 'HEAD']),
    git(path, ['status', '--porcelain']),
  ]);
  if (head === null) {
    // Either git is absent or this is not a repository: both mean a task cannot
    // be cut from it, and the difference does not change the operator's move.
    return { path, name, exists: true, branch: null, head: null, dirty: null, detail: 'Not a git repository (or git is unavailable).' };
  }
  const dirty = status === null ? null : status.length > 0;
  return {
    path,
    name,
    exists: true,
    branch,
    head,
    dirty,
    detail: dirty ? `On ${branch ?? 'HEAD'} with uncommitted changes.` : `On ${branch ?? 'HEAD'}.`,
  };
}

export async function listWorkspaceRepos(paths: string[]): Promise<WorkspaceRepoDescriptor[]> {
  return Promise.all(paths.map(describe));
}
