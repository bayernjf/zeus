/**
 * Apollo control plane — task/run lifecycle (P0 port).
 *
 * This is a service layer, not a second task model: zeus's `org_tasks` stays the
 * task source of truth and `apollo_runs` stays the run evidence slice. The
 * service adds the pieces apollo's `KernelStore` exposed around them:
 *
 *   - task projection (objective / acceptance / priority / role / team / repo)
 *   - task create / get / list / cancel with kernel audit events
 *   - run listing and run-event export
 *   - task budget status over Role/Team budgets
 *   - one-task evidence export (`TaskEvidenceExport` equivalent)
 *
 * The review gate (`acceptRun` / `rejectRun`) commits or resets the task
 * worktree and then moves the org task between `review`, `done` and `pending`.
 * Pipeline/DAG execution and run handoffs remain out of scope; they need the
 * orchestration slice tracked in the migration ledger.
 */
import type { OrgService } from '../../../core/org/org-service.js';
import type { OrgTask, OrgTaskStatus } from '../../../core/org/types.js';
import type {
  ApolloBudgetStatus,
  ApolloRunEventRecord,
  ApolloRunRecord,
  ApolloRunStore,
} from '../store/run-evidence.js';
import { evaluateBudget } from '../store/run-evidence.js';
import type { RoleStore } from '../store/roles-store.js';
import type { TeamStore } from '../store/teams-store.js';
import type {
  KernelAuditEvent,
  KernelAuditEventType,
  SqliteKernelAuditStore,
} from './audit-store.js';
import { assertWorktreeClean, commitWorktree, pinRunCommit, resetWorktree } from './worktree-git.js';
import type { ApolloHandoffStore, ApolloRunHandoff } from '../store/handoff-store.js';

export type ApolloTaskPriority = 'low' | 'medium' | 'high';
export type ApolloProjectStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done';

