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
 * Serial pipeline, DAG, parallel lanes and run handoffs are in scope; the
 * remaining orchestration gaps are tracked in the migration ledger.
 */
import type { OrgTask } from '../../../core/org/types.js';
import type {
  ApolloBudgetStatus,
  ApolloRunEventRecord,
  ApolloRunRecord,
} from '../store/run-evidence.js';
import { evaluateBudget } from '../store/run-evidence.js';
import type { KernelAuditEvent, KernelAuditEventType } from './audit-store.js';
import { assertWorktreeClean, commitWorktree, pinRunCommit, resetWorktree } from './worktree-git.js';
import { TaskLifecycleExecutor } from './task-lifecycle-executor.js';
import type { ApolloHandoffStore, ApolloRunHandoff } from '../store/handoff-store.js';
import { validatePipelineTemplates } from './pipeline-template.js';
import {
  asRecord,
  isProjectStatus,
  parsePayload,
  stringOrNull,
  sumReported,
  toTaskRecord,
  type ApolloCoordinatorSummary,
  type ApolloKernelMetrics,
  type ApolloParallelTeamResult,
  type ApolloPipelineStep,
  type ApolloPipelineStepInput,
  type ApolloTaskBudgetStatus,
  type ApolloTaskEvidenceExport,
  type ApolloTaskPipeline,
  type ApolloTaskRecord,
  type ApolloTeamPipelinePlan,
  type CreateApolloTaskInput,
  type TaskLifecycleDeps,
  type UpdateApolloTaskInput,
} from './task-lifecycle-model.js';

export type {
  ApolloRunEvidenceStore,
  ApolloTaskBudgetStatus,
  ApolloKernelMetrics,
  ApolloTaskEvidenceExport,
  ApolloTaskPriority,
  ApolloProjectStatus,
  ApolloPipelineStepInput,
  ApolloPipelineStep,
  ApolloPipelineStepResult,
  ApolloPipelineStatus,
  ApolloPipelineSnapshot,
  ApolloTaskPipeline,
  ApolloTemplateIssue,
  ApolloTaskRecord,
  CreateApolloTaskInput,
  UpdateApolloTaskInput,
  TaskLifecycleDeps,
} from './task-lifecycle-model.js';

export class TaskLifecycleService {
  /** Pipeline/DAG execution group, extracted to `TaskLifecycleExecutor` (P4-34). */
  readonly executor: TaskLifecycleExecutor;

  constructor(private readonly deps: TaskLifecycleDeps) {
    this.executor = new TaskLifecycleExecutor(deps, this);
  }

  async createTask(input: CreateApolloTaskInput): Promise<ApolloTaskRecord> {
    const runtimeId = input.runtimeId.trim();
    const instruction = input.instruction.trim();
    if (!runtimeId) throw new Error('runtimeId is required');
    if (!instruction) throw new Error('instruction is required');
    if (input.projectStatus !== undefined && !isProjectStatus(input.projectStatus)) {
      throw new Error(`invalid projectStatus: ${String(input.projectStatus)}`);
    }

    await this.assertRoleTeam(input.roleId, input.teamId);
    const pipeline = await this.normalizePipeline(input.pipeline);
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
      ...(pipeline ? { pipeline } : {}),
    };

