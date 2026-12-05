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
 * What is intentionally not here yet: git diff acceptance/rejection (`acceptRun`
 * / `rejectRun`), pipeline/DAG execution and run handoffs. Those need the
 * orchestration slice and are tracked separately in the migration ledger; this
 * module must not claim them by exposing a half-working review gate.
 */
import type { OrgService } from '../../../core/org/org-service.js';
import type { OrgTask, OrgTaskStatus } from '../../../core/org/types.js';
import type {
  ApolloBudgetStatus,
  ApolloRunEventRecord,
  ApolloRunRecord,
} from '../store/run-evidence.js';
import { evaluateBudget } from '../store/run-evidence.js';
import type { RoleStore } from '../store/roles-store.js';
import type { TeamStore } from '../store/teams-store.js';
import type {
  KernelAuditEvent,
  KernelAuditEventType,
  SqliteKernelAuditStore,
} from './audit-store.js';

export type ApolloTaskPriority = 'low' | 'medium' | 'high';

export type ApolloTaskRecord = {
  id: string;
  orgTaskId: string;
  organizationId: string;
  title: string;
  objective: string;
  acceptanceCriteria: string[];
  priority: ApolloTaskPriority;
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
  runs: ApolloRunRecord[];
  events: Array<{ runId: string; events: ApolloRunEventRecord[] }>;
  handoffs: [];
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

export interface ApolloRunEvidenceReader {
  listRuns(orgTaskId: string): ApolloRunRecord[];
  listEvents?(runId: string): ApolloRunEventRecord[];
}

export type TaskLifecycleDeps = {
  org: OrgService;
  runs: ApolloRunEvidenceReader;
  audit: SqliteKernelAuditStore;
  roles?: RoleStore;
  teams?: TeamStore;
};

type ParsedPayload = {
  runtimeId: string | null;
  instruction: string | null;
  objective: string;
  acceptanceCriteria: string[];
  priority: ApolloTaskPriority;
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

function parsePayload(raw: unknown): ParsedPayload {
  const value = asRecord(raw);
  const priority =
    value.priority === 'low' || value.priority === 'high' ? value.priority : 'medium';
  return {
    runtimeId: stringOrNull(value.runtimeId),
    instruction: stringOrNull(value.instruction),
    objective: typeof value.objective === 'string' ? value.objective : '',
    acceptanceCriteria: stringArray(value.acceptanceCriteria),
    priority,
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

    await this.assertRoleTeam(input.roleId, input.teamId);
    const workspace = this.workspaceFor(input);

    const payload = {
      system: 'apollo',
      runtimeId,
      instruction,
      objective: input.objective ?? '',
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      priority: input.priority ?? 'medium',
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

  listRuns(taskId: string): ApolloRunRecord[] {
    return this.deps.runs.listRuns(taskId);
  }

  listRunEvents(runId: string): ApolloRunEventRecord[] {
    return this.deps.runs.listEvents?.(runId) ?? [];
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
    const runs = this.listRuns(id);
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
      handoffs: [],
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
    }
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