export type ApolloTaskRecord = {
  id: string;
  orgTaskId: string;
  organizationId: string;
  title: string;
  objective: string;
  acceptanceCriteria: string[];
  priority: ApolloTaskPriority;
  projectStatus: ApolloProjectStatus;
  status: OrgTaskStatus;
  roleId: string | null;
  teamId: string | null;
  repo: string | null;
  baseRef: string | null;
  baseCommit: string | null;
  workspacePath: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateApolloTaskInput = {
  organizationId: string;
  title: string;
  runtimeId: string;
  instruction: string;
  objective?: string;
  acceptanceCriteria?: string[];
  priority?: ApolloTaskPriority;
  projectStatus?: ApolloProjectStatus;
  roleId?: string;
  teamId?: string;
  /** Base repo for the task worktree; alias of workspace.baseRepo. */
  baseRepo?: string;
  baseRef?: string;
  baseCommit?: string;
  requiredSkill?: string;
  positionId?: string;
  idempotencyKey?: string;
  workspace?: { baseRepo: string; baseRef?: string; policy?: 'archive' | 'discard' };
};

export type UpdateApolloTaskInput = {
  roleId?: string | null;
  projectStatus?: ApolloProjectStatus;
};

export type ApolloTaskBudgetStatus = {
  taskId: string;
  role: (ApolloBudgetStatus & { scope: 'role'; scopeId: string }) | null;
  team: (ApolloBudgetStatus & { scope: 'team'; scopeId: string }) | null;
};

export type ApolloTaskEvidenceExport = {
  version: 1;
  exportedAt: string;
  task: ApolloTaskRecord;
  pipeline: null;
  runs: Array<ApolloRunRecord & { handoff: ApolloRunHandoff | null }>;
  events: Array<{ runId: string; events: ApolloRunEventRecord[] }>;
  handoffs: ApolloRunHandoff[];
  audit: KernelAuditEvent[];
  totals: {
    runs: number;
    acceptedRuns: number;
    failedRuns: number;
    cancelledRuns: number;
    inputTokens: number | null;
    outputTokens: number | null;
    costUsd: number | null;
    reportingRuns: number;
    durationMs: number;
  };
};

export interface ApolloRunEvidenceStore extends ApolloRunStore {
  listEvents?(runId: string): ApolloRunEventRecord[];
}

export type TaskLifecycleDeps = {
  org: OrgService;
  runs: ApolloRunEvidenceStore;
  audit: SqliteKernelAuditStore;
  roles?: RoleStore;
  teams?: TeamStore;
  handoffs?: ApolloHandoffStore;
};

type ParsedPayload = {
  runtimeId: string | null;
  instruction: string | null;
  objective: string;
  acceptanceCriteria: string[];
  priority: ApolloTaskPriority;
  projectStatus: ApolloProjectStatus;
  roleId: string | null;
  teamId: string | null;
  baseRepo: string | null;
  baseRef: string | null;
  baseCommit: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

function isProjectStatus(value: unknown): value is ApolloProjectStatus {
  return (
    value === 'backlog' ||
    value === 'todo' ||
    value === 'in_progress' ||
    value === 'in_review' ||
    value === 'blocked' ||
    value === 'done'
  );
}

function parsePayload(raw: unknown): ParsedPayload {
  const value = asRecord(raw);
  const priority =
    value.priority === 'low' || value.priority === 'high' ? value.priority : 'medium';
  const projectStatus = isProjectStatus(value.projectStatus) ? value.projectStatus : 'backlog';
  return {
    runtimeId: stringOrNull(value.runtimeId),
    instruction: stringOrNull(value.instruction),
    objective: typeof value.objective === 'string' ? value.objective : '',
    acceptanceCriteria: stringArray(value.acceptanceCriteria),
    priority,
    projectStatus,
    roleId: stringOrNull(value.roleId),
    teamId: stringOrNull(value.teamId),
    baseRepo: stringOrNull(value.baseRepo),
    baseRef: stringOrNull(value.baseRef),
    baseCommit: stringOrNull(value.baseCommit),
  };
}

function toTaskRecord(task: OrgTask): ApolloTaskRecord {
  const payload = parsePayload(task.payload);
  return {
    id: task.id,
    orgTaskId: task.id,
    organizationId: task.organizationId,
    title: task.title,
    objective: payload.objective,
    acceptanceCriteria: payload.acceptanceCriteria,
    priority: payload.priority,
    projectStatus: payload.projectStatus,
    status: task.status,
    roleId: payload.roleId,
    teamId: payload.teamId,
    repo: payload.baseRepo ?? task.workspaceBaseRepo ?? null,
    baseRef: payload.baseRef ?? task.workspaceBaseRef ?? null,
    baseCommit: payload.baseCommit,
    workspacePath: task.workspacePath ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function sumReported(values: Array<number | null>): number | null {
  const reported = values.filter((value): value is number => value !== null);
  return reported.length > 0 ? reported.reduce((sum, value) => sum + value, 0) : null;
}

export class TaskLifecycleService {
  constructor(private readonly deps: TaskLifecycleDeps) {}

  async createTask(input: CreateApolloTaskInput): Promise<ApolloTaskRecord> {
    const runtimeId = input.runtimeId.trim();
    const instruction = input.instruction.trim();
    if (!runtimeId) throw new Error('runtimeId is required');
    if (!instruction) throw new Error('instruction is required');
    if (input.projectStatus !== undefined && !isProjectStatus(input.projectStatus)) {
      throw new Error(`invalid projectStatus: ${String(input.projectStatus)}`);
    }

    await this.assertRoleTeam(input.roleId, input.teamId);
    const workspace = this.workspaceFor(input);

    const payload = {
      system: 'apollo',
      runtimeId,
      instruction,
      objective: input.objective ?? '',
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      priority: input.priority ?? 'medium',
      projectStatus: input.projectStatus ?? 'backlog',
      ...(input.roleId ? { roleId: input.roleId } : {}),
      ...(input.teamId ? { teamId: input.teamId } : {}),
      ...(input.baseRepo ? { baseRepo: input.baseRepo } : {}),
      ...(input.baseRef ? { baseRef: input.baseRef } : {}),
      ...(input.baseCommit ? { baseCommit: input.baseCommit } : {}),
    };

    const task = this.deps.org.createTask({
      organizationId: input.organizationId,
      title: input.title,
      payload,
      ...(input.requiredSkill ? { requiredSkill: input.requiredSkill } : {}),
      ...(input.positionId ? { positionId: input.positionId } : {}),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      ...(workspace ? { workspace } : {}),
      reviewRequired: true,
    });

    this.recordAudit('task.created', task, {
      title: task.title,
      runtimeId,
      roleId: input.roleId ?? null,
      teamId: input.teamId ?? null,
      repo: workspace?.baseRepo ?? null,
    });
    return toTaskRecord(task);
  }

  getTask(id: string): ApolloTaskRecord | null {
    const task = this.deps.org.listTasks().find(candidate => candidate.id === id);
    return task ? toTaskRecord(task) : null;
  }

  listTasks(organizationId?: string): ApolloTaskRecord[] {
    return this.deps.org.listTasks(organizationId).map(toTaskRecord);
  }

  cancelTask(id: string, note?: string): ApolloTaskRecord {
    const before = this.getTask(id);
    if (!before) throw new Error(`task not found: ${id}`);
    const cancelled = this.deps.org.cancel(id, note);
    if (before.status !== cancelled.status) {
      this.recordAudit('task.cancelled', cancelled, {
        note: note ?? null,
        previousStatus: before.status,
      });
    }
    return toTaskRecord(cancelled);
  }

  /** Apollo task projection update: role binding and/or project status. */
  async updateTask(id: string, input: UpdateApolloTaskInput): Promise<ApolloTaskRecord> {
    const task = this.getTask(id);
    if (!task) throw new Error(`task not found: ${id}`);
    const patch: Record<string, unknown> = {};
    const data: Record<string, unknown> = {};

    if (input.roleId !== undefined) {
      const nextRoleId = input.roleId?.trim() || null;
      if (nextRoleId !== task.roleId) {
        if (nextRoleId) {
          if (this.deps.roles) {
            const role = await this.deps.roles.getRole(nextRoleId);
            if (!role) throw new Error(`role not found: ${nextRoleId}`);
            if (!role.enabled) throw new Error(`role is disabled: ${nextRoleId}`);
          }
          if (task.teamId && this.deps.teams) {
            const team = await this.deps.teams.getTeam(task.teamId);
            if (team && !team.roleIds.includes(nextRoleId)) {
              throw new Error(`role ${nextRoleId} is not on team ${task.teamId}`);
            }
          }
        }
        patch.roleId = nextRoleId;
        data.roleId = nextRoleId;
        data.previousRoleId = task.roleId;
      }
    }

    if (input.projectStatus !== undefined) {
      if (!isProjectStatus(input.projectStatus)) {
        throw new Error(`invalid projectStatus: ${String(input.projectStatus)}`);
      }
      if (input.projectStatus !== task.projectStatus) {
        patch.projectStatus = input.projectStatus;
        data.projectStatus = input.projectStatus;
        data.previousProjectStatus = task.projectStatus;
      }
    }

    if (Object.keys(patch).length === 0) return task;
    const updated = this.deps.org.updateTaskPayload(id, patch);
    this.recordAudit('task.updated', updated, data);
    return toTaskRecord(updated);
  }

  /**
   * Delete a task only when it produced no run evidence. Apollo keeps runs,
   * audits and worktrees as evidence; a task with runs must be cancelled or
   * released, never deleted.
   */
  deleteTask(id: string): boolean {
    const task = this.getTask(id);
    if (!task) return false;
    if (this.listRuns(id).length > 0) {
      throw new Error(`task ${id} has runs; only a task without runs can be deleted`);
    }
    if (task.status === 'running') {
      throw new Error(`task ${id} is running and cannot be deleted`);
    }
    if (task.workspacePath) this.deps.org.releaseTaskWorkspace(id);
    const deleted = this.deps.org.deleteTask(id);
    if (deleted) {
      this.deps.audit.append({
        type: 'task.deleted',
        taskId: id,
        teamId: task.teamId,
        data: { title: task.title, status: task.status },
      });
    }
    return deleted;
  }

  /** Provision the task worktree without starting a run. */
  provisionTask(id: string): ApolloTaskRecord {
    const task = this.getTask(id);
    if (!task) throw new Error(`task not found: ${id}`);
    return toTaskRecord(this.deps.org.provisionTaskWorkspace(id));
  }

  /** Release a clean task worktree explicitly. */
  releaseTask(id: string): ApolloTaskRecord {
    const task = this.getTask(id);
    if (!task) throw new Error(`task not found: ${id}`);
    if (!task.workspacePath) return task;
    assertWorktreeClean(task.workspacePath);
    return toTaskRecord(this.deps.org.releaseTaskWorkspace(id));
  }

  getRun(runId: string): ApolloRunRecord | null {
    return this.deps.runs.getRun(runId);
  }

  listRuns(taskId: string): ApolloRunRecord[] {
    return this.deps.runs.listRuns(taskId);
  }

  /**
   * Accept a reviewed run: commit the worktree, pin the commit, mark the run
   * done and settle the org task. The task stays in `review` if any step throws,
   * so a transient git failure cannot silently accept partial work.
   */
  acceptRun(runId: string, files?: readonly string[]): { run: ApolloRunRecord; task: ApolloTaskRecord } {
    const run = this.deps.runs.getRun(runId);
    if (!run) throw new Error(`run not found: ${runId}`);
    if (run.status !== 'review') throw new Error(`run ${runId} cannot be accepted from status ${run.status}`);
    const task = this.deps.org.getTask(run.orgTaskId);
    if (task.status !== 'review') throw new Error(`task ${task.id} is not in review (status=${task.status})`);
    const workspacePath = task.workspacePath;
    if (!workspacePath) throw new Error(`task ${task.id} has no worktree to accept`);

    const commit = commitWorktree(workspacePath, `task: accept ${task.title}`, files);
    if (task.workspaceBaseRepo) pinRunCommit(task.workspaceBaseRepo, run.id, commit.commitSha);

    const now = new Date().toISOString();
    const accepted: ApolloRunRecord = {
      ...run,
      status: 'done',
      updatedAt: now,
      artifacts: {
        ...run.artifacts,
        git: {
          ...(run.artifacts.git ?? {
            baseCommit: null,
            commitSha: null,
            diffStat: null,
            changedFiles: [],
            dirty: false,
          }),
          commitSha: commit.commitSha,
          changedFiles: commit.changedFiles,
          dirty: false,
        },
      },
    };
    this.deps.runs.recordRun(accepted);
    this.deps.runs.appendEvent({
      id: `${run.id}:accepted`,
      runId: run.id,
      seq: this.nextRunSeq(run.id),
      type: 'accepted',
      data: JSON.stringify({ commitSha: commit.commitSha, files: files ?? null }),
      at: now,
    });
    const done = this.deps.org.acceptTaskReview(task.id);
    this.recordAudit('run.accepted', done, {
      runId: run.id,
      commitSha: commit.commitSha,
      roleId: run.roleId,
      files: files ?? null,
    });
    return { run: accepted, task: toTaskRecord(done) };
  }

  /**
   * Reject a reviewed run: reset the worktree to the captured base commit,
   * queue the run again and return the org task to `pending`.
   */
  rejectRun(
    runId: string,
    options: { resetTo?: string; note?: string } = {},
  ): { run: ApolloRunRecord; task: ApolloTaskRecord } {
    const run = this.deps.runs.getRun(runId);
    if (!run) throw new Error(`run not found: ${runId}`);
    if (run.status !== 'review') throw new Error(`run ${runId} cannot be rejected from status ${run.status}`);
    const task = this.deps.org.getTask(run.orgTaskId);
    if (task.status !== 'review') throw new Error(`task ${task.id} is not in review (status=${task.status})`);
    const workspacePath = task.workspacePath;
    if (workspacePath) resetWorktree(workspacePath, options.resetTo ?? run.artifacts.git?.baseCommit ?? null);

    const now = new Date().toISOString();
    const rejected: ApolloRunRecord = {
      ...run,
      status: 'queued',
      updatedAt: now,
      artifacts: {
        ...run.artifacts,
        git: {
          ...(run.artifacts.git ?? {
            baseCommit: null,
            commitSha: null,
            diffStat: null,
            changedFiles: [],
            dirty: false,
          }),
          commitSha: null,
          changedFiles: [],
          dirty: false,
        },
      },
    };
    this.deps.runs.recordRun(rejected);
    this.deps.runs.appendEvent({
      id: `${run.id}:rejected`,
      runId: run.id,
      seq: this.nextRunSeq(run.id),
      type: 'rejected',
      data: JSON.stringify({ resetTo: options.resetTo ?? run.artifacts.git?.baseCommit ?? null }),
      at: now,
    });
    const pending = this.deps.org.rejectTaskReview(task.id, options.note);
    this.recordAudit('run.rejected', pending, {
      runId: run.id,
      roleId: run.roleId,
      resetTo: options.resetTo ?? run.artifacts.git?.baseCommit ?? null,
    });
    return { run: rejected, task: toTaskRecord(pending) };
  }

  listRunEvents(runId: string): ApolloRunEventRecord[] {
    return this.deps.runs.listEvents?.(runId) ?? [];
  }

  /** Handoff receipts for a task, newest first. */
  listHandoffs(taskId: string): ApolloRunHandoff[] {
    return this.deps.handoffs?.listHandoffs(taskId) ?? [];
  }

  /** The handoff that delivered work into this run, if any. */
  getHandoffForRun(runId: string): ApolloRunHandoff | null {
    return this.deps.handoffs?.getHandoffForRun(runId) ?? null;
  }

  /**
   * Record the receipt for an edge that just delivered into a run. The pipeline
   * producer calls this when B03 lands; the store is already durable so the
   * receipt cannot be lost between steps.
   */
  recordHandoff(input: Parameters<ApolloHandoffStore['recordHandoff']>[0]): ApolloRunHandoff {
    if (!this.deps.handoffs) throw new Error('apollo handoff store is not configured');
    return this.deps.handoffs.recordHandoff(input);
  }

  async budgetStatus(taskId: string, roleId?: string): Promise<ApolloTaskBudgetStatus | null> {
    const task = this.getTask(taskId);
    if (!task) return null;
    const runs = this.listRuns(taskId);
    const selectedRoleId = roleId ?? task.roleId;

    const roleRecord = selectedRoleId && this.deps.roles
      ? await this.deps.roles.getRole(selectedRoleId)
      : null;
    const teamRecord = task.teamId && this.deps.teams
      ? await this.deps.teams.getTeam(task.teamId)
      : null;

    const role = selectedRoleId
      ? {
          ...evaluateBudget(
            runs.filter(run => run.roleId === selectedRoleId),
            roleRecord?.budget ?? null,
          ),
          scope: 'role' as const,
          scopeId: selectedRoleId,
        }
      : null;
    const team = task.teamId
      ? {
          ...evaluateBudget(runs, teamRecord?.budget ?? null),
          scope: 'team' as const,
          scopeId: task.teamId,
        }
      : null;

    return { taskId, role, team };
  }

  /** Refuse work when a Role or Team budget is already exceeded; writes audit first. */
  async assertBudget(taskId: string, roleId?: string, action = 'run'): Promise<void> {
    const status = await this.budgetStatus(taskId, roleId);
    if (!status) throw new Error(`task not found: ${taskId}`);
    const exceeded = [status.role, status.team].filter(
      (entry): entry is ApolloBudgetStatus & { scope: 'role' | 'team'; scopeId: string } =>
        Boolean(entry?.exceeded),
    );
    if (exceeded.length === 0) return;
    const task = this.getTask(taskId);
    this.deps.audit.append({
      type: 'budget.blocked',
      taskId,
      teamId: task?.teamId ?? null,
      data: {
        action,
        scopes: exceeded.map(entry => ({
          scope: entry.scope,
          scopeId: entry.scopeId,
          reasons: entry.reasons,
        })),
      },
    });
    throw new Error(
      `Budget exceeded for task ${taskId}: ${exceeded
        .map(entry => `${entry.scope} ${entry.scopeId} (${entry.reasons.join('; ')})`)
        .join(', ')}.`,
    );
  }

  exportTask(id: string): ApolloTaskEvidenceExport | null {
    const task = this.getTask(id);
    if (!task) return null;
    const runs = this.listRuns(id).map(run => ({
      ...run,
      handoff: this.getHandoffForRun(run.id),
    }));
    const handoffs = this.listHandoffs(id);
    const events = runs.map(run => ({ runId: run.id, events: this.listRunEvents(run.id) }));
    const audit = this.deps.audit.list({ taskId: id, limit: 1000 });

    const reportingRuns = runs.filter(
      run =>
        run.usage.inputTokens !== null ||
        run.usage.outputTokens !== null ||
        run.usage.costUsd !== null,
    ).length;

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      task,
      pipeline: null,
      runs,
      events,
      handoffs,
      audit,
      totals: {
        runs: runs.length,
        acceptedRuns: runs.filter(run => run.status === 'done').length,
        failedRuns: runs.filter(run => run.status === 'failed').length,
        cancelledRuns: runs.filter(run => run.status === 'cancelled').length,
        inputTokens: sumReported(runs.map(run => run.usage.inputTokens)),
        outputTokens: sumReported(runs.map(run => run.usage.outputTokens)),
        costUsd: sumReported(runs.map(run => run.usage.costUsd)),
        reportingRuns,
        durationMs: runs.reduce((sum, run) => sum + run.artifacts.durationMs, 0),
      },
    };
  }

  private workspaceFor(input: CreateApolloTaskInput):
    | { baseRepo: string; baseRef?: string; policy?: 'archive' | 'discard' }
    | undefined {
    if (input.workspace) {
      if (input.baseRepo && input.baseRepo !== input.workspace.baseRepo) {
        throw new Error('baseRepo and workspace.baseRepo must match when both are provided');
      }
      return input.workspace;
    }
    if (!input.baseRepo) return undefined;
    return {
      baseRepo: input.baseRepo,
      ...(input.baseRef ? { baseRef: input.baseRef } : {}),
    };
  }

  private async assertRoleTeam(roleId?: string, teamId?: string): Promise<void> {
    if (roleId && this.deps.roles) {
      const role = await this.deps.roles.getRole(roleId);
      if (!role) throw new Error(`role not found: ${roleId}`);
      if (!role.enabled) throw new Error(`role is disabled: ${roleId}`);
    }
    if (teamId && this.deps.teams) {
      const team = await this.deps.teams.getTeam(teamId);
      if (!team) throw new Error(`team not found: ${teamId}`);
      if (!team.enabled) throw new Error(`team is disabled: ${teamId}`);
      if (roleId && !team.roleIds.includes(roleId)) {
        throw new Error(`role ${roleId} is not on team ${teamId}`);
      }
    }
  }

  private nextRunSeq(runId: string): number {
    const events = this.deps.runs.listEvents?.(runId) ?? [];
    return events.reduce((max, event) => Math.max(max, event.seq), 0) + 1;
  }

  private recordAudit(
    type: KernelAuditEventType,
    task: OrgTask,
    data: Record<string, unknown>,
  ): KernelAuditEvent {
    const payload = parsePayload(task.payload);
    return this.deps.audit.append({
      type,
      taskId: task.id,
      teamId: payload.teamId,
      data,
    });
  }
}