    const task = this.deps.org.createTask({
      organizationId: input.organizationId,
      title: input.title,
      payload,
      ...(input.requiredSkill ? { requiredSkill: input.requiredSkill } : {}),
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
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

  /**
   * Aggregate task/run metrics over an optional time window and team scope.
   * This ports apollo's `KernelMetrics`/`KernelStore.getMetrics`; zeus's org
   * tasks remain the task source and `apollo_runs` remains the run slice.
   */
  getMetrics(filter: { since?: string; until?: string; teamId?: string } = {}): ApolloKernelMetrics {
    const parseBound = (value: string | undefined, name: string): number | null => {
      if (!value) return null;
      const parsed = Date.parse(value);
      if (Number.isNaN(parsed)) throw new Error(`${name} must be a valid date`);
      return parsed;
    };
    const since = parseBound(filter.since, 'since');
    const until = parseBound(filter.until, 'until');
    const inWindow = (iso: string): boolean => {
      const at = Date.parse(iso);
      if (Number.isNaN(at)) return false;
      if (since !== null && at < since) return false;
      if (until !== null && at > until) return false;
      return true;
    };

    const tasks = this.listTasks().filter(task => !filter.teamId || task.teamId === filter.teamId);
    const taskTotals = { total: 0, done: 0, failed: 0, cancelled: 0, open: 0 };
    for (const task of tasks) {
      if (!inWindow(task.createdAt)) continue;
      taskTotals.total++;
      if (task.status === 'done') taskTotals.done++;
      else if (task.status === 'failed') taskTotals.failed++;
      else if (task.status === 'cancelled') taskTotals.cancelled++;
      else taskTotals.open++;
    }

    type RuntimeBucket = {
      runs: number;
      succeeded: number;
      failed: number;
      cancelled: number;
      durationMs: number;
      costUsd: number;
      reporting: number;
    };
    type RoleBucket = { runs: number; succeeded: number; failed: number; cancelled: number; durationMs: number };
    const runtimeBuckets = new Map<string, RuntimeBucket>();
    const roleBuckets = new Map<string, RoleBucket>();
    const bucketFor = <T>(map: Map<string, T>, key: string, init: () => T): T => {
      const existing = map.get(key);
      if (existing) return existing;
      const created = init();
      map.set(key, created);
      return created;
    };

    const runsTotals = { total: 0, executed: 0, succeeded: 0, failed: 0, cancelled: 0, inFlight: 0 };
    let durationMs = 0;
    let reportingRuns = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;

    for (const task of tasks) {
      for (const run of this.listRuns(task.id)) {
        if (!inWindow(run.createdAt)) continue;
        runsTotals.total++;
        const runDuration = run.artifacts.durationMs || 0;
        durationMs += runDuration;
        const reported = run.usage.inputTokens !== null || run.usage.outputTokens !== null || run.usage.costUsd !== null;
        if (reported) {
          reportingRuns++;
          inputTokens += run.usage.inputTokens ?? 0;
          outputTokens += run.usage.outputTokens ?? 0;
          costUsd += run.usage.costUsd ?? 0;
        }

        const runtime = bucketFor(runtimeBuckets, run.runtimeId || 'unresolved', () => ({
          runs: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
          durationMs: 0,
          costUsd: 0,
          reporting: 0,
        }));
        runtime.runs++;
        runtime.durationMs += runDuration;
        if (reported) {
          runtime.reporting++;
          runtime.costUsd += run.usage.costUsd ?? 0;
        }

        const role = bucketFor(roleBuckets, run.roleId ?? 'unassigned', () => ({
          runs: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
          durationMs: 0,
        }));
        role.runs++;
        role.durationMs += runDuration;

        if (run.status === 'review' || run.status === 'done') {
          runsTotals.succeeded++;
          runsTotals.executed++;
          runtime.succeeded++;
          role.succeeded++;
        } else if (run.status === 'failed') {
          runsTotals.failed++;
          runsTotals.executed++;
          runtime.failed++;
          role.failed++;
        } else if (run.status === 'cancelled') {
          runsTotals.cancelled++;
          runsTotals.executed++;
          runtime.cancelled++;
          role.cancelled++;
        } else {
          runsTotals.inFlight++;
        }
      }
    }

    const audit = this.deps.audit
      .list({ limit: 1000 })
      .filter(event => inWindow(event.at) && (!filter.teamId || event.teamId === filter.teamId));
    const retries = audit.filter(event => event.type === 'pipeline.retried').length;
    const rejections = audit.filter(event => event.type === 'run.rejected').length;

    return {
      generatedAt: new Date().toISOString(),
      window: { since: filter.since ?? null, until: filter.until ?? null },
      teamId: filter.teamId ?? null,
      tasks: taskTotals,
      runs: {
        ...runsTotals,
        successRate: runsTotals.executed > 0 ? runsTotals.succeeded / runsTotals.executed : null,
      },
      rework: {
        retries,
        rejections,
        reworkRate: runsTotals.executed > 0 ? (retries + rejections) / runsTotals.executed : null,
      },
      usage: {
        reportingRuns,
        inputTokens: reportingRuns > 0 ? inputTokens : null,
        outputTokens: reportingRuns > 0 ? outputTokens : null,
        costUsd: reportingRuns > 0 ? costUsd : null,
      },
      timing: {
        totalDurationMs: durationMs,
        averageDurationMs: runsTotals.executed > 0 ? Math.round(durationMs / runsTotals.executed) : null,
      },
      byRuntime: [...runtimeBuckets.entries()]
        .map(([runtimeId, bucket]) => ({
          runtimeId,
          runs: bucket.runs,
          succeeded: bucket.succeeded,
          failed: bucket.failed,
          cancelled: bucket.cancelled,
          durationMs: bucket.durationMs,
          costUsd: bucket.reporting > 0 ? bucket.costUsd : null,
        }))
        .sort((a, b) => b.runs - a.runs),
      byRole: [...roleBuckets.entries()]
        .map(([roleId, bucket]) => ({
          roleId,
          runs: bucket.runs,
          succeeded: bucket.succeeded,
          failed: bucket.failed,
          cancelled: bucket.cancelled,
          durationMs: bucket.durationMs,
        }))
        .sort((a, b) => b.runs - a.runs),
    };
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

  getPipeline(taskId: string): ApolloTaskPipeline | null {
    return this.getTask(taskId)?.pipeline ?? null;
  }

  executeTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    return this.executor.executeTaskPipeline(taskId);
  }

  retryTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    return this.executor.retryTaskPipeline(taskId);
  }

  rerunTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    return this.executor.rerunTaskPipeline(taskId);
  }

