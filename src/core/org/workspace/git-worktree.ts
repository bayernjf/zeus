/**
 * F1.2 default workspace manager: one `git worktree` per task under
 * <root>/<orgId>/<taskId>, created from an allow-listed base repo.
 *
 * Security posture is fail-closed: the base repo is resolved through
 * realpathSync and must sit under one of `allowedRepos`; anything else throws
 * before a directory is created. The worktree target is additionally checked
 * to stay inside <root> so an odd organization/task id cannot escape it.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, resolve, sep } from 'node:path';
import {
  type AcquiredWorkspace,
  type WorkspaceManager,
  type WorkspaceMergeResult,
  type WorkspaceRequest,
  type WorkspaceValidationResult,
  WorkspaceError,
} from './manager.js';

export interface GitWorktreeManagerOptions {
  /** Root under which <orgId>/<taskId> directories are created. */
  root: string;
  /** Absolute repo roots a task may branch worktrees from. */
  allowedRepos: string[];
  /**
   * Drop `*.tar.gz` archives older than this many days. 0 (default) keeps
   * them forever; long-lived self-hosting wants a bound because each archive
   * is a full checkout (tens of MB) and settlement adds one per accepted run.
   */
  archiveRetentionDays?: number;
}

/** Filesystem-safe path segment for an org/task id. */
function slugSegment(id: string): string {
  const slug = id.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'id';
}

export class GitWorktreeManager implements WorkspaceManager {
  private readonly root: string;
  private readonly allowedRepos: string[];
  private readonly archiveRetentionDays: number;
  private readonly repoByPath = new Map<string, string>();

  constructor(options: GitWorktreeManagerOptions) {
    // Resolve roots through realpath so macOS /var → /private/var symlinks do
    // not make an allow-listed repo look foreign at acquire time.
    this.root = realpathSync(resolve(options.root));
    this.allowedRepos = options.allowedRepos.map(repo => {
      try {
        return realpathSync(resolve(repo));
      } catch {
        return resolve(repo);
      }
    });
    this.archiveRetentionDays = options.archiveRetentionDays ?? 0;
    // Sweep at boot as well as at settlement: a service that idles (or is
    // restarted after a long gap) still sheds archives older than the window.
    this.pruneArchives();
  }

