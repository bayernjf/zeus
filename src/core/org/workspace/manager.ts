/**
 * F1.2 workspace isolation contract. A task may run inside an isolated
 * directory (today: a git worktree) so its writes never touch the base repo
 * checkout; settlement archives or discards it according to policy.
 *
 * The manager is synchronous on purpose: acquire runs during claim (one git
 * invocation per task) and archive/discard run at settlement, both low
 * frequency relative to task execution, so blocking that single dispatch call
 * is cheaper than threading an async boundary through the state machine.
 */
export interface WorkspaceRequest {
  organizationId: string;
  taskId: string;
  baseRepo: string;
  baseRef?: string;
}

export interface AcquiredWorkspace {
  /** Absolute path of the isolated directory. */
  path: string;
}

export type WorkspacePolicy = 'archive' | 'discard';

export type WorkspaceValidationResult =
  | { ok: true; repo: string }
  | {
      ok: false;
      code: 'WORKSPACE_REPO_MISSING' | 'WORKSPACE_REPO_NOT_ALLOWED' | 'WORKSPACE_REPO_NOT_GIT' | 'WORKSPACE_BASE_REF_INVALID';
      message: string;
    };

/** Outcome of folding a reviewed workspace back into its base checkout. */
export type WorkspaceMergeStatus =
  | 'merged'
  | 'up-to-date'
  /**
   * The worktree HEAD equals the base checkout HEAD: the run produced no commit
   * beyond base (e.g. only untracked files, which the dirty check ignores). A
   * review must not silently settle this as done — it is a blocked state the
   * operator must resolve (commit the work or reject the run).
   */
  | 'no-commit'
  | 'conflict'
  | 'dirty'
  | 'skipped';

export interface WorkspaceMergeResult {
  status: WorkspaceMergeStatus;
  /** Branch the base checkout was on; absent when it is detached. */
  baseBranch?: string;
  /** Worktree HEAD that was merged (or found already contained). */
  commit?: string;
  /** Unmerged paths when status is `conflict`. */
  files?: string[];
  /** Human-readable reason for dirty/skipped/conflict. */
  detail?: string;
}

export interface WorkspaceManager {
  /** Create the isolated workspace; throws when the repo is not allowed. */
  acquire(request: WorkspaceRequest): AcquiredWorkspace;
  /**
   * Side-effect-free check of baseRepo / baseRef before dispatch: verifies the
   * same allow-list and git repository rules as `acquire` without creating a
   * worktree directory. Optional for non-git or in-memory test managers.
   */
  validate?(request: WorkspaceRequest): WorkspaceValidationResult;
  /** Pack the workspace and remove it; returns the artifact path. */
  archive(path: string): string;
  /** Remove the workspace without keeping anything. */
  release(path: string): void;
  /**
   * Fold the workspace's committed HEAD into the base checkout's current
   * branch. Optional: managers without a VCS (or older implementations) can
   * omit it, in which case review simply settles as before.
   */
  merge?(path: string): WorkspaceMergeResult;
}

/** Raised when a workspace cannot be created (bad repo, escaping path, git). */
export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}