  executeTaskPipelineDag(
    taskId: string,
    options: { maxConcurrency?: number } = {},
  ): Promise<ApolloTaskPipeline> {
    return this.executor.executeTaskPipelineDag(taskId, options);
  }

  approvePipelineStep(taskId: string): Promise<ApolloTaskPipeline> {
    return this.executor.approvePipelineStep(taskId);
  }

  rejectPipelineStep(taskId: string): Promise<ApolloTaskPipeline> {
    return this.executor.rejectPipelineStep(taskId);
  }

  planTeamPipeline(taskId: string): Promise<ApolloTeamPipelinePlan | null> {
    return this.executor.planTeamPipeline(taskId);
  }

  applyTeamPipeline(taskId: string): Promise<ApolloTaskPipeline | null> {
    return this.executor.applyTeamPipeline(taskId);
  }

  coordinatorSummary(taskId: string): ApolloCoordinatorSummary | null {
    return this.executor.coordinatorSummary(taskId);
  }

  executeParallelTeam(
    taskId: string,
    options: { maxConcurrency?: number } = {},
  ): Promise<ApolloParallelTeamResult> {
    return this.executor.executeParallelTeam(taskId, options);
  }

  selectFinalLane(taskId: string, runId: string): ApolloTaskRecord {
    return this.executor.selectFinalLane(taskId, runId);
  }


  /**
   * Keep a selected lane pointer in sync if the lane is accepted again. The
   * parent task is looked up through the lane task payload's `parallelOf`.
   */
  private syncFinalLaneCommit(runId: string, commitSha: string): void {
    const run = this.deps.runs.getRun(runId);
    if (!run) return;
    const laneTask = this.deps.org.getTask(run.orgTaskId);
    if (!laneTask) return;
    const lanePayload = asRecord(laneTask.payload);
    const parentId = stringOrNull(lanePayload.parallelOf);
    if (!parentId) return;
    const parent = this.deps.org.getTask(parentId);
    if (!parent) return;
    const parentPayload = asRecord(parent.payload);
    if (stringOrNull(parentPayload.finalRunId) !== run.id) return;
    this.deps.org.updateTaskPayload(parentId, { finalCommitSha: commitSha });
  }

  /** Rejecting the selected lane invalidates the pointer; the commit stays reachable via its ref. */
  private invalidateFinalLane(runId: string): void {
    const run = this.deps.runs.getRun(runId);
    if (!run) return;
    const laneTask = this.deps.org.getTask(run.orgTaskId);
    if (!laneTask) return;
    const lanePayload = asRecord(laneTask.payload);
    const parentId = stringOrNull(lanePayload.parallelOf);
    if (!parentId) return;
    const parent = this.deps.org.getTask(parentId);
    if (!parent) return;
    const parentPayload = asRecord(parent.payload);
    if (stringOrNull(parentPayload.finalRunId) !== run.id) return;
    this.deps.org.updateTaskPayload(parentId, {
      finalRunId: null,
      finalCommitSha: null,
      finalLaneTaskId: null,
      finalRoleId: null,
    });
  }

  getRun(runId: string): ApolloRunRecord | null {
    return this.deps.runs.getRun(runId);
  }

  listRuns(taskId: string): ApolloRunRecord[] {
    return this.deps.runs.listRuns(taskId);
  }