  acquire(request: WorkspaceRequest): AcquiredWorkspace {
    const repo = this.assertAllowedRepo(request.baseRepo);
    // Ids travel into a filesystem path that child processes then put on PATH
    // (npm run prepends node_modules/.bin). A ':' in the path splits that PATH
    // entry and every check dies with "tsc: command not found", so segments are
    // slugged before use; '/' can never reach the resolver.
    const target = resolve(this.root, slugSegment(request.organizationId), slugSegment(request.taskId));
    if (!this.insideRoot(target)) {
      throw new WorkspaceError(`workspace path escapes root: ${target}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    this.git(repo, ['worktree', 'add', '--detach', target, request.baseRef ?? 'HEAD']);
    this.repoByPath.set(target, repo);
    return { path: target };
  }

  validate(request: WorkspaceRequest): WorkspaceValidationResult {
    const baseRepo = String(request.baseRepo || '').trim();
    if (!baseRepo) {
      return { ok: false, code: 'WORKSPACE_REPO_MISSING', message: 'base repo is empty' };
    }
    let real: string;
    try {
      real = realpathSync(resolve(baseRepo));
    } catch {
      return { ok: false, code: 'WORKSPACE_REPO_MISSING', message: `base repo does not exist: ${baseRepo}` };
    }
    const allowed = this.allowedRepos.some(
      root => real === root || real.startsWith(root.endsWith(sep) ? root : root + sep),
    );
    if (!allowed) {
      return { ok: false, code: 'WORKSPACE_REPO_NOT_ALLOWED', message: `base repo outside allowed roots: ${baseRepo}` };
    }
    try {
      this.git(real, ['rev-parse', '--git-dir']);
    } catch {
      return { ok: false, code: 'WORKSPACE_REPO_NOT_GIT', message: `base repo is not a git checkout: ${baseRepo}` };
    }
    if (request.baseRef) {
      try {
        this.git(real, ['rev-parse', '--verify', '--end-of-options', `${request.baseRef}^{commit}`]);
      } catch {
        return { ok: false, code: 'WORKSPACE_BASE_REF_INVALID', message: `base ref not found in ${baseRepo}: ${request.baseRef}` };
      }
    }
    return { ok: true, repo: real };
  }

  archive(path: string): string {
    if (!existsSync(path)) throw new WorkspaceError(`workspace not found: ${path}`);
    const artifact = `${path}.tar.gz`;
    execFileSync('tar', ['-czf', artifact, '-C', dirname(path), basename(path)], { stdio: 'pipe' });
    this.pruneArchives();
    this.release(path);
    return artifact;
  }

  /**
   * Delete archives under `<root>/<org>/` whose mtime is older than the
   * retention window. File mtime is the settlement time, which is the only
   * timestamp that survives a copy and needs no sidecar index.
   */
  pruneArchives(now = Date.now()): string[] {
    if (this.archiveRetentionDays <= 0) return [];
    const cutoff = now - this.archiveRetentionDays * 24 * 60 * 60 * 1000;
    const removed: string[] = [];
    for (const org of readdirSync(this.root, { withFileTypes: true })) {
      if (!org.isDirectory()) continue;
      const dir = resolve(this.root, org.name);
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith('.tar.gz')) continue;
        const candidate = resolve(dir, file.name);
        try {
          if (statSync(candidate).mtimeMs < cutoff) {
            unlinkSync(candidate);
            removed.push(candidate);
          }
        } catch {
          // Housekeeping only: a racing cleanup or permission hiccup must not
          // fail the settlement that triggered the sweep.
        }
      }
    }
    return removed;
  }

  release(path: string): void {
    const repo = this.repoByPath.get(path);
    try {
      this.git(repo ?? path, ['worktree', 'remove', '--force', path]);
    } catch {
      // A worktree registry can be stale (process killed mid-run); fall back to
      // removing the directory so the task does not leak disk.
      rmSync(path, { recursive: true, force: true });
    }
    if (repo) {
      try {
        this.git(repo, ['worktree', 'prune']);
      } catch {
        // prune is housekeeping only; never fail a settlement over it.
      }
    }
    this.repoByPath.delete(path);
  }

  /**
   * Fold the worktree's committed HEAD into the base checkout's current
   * branch. The worktree is detached (see acquire), so the commit only exists
   * on that HEAD until this runs; without it, review would settle and the
   * commit would disappear with the workspace.
   *
   * Dirty checkouts are refused rather than merged: a half-applied merge in
   * the base repo is worse than a review that needs a second look. Conflicts
   * are aborted so the base stays exactly as it was; the unmerged paths are
   * returned for the reviewer.
   */
  merge(path: string): WorkspaceMergeResult {
    if (!existsSync(path)) return { status: 'skipped', detail: 'workspace not found' };
    const commonDir = this.out(path, ['rev-parse', '--git-common-dir']);
    const base = dirname(resolve(path, commonDir));
    let baseBranch: string;
    try {
      baseBranch = this.out(base, ['symbolic-ref', '--short', 'HEAD']);
    } catch {
      return { status: 'skipped', detail: 'base checkout is not on a branch' };
    }
    const worktreeDirty = this.out(path, ['status', '--porcelain', '--untracked-files=no']);
    if (worktreeDirty.length > 0) {
      return { status: 'dirty', baseBranch, detail: 'worktree has uncommitted tracked changes' };
    }
    const baseDirty = this.out(base, ['status', '--porcelain', '--untracked-files=no']);
    if (baseDirty.length > 0) {
      return { status: 'dirty', baseBranch, detail: 'base checkout has uncommitted tracked changes' };
    }
    const commit = this.out(path, ['rev-parse', 'HEAD']);
    const baseHead = this.out(base, ['rev-parse', 'HEAD']);
    if (commit === baseHead) {
      // No commit past the base ref. Separate two cases the HEAD test alone
      // cannot: an agent that left untracked deliverables without committing
      // (the work would never reach the base, so a review must not settle it
      // as done) versus a clean no-op where the tree already matches base (a
      // legitimate up-to-date settlement, e.g. an idempotent pipeline step that
      // re-wrote what the base already contains and so produced no new commit).
      const untracked = this.out(path, ['status', '--porcelain', '--untracked-files=normal']);
      if (untracked.length > 0) {
        return {
          status: 'no-commit',
          baseBranch,
          commit,
          detail: 'worktree has untracked files but no commit beyond the base ref',
        };
      }
      return { status: 'up-to-date', baseBranch, commit };
    }
    if (this.isAncestor(base, commit, baseHead)) {
      return { status: 'up-to-date', baseBranch, commit };
    }
    try {
      // A merge commit needs a committer identity. Hosts without a git config
      // (CI runners, clean HOME) make `git merge` fail with
      // "Committer identity unknown", which the catch below would misreport
      // as a conflict. Pass an explicit identity, matching the convention in
      // worktree-git.ts so the commit is attributable to zeus, not a host user.
      this.git(base, [
        '-c',
        'user.name=zeus',
        '-c',
        'user.email=zeus@localhost',
        'merge',
        '--no-ff',
        '--no-edit',
        commit,
      ]);
    } catch (err) {
      const files = this.out(base, ['diff', '--name-only', '--diff-filter=U'])
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
      try {
        this.git(base, ['merge', '--abort']);
      } catch {
        // A failed abort leaves MERGE_HEAD behind; report it rather than hide it.
      }
      const detail = err instanceof Error ? err.message : String(err);
      return { status: 'conflict', baseBranch, commit, ...(files.length ? { files } : {}), detail };
    }
    return { status: 'merged', baseBranch, commit };
  }

  /** Realpath the repo, enforce the allow-list, and require a git checkout. */
  private assertAllowedRepo(baseRepo: string): string {
    let real: string;
    try {
      real = realpathSync(resolve(baseRepo));
    } catch {
      throw new WorkspaceError(`base repo does not exist: ${baseRepo}`);
    }
    const allowed = this.allowedRepos.some(
      root => real === root || real.startsWith(root.endsWith(sep) ? root : root + sep),
    );
    if (!allowed) throw new WorkspaceError(`base repo outside allowed roots: ${baseRepo}`);
    try {
      this.git(real, ['rev-parse', '--git-dir']);
    } catch {
      throw new WorkspaceError(`base repo is not a git checkout: ${baseRepo}`);
    }
    return real;
  }

  private insideRoot(path: string): boolean {
    return path === this.root || path.startsWith(this.root + sep);
  }

  private git(cwd: string, args: string[]): void {
    execFileSync('git', args, { cwd, stdio: 'pipe' });
  }

  private isAncestor(cwd: string, ancestor: string, descendant: string): boolean {
    try {
      this.git(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]);
      return true;
    } catch {
      return false;
    }
  }

  private out(cwd: string, args: string[]): string {
    return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      .toString()
      .trim();
  }
}
