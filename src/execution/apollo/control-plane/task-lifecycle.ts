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
import { existsSync } from 'node:fs';
import type { OrgService, OrgTaskExecutor } from '../../../core/org/org-service.js';
import type { OrgTask, OrgTaskStatus } from '../../../core/org/types.js';
import type {
  ApolloBudgetStatus,
  ApolloRunEventRecord,
  ApolloRunRecord,
  ApolloRunStore,
} from '../store/run-evidence.js';
import { evaluateBudget } from '../store/run-evidence.js';
import type { RoleStore } from '../store/roles-store.js';
import type { ProfileStore } from '../store/profiles-store.js';
import type { TeamStore } from '../store/teams-store.js';
import type {
  KernelAuditEvent,
  KernelAuditEventType,
  SqliteKernelAuditStore,
} from './audit-store.js';
import { assertWorktreeClean, commitWorktree, mergeWorktreeCommits, pinRunCommit, readGitHead, resetWorktree } from './worktree-git.js';
import type { ApolloHandoffStore, ApolloRunHandoff } from '../store/handoff-store.js';
import { orderTeamRoles } from '../agent-runtime/teams.js';
import { expandPipelineTemplate, validatePipelineTemplates, PIPELINE_STEP_OUTPUT_LIMIT, type PipelineTemplateSnapshot } from './pipeline-template.js';

export type ApolloTaskPriority = 'low' | 'medium' | 'high';
export type ApolloProjectStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'blocked' | 'done';

export type ApolloPipelineStepInput = {
  id?: string;
  name: string;
  roleId?: string;
  profileId?: string;
  agentId?: string;
  prompt?: string;
  requiresApproval?: boolean;
  dependsOn?: string[];
  ownsDeliverable?: boolean;
};

export type ApolloPipelineStep = {
  id: string;
  name: string;
  roleId?: string;
  profileId?: string;
  agentId?: string;
  prompt?: string;
  requiresApproval?: boolean;
  dependsOn?: string[];
  ownsDeliverable?: boolean;
};

export type ApolloPipelineStepResult = {
  stepId: string;
  status: 'pending' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'skipped' | 'cancelled';
  runId?: string;
  commitSha?: string;
  mergeCommitSha?: string;
  changedFiles?: string[];
  output?: string;
  outputTruncated?: boolean;
  error?: string;
  startedAt?: string;
  completedAt?: string;
};

export type ApolloDagConflict = {
  file: string;
  stepIds: string[];
};

/** One role's lane in a bounded parallel team run: its own task/worktree/run. */
export type ApolloParallelLaneResult = {
  roleId: string;
  roleName: string;
  laneTaskId: string | null;
  runId: string | null;
  worktreePath: string | null;
  status: OrgTaskStatus | 'cancelled';
  changedFiles: string[];
  error: string | null;
};

export type ApolloParallelConflict = {
  file: string;
  roleIds: string[];
};

export type ApolloParallelTeamResult = {
  taskId: string;
  teamId: string;
  maxConcurrency: number;
  lanes: ApolloParallelLaneResult[];
  conflicts: ApolloParallelConflict[];
  taskStatus: OrgTaskStatus;
};

/** A coordinator plan derived from a Team's roster and handoff edges. Nothing runs until applied. */
export type ApolloTeamPipelinePlan = {
  taskId: string;
  teamId: string;
  ownerRoleId: string | null;
  order: string[];
  steps: ApolloPipelineStep[];
  warnings: string[];
};

export type ApolloCoordinatorStepSummary = {
  stepId: string;
  name: string;
  roleId: string | null;
  status: string;
  commitSha: string | null;
  changedFiles: number;
};

/** Deterministic half of a coordinator report: what happened per step and what blocks it. */
export type ApolloCoordinatorSummary = {
  taskId: string;
  teamId: string | null;
  pipelineStatus: string;
  steps: ApolloCoordinatorStepSummary[];
  completed: number;
  failed: number;
  awaiting: number;
  handoffs: number;
  blockers: Array<{ stepId: string; status: string }>;
  owner: { stepId: string | null; status: string | null; changedFiles: number | null };
  warnings: string[];
};

export type ApolloPipelineStatus =
  | 'idle'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ApolloPipelineSnapshot = {
  results: ApolloPipelineStepResult[];
  status: ApolloPipelineStatus;
  startedAt?: string;
  completedAt?: string;
  rerunAt: string;
};

export type ApolloTaskPipeline = {
  steps: ApolloPipelineStep[];
  results: ApolloPipelineStepResult[];
  status: ApolloPipelineStatus;
  executionMode?: 'serial' | 'dag';
  maxConcurrency?: number;
  baseCommit?: string;
  conflicts?: ApolloDagConflict[];
  startedAt?: string;
  completedAt?: string;
  previousRun?: ApolloPipelineSnapshot;
};

export type ApolloTemplateIssue = ReturnType<typeof validatePipelineTemplates>[number];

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
  pipeline: ApolloTaskPipeline | null;
  roleId: string | null;
  teamId: string | null;
  /** Selected final deliverable among accepted parallel lanes; a pointer, not a merge. */
  finalRunId: string | null;
  finalCommitSha: string | null;
  finalLaneTaskId: string | null;
  finalRoleId: string | null;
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
  pipeline?: { steps: ApolloPipelineStepInput[]; executionMode?: 'serial' | 'dag'; maxConcurrency?: number };
  /** Base repo for the task worktree; alias of workspace.baseRepo. */
  baseRepo?: string;
  baseRef?: string;
  baseCommit?: string;
  requiredSkill?: string;
  /** P3-07b: the employee this task runs under (positionId was removed). */
  employeeId?: string;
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

/** Aggregated task/run success, rework, usage and timing, ported from apollo's KernelMetrics. */
export type ApolloKernelMetrics = {
  generatedAt: string;
  window: { since: string | null; until: string | null };
  teamId: string | null;
  tasks: { total: number; done: number; failed: number; cancelled: number; open: number };
  runs: {
    total: number;
    executed: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    inFlight: number;
    successRate: number | null;
  };
  rework: { retries: number; rejections: number; reworkRate: number | null };
  usage: {
    reportingRuns: number;
    inputTokens: number | null;
    outputTokens: number | null;
    costUsd: number | null;
  };
  timing: { totalDurationMs: number; averageDurationMs: number | null };
  byRuntime: Array<{
    runtimeId: string;
    runs: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    durationMs: number;
    costUsd: number | null;
  }>;
  byRole: Array<{
    roleId: string;
    runs: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    durationMs: number;
  }>;
};

export type ApolloTaskEvidenceExport = {
  version: 1;
  exportedAt: string;
  task: ApolloTaskRecord;
  pipeline: ApolloTaskPipeline | null;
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
  profiles?: ProfileStore;
  /** Executor used by pipeline runs; absent means pipeline execution is unavailable. */
  executor?: OrgTaskExecutor;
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
  pipeline: ApolloTaskPipeline | null;
  finalRunId: string | null;
  finalCommitSha: string | null;
  finalLaneTaskId: string | null;
  finalRoleId: string | null;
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

function parsePipelineResult(raw: unknown): ApolloPipelineStepResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const status = value.status;
  if (
    status !== 'pending' &&
    status !== 'running' &&
    status !== 'awaiting_approval' &&
    status !== 'completed' &&
    status !== 'failed' &&
    status !== 'skipped' &&
    status !== 'cancelled'
  ) return null;
  return {
    stepId: typeof value.stepId === 'string' ? value.stepId : '',
    status,
    ...(typeof value.runId === 'string' ? { runId: value.runId } : {}),
    ...(typeof value.commitSha === 'string' ? { commitSha: value.commitSha } : {}),
    ...(typeof value.mergeCommitSha === 'string' ? { mergeCommitSha: value.mergeCommitSha } : {}),
    ...(Array.isArray(value.changedFiles)
      ? { changedFiles: value.changedFiles.filter((file): file is string => typeof file === 'string') }
      : {}),
    ...(typeof value.output === 'string' ? { output: value.output } : {}),
    ...(value.outputTruncated === true ? { outputTruncated: true } : {}),
    ...(typeof value.error === 'string' ? { error: value.error } : {}),
    ...(typeof value.startedAt === 'string' ? { startedAt: value.startedAt } : {}),
    ...(typeof value.completedAt === 'string' ? { completedAt: value.completedAt } : {}),
  };
}