  /**
   * Accept a reviewed run: commit the worktree, settle the org task, then pin
   * the commit, mark the run done and record the event/audit. The org task
   * merge runs first so a blocked merge (dirty base, conflict) leaves both
   * the run and the task in `review` instead of a half-done run.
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
    const done = this.deps.org.acceptTaskReview(task.id);
    if (task.workspaceBaseRepo) pinRunCommit(task.workspaceBaseRepo, run.id, commit.commitSha);
    this.deps.runs.recordRun(accepted);
    this.deps.runs.appendEvent({
      id: `${run.id}:accepted`,
      runId: run.id,
      seq: this.nextRunSeq(run.id),
      type: 'accepted',
      data: JSON.stringify({ commitSha: commit.commitSha, files: files ?? null }),
      at: now,
    });
    this.syncFinalLaneCommit(run.id, commit.commitSha);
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
    this.invalidateFinalLane(run.id);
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

  /**
   * Validate a pipeline definition before it reaches the task. The normalized
   * shape is what the executor and the HTTP projection read back; an invalid
   * step must fail at create time, not halfway through a run.
   */
  async normalizePipeline(
    input: { steps: ApolloPipelineStepInput[]; executionMode?: 'serial' | 'dag'; maxConcurrency?: number } | undefined,
  ): Promise<ApolloTaskPipeline | null> {
    if (!input) return null;
    if (!Array.isArray(input.steps) || input.steps.length === 0) {
      throw new Error('pipeline.steps must contain at least one step');
    }
    if (input.steps.length > 20) throw new Error('pipeline.steps cannot exceed 20 steps');

    const ids = new Set<string>();
    const steps: ApolloPipelineStep[] = [];
    let owners = 0;
    for (const [index, raw] of input.steps.entries()) {
      if (!raw || typeof raw.name !== 'string' || raw.name.trim().length === 0) {
        throw new Error(`pipeline step ${index + 1} requires a name`);
      }
      const id = (raw.id?.trim() || `step-${index + 1}`).replace(/[^A-Za-z0-9_-]/g, '-');
      if (ids.has(id)) throw new Error(`pipeline step id ${id} is duplicated`);
      ids.add(id);
      const bindings = [raw.roleId, raw.profileId, raw.agentId].filter(
        (binding): binding is string => typeof binding === 'string' && binding.length > 0,
      );
      if (bindings.length === 0) {
        throw new Error(`pipeline step ${id} must name a roleId, profileId, or agentId`);
      }
      if (raw.roleId && this.deps.roles) {
        const role = await this.deps.roles.getRole(raw.roleId);
        if (!role) throw new Error(`pipeline step ${id} references unknown role ${raw.roleId}`);
        if (!role.enabled) throw new Error(`pipeline step ${id} uses disabled role ${raw.roleId}`);
        if (raw.profileId && role.profileId && raw.profileId !== role.profileId) {
          throw new Error(`pipeline step ${id} binds role ${raw.roleId} to a different profile ${raw.profileId}`);
        }
      }
      if (raw.profileId && this.deps.profiles) {
        const profile = await this.deps.profiles.getProfile(raw.profileId);
        if (!profile) throw new Error(`pipeline step ${id} references unknown profile ${raw.profileId}`);
      }
      if (raw.ownsDeliverable) owners += 1;
      steps.push({
        id,
        name: raw.name.trim(),
        ...(raw.roleId ? { roleId: raw.roleId } : {}),
        ...(raw.profileId ? { profileId: raw.profileId } : {}),
        ...(raw.agentId ? { agentId: raw.agentId } : {}),
        ...(raw.prompt !== undefined ? { prompt: raw.prompt } : {}),
        ...(raw.requiresApproval ? { requiresApproval: true } : {}),
        ...(raw.dependsOn ? { dependsOn: [...raw.dependsOn] } : {}),
        ...(raw.ownsDeliverable ? { ownsDeliverable: true } : {}),
      });
    }
    if (owners > 1) throw new Error('only one pipeline step can own the deliverable');

    for (const step of steps) {
      for (const dependency of step.dependsOn ?? []) {
        if (!ids.has(dependency)) {
          throw new Error(`pipeline step ${step.id} depends on unknown step ${dependency}`);
        }
        if (dependency === step.id) throw new Error(`pipeline step ${step.id} cannot depend on itself`);
      }
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const byId = new Map(steps.map(step => [step.id, step]));
    const visit = (id: string): void => {
      if (visited.has(id)) return;
      if (visiting.has(id)) throw new Error(`pipeline dependency cycle detected at step ${id}`);
      visiting.add(id);
      const step = byId.get(id);
      for (const dependency of step?.dependsOn ?? []) visit(dependency);
      visiting.delete(id);
      visited.add(id);
    };
    for (const step of steps) visit(step.id);

    const issues = validatePipelineTemplates(steps);
    if (issues.length > 0) throw new Error(issues[0]!.message);
    const executionMode = input.executionMode === 'dag' ? 'dag' : 'serial';
    const maxConcurrency = input.maxConcurrency ?? 1;
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 8) {
      throw new Error('pipeline.maxConcurrency must be an integer between 1 and 8');
    }
    return { steps, results: [], status: 'idle', executionMode, maxConcurrency };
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
