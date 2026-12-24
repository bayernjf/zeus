/**
 * Apollo control-plane task lifecycle model: task/pipeline/run records, the
 * dependency shapes and the pure parsers that turn stored `org_tasks` payloads
 * back into them.
 *
 * Extracted from `task-lifecycle.ts` (2026-12-25, structural debt 6.2) so the
 * service file holds the lifecycle behaviour, not the data-shape definition.
 * `task-lifecycle.ts` re-exports the public types.
 */
import type { OrgService, OrgTaskExecutor } from '../../../core/org/org-service.js';
import type { OrgTask, OrgTaskStatus } from '../../../core/org/types.js';
import type {
  ApolloBudgetStatus,
  ApolloRunEventRecord,
  ApolloRunRecord,
  ApolloRunStore,
} from '../store/run-evidence.js';
import type { RoleStore } from '../store/roles-store.js';
import type { ProfileStore } from '../store/profiles-store.js';
import type { TeamStore } from '../store/teams-store.js';
import type {
  KernelAuditEvent,
  SqliteKernelAuditStore,
} from './audit-store.js';
import type { ApolloHandoffStore, ApolloRunHandoff } from '../store/handoff-store.js';
import { validatePipelineTemplates, PIPELINE_STEP_OUTPUT_LIMIT } from './pipeline-template.js';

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

export type ParsedPayload = {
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

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

export function isProjectStatus(value: unknown): value is ApolloProjectStatus {
  return (
    value === 'backlog' ||
    value === 'todo' ||
    value === 'in_progress' ||
    value === 'in_review' ||
    value === 'blocked' ||
    value === 'done'
  );
}

export function parsePipelineResult(raw: unknown): ApolloPipelineStepResult | null {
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

export function parsePipelineStep(raw: unknown): ApolloPipelineStep | null {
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

export function parsePipeline(raw: unknown): ApolloTaskPipeline | null {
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

export function parsePayload(raw: unknown): ParsedPayload {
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

export function toTaskRecord(task: OrgTask): ApolloTaskRecord {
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

export function capturePipelineOutput(output: string): { output: string; outputTruncated?: true } {
  return output.length <= PIPELINE_STEP_OUTPUT_LIMIT
    ? { output }
    : { output: output.slice(0, PIPELINE_STEP_OUTPUT_LIMIT), outputTruncated: true };
}

export function sumReported(values: Array<number | null>): number | null {
  const reported = values.filter((value): value is number => value !== null);
  return reported.length > 0 ? reported.reduce((sum, value) => sum + value, 0) : null;
}