function parsePipelineStep(raw: unknown): ApolloPipelineStep | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  return {
    id: value.id,
    name: value.name,
    ...(typeof value.roleId === 'string' ? { roleId: value.roleId } : {}),
    ...(typeof value.profileId === 'string' ? { profileId: value.profileId } : {}),
    ...(typeof value.agentId === 'string' ? { agentId: value.agentId } : {}),
    ...(typeof value.prompt === 'string' ? { prompt: value.prompt } : {}),
    ...(value.requiresApproval === true ? { requiresApproval: true } : {}),
    ...(Array.isArray(value.dependsOn)
      ? { dependsOn: value.dependsOn.filter((id): id is string => typeof id === 'string') }
      : {}),
    ...(value.ownsDeliverable === true ? { ownsDeliverable: true } : {}),
  };
}

function parsePipeline(raw: unknown): ApolloTaskPipeline | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const steps = Array.isArray(value.steps)
    ? value.steps.map(parsePipelineStep).filter((step): step is ApolloPipelineStep => Boolean(step))
    : [];
  if (steps.length === 0) return null;
  const status = value.status;
  const pipelineStatus: ApolloPipelineStatus =
    status === 'running' ||
    status === 'awaiting_approval' ||
    status === 'completed' ||
    status === 'failed' ||
    status === 'cancelled'
      ? status
      : 'idle';
  const results = Array.isArray(value.results)
    ? value.results.map(parsePipelineResult).filter((result): result is ApolloPipelineStepResult => Boolean(result))
    : [];
  const previousRun = value.previousRun && typeof value.previousRun === 'object' && !Array.isArray(value.previousRun)
    ? (value.previousRun as Record<string, unknown>)
    : null;
  return {
    steps,
    results,
    status: pipelineStatus,
    ...(value.executionMode === 'serial' || value.executionMode === 'dag'
      ? { executionMode: value.executionMode }
      : {}),
    ...(typeof value.maxConcurrency === 'number' ? { maxConcurrency: value.maxConcurrency } : {}),
    ...(typeof value.baseCommit === 'string' ? { baseCommit: value.baseCommit } : {}),
    ...(Array.isArray(value.conflicts)
      ? {
          conflicts: value.conflicts
            .map(item => (item && typeof item === 'object' && !Array.isArray(item)
              ? {
                  file: typeof (item as Record<string, unknown>).file === 'string' ? (item as Record<string, unknown>).file as string : '',
                  stepIds: Array.isArray((item as Record<string, unknown>).stepIds)
                    ? ((item as Record<string, unknown>).stepIds as unknown[]).filter((id): id is string => typeof id === 'string')
                    : [],
                }
              : null))
            .filter((item): item is ApolloDagConflict => Boolean(item)),
        }
      : {}),
    ...(typeof value.startedAt === 'string' ? { startedAt: value.startedAt } : {}),
    ...(typeof value.completedAt === 'string' ? { completedAt: value.completedAt } : {}),
    ...(previousRun && Array.isArray(previousRun.results)
      ? {
          previousRun: {
            results: previousRun.results
              .map(parsePipelineResult)
              .filter((result): result is ApolloPipelineStepResult => Boolean(result)),
            status: (typeof previousRun.status === 'string' ? previousRun.status : 'completed') as ApolloPipelineStatus,
            ...(typeof previousRun.startedAt === 'string' ? { startedAt: previousRun.startedAt } : {}),
            ...(typeof previousRun.completedAt === 'string' ? { completedAt: previousRun.completedAt } : {}),
            rerunAt: typeof previousRun.rerunAt === 'string' ? previousRun.rerunAt : new Date().toISOString(),
          },
        }
      : {}),
  };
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
    pipeline: parsePipeline(value.pipeline),
    finalRunId: stringOrNull(value.finalRunId),
    finalCommitSha: stringOrNull(value.finalCommitSha),
    finalLaneTaskId: stringOrNull(value.finalLaneTaskId),
    finalRoleId: stringOrNull(value.finalRoleId),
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
    pipeline: payload.pipeline,
    roleId: payload.roleId,
    teamId: payload.teamId,
    finalRunId: payload.finalRunId,
    finalCommitSha: payload.finalCommitSha,
    finalLaneTaskId: payload.finalLaneTaskId,
    finalRoleId: payload.finalRoleId,
    repo: payload.baseRepo ?? task.workspaceBaseRepo ?? null,
    baseRef: payload.baseRef ?? task.workspaceBaseRef ?? null,
    baseCommit: payload.baseCommit,
    workspacePath: task.workspacePath ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function capturePipelineOutput(output: string): { output: string; outputTruncated?: true } {
  return output.length <= PIPELINE_STEP_OUTPUT_LIMIT
    ? { output }
    : { output: output.slice(0, PIPELINE_STEP_OUTPUT_LIMIT), outputTruncated: true };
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

  /**
   * Execute a serial pipeline on the task's own worktree. Each step is a real
   * org claim → run → review cycle: the executor writes evidence under a
   * step-scoped run id, the service commits the step (accept), and the same
   * task continues from the new HEAD. The final step settles the task.
   */
  async executeTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const task = this.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (!task.pipeline || task.pipeline.steps.length === 0) {
      throw new Error(`task ${taskId} has no pipeline configured`);
    }
    if (task.pipeline.status !== 'idle') {
      throw new Error(`task ${taskId} pipeline is ${task.pipeline.status}; only an idle pipeline can start`);
    }
    if (task.status !== 'pending') {
      throw new Error(`task ${taskId} is ${task.status}; a pipeline starts from pending only`);
    }
    if (!task.workspacePath) this.provisionTask(taskId);
    const startedAt = new Date().toISOString();
    const pipeline: ApolloTaskPipeline = {
      ...task.pipeline,
      results: [],
      status: 'running',
      executionMode: 'serial',
      maxConcurrency: 1,
      startedAt,
    };
    this.savePipeline(taskId, pipeline);
    return this.runSerialPipeline(taskId, 0);
  }

  /**
   * Retry a failed serial pipeline from its first failed step. Completed
   * prefix results are preserved, their commits are pinned, and the worktree is
   * reset to the last prefix commit (or the task base when the first step
   * failed). Only serial retry is migrated; DAG retry is still open.
   */
  async retryTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const task = this.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline || pipeline.steps.length === 0) throw new Error(`task ${taskId} has no pipeline configured`);
    if (task.status === 'cancelled') throw new Error(`task ${taskId} is cancelled and cannot retry its pipeline`);
    if (pipeline.executionMode === 'dag') throw new Error(`task ${taskId} DAG retry is not migrated yet; only serial retry is supported`);
    if (pipeline.status !== 'failed') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status} and cannot be retried; only a failed pipeline can be retried`);
    }
    const index = pipeline.steps.findIndex(step => (
      pipeline.results.find(result => result.stepId === step.id)?.status === 'failed'
    ));
    if (index < 0) throw new Error(`task ${taskId} pipeline cannot be retried because it has no failed step`);
    const prefix: ApolloPipelineStepResult[] = [];
    for (const step of pipeline.steps.slice(0, index)) {
      const result = pipeline.results.find(candidate => candidate.stepId === step.id);
      if (result?.status !== 'completed' || !result.commitSha) {
        throw new Error(`pipeline step ${step.id} has no committed result to preserve before retry`);
      }
      prefix.push(result);
    }
    const orgTask = this.deps.org.getTask(taskId);
    const repo = task.repo ?? orgTask.workspaceBaseRepo;
    if (!repo) throw new Error(`task ${taskId} has no base repo for retry`);
    for (const result of prefix) {
      pinRunCommit(repo, result.runId ?? result.stepId, result.commitSha!);
    }
    const baseCommit = prefix.at(-1)?.commitSha ?? pipeline.baseCommit ?? task.baseCommit ?? task.baseRef ?? 'HEAD';
    this.deps.org.retryTask(taskId);
    if (!task.workspacePath || !existsSync(task.workspacePath)) this.provisionTask(taskId);
    const live = this.getTask(taskId)!;
    if (!live.workspacePath) throw new Error(`task ${taskId} has no worktree after retry reopen`);
    resetWorktree(live.workspacePath, baseCommit);
    const { completedAt: _completedAt, ...pipelineRest } = pipeline;
    const retried: ApolloTaskPipeline = {
      ...pipelineRest,
      results: prefix,
      status: 'running',
      executionMode: 'serial',
      maxConcurrency: 1,
    };
    this.savePipeline(taskId, retried);
    this.recordAudit('pipeline.retried', this.deps.org.getTask(taskId)!, {
      stepId: pipeline.steps[index]?.id ?? null,
      preserved: prefix.length,
    });
    return this.runSerialPipeline(taskId, index);
  }

  /**
   * Rerun a completed pipeline from step 0. Previous step commits are pinned
   * before the worktree/base reset, and the old results are kept under
   * `previousRun` for audit. A serial pipeline reruns serially; a DAG reruns
   * as a DAG from a fresh base commit.
   */
  async rerunTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const task = this.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline || pipeline.steps.length === 0) throw new Error(`task ${taskId} has no pipeline configured`);
    if (task.status === 'cancelled') throw new Error(`task ${taskId} is cancelled and cannot rerun its pipeline`);
    if (pipeline.status !== 'completed') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status} and cannot be rerun; only a completed pipeline can be rerun`);
    }
    const orgTask = this.deps.org.getTask(taskId);
    const repo = task.repo ?? orgTask.workspaceBaseRepo;
    if (!repo) throw new Error(`task ${taskId} has no base repo for rerun`);
    for (const result of pipeline.results) {
      if (result.commitSha) pinRunCommit(repo, result.runId ?? result.stepId, result.commitSha);
    }
    const base = pipeline.baseCommit ?? task.baseCommit ?? task.baseRef ?? 'HEAD';
    this.deps.org.reopenTask(taskId);
    if (!task.workspacePath || !existsSync(task.workspacePath)) this.provisionTask(taskId);
    const live = this.getTask(taskId)!;
    if (!live.workspacePath) throw new Error(`task ${taskId} has no worktree after rerun reopen`);
    resetWorktree(live.workspacePath, base);
    const rerunAt = new Date().toISOString();
    const { completedAt: _previousCompletedAt, ...pipelineRest } = pipeline;
    const restarted: ApolloTaskPipeline = {
      ...pipelineRest,
      results: [],
      status: 'running',
      startedAt: rerunAt,
      executionMode: pipeline.executionMode ?? 'serial',
      maxConcurrency: pipeline.maxConcurrency ?? 1,
      previousRun: {
        results: pipeline.results,
        status: pipeline.status,
        ...(pipeline.startedAt ? { startedAt: pipeline.startedAt } : {}),
        ...(pipeline.completedAt ? { completedAt: pipeline.completedAt } : {}),
        rerunAt,
      },
    };
    this.savePipeline(taskId, restarted);
    this.recordAudit('pipeline.rerun', this.deps.org.getTask(taskId)!, {
      steps: pipeline.steps.length,
      previousResults: pipeline.results.length,
    });
    if (restarted.executionMode === 'dag') {
      const head = readGitHead(live.workspacePath);
      if (!head) throw new Error(`task ${taskId} has no worktree HEAD to rerun the DAG from`);
      this.savePipeline(taskId, { ...restarted, baseCommit: head });
      return this.runDagPipeline(taskId);
    }
    return this.runSerialPipeline(taskId, 0);
  }

  /**
   * Execute the same pipeline as a dependency DAG. B04 scope: dependency order,
   * merge bases for joins and merge-commit evidence, but concurrency is fixed
   * at 1 until B05 parallel lanes lands. Each step gets its own reset/merge
   * cycle on the task worktree; commits stay reachable in the repo.
   */
  async executeTaskPipelineDag(
    taskId: string,
    options: { maxConcurrency?: number } = {},
  ): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const maxConcurrency = Math.min(Math.max(options.maxConcurrency ?? 1, 1), 8);
    const task = this.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (!task.pipeline || task.pipeline.steps.length === 0) {
      throw new Error(`task ${taskId} has no pipeline configured`);
    }
    if (task.pipeline.status !== 'idle') {
      throw new Error(`task ${taskId} pipeline is ${task.pipeline.status}; only an idle pipeline can start`);
    }
    if (task.status !== 'pending') {
      throw new Error(`task ${taskId} is ${task.status}; a pipeline starts from pending only`);
    }
    if (!task.workspacePath) this.provisionTask(taskId);
    const live = this.getTask(taskId)!;
    const baseCommit = live.workspacePath ? readGitHead(live.workspacePath) : null;
    if (!baseCommit) throw new Error(`task ${taskId} has no worktree HEAD to branch the DAG from`);
    const pipeline: ApolloTaskPipeline = {
      ...live.pipeline!,
      results: [],
      status: 'running',
      executionMode: 'dag',
      maxConcurrency,
      baseCommit,
      startedAt: new Date().toISOString(),
    };
    this.savePipeline(taskId, pipeline);
    return this.runDagPipeline(taskId);
  }

  /**
   * Approve the step parked at `awaiting_approval`: commit it, continue the
   * same task, and resume the remaining steps. The final step settles the task.
   */
  async approvePipelineStep(taskId: string): Promise<ApolloTaskPipeline> {
    const task = this.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    if (pipeline.status !== 'awaiting_approval') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status}; nothing is awaiting approval`);
    }
    const awaiting = [...pipeline.results].reverse().find(result => result.status === 'awaiting_approval');
    if (!awaiting?.runId) throw new Error(`task ${taskId} has no step awaiting approval`);
    const index = pipeline.steps.findIndex(step => step.id === awaiting.stepId);
    if (index < 0) throw new Error(`pipeline step ${awaiting.stepId} was not found`);
    const step = pipeline.steps[index]!;
    const dag = pipeline.executionMode === 'dag';
    const final = !dag && index === pipeline.steps.length - 1;
    const accepted = this.acceptPipelineStep(taskId, awaiting.runId, final);
    const completed = this.withStepResult(pipeline, {
      stepId: step.id,
      status: 'completed',
      runId: awaiting.runId,
      commitSha: accepted.commitSha,
      changedFiles: accepted.changedFiles,
      ...(awaiting.output !== undefined ? { output: awaiting.output } : {}),
      ...(awaiting.outputTruncated ? { outputTruncated: true as const } : {}),
      ...(awaiting.startedAt ? { startedAt: awaiting.startedAt } : {}),
      completedAt: new Date().toISOString(),
    });
    const resumed: ApolloTaskPipeline = {
      ...completed,
      status: final ? 'completed' : 'running',
      ...(final ? { completedAt: new Date().toISOString() } : {}),
    };
    this.savePipeline(taskId, resumed);
    this.deps.audit.append({
      type: 'pipeline.step.approved',
      taskId,
      teamId: task.teamId,
      data: { stepId: step.id, runId: awaiting.runId, commitSha: accepted.commitSha },
    });
    if (final) return resumed;
    if (dag) return this.runDagPipeline(taskId);
    return this.runSerialPipeline(taskId, index + 1);
  }

  /** Reject the awaiting step, reset its worktree and fail the task/pipeline. */
  async rejectPipelineStep(taskId: string): Promise<ApolloTaskPipeline> {
    const task = this.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    if (pipeline.status !== 'awaiting_approval') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status}; nothing is awaiting approval`);
    }
    const awaiting = [...pipeline.results].reverse().find(result => result.status === 'awaiting_approval');
    if (!awaiting?.runId) throw new Error(`task ${taskId} has no step awaiting approval`);
    this.rejectRun(awaiting.runId, { note: 'pipeline step rejected' });
    const failedAt = new Date().toISOString();
    const failed = this.withStepResult(pipeline, {
      stepId: awaiting.stepId,
      status: 'failed',
      runId: awaiting.runId,
      error: 'Rejected by operator.',
      ...(awaiting.startedAt ? { startedAt: awaiting.startedAt } : {}),
      completedAt: failedAt,
    });
    const results = failed.results.map(result => (
      result.status === 'completed' ? result : { ...result, status: 'failed' as const, error: `Pipeline stopped after step ${awaiting.stepId} was rejected.`, completedAt: failedAt }
    ));
    const stopped: ApolloTaskPipeline = { ...failed, results, status: 'failed', completedAt: failedAt };
    this.savePipeline(taskId, stopped);
    this.deps.org.failTask(taskId, `pipeline step ${awaiting.stepId} rejected`);
    this.deps.audit.append({
      type: 'pipeline.step.rejected',
      taskId,
      teamId: task.teamId,
      data: { stepId: awaiting.stepId, runId: awaiting.runId },
    });
    return stopped;
  }

  private async runSerialPipeline(taskId: string, startIndex: number): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    let task = this.getTask(taskId);
    if (!task?.pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    let pipeline = task.pipeline;
    for (let index = startIndex; index < pipeline.steps.length; index += 1) {
      if (task.status === 'cancelled') {
        pipeline = { ...pipeline, status: 'cancelled', completedAt: new Date().toISOString() };
        this.savePipeline(taskId, pipeline);
        return pipeline;
      }
      const step = pipeline.steps[index]!;
      const startedAt = new Date().toISOString();
      pipeline = this.withStepResult(pipeline, { stepId: step.id, status: 'running', startedAt });
      this.savePipeline(taskId, pipeline);
      let runId: string | undefined;
      try {
        const runtimeId = await this.resolveStepRuntime(step);
        const instruction = this.pipelineStepInstruction(pipeline, step, pipeline.steps[index - 1]?.id);
        this.deps.org.updateTaskPayload(taskId, {
          runtimeId,
          instruction,
          roleId: step.roleId ?? null,
          pipelineStepId: step.id,
        });
        const claimed = this.deps.org.claim(taskId);
        if (claimed.status !== 'running') {
          throw new Error(`pipeline step ${step.id} could not claim the task (status=${claimed.status})`);
        }
        await this.deps.org.runClaimed(taskId, this.deps.executor);
        task = this.getTask(taskId)!;
        if (task.status !== 'review') {
          throw new Error(`pipeline step ${step.id} ended ${task.status}, expected review`);
        }
        const run = this.findStepRun(taskId, step.id);
        if (!run) throw new Error(`pipeline step ${step.id} produced no run evidence`);
        runId = run.id;
        const captured = capturePipelineOutput(run.artifacts.output);
        if (index > 0 && this.deps.handoffs) {
          const previous = pipeline.results.find(result => result.stepId === pipeline.steps[index - 1]?.id);
          if (previous?.runId && previous.commitSha) {
            this.deps.handoffs.recordHandoff({
              taskId,
              teamId: task.teamId,
              fromStepId: previous.stepId,
              toStepId: step.id,
              fromRunId: previous.runId,
              toRunId: run.id,
              fromRoleId: pipeline.steps[index - 1]?.roleId ?? null,
              toRoleId: step.roleId ?? null,
              fromCommitSha: previous.commitSha,
              artifacts: captured.output ? [captured.output] : [],
            });
          }
        }
        if (step.requiresApproval) {
          pipeline = this.withStepResult(
            { ...pipeline, status: 'awaiting_approval' },
            {
              stepId: step.id,
              status: 'awaiting_approval',
              runId,
              ...captured,
              startedAt,
              completedAt: new Date().toISOString(),
            },
          );
          this.savePipeline(taskId, pipeline);
          return pipeline;
        }
        const final = index === pipeline.steps.length - 1;
        const accepted = this.acceptPipelineStep(taskId, run.id, final);
        pipeline = this.withStepResult(
          { ...pipeline, ...(final ? { status: 'completed' as const, completedAt: new Date().toISOString() } : {}) },
          {
            stepId: step.id,
            status: 'completed',
            runId,
            commitSha: accepted.commitSha,
            changedFiles: accepted.changedFiles,
            ...captured,
            startedAt,
            completedAt: new Date().toISOString(),
          },
        );
        this.savePipeline(taskId, pipeline);
        if (final) return pipeline;
        task = this.getTask(taskId)!;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        pipeline = this.withStepResult(
          { ...pipeline, status: 'failed', completedAt: new Date().toISOString() },
          {
            stepId: step.id,
            status: 'failed',
            ...(runId ? { runId } : {}),
            error: message,
            startedAt,
            completedAt: new Date().toISOString(),
          },
        );
        this.savePipeline(taskId, pipeline);
        if (task.status === 'review' || task.status === 'pending') {
          this.deps.org.failTask(taskId, `pipeline step ${step.id} failed: ${message}`);
        }
        return pipeline;
      }
    }
    pipeline = { ...pipeline, status: 'completed', completedAt: new Date().toISOString() };
    this.savePipeline(taskId, pipeline);
    return pipeline;
  }

  private async runDagPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    let task = this.getTask(taskId);
    if (!task?.pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    let pipeline = task.pipeline;
    if (!pipeline.baseCommit) throw new Error(`task ${taskId} DAG has no base commit`);
    const results = new Map<string, ApolloPipelineStepResult>();
    for (const result of pipeline.results) results.set(result.stepId, result);
    const pending = new Set(
      pipeline.steps
        .filter(step => results.get(step.id)?.status !== 'completed')
        .map(step => step.id),
    );

    while (pending.size > 0) {
      task = this.getTask(taskId)!;
      if (task.status === 'cancelled') {
        const at = new Date().toISOString();
        for (const step of pipeline.steps) {
          if (!pending.has(step.id)) continue;
          results.set(step.id, { stepId: step.id, status: 'cancelled', error: 'Task was cancelled.', completedAt: at });
          pending.delete(step.id);
        }
        pipeline = { ...pipeline, results: this.orderPipelineResults(pipeline, results), status: 'cancelled', completedAt: at };
        this.savePipeline(taskId, pipeline);
        return pipeline;
      }

      for (const step of pipeline.steps) {
        if (!pending.has(step.id)) continue;
        const blocked = this.pipelineDependencies(pipeline, step)
          .map(id => results.get(id))
          .find(result => result && result.status !== 'completed');
        if (blocked) {
          results.set(step.id, {
            stepId: step.id,
            status: 'skipped',
            error: `Dependency ${blocked.stepId} did not complete.`,
            completedAt: new Date().toISOString(),
          });
          pending.delete(step.id);
        }
      }
      if (pending.size === 0) break;

      const ready = pipeline.steps.filter(step => (
        pending.has(step.id) &&
        this.pipelineDependencies(pipeline, step).every(id => results.get(id)?.status === 'completed')
      ));
      if (ready.length === 0) {
        const at = new Date().toISOString();
        for (const step of pipeline.steps) {
          if (!pending.has(step.id)) continue;
          results.set(step.id, { stepId: step.id, status: 'skipped', error: 'Dependencies were not met.', completedAt: at });
          pending.delete(step.id);
        }
        break;
      }

      if ((pipeline.maxConcurrency ?? 1) > 1) {
        const batch = ready.filter(candidate => !candidate.requiresApproval).slice(0, pipeline.maxConcurrency ?? 1);
        if (batch.length > 0) {
          for (const laneStep of batch) pending.delete(laneStep.id);
          const outcomes = await Promise.all(
            batch.map(laneStep => this.runDagStepAsLane(taskId, laneStep, pipeline, results)),
          );
          for (const outcome of outcomes) results.set(outcome.result.stepId, outcome.result);
          const paused = outcomes.find(outcome => outcome.paused);
          const stopped = outcomes.find(outcome => outcome.result.status !== 'completed');
          pipeline = {
            ...pipeline,
            results: this.orderPipelineResults(pipeline, results),
            status: paused ? 'awaiting_approval' : stopped ? 'failed' : 'running',
            conflicts: this.pipelineConflicts(results),
          };
          this.savePipeline(taskId, pipeline);
          if (paused) return pipeline;
          if (stopped) {
            const at = new Date().toISOString();
            const cancelled = stopped.result.status === 'cancelled' || this.getTask(taskId)?.status === 'cancelled';
            for (const pendingStep of pipeline.steps) {
              if (!pending.has(pendingStep.id)) continue;
              results.set(pendingStep.id, {
                stepId: pendingStep.id,
                status: cancelled ? 'cancelled' : 'skipped',
                error: cancelled
                  ? 'Task was cancelled.'
                  : `Pipeline stopped after step ${stopped.result.stepId} failed.`,
                completedAt: at,
              });
              pending.delete(pendingStep.id);
            }
            const finishedBatch: ApolloTaskPipeline = {
              ...pipeline,
              results: this.orderPipelineResults(pipeline, results),
              status: cancelled ? 'cancelled' : 'failed',
              conflicts: this.pipelineConflicts(results),
              completedAt: at,
            };
            this.savePipeline(taskId, finishedBatch);
            if (!cancelled) {
              const latest = this.getTask(taskId)!;
              if (latest.status === 'pending' || latest.status === 'review') {
                this.deps.org.failTask(taskId, `DAG step ${stopped.result.stepId} failed: ${stopped.result.error ?? 'unknown error'}`);
              }
            }
            return finishedBatch;
          }
          pipeline = { ...pipeline, status: 'running' };
          this.savePipeline(taskId, pipeline);
          continue;
        }
      }

      const approval = ready.find(step => step.requiresApproval);
      const step = approval ?? ready[0]!;
      pending.delete(step.id);
      const outcome = await this.runDagStep(taskId, step, pipeline, results);
      results.set(step.id, outcome.result);
      pipeline = {
        ...pipeline,
        results: this.orderPipelineResults(pipeline, results),
        status: outcome.paused ? 'awaiting_approval' : 'running',
        conflicts: this.pipelineConflicts(results),
      };
      this.savePipeline(taskId, pipeline);
      if (outcome.paused) return pipeline;

      if (outcome.result.status !== 'completed') {
        const at = new Date().toISOString();
        for (const pendingStep of pipeline.steps) {
          if (!pending.has(pendingStep.id)) continue;
          results.set(pendingStep.id, {
            stepId: pendingStep.id,
            status: 'skipped',
            error: `Pipeline stopped after step ${step.id} failed.`,
            completedAt: at,
          });
          pending.delete(pendingStep.id);
        }
        const failed: ApolloTaskPipeline = {
          ...pipeline,
          results: this.orderPipelineResults(pipeline, results),
          status: 'failed',
          conflicts: this.pipelineConflicts(results),
          completedAt: at,
        };
        this.savePipeline(taskId, failed);
        const latest = this.getTask(taskId)!;
        if (latest.status === 'pending' || latest.status === 'review') {
          this.deps.org.failTask(taskId, `DAG step ${step.id} failed: ${outcome.result.error ?? 'unknown error'}`);
        }
        return failed;
      }
      pipeline = { ...pipeline, status: 'running' };
      this.savePipeline(taskId, pipeline);
    }

    const allCompleted = pipeline.steps.every(step => results.get(step.id)?.status === 'completed');
    const finished: ApolloTaskPipeline = {
      ...pipeline,
      results: this.orderPipelineResults(pipeline, results),
      status: allCompleted ? 'completed' : 'failed',
      conflicts: this.pipelineConflicts(results),
      completedAt: new Date().toISOString(),
    };
    this.savePipeline(taskId, finished);
    const latest = this.getTask(taskId)!;
    if (allCompleted) {
      if (latest.status === 'pending') this.deps.org.submitTaskReview(taskId, 'DAG pipeline completed');
    } else if (latest.status === 'pending' || latest.status === 'review') {
      this.deps.org.failTask(taskId, 'DAG pipeline has unfinished steps');
    }
    return finished;
  }

  private async runDagStep(
    taskId: string,
    step: ApolloPipelineStep,
    pipeline: ApolloTaskPipeline,
    results: Map<string, ApolloPipelineStepResult>,
  ): Promise<{ result: ApolloPipelineStepResult; paused: boolean }> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const startedAt = new Date().toISOString();
    const dependencies = this.pipelineDependencies(pipeline, step);
    const dependencyResults = dependencies
      .map(id => results.get(id))
      .filter((result): result is ApolloPipelineStepResult => Boolean(result));
    const dependencyCommits = dependencyResults.map(result => result.commitSha ?? null);
    if (dependencies.length > 0 && (dependencyCommits.length !== dependencies.length || dependencyCommits.some(commit => !commit))) {
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'skipped',
          error: 'A dependency produced no commit.',
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
    const branchFrom = dependencyCommits.length > 0
      ? dependencyCommits[dependencyCommits.length - 1]!
      : pipeline.baseCommit!;
    const task = this.getTask(taskId);
    if (!task?.workspacePath) throw new Error(`task ${taskId} has no worktree for DAG step ${step.id}`);
    let mergeCommitSha: string | undefined;
    try {
      resetWorktree(task.workspacePath, branchFrom);
      if (dependencyCommits.length > 1) {
        const before = readGitHead(task.workspacePath);
        const merged = mergeWorktreeCommits(task.workspacePath, dependencyCommits.slice(0, -1) as string[]);
        if (merged && merged !== before) mergeCommitSha = merged;
      }
      const runtimeId = await this.resolveStepRuntime(step);
      const instruction = this.pipelineStepInstruction(pipeline, step, dependencies[dependencies.length - 1]);
      this.deps.org.updateTaskPayload(taskId, {
        runtimeId,
        instruction,
        roleId: step.roleId ?? null,
        pipelineStepId: step.id,
      });
      const claimed = this.deps.org.claim(taskId);
      if (claimed.status !== 'running') {
        throw new Error(`DAG step ${step.id} could not claim the task (status=${claimed.status})`);
      }
      await this.deps.org.runClaimed(taskId, this.deps.executor);
      const live = this.getTask(taskId)!;
      if (live.status !== 'review') {
        throw new Error(`DAG step ${step.id} ended ${live.status}, expected review`);
      }
      const run = this.findStepRun(taskId, step.id);
      if (!run) throw new Error(`DAG step ${step.id} produced no run evidence`);
      const captured = capturePipelineOutput(run.artifacts.output);
      if (this.deps.handoffs) {
        for (const dependency of dependencyResults) {
          if (!dependency.runId || !dependency.commitSha) continue;
          const fromStep = pipeline.steps.find(candidate => candidate.id === dependency.stepId);
          this.deps.handoffs.recordHandoff({
            taskId,
            teamId: task.teamId,
            fromStepId: dependency.stepId,
            toStepId: step.id,
            fromRunId: dependency.runId,
            toRunId: run.id,
            fromRoleId: fromStep?.roleId ?? null,
            toRoleId: step.roleId ?? null,
            fromCommitSha: dependency.commitSha,
            artifacts: captured.output ? [captured.output] : [],
          });
        }
      }
      if (step.requiresApproval) {
        return {
          paused: true,
          result: {
            stepId: step.id,
            status: 'awaiting_approval',
            runId: run.id,
            ...(mergeCommitSha ? { mergeCommitSha } : {}),
            ...captured,
            startedAt,
            completedAt: new Date().toISOString(),
          },
        };
      }
      const accepted = this.acceptPipelineStep(taskId, run.id, false);
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'completed',
          runId: run.id,
          commitSha: accepted.commitSha,
          changedFiles: accepted.changedFiles,
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          ...captured,
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'failed',
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          error: error instanceof Error ? error.message : String(error),
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
  }

  /**
   * Run one DAG step in its own child task/worktree so sibling steps can
   * execute concurrently without sharing the parent's mutable worktree.
   * Dependencies are merged into the lane before the executor starts; the
   * accepted lane commit is what downstream steps consume.
   */
  private async runDagStepAsLane(
    taskId: string,
    step: ApolloPipelineStep,
    pipeline: ApolloTaskPipeline,
    results: Map<string, ApolloPipelineStepResult>,
  ): Promise<{ result: ApolloPipelineStepResult; paused: boolean }> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const startedAt = new Date().toISOString();
    const dependencies = this.pipelineDependencies(pipeline, step);
    const dependencyResults = dependencies
      .map(id => results.get(id))
      .filter((result): result is ApolloPipelineStepResult => Boolean(result));
    const dependencyCommits = dependencyResults.map(result => result.commitSha ?? null);
    if (dependencies.length > 0 && (dependencyCommits.length !== dependencies.length || dependencyCommits.some(commit => !commit))) {
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'skipped',
          error: 'A dependency produced no commit.',
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
    const task = this.deps.org.getTask(taskId);
    const source = parsePayload(task.payload);
    const baseRepo = source.baseRepo ?? task.workspaceBaseRepo;
    if (!baseRepo) throw new Error(`task ${taskId} has no base repo for DAG lane ${step.id}`);
    const branchFrom = dependencyCommits.length > 0
      ? dependencyCommits[dependencyCommits.length - 1]!
      : pipeline.baseCommit!;
    let mergeCommitSha: string | undefined;
    let laneTaskId: string | null = null;
    try {
      const runtimeId = await this.resolveStepRuntime(step);
      const instruction = this.pipelineStepInstruction(pipeline, step, dependencies[dependencies.length - 1]);
      const laneTask = this.deps.org.createTask({
        organizationId: task.organizationId,
        title: `${task.title} · DAG ${step.name}`,
        ...(task.employeeId ? { employeeId: task.employeeId } : {}),
        payload: {
          ...(task.payload as Record<string, unknown>),
          system: 'apollo',
          runtimeId,
          instruction,
          roleId: step.roleId ?? null,
          pipelineStepId: step.id,
          dagOf: taskId,
          dagStepId: step.id,
        },
        workspace: { baseRepo, baseRef: branchFrom },
        reviewRequired: true,
        idempotencyKey: `dag:${taskId}:${pipeline.startedAt}:${step.id}`,
      });
      laneTaskId = laneTask.id;
      const claimed = this.deps.org.claim(laneTask.id);
      if (claimed.status !== 'running') {
        throw new Error(`DAG lane ${step.id} could not claim its task (status=${claimed.status})`);
      }
      if (!claimed.workspacePath) throw new Error(`DAG lane ${step.id} has no worktree`);
      if (dependencyCommits.length > 1) {
        const before = readGitHead(claimed.workspacePath);
        const merged = mergeWorktreeCommits(claimed.workspacePath, dependencyCommits.slice(0, -1) as string[]);
        if (merged && merged !== before) mergeCommitSha = merged;
      }
      await this.deps.org.runClaimed(laneTask.id, this.deps.executor);
      const laneStatus = this.deps.org.getTask(laneTask.id).status;
      if (laneStatus !== 'review') {
        throw new Error(`DAG lane ${step.id} ended ${laneStatus}, expected review`);
      }
      const laneRuns = this.deps.runs.listRuns(laneTask.id);
      const run = laneRuns[laneRuns.length - 1];
      if (!run) throw new Error(`DAG lane ${step.id} produced no run evidence`);
      const captured = capturePipelineOutput(run.artifacts.output);
      if (this.deps.handoffs) {
        for (const dependency of dependencyResults) {
          if (!dependency.runId || !dependency.commitSha) continue;
          const fromStep = pipeline.steps.find(candidate => candidate.id === dependency.stepId);
          this.deps.handoffs.recordHandoff({
            taskId,
            teamId: source.teamId ?? null,
            fromStepId: dependency.stepId,
            toStepId: step.id,
            fromRunId: dependency.runId,
            toRunId: run.id,
            fromRoleId: fromStep?.roleId ?? null,
            toRoleId: step.roleId ?? null,
            fromCommitSha: dependency.commitSha,
            artifacts: captured.output ? [captured.output] : [],
          });
        }
      }
      const accepted = this.acceptRun(run.id);
      const acceptedGit = accepted.run.artifacts.git;
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'completed',
          runId: run.id,
          ...(acceptedGit?.commitSha ? { commitSha: acceptedGit.commitSha } : {}),
          changedFiles: acceptedGit?.changedFiles ?? [],
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          ...captured,
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      if (laneTaskId) {
        const laneRuns = this.deps.runs.listRuns(laneTaskId);
        const failedRun = laneRuns[laneRuns.length - 1];
        if (failedRun?.status === 'review') {
          try { this.rejectRun(failedRun.id, { note: `DAG lane ${step.id} failed` }); } catch { /* best effort */ }
        }
        const settled = this.deps.org.getTask(laneTaskId);
        if (settled.status === 'running' || settled.status === 'review') {
          try { this.deps.org.failTask(laneTaskId, `DAG lane ${step.id} failed`); } catch { /* best effort */ }
        }
      }
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'failed',
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          error: error instanceof Error ? error.message : String(error),
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
  }

  /**
   * Derive a serial pipeline from the task's Team: roster order, topological
   * over handoff edges, owner forced last and told to perform the final write.
   * This is a plan only; `applyTeamPipeline` is the human gate.
   */
  async planTeamPipeline(taskId: string): Promise<ApolloTeamPipelinePlan | null> {
    if (!this.deps.roles || !this.deps.teams) throw new Error('apollo roles/teams stores are not configured');
    const task = this.getTask(taskId);
    if (!task) return null;
    if (!task.teamId) throw new Error(`task ${taskId} is not assigned to a Team`);
    const team = await this.deps.teams.getTeam(task.teamId);
    if (!team) throw new Error(`team ${task.teamId} was not found`);
    if (!team.enabled) throw new Error(`team ${team.id} is disabled`);
    const warnings: string[] = [];
    const steps: ApolloPipelineStep[] = [];
    for (const roleId of orderTeamRoles(team.roleIds, team.handoffs)) {
      const role = await this.deps.roles.getRole(roleId);
      if (!role) {
        warnings.push(`Role ${roleId} was not found and was left out of the plan.`);
        continue;
      }
      if (!role.enabled) warnings.push(`Role ${roleId} is disabled.`);
      steps.push({
        id: roleId,
        name: role.name,
        roleId,
        ...(role.description ? { prompt: role.description } : {}),
      });
    }
    if (steps.length === 0) throw new Error(`team ${team.id} produced an empty plan`);
    let ownerRoleId: string | null = null;
    if (team.ownerRoleId) {
      const ownerStep = steps.find(step => step.roleId === team.ownerRoleId);
      if (!ownerStep) {
        warnings.push(`Owner role ${team.ownerRoleId} was not found on the Team's roster; the plan has no owner step.`);
      } else {
        ownerRoleId = team.ownerRoleId;
        ownerStep.ownsDeliverable = true;
        ownerStep.prompt = [
          ownerStep.prompt,
          'You own the final deliverable: perform the write the upstream steps only planned. Do not finish without the change on disk, and state exactly what you wrote.',
        ].filter(Boolean).join('\n\n');
        steps.splice(steps.indexOf(ownerStep), 1);
        steps.push(ownerStep);
      }
    } else {
      warnings.push('Team has no owner role; no step is responsible for the final write.');
    }
    return { taskId, teamId: team.id, ownerRoleId, order: steps.map(step => step.id), steps, warnings };
  }

  /** Write a team plan onto the task as its serial pipeline. Applying is the human gate. */
  async applyTeamPipeline(taskId: string): Promise<ApolloTaskPipeline | null> {
    const task = this.getTask(taskId);
    if (!task) return null;
    if (task.status !== 'pending') throw new Error(`task ${taskId} is ${task.status}; a team plan can only be applied to a pending task`);
    if (task.pipeline && task.pipeline.status !== 'idle') {
      throw new Error(`task ${taskId} pipeline is ${task.pipeline.status}; a team plan cannot replace it`);
    }
    const plan = await this.planTeamPipeline(taskId);
    if (!plan) return null;
    const normalized = await this.normalizePipeline({
      steps: plan.steps.map(step => ({
        id: step.id,
        name: step.name,
        roleId: step.roleId!,
        ...(step.prompt ? { prompt: step.prompt } : {}),
        ...(step.ownsDeliverable ? { ownsDeliverable: true } : {}),
      })),
      executionMode: 'serial',
    });
    if (!normalized) throw new Error(`team ${plan.teamId} produced no pipeline`);
    this.savePipeline(taskId, normalized);
    this.recordAudit('pipeline.planned', this.deps.org.getTask(taskId)!, {
      teamId: plan.teamId,
      steps: normalized.steps.length,
      order: plan.order,
      warnings: plan.warnings.length,
    });
    return this.getTask(taskId)?.pipeline ?? normalized;
  }

  /** Summarize what the pipeline actually did, without a model: per-step outcome and blockers. */
  coordinatorSummary(taskId: string): ApolloCoordinatorSummary | null {
    const task = this.getTask(taskId);
    if (!task) return null;
    const pipeline = task.pipeline;
    const runs = this.deps.runs.listRuns(taskId);
    const handoffs = this.deps.handoffs?.listHandoffs(taskId) ?? [];
    const steps: ApolloCoordinatorStepSummary[] = (pipeline?.steps ?? []).map(step => {
      const result = pipeline?.results.find(candidate => candidate.stepId === step.id);
      const run = result?.runId ? runs.find(candidate => candidate.id === result.runId) : undefined;
      return {
        stepId: step.id,
        name: step.name,
        roleId: step.roleId ?? null,
        status: result?.status ?? 'pending',
        commitSha: result?.commitSha ?? null,
        changedFiles: result?.changedFiles?.length ?? run?.artifacts.git?.changedFiles.length ?? 0,
      };
    });
    const blockers = steps
      .filter(step => step.status === 'failed' || step.status === 'awaiting_approval')
      .map(step => ({ stepId: step.stepId, status: step.status }));
    const ownerStep = pipeline?.steps.find(step => step.ownsDeliverable);
    const ownerSummaryStep = ownerStep ? steps.find(step => step.stepId === ownerStep.id) : undefined;
    const warnings: string[] = [];
    if (!ownerStep) {
      warnings.push('No step owns the final write; nothing verifies a landed deliverable.');
    } else if (!ownerSummaryStep || ownerSummaryStep.status === 'pending') {
      warnings.push(`Owner step ${ownerStep.id} has not run yet.`);
    } else if (ownerSummaryStep.status === 'completed' && ownerSummaryStep.changedFiles === 0) {
      warnings.push(`Owner step ${ownerStep.id} completed without changing any file; the final write may be missing.`);
    } else if (ownerSummaryStep.status !== 'completed') {
      warnings.push(`Owner step ${ownerStep.id} ended ${ownerSummaryStep.status}.`);
    }
    return {
      taskId,
      teamId: task.teamId,
      pipelineStatus: pipeline?.status ?? 'none',
      steps,
      completed: steps.filter(step => step.status === 'completed').length,
      failed: steps.filter(step => step.status === 'failed').length,
      awaiting: steps.filter(step => step.status === 'awaiting_approval').length,
      handoffs: handoffs.length,
      blockers,
      owner: {
        stepId: ownerStep?.id ?? null,
        status: ownerStep ? (ownerSummaryStep?.status ?? 'pending') : null,
        changedFiles: ownerSummaryStep?.changedFiles ?? null,
      },
      warnings,
    };
  }

  /**
   * Run every role of the task's team as an independent lane: each lane gets
   * its own org task/worktree/run, bounded waves of `maxConcurrency`, and no
   * automatic merge. File-level overlaps are reported, never resolved.
   *
   * The parent task stays the fact source for the fan-out request and parks in
   * `review` when at least one lane succeeds; lane evidence lives on the child
   * tasks, which is what makes each lane recoverable on its own.
   */
  async executeParallelTeam(
    taskId: string,
    options: { maxConcurrency?: number } = {},
  ): Promise<ApolloParallelTeamResult> {
    if (!this.deps.executor) throw new Error('apollo parallel executor is not configured');
    if (!this.deps.roles || !this.deps.teams) throw new Error('apollo roles/teams stores are not configured');
    const task = this.deps.org.getTask(taskId);
    if (task.status !== 'pending' && task.status !== 'review') {
      throw new Error(`task ${taskId} is ${task.status}; parallel execution starts from pending or review only`);
    }
    const source = parsePayload(task.payload);
    if (!source.teamId) throw new Error(`task ${taskId} is not assigned to a Team`);
    const team = await this.deps.teams.getTeam(source.teamId);
    if (!team) throw new Error(`team for task ${taskId} was not found`);
    if (!team.enabled) throw new Error(`team ${team.id} is disabled`);
    const maxConcurrency = Math.min(Math.max(options.maxConcurrency ?? 2, 1), 8);
    if (!task.workspacePath) this.deps.org.provisionTaskWorkspace(taskId);
    const baseRepo = source.baseRepo ?? task.workspaceBaseRepo;
    if (!baseRepo) throw new Error(`task ${taskId} has no base repo for parallel lanes`);
    const teamId = team.id;
    const lanes: ApolloParallelLaneResult[] = [];
    const roles = team.roleIds;
    const cancelled = () => this.deps.org.getTask(taskId).status === 'cancelled';

    const runLane = async (roleId: string): Promise<ApolloParallelLaneResult> => {
      const role = await this.deps!.roles!.getRole(roleId);
      if (!role || !role.enabled) {
        return {
          roleId,
          roleName: role?.name ?? roleId,
          laneTaskId: null,
          runId: null,
          worktreePath: null,
          status: 'failed',
          changedFiles: [],
          error: role ? `Role ${roleId} is disabled.` : `Role ${roleId} was not found.`,
        };
      }
      let runtimeId: string;
      try {
        runtimeId = await this.resolveStepRuntime({ id: role.id, name: role.name, roleId: role.id });
      } catch (error) {
        return {
          roleId,
          roleName: role.name,
          laneTaskId: null,
          runId: null,
          worktreePath: null,
          status: 'failed',
          changedFiles: [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
      if (cancelled()) {
        return {
          roleId,
          roleName: role.name,
          laneTaskId: null,
          runId: null,
          worktreePath: null,
          status: 'cancelled',
          changedFiles: [],
          error: 'Task was cancelled.',
        };
      }
      const laneTask = this.deps.org.createTask({
        organizationId: task.organizationId,
        title: `${task.title} · lane ${role.name}`,
        ...(task.employeeId ? { employeeId: task.employeeId } : {}),
        payload: {
          ...(task.payload as Record<string, unknown>),
          system: 'apollo',
          runtimeId,
          instruction: source.instruction ?? `Parallel lane: ${role.name}`,
          roleId: role.id,
          teamId,
          parallelOf: taskId,
        },
        workspace: { baseRepo, baseRef: source.baseRef ?? 'HEAD' },
        reviewRequired: true,
        idempotencyKey: `parallel:${taskId}:${role.id}`,
      });
      try {
        const claimed = this.deps.org.claim(laneTask.id);
        if (claimed.status !== 'running') {
          return {
            roleId,
            roleName: role.name,
            laneTaskId: laneTask.id,
            runId: null,
            worktreePath: claimed.workspacePath ?? null,
            status: claimed.status,
            changedFiles: [],
            error: claimed.error ?? `lane task is ${claimed.status}`,
          };
        }
        const dispatched = await this.deps.org.runClaimed(laneTask.id, this.deps.executor!);
        const settled = this.deps.org.getTask(dispatched.task.id);
        const run = [...this.deps.runs.listRuns(settled.id)].reverse()[0];
        return {
          roleId,
          roleName: role.name,
          laneTaskId: settled.id,
          runId: run?.id ?? null,
          worktreePath: settled.workspacePath ?? null,
          status: settled.status,
          changedFiles: run?.artifacts.git?.changedFiles ?? [],
          error: settled.error ?? null,
        };
      } catch (error) {
        const settled = this.deps.org.getTask(laneTask.id);
        const run = [...this.deps.runs.listRuns(laneTask.id)].reverse()[0];
        return {
          roleId,
          roleName: role.name,
          laneTaskId: laneTask.id,
          runId: run?.id ?? null,
          worktreePath: settled.workspacePath ?? null,
          status: cancelled() ? 'cancelled' : 'failed',
          changedFiles: run?.artifacts.git?.changedFiles ?? [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
    };

    for (let index = 0; index < roles.length; index += maxConcurrency) {
      if (cancelled()) {
        for (const roleId of roles.slice(index)) {
          lanes.push({
            roleId,
            roleName: roleId,
            laneTaskId: null,
            runId: null,
            worktreePath: null,
            status: 'cancelled',
            changedFiles: [],
            error: 'Task was cancelled.',
          });
        }
        break;
      }
      const wave = await Promise.all(roles.slice(index, index + maxConcurrency).map(runLane));
      lanes.push(...wave);
    }

    const fileOwners = new Map<string, Set<string>>();
    for (const lane of lanes) {
      if (lane.status !== 'review' && lane.status !== 'done') continue;
      for (const file of lane.changedFiles) {
        const owners = fileOwners.get(file) ?? new Set<string>();
        owners.add(lane.roleId);
        fileOwners.set(file, owners);
      }
    }
    const conflicts: ApolloParallelConflict[] = [...fileOwners.entries()]
      .filter(([, owners]) => owners.size > 1)
      .map(([file, owners]) => ({ file, roleIds: [...owners] }));

    const latest = this.deps.org.getTask(taskId);
    const succeeded = lanes.some(lane => lane.status === 'review' || lane.status === 'done');
    if (latest.status === 'pending') {
      if (succeeded) this.deps.org.submitTaskReview(taskId, 'parallel team lanes completed');
      else this.deps.org.failTask(taskId, 'parallel team lanes failed');
    }
    const taskStatus = this.deps.org.getTask(taskId).status;
    this.recordAudit('parallel.executed', this.deps.org.getTask(taskId), {
      teamId,
      maxConcurrency,
      lanes: lanes.length,
      succeeded: lanes.filter(lane => lane.status === 'review' || lane.status === 'done').length,
      failed: lanes.filter(lane => lane.status === 'failed').length,
      conflicts: conflicts.length,
    });
    return { taskId, teamId, maxConcurrency, lanes, conflicts, taskStatus };
  }

  /**
   * Select one accepted parallel lane as the task's final deliverable. This is
   * a pointer, not a merge: the lane commit stays in its own worktree/ref and
   * the parent task worktree is untouched. The lane must belong to this task,
   * be accepted with a commit, and the parent must already be in review or done.
   */
  selectFinalLane(taskId: string, runId: string): ApolloTaskRecord {
    const task = this.deps.org.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (task.status !== 'review' && task.status !== 'done') {
      throw new Error(`task ${taskId} is ${task.status}; final lane selection requires review or done`);
    }
    const run = this.deps.runs.getRun(runId);
    if (!run) throw new Error(`run not found: ${runId}`);
    if (run.status !== 'done') throw new Error(`run ${runId} cannot be selected as final from status ${run.status}`);
    const laneTask = this.deps.org.getTask(run.orgTaskId);
    if (!laneTask) throw new Error(`lane task not found: ${run.orgTaskId}`);
    const lanePayload = asRecord(laneTask.payload);
    if (stringOrNull(lanePayload.parallelOf) !== taskId) {
      throw new Error(`run ${runId} is not a lane of task ${taskId}`);
    }
    const commitSha = stringOrNull(run.artifacts.git?.commitSha);
    if (!commitSha) throw new Error(`run ${runId} has no accepted commit`);
    const updated = this.deps.org.updateTaskPayload(taskId, {
      finalRunId: run.id,
      finalCommitSha: commitSha,
      finalLaneTaskId: laneTask.id,
      finalRoleId: run.roleId,
    });
    this.recordAudit('task.final_lane.selected', updated, {
      runId: run.id,
      laneTaskId: laneTask.id,
      roleId: run.roleId,
      commitSha,
    });
    return toTaskRecord(updated);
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

  private pipelineDependencies(pipeline: ApolloTaskPipeline, step: ApolloPipelineStep): string[] {
    if (step.dependsOn !== undefined) return step.dependsOn;
    const position = pipeline.steps.findIndex(candidate => candidate.id === step.id);
    return position > 0 ? [pipeline.steps[position - 1]!.id] : [];
  }

  private orderPipelineResults(
    pipeline: ApolloTaskPipeline,
    results: Map<string, ApolloPipelineStepResult>,
  ): ApolloPipelineStepResult[] {
    return pipeline.steps
      .map(step => results.get(step.id))
      .filter((result): result is ApolloPipelineStepResult => Boolean(result));
  }

  private pipelineConflicts(results: Map<string, ApolloPipelineStepResult>): ApolloDagConflict[] {
    const owners = new Map<string, Set<string>>();
    for (const result of results.values()) {
      if (result.status !== 'completed') continue;
      for (const file of result.changedFiles ?? []) {
        const set = owners.get(file) ?? new Set<string>();
        set.add(result.stepId);
        owners.set(file, set);
      }
    }
    return [...owners.entries()]
      .filter(([, steps]) => steps.size > 1)
      .map(([file, steps]) => ({ file, stepIds: [...steps] }));
  }

  private acceptPipelineStep(taskId: string, runId: string, final: boolean): { commitSha: string; changedFiles: string[] } {
    const run = this.deps.runs.getRun(runId);
    if (!run) throw new Error(`run not found: ${runId}`);
    if (run.status !== 'review') throw new Error(`run ${runId} cannot be accepted from status ${run.status}`);
    const task = this.deps.org.getTask(taskId);
    if (task.status !== 'review') throw new Error(`task ${taskId} is not in review (status=${task.status})`);
    if (!task.workspacePath) throw new Error(`task ${taskId} has no worktree to accept`);
    const commit = commitWorktree(task.workspacePath, `task: pipeline step ${run.id}`);
    if (task.workspaceBaseRepo) pinRunCommit(task.workspaceBaseRepo, run.id, commit.commitSha);
    const now = new Date().toISOString();
    const accepted: ApolloRunRecord = {
      ...run,
      status: 'done',
      updatedAt: now,
      artifacts: {
        ...run.artifacts,
        git: {
          ...(run.artifacts.git ?? { baseCommit: null, commitSha: null, diffStat: null, changedFiles: [], dirty: false }),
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
      data: JSON.stringify({ commitSha: commit.commitSha, pipeline: true }),
      at: now,
    });
    this.recordAudit('run.accepted', final ? task : task, {
      runId: run.id,
      commitSha: commit.commitSha,
      roleId: run.roleId,
      pipeline: true,
    });
    if (final) {
      this.deps.org.acceptTaskReview(taskId);
    } else {
      this.deps.org.continuePipelineTask(taskId);
    }
    return { commitSha: commit.commitSha, changedFiles: commit.changedFiles };
  }

  private async resolveStepRuntime(step: ApolloPipelineStep): Promise<string> {
    if (step.agentId) return step.agentId;
    if (step.profileId) {
      const profile = this.deps.profiles ? await this.deps.profiles.getProfile(step.profileId) : null;
      if (!profile) throw new Error(`profile ${step.profileId} was not found`);
      return profile.baseAgentId;
    }
    if (step.roleId) {
      const role = this.deps.roles ? await this.deps.roles.getRole(step.roleId) : null;
      if (!role) throw new Error(`role ${step.roleId} was not found`);
      if (!role.enabled) throw new Error(`role ${step.roleId} is disabled`);
      if (role.profileId) {
        const profile = this.deps.profiles ? await this.deps.profiles.getProfile(role.profileId) : null;
        if (!profile) throw new Error(`role ${step.roleId} references missing profile ${role.profileId}`);
        return profile.baseAgentId;
      }
      if (role.baseAgentId) return role.baseAgentId;
    }
    throw new Error(`pipeline step ${step.id} has no resolvable runtime`);
  }

  private pipelineStepInstruction(pipeline: ApolloTaskPipeline, step: ApolloPipelineStep, previousId?: string): string {
    const snapshots = new Map<string, PipelineTemplateSnapshot>();
    for (const result of pipeline.results) {
      if (result.status === 'completed') {
        snapshots.set(result.stepId, {
          ...(result.output !== undefined ? { output: result.output } : {}),
          ...(result.outputTruncated ? { outputTruncated: true } : {}),
          ...(result.commitSha !== undefined ? { commitSha: result.commitSha } : {}),
        });
      }
    }
    const prompt = step.prompt
      ? expandPipelineTemplate(step.prompt, {
          ...(previousId && snapshots.has(previousId) ? { previous: snapshots.get(previousId)! } : {}),
          steps: snapshots,
        })
      : '';
    const position = pipeline.steps.findIndex(candidate => candidate.id === step.id);
    return `Pipeline step ${position + 1}/${pipeline.steps.length}: ${step.name}${prompt ? `\n\n${prompt}` : ''}`;
  }

  private findStepRun(taskId: string, stepId: string): ApolloRunRecord | null {
    return [...this.listRuns(taskId)].reverse().find(run => run.id.startsWith(`${taskId}:${stepId}:`)) ?? null;
  }

  private withStepResult(pipeline: ApolloTaskPipeline, result: ApolloPipelineStepResult): ApolloTaskPipeline {
    return {
      ...pipeline,
      results: [...pipeline.results.filter(existing => existing.stepId !== result.stepId), result],
    };
  }

  private savePipeline(taskId: string, pipeline: ApolloTaskPipeline): void {
    this.deps.org.updateTaskPayload(taskId, { pipeline });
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
  private async normalizePipeline(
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
