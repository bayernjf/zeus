/**
 * Org service (Tier0 M2; M7 T-M7-01 hardened executor). Pure orchestration
 * over the org store: organization/department/position lifecycle, hierarchy
 * cycle rejection, agent binding, and the task dispatcher state machine.
 *
 * Dispatcher state machine:
 *   pending → dispatched (match position, bound agent) → running
 *   running → awaiting_decision (the hardened runner hit a blocked decision)
 *   awaiting_decision → running (resume after approval) → done | failed
 * No matching position is an explicit, reported outcome: the task stays
 * pending with unmatchedReason and the call throws NO_MATCHING_POSITION.
 *
 * Execution is delegated to the hardened runner (execution/runner.ts), which
 * enforces tool authority, the task deadline, bounded retry and idempotency
 * around the callback-style OrgTaskExecutor. This slice runs the runner
 * synchronously inside dispatch/resume; durable async scheduling is a later
 * slice.
 */
import { existsSync } from 'node:fs';
import type { DecisionService } from '../decision-service/service.js';
import type { DecisionRecord, ApprovalRequest } from '../decision-service/types.js';
import type { DecisionPolicy } from '../grading/policy.js';
import type { Grade } from '../types.js';
import { parsePolicy } from '../grading/policy-loader.js';
import { sha256Hex } from '../../util/crypto.js';
import { MemoryOrgStore, type OrgStore } from './store.js';
import type { WorkspaceManager, WorkspaceMergeResult } from './workspace/manager.js';
import type { BranchOutcomeKind, ConcurrencyMetrics } from '../orchestrator/metrics.js';
import {
  DEFAULT_RETRY_POLICY,
  DEFAULT_TASK_DEADLINE_MS,
  InMemoryActionStore,
  runTask,
  type ActionResultStore,
  type CredentialRef,
  type ExecutionTarget,
  type OrgTaskExecutorV2,
  type RetryPolicy,
  type TaskSettlement,
  type ToolInvoker,
} from './execution/index.js';
import { validateTaskDeadlineMs } from './execution/backoff.js';
import {
  ORG_ERROR_CODES as EC,
  OrgServiceError,
  type CreateOrgGoalInput,
  type CreateOrganizationInput,
  type CreateOrgTaskInput,
  type Json,
  type Organization,
  type OrgGoal,
  type OrgGoalPeriod,
  type OrgGoalSchedule,
  type OrgGoalStatus,
  type OrgGoalTaskTemplate,
  type OrgTask,
  type OrgTaskFailureKind,
  type OrgTaskOutcome,
  type OrgTaskProgress,
  type PositionBudget,
  type ScaleTier,
  type UpdateOrgGoalInput, type RetryOrgTaskPatch,
  type PendingOrgTaskPatch, type OrgTaskPreflightCheck, type OrgTaskPreflightResult } from './types.js';
import { fitPositionToSop, sopBySkill, sopByWorkflow } from './sop/index.js';
import type { PositionSop } from './sop/index.js';
import { goalTemplateById } from './goal-templates.js';
import { catalogWithAdvisories } from './experience/catalog-overlay.js';
import { deriveCandidateDrafts } from './experience/rules.js';
import { MemoryExperienceStore, type ExperienceStore } from './experience/store.js';
import { describeAuditGateFailure, type AuditGate, type AuditGateResult } from './audit-gate.js';
import type { ExperienceCandidate, PositionSopView } from './experience/types.js';
import { decisionScopeForEmployee, isValidOrgCode, type Employee } from './roster.js';
import { approvalAuthority } from './authority.js';
import type { SkillLookup } from './skill-catalog.js';

/**
 * How one task executes (phase 2): an employee task runs on its
 * `profile.runtimeId` under the employee's authority ceiling; a legacy task
 * runs on its bound position. Both collapse into the runner's ExecutionTarget,
 * so the hardened runner never needs to know which source it came from.
 */
interface ExecutionPlan {
  target: ExecutionTarget;
  /** The adapter id that will actually be spawned. */
  agentId: string;
  /** The phase-2 employee the task runs under. */
  employee?: Employee;
  credentialRefs?: readonly CredentialRef[];
}

const VALID_SCALES: ScaleTier[] = ['single', 'small', 'team', 'division', 'enterprise'];
const VALID_GOAL_PERIODS: OrgGoalPeriod[] = ['daily', 'weekly', 'once'];
const VALID_GOAL_STATUSES: OrgGoalStatus[] = ['active', 'paused', 'done', 'archived'];
const VALID_GRADES: Grade[] = ['D0', 'D1', 'D2', 'D3'];
/** Default cap on distinct decision points a task may traverse. */
const DEFAULT_MAX_DECISION_HOPS = 10;

/**
 * Phase-2 roster read port: the org dispatcher only needs to resolve an
 * employee (and its 1:1 profile) by internal id. `SqliteRosterStore` satisfies
 * this structurally.
 */
export interface RosterReader {
  getEmployee(id: string): Employee | undefined;
  /**
   * Full roster of one org, backing the `reportTo` escalation walk that decides
   * who may settle a decision beyond the executor's own ceiling. Absent → that
   * walk cannot run and elevated approvals fail closed.
   */
  listEmployees?(organizationId: string): readonly Employee[];
}

export interface OrgServiceDeps {
  store?: OrgStore;
  /**
   * Phase-2 roster reader: resolves an employee (and its 1:1 profile) when a
   * task is assigned by `employeeId` instead of a position. Absent → employee
   * dispatch fails closed (the pre-phase-2 position path is unaffected).
   */
  roster?: RosterReader;
  /**
   * Employee skill catalog (phase-3 §3). Execution resolves an employee's
   * `profile.skills` ids against it and injects the SKILL.md Instructions into
   * the run target. Absent → an employee that declares skills fails closed.
   */
  skills?: SkillLookup;
  decisions?: DecisionService;
  /**
   * Optional approval-authority warning sink. `claimResume` runs the D3
   * escalation walk only when `roster`, `decisions` and the task's employee id
   * are all present; when any of them is missing the service keeps the
   * pre-wiring skip (in-memory tests and the retired position path) but reports
   * the gap here instead of failing open silently.
   */
  onEscalationSkipped?: (reason: string) => void;
  clock?: () => string;
  /** Id generator (tests inject a deterministic counter). */
  newId?: (prefix: string) => string;
  /** T-M7-01 bounded retry policy for task execution. */
  retryPolicy?: RetryPolicy;
  /** T-M7-01 task-level wall-clock deadline in milliseconds. */
  taskDeadlineMs?: number;
  /** T-M7-01 cap on distinct decision points per task. */
  maxDecisionHops?: number;
  /**
   * T-M7-02 supplies the framework-invoked tool seam. When absent, any
   * `ctx.tool` call is denied by the runner (the pre-adapter fail-closed shape).
   */
  toolInvoker?: ToolInvoker;
  /**
   * T-M7-01 supplies the per-task idempotent action store. When omitted an
   * in-memory store is used; durable wiring (SQLite) passes a factory so action
   * results survive restart and side effects are not replayed.
   */
  actionStoreFactory?: (taskId: string) => ActionResultStore;
  /**
   * F1.2 workspace isolation. When absent, tasks run in place (the pre-F1.2
   * shape) and a task that requests a workspace fails closed at claim.
   */
  workspaces?: WorkspaceManager;
  /**
   * F4.2 experience candidates. When absent an in-memory store is used, so
   * rule-derived candidates are always recorded; durable wiring passes the
   * SQLite implementation.
   */
  experience?: ExperienceStore;
  /**
   * T0-M2 post-run audit gate. When present, a completed run must pass it
   * before the task may settle as `done`; a failure settles the task as
   * `failed` (kind `business`) and still archives the worktree. Absent means
   * no gate — the pre-T0-M2 settlement path.
   */
  auditGate?: AuditGate;
  /**
   * T0-M4 concurrency accounting. The org path dispatches work that the
   * orchestrator's own branch metrics never see (a board card becomes an org
   * task, not an intent branch), so without this the `zeus_*` families the ops
   * dashboard reads stay at zero while real work runs. Absent means no
   * accounting — the pre-T0-M4 shape.
   */
  metrics?: Pick<ConcurrencyMetrics, 'branchStarted' | 'branchEnded'>;
}

/**
 * The hardened executor contract (T-M7-01). The name is kept from M2 so call
 * sites still refer to OrgTaskExecutor; the shape is now the callback-style
 * hardened contract (see execution/contract.ts).
 */
export type OrgTaskExecutor = OrgTaskExecutorV2;

export interface DispatchResult {
  task: OrgTask;
  /** Set when the task paused at a decision checkpoint. */
  decision?: DecisionRecord;
}

function asciiSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function requireString(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) {
    throw new OrgServiceError(EC.VALIDATION_FAILED, `${field} is required`);
  }
  return v.trim();
}

export class OrgService {
  private readonly store: OrgStore;
  private readonly roster: RosterReader | undefined;
  private readonly skills: SkillLookup | undefined;
  private readonly decisions: DecisionService | undefined;
  private readonly onEscalationSkipped: ((reason: string) => void) | undefined;
  private readonly clock: () => string;
  private readonly newId: (prefix: string) => string;
  private readonly retryPolicy: RetryPolicy;
  private readonly taskDeadlineMs: number;
  private readonly maxDecisionHops: number;
  private readonly actionStoreFactory: ((taskId: string) => ActionResultStore) | undefined;
  private readonly toolInvoker: ToolInvoker | undefined;
  /** F1.2: creates/archives per-task isolated worktrees when configured. */
  private readonly workspaces: WorkspaceManager | undefined;
  /** F4.2: settlement → candidate recording and catalog read overlays. */
  private readonly experience: ExperienceStore;
  /** T0-M2: optional post-run code gate (themis profile in the worktree). */
  private readonly auditGate: AuditGate | undefined;
  /** T0-M4: optional branch accounting on the orchestrator's metrics sink. */
  private readonly metrics: Pick<ConcurrencyMetrics, 'branchStarted' | 'branchEnded'> | undefined;
  /** Per-task idempotent action results for the default in-memory wiring. */
  private readonly actionStores = new Map<string, ActionResultStore>();
  /**
   * Abort controllers for tasks currently awaited by `runClaimed`. A cancel
   * request for a running task fires the signal the runner already honours
   * (same path as the deadline race), and the settlement is then discarded
   * because the task row is already `cancelled`.
   */
  private readonly activeRuns = new Map<string, AbortController>();
  private counter = 0;

  constructor(deps: OrgServiceDeps = {}) {
    this.store = deps.store ?? new MemoryOrgStore();
    this.roster = deps.roster;
    this.skills = deps.skills;
    this.decisions = deps.decisions;
    this.onEscalationSkipped = deps.onEscalationSkipped;
    this.clock = deps.clock ?? (() => new Date().toISOString());
    this.newId = deps.newId ?? ((prefix: string) => `${prefix}-${Date.now().toString(36)}-${(this.counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`);
    this.retryPolicy = deps.retryPolicy ?? DEFAULT_RETRY_POLICY;
    this.taskDeadlineMs = deps.taskDeadlineMs ?? DEFAULT_TASK_DEADLINE_MS;
    this.maxDecisionHops = deps.maxDecisionHops ?? DEFAULT_MAX_DECISION_HOPS;
    this.actionStoreFactory = deps.actionStoreFactory;
    this.toolInvoker = deps.toolInvoker;
    this.workspaces = deps.workspaces;
    this.experience = deps.experience ?? new MemoryExperienceStore();
    this.auditGate = deps.auditGate;
    this.metrics = deps.metrics;
  }

  // ── Organizations ──────────────────────────────────────────────────────

  createOrganization(input: CreateOrganizationInput): Organization {
    const name = requireString(input.name, 'name');
    const scaleTier = input.scaleTier ?? 'small';
    if (!VALID_SCALES.includes(scaleTier)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid scaleTier: ${scaleTier}`);
    }
    if (input.parentId !== undefined) {
      if (!this.store.getOrganization(input.parentId)) {
        throw new OrgServiceError(EC.ORGANIZATION_NOT_FOUND, `parent organization not found: ${input.parentId}`);
      }
    }
    const now = this.clock();
    const concurrencyLimit = input.concurrencyLimit;
    if (concurrencyLimit !== undefined) {
      if (!Number.isInteger(concurrencyLimit) || concurrencyLimit < 1 || concurrencyLimit > 8) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid concurrencyLimit: ${concurrencyLimit}`);
      }
    }
    const code = input.code?.trim() || undefined;
    if (code !== undefined && !isValidOrgCode(code)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid code: ${code} (expected 3 lowercase letters)`);
    }
    if (code !== undefined && this.store.listOrganizations().some(o => o.code === code)) {
      throw new OrgServiceError(EC.ORGANIZATION_CONFLICT, `organization code already used: ${code}`);
    }
    const id = input.id?.trim() || (() => {
      const s = asciiSlug(name);
      return `org:${s || sha256Hex(`org:${name}:${now}`).slice(0, 8)}`;
    })();
    if (this.store.getOrganization(id)) {
      throw new OrgServiceError(EC.ORGANIZATION_CONFLICT, `organization already exists: ${id}`);
    }
    const org: Organization = {
      format: 'zeus-organization',
      version: 1,
      id,
      name,
      scaleTier,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      ...(concurrencyLimit !== undefined ? { concurrencyLimit } : {}),
      ...(code !== undefined ? { code } : {}),
      createdAt: now,
    };
    this.store.putOrganization(org);
    return this.store.getOrganization(id)!;
  }

  getOrganization(id: string): Organization {
    const org = this.store.getOrganization(id);
    if (!org) throw new OrgServiceError(EC.ORGANIZATION_NOT_FOUND, `organization not found: ${id}`);
    return org;
  }

  listOrganizations(): Organization[] {
    return this.store.listOrganizations();
  }

  /** Phase-2: resolve an employee by internal id (fails closed without a roster). */
  private resolveEmployee(id: string): Employee {
    if (!this.roster) {
      throw new OrgServiceError(
        EC.EMPLOYEE_NOT_FOUND,
        `employee ${id} cannot be resolved: no roster reader assembled`,
      );
    }
    const employee = this.roster.getEmployee(id);
    if (!employee) throw new OrgServiceError(EC.EMPLOYEE_NOT_FOUND, `employee not found: ${id}`);
    return employee;
  }

  /**
   * Phase-2: resolve an employee by internal id without failing. The async
   * worker reads `profile.concurrency` here to size an employee's run pool;
   * undefined means no roster assembled or the id is unknown.
   */
  getEmployee(id: string): Employee | undefined {
    return this.roster?.getEmployee(id);
  }

  /**
   * Budget of the position (or phase-2 employee) the task is matched to —
   * the apollo arm's budget source. Null when unknown/unmatched or no budget
   * is configured; either way "no budget configured", so nothing is refused.
   */
  positionBudgetForTask(taskId: string): PositionBudget | null {
    const task = this.store.getTask(taskId);
    if (!task) return null;
    if (task.employeeId) {
      try {
        return this.resolveEmployee(task.employeeId).profile?.budget ?? null;
      } catch {
        return null;
      }
    }
    return null;
  }

  // ── Tasks ───────────────────────────────────────────────────────────────

  private normalizeTaskCreateInput(input: CreateOrgTaskInput): {
    title: string;
    normalizedPayload: Json;
    workspaceInput: CreateOrgTaskInput['workspace'];
  } {
    this.getOrganization(input.organizationId);
    const title = requireString(input.title, 'title');
    if (input.payload === undefined) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'payload is required');
    }
    // P3-07: the position dispatch surface is retired; reject any legacy positionId
    // so a caller that still sends one gets a 404 instead of a silent 201.
    if ((input as unknown as Record<string, unknown>).positionId !== undefined) {
      throw new OrgServiceError(
        EC.POSITION_NOT_FOUND,
        'position dispatch was removed in P3-07; use employeeId instead',
      );
    }
    if (input.employeeId !== undefined) {
      const employee = this.resolveEmployee(input.employeeId);
      if (employee.organizationId !== input.organizationId) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'employee belongs to another organization');
      }
    }
    const payloadObj = input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
      ? input.payload as Record<string, unknown>
      : null;
    const rawDeadline = input.deadlineMs !== undefined ? input.deadlineMs : payloadObj?.deadlineMs;
    const deadlineProblem = validateTaskDeadlineMs(rawDeadline);
    if (deadlineProblem) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, deadlineProblem);
    }
    const normalizedDeadline = typeof rawDeadline === 'number' ? rawDeadline : undefined;
    if (input.deadlineMs !== undefined && !payloadObj) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'per-task deadlineMs requires an object payload');
    }
    const normalizedPayload: Json = normalizedDeadline !== undefined && payloadObj
      ? { ...payloadObj, deadlineMs: normalizedDeadline } as Json
      : input.payload;
    let workspaceInput: CreateOrgTaskInput['workspace'];
    if (input.workspace !== undefined) {
      const ws = input.workspace as { baseRepo?: unknown; baseRef?: unknown; policy?: unknown };
      if (!ws || typeof ws !== 'object' || typeof ws.baseRepo !== 'string' || ws.baseRepo.trim() === '') {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspace.baseRepo must be a non-empty string');
      }
      const baseRepo = ws.baseRepo.trim();
      if (baseRepo.length > 500) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspace.baseRepo must be at most 500 characters');
      }
      if (ws.baseRef !== undefined && (typeof ws.baseRef !== 'string' || ws.baseRef.trim() === '')) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspace.baseRef must be a non-empty string');
      }
      if (ws.policy !== undefined && ws.policy !== 'archive' && ws.policy !== 'discard') {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspace.policy must be "archive" or "discard"');
      }
      workspaceInput = {
        baseRepo,
        ...(typeof ws.baseRef === 'string' ? { baseRef: ws.baseRef.trim() } : {}),
        ...(ws.policy === 'archive' || ws.policy === 'discard' ? { policy: ws.policy } : {}),
      };
    }
    return { title, normalizedPayload, workspaceInput };
  }

  createTask(input: CreateOrgTaskInput): OrgTask {
    const { title, normalizedPayload, workspaceInput } = this.normalizeTaskCreateInput(input);
    // Idempotent create: a repeat request with the same key (within the same
    // organization) returns the existing task instead of creating a duplicate.
    const idempotencyKey = input.idempotencyKey?.trim() || undefined;
    if (idempotencyKey) {
      const existing = this.store.getTaskByIdempotencyKey(input.organizationId, idempotencyKey);
      if (existing) return existing;
    }
    const dependsOn = this.normalizeTaskDependencies(input.dependsOn, input.organizationId);
    const now = this.clock();
    const id = this.newId('task');
    const task: OrgTask = {
      format: 'zeus-org-task',
      version: 1,
      id,
      organizationId: input.organizationId,
      title,
      payload: normalizedPayload,
      ...(input.requiredSkill ? { requiredSkill: input.requiredSkill } : {}),
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
      ...(dependsOn.length ? { dependsOn } : {}),
      ...(input.reviewRequired ? { reviewRequired: true } : {}),
      ...(workspaceInput
        ? {
            workspaceBaseRepo: workspaceInput.baseRepo,
            ...(workspaceInput.baseRef ? { workspaceBaseRef: workspaceInput.baseRef } : {}),
            workspacePolicy: workspaceInput.policy ?? 'discard',
          }
        : {}),
      status: 'pending',
      transitions: [{ status: 'pending', at: now }],
      createdAt: now,
      updatedAt: now,
    };
    this.store.putTask(task);
    return this.store.getTask(id)!;
  }

  /**
   * Side-effect-free preflight for a not-yet-created task (e.g. an Execution
   * upgrade form). Validates and builds the same candidate shape createTask
   * would persist, runs every dispatch preflight check, and writes nothing.
   */
  preflightDraftTask(input: CreateOrgTaskInput): OrgTaskPreflightResult {
    const { title, normalizedPayload, workspaceInput } = this.normalizeTaskCreateInput(input);
    const dependsOn = this.normalizeTaskDependencies(input.dependsOn, input.organizationId);
    const now = this.clock();
    const candidate: OrgTask = {
      format: 'zeus-org-task',
      version: 1,
      id: 'draft',
      organizationId: input.organizationId,
      title,
      payload: normalizedPayload,
      ...(input.requiredSkill ? { requiredSkill: input.requiredSkill } : {}),
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
      ...(dependsOn.length ? { dependsOn } : {}),
      ...(input.reviewRequired ? { reviewRequired: true } : {}),
      ...(workspaceInput
        ? {
            workspaceBaseRepo: workspaceInput.baseRepo,
            ...(workspaceInput.baseRef ? { workspaceBaseRef: workspaceInput.baseRef } : {}),
            workspacePolicy: workspaceInput.policy ?? 'discard',
          }
        : {}),
      status: 'pending',
      transitions: [{ status: 'pending', at: now }],
      createdAt: now,
      updatedAt: now,
    };
    return this.evaluatePreflight(candidate, candidate, false);
  }

  /**
   * F5.3: a dependency must already exist in the same organization. Duplicates
   * are rejected rather than silently collapsed, so a malformed caller learns
   * about it at create time. The new task cannot introduce a cycle because
   * dependencies are fixed at creation and must predate the new task.
   */
  private normalizeTaskDependencies(
    dependsOn: string[] | undefined,
    organizationId: string,
  ): string[] {
    if (dependsOn === undefined) return [];
    const ids: string[] = [];
    for (const raw of dependsOn) {
      const id = requireString(raw, 'dependsOn[]');
      if (ids.includes(id)) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `duplicate dependency: ${id}`);
      }
      const dependency = this.store.getTask(id);
      if (!dependency) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `dependency task not found: ${id}`);
      }
      if (dependency.organizationId !== organizationId) {
        throw new OrgServiceError(
          EC.VALIDATION_FAILED,
          `dependency task belongs to another organization: ${id}`,
        );
      }
      ids.push(id);
    }
    return ids;
  }

  getTask(id: string): OrgTask {
    const task = this.store.getTask(id);
    if (!task) throw new OrgServiceError(EC.TASK_NOT_FOUND, `org task not found: ${id}`);
    return task;
  }

  listTasks(organizationId?: string): OrgTask[] {
    return this.store.listTasks(organizationId);
  }

  // ── F5.1 goals ──────────────────────────────────────────────────────────

  /** Register a recurring intent; intentionally flat (no OKR hierarchy). */
  createGoal(input: CreateOrgGoalInput): OrgGoal {
    if (!this.store.getOrganization(input.organizationId)) {
      throw new OrgServiceError(
        EC.ORGANIZATION_NOT_FOUND,
        `organization not found: ${input.organizationId}`,
      );
    }
    const title = requireString(input.title, 'title');
    const period = input.period ?? 'daily';
    if (!VALID_GOAL_PERIODS.includes(period)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid period: ${period}`);
    }
    const status = input.status ?? 'active';
    if (!VALID_GOAL_STATUSES.includes(status)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid status: ${status}`);
    }
    const projectId = input.projectId?.trim() || undefined;
    const schedule = this.normalizeGoalSchedule(input.schedule, period);
    const taskTemplate = this.normalizeGoalTaskTemplate(input.taskTemplate);
    const templateRef = this.normalizeGoalTemplateRef(input.templateRef);
    this.assertGoalTemplateSource(taskTemplate, templateRef);
    const now = this.clock();
    const goal: OrgGoal = {
      format: 'zeus-org-goal',
      version: 1,
      id: this.newId('goal'),
      organizationId: input.organizationId,
      title,
      period,
      status,
      ...(projectId ? { projectId } : {}),
      ...(schedule ? { schedule } : {}),
      ...(taskTemplate ? { taskTemplate } : {}),
      ...(templateRef ? { templateRef } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.store.putGoal(goal);
    return this.store.getGoal(goal.id)!;
  }

  listGoals(organizationId?: string): OrgGoal[] {
    if (organizationId && !this.store.getOrganization(organizationId)) {
      throw new OrgServiceError(EC.ORGANIZATION_NOT_FOUND, `organization not found: ${organizationId}`);
    }
    return this.store.listGoals(organizationId);
  }

  getGoal(id: string): OrgGoal {
    const goal = this.store.getGoal(id);
    if (!goal) throw new OrgServiceError(EC.GOAL_NOT_FOUND, `goal not found: ${id}`);
    return goal;
  }

  /**
   * Patch a goal. `projectId: null` clears the binding; omitted fields stay
   * untouched. Status changes are free-form (no workflow around finish).
   */
  updateGoal(id: string, patch: UpdateOrgGoalInput): OrgGoal {
    const goal = this.getGoal(id);
    const title = patch.title !== undefined ? requireString(patch.title, 'title') : goal.title;
    const period = patch.period ?? goal.period;
    if (!VALID_GOAL_PERIODS.includes(period)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid period: ${period}`);
    }
    const status = patch.status ?? goal.status;
    if (!VALID_GOAL_STATUSES.includes(status)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid status: ${status}`);
    }
    const projectId =
      patch.projectId === undefined
        ? goal.projectId
        : patch.projectId === null
          ? undefined
          : patch.projectId.trim() || undefined;
    // Re-validate the retained schedule against the (possibly changed) period:
    // weekly -> daily must drop weekdayUtc, daily -> weekly must add it, and
    // switching to once must drop the trigger entirely.
    const scheduleSource = patch.schedule === undefined ? goal.schedule : patch.schedule;
    const schedule =
      scheduleSource === undefined || scheduleSource === null
        ? undefined
        : this.normalizeGoalSchedule(scheduleSource, period);
    const taskTemplate =
      patch.taskTemplate === undefined
        ? goal.taskTemplate
        : patch.taskTemplate === null
          ? undefined
          : this.normalizeGoalTaskTemplate(patch.taskTemplate);
    const templateRef =
      patch.templateRef === undefined
        ? goal.templateRef
        : patch.templateRef === null
          ? undefined
          : this.normalizeGoalTemplateRef(patch.templateRef);
    this.assertGoalTemplateSource(taskTemplate, templateRef);
    const next: OrgGoal = {
      ...goal,
      title,
      period,
      status,
      ...(projectId ? { projectId } : {}),
      ...(schedule ? { schedule } : {}),
      ...(taskTemplate ? { taskTemplate } : {}),
      ...(templateRef ? { templateRef } : {}),
      updatedAt: this.clock(),
    };
    if (!projectId) delete next.projectId;
    if (!schedule) delete next.schedule;
    if (!taskTemplate) delete next.taskTemplate;
    if (!templateRef) delete next.templateRef;
    this.store.putGoal(next);
    return this.store.getGoal(id)!;
  }

  /**
   * F5.2: validate the UTC trigger. Daily uses hour/minute only; weekly also
   * requires weekdayUtc (0=Sunday). A one-off goal cannot carry a recurrence.
   */
  private normalizeGoalSchedule(
    schedule: OrgGoalSchedule | undefined,
    period: OrgGoalPeriod,
  ): OrgGoalSchedule | undefined {
    if (schedule === undefined) return undefined;
    if (period === 'once') {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'schedule requires period daily or weekly');
    }
    if (!Number.isInteger(schedule.hourUtc) || schedule.hourUtc < 0 || schedule.hourUtc > 23) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid schedule.hourUtc: ${schedule.hourUtc}`);
    }
    if (!Number.isInteger(schedule.minuteUtc) || schedule.minuteUtc < 0 || schedule.minuteUtc > 59) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid schedule.minuteUtc: ${schedule.minuteUtc}`);
    }
    if (period === 'weekly') {
      if (
        schedule.weekdayUtc === undefined ||
        !Number.isInteger(schedule.weekdayUtc) ||
        schedule.weekdayUtc < 0 ||
        schedule.weekdayUtc > 6
      ) {
        throw new OrgServiceError(
          EC.VALIDATION_FAILED,
          'weekly schedule requires weekdayUtc 0-6 (0=Sunday)',
        );
      }
      return {
        hourUtc: schedule.hourUtc,
        minuteUtc: schedule.minuteUtc,
        weekdayUtc: schedule.weekdayUtc,
      };
    }
    if (schedule.weekdayUtc !== undefined) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'daily schedule must not set weekdayUtc');
    }
    return { hourUtc: schedule.hourUtc, minuteUtc: schedule.minuteUtc };
  }

  /** F5.2: a minimal one-task template; F5.3 adds the templateRef branch above. */
  private normalizeGoalTaskTemplate(
    template: OrgGoalTaskTemplate | undefined,
  ): OrgGoalTaskTemplate | undefined {
    if (template === undefined) return undefined;
    const title = template.title !== undefined ? requireString(template.title, 'taskTemplate.title') : undefined;
    const requiredSkill = template.requiredSkill?.trim() || undefined;
    return {
      ...(title ? { title } : {}),
      ...(template.payload !== undefined ? { payload: template.payload } : {}),
      ...(requiredSkill ? { requiredSkill } : {}),
    };
  }

  /** F5.3: resolve a built-in template id; unknown refs fail at create/update. */
  private normalizeGoalTemplateRef(templateRef: string | undefined): string | undefined {
    if (templateRef === undefined) return undefined;
    const id = requireString(templateRef, 'templateRef').trim();
    if (!id) throw new OrgServiceError(EC.VALIDATION_FAILED, 'templateRef is empty');
    if (!goalTemplateById(id)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `unknown templateRef: ${id}`);
    }
    return id;
  }

  /** A goal expands from exactly one source: a single task template or a template ref. */
  private assertGoalTemplateSource(
    taskTemplate: OrgGoalTaskTemplate | undefined,
    templateRef: string | undefined,
  ): void {
    if (taskTemplate && templateRef) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        'taskTemplate and templateRef are mutually exclusive',
      );
    }
  }

  /** Delete a goal registration outright (hard delete; archive is a status). */
  deleteGoal(id: string): void {
    if (!this.store.getGoal(id)) {
      throw new OrgServiceError(EC.GOAL_NOT_FOUND, `goal not found: ${id}`);
    }
    this.store.deleteGoal(id);
  }

  /** Persist an unmatched reason on a task without changing its status. */
  private persistUnmatched(taskId: string, reason: string): void {
    const task = this.store.getTask(taskId);
    if (!task) return;
    this.store.putTask({ ...task, unmatchedReason: reason, updatedAt: this.clock() });
  }

  /**
   * Phase-2 execution plan for a dispatched task. Fails closed: a disabled
   * employee, a human employee, a missing runtime or an org mismatch are all
   * refused before any worktree is acquired.
   */
  private executionPlan(task: OrgTask): ExecutionPlan {
    if (task.employeeId) return this.employeePlan(task);
    throw new OrgServiceError(
      EC.VALIDATION_FAILED,
      `task ${task.id} names no employee (position dispatch was removed)`,
    );
  }

  /** Phase-2: an employee runs on its profile runtime, capped by its authority. */
  private employeePlan(task: OrgTask): ExecutionPlan {
    const employee = this.resolveEmployee(task.employeeId!);
    if (employee.organizationId !== task.organizationId) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `employee ${employee.staffId} belongs to another organization`,
      );
    }
    if (employee.status !== 'active') {
      throw new OrgServiceError(
        EC.EMPLOYEE_INACTIVE,
        `employee ${employee.staffId} (${employee.name}) is disabled and cannot run tasks`,
      );
    }
    if (employee.type !== 'agent') {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `employee ${employee.staffId} (${employee.name}) is human; humans review cards, they do not execute them`,
      );
    }
    const runtimeId = employee.profile?.runtimeId?.trim();
    if (!runtimeId) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `employee ${employee.staffId} has no profile.runtimeId; set the Agent Harness it runs on`,
      );
    }
    // The apollo arm is the only execution arm that speaks the employee model
    // today, so its run tool is always granted; the profile policy narrows it.
    const blocked = employee.profile?.blockedTools ?? [];
    const allowedTools = [
      `apollo:run-${runtimeId}`,
      ...(employee.profile?.allowedTools ?? []),
    ].filter((tool, index, all) => all.indexOf(tool) === index && !blocked.includes(tool));
    const skillInstructions = this.resolveSkillInstructions(employee);
    const credentialRefs = employee.profile?.credentialRefs ?? [];
    return {
      target: {
        decisionScope: decisionScopeForEmployee(employee),
        allowedTools,
        ...(employee.teamId ? { departmentId: employee.teamId } : {}),
        ...(skillInstructions.length ? { skillInstructions } : {}),
      },
      agentId: runtimeId,
      employee,
      ...(credentialRefs.length ? { credentialRefs } : {}),
    };
  }

  /**
   * Resolve an employee's declared `profile.skills` ids to SKILL.md
   * Instructions (phase-3 §3). Fail-closed: a declared id that is missing or
   * deprecated at run time stops the run before any tool is invoked, because the
   * profile was written against a catalog that has since drifted.
   */
  private resolveSkillInstructions(employee: Employee): string[] {
    const ids = employee.profile?.skills ?? [];
    if (ids.length === 0) return [];
    if (!this.skills) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `employee ${employee.staffId} declares skills but no skill catalog is configured`,
      );
    }
    const instructions: string[] = [];
    for (const id of ids) {
      const spec = this.skills.get(id);
      if (!spec) {
        throw new OrgServiceError(
          EC.VALIDATION_FAILED,
          `employee ${employee.staffId} references unknown skill "${id}"`,
        );
      }
      if (spec.status !== 'active') {
        throw new OrgServiceError(
          EC.VALIDATION_FAILED,
          `employee ${employee.staffId} references deprecated skill "${id}"`,
        );
      }
      if (spec.instructions.trim()) instructions.push(spec.instructions);
    }
    return instructions;
  }

  /**
   * T-M7-03 SOP dispatch gate. A task is SOP-bound when it declares a catalogued
   * skill (`requiredSkill`) or a channel `payload.workflow`:
   *   - a workflow claimed but not in the catalog → SOP_MISSING (never dispatched);
   *   - the resolved SOP does not fit the run's authority surface (missing tool
   *     grants or scope below minimumScope) → SOP_INCOMPATIBLE, listing the gaps;
   *   - legacy generic org tasks (no catalogued skill, no workflow) are not
   *     channel-bound and skip this gate entirely.
   * Every failure leaves the task pending with unmatchedReason recorded.
   */
  private evaluateSopFit(
    task: OrgTask,
    subject: { id: string; allowedTools: readonly string[]; decisionScope: Grade },
  ): { ok: true } | { ok: false; code: string; reason: string; details: Record<string, unknown> } {
    let sop: PositionSop | undefined = task.requiredSkill ? sopBySkill(task.requiredSkill) : undefined;
    if (!sop) {
      const workflow = typeof task.payload === 'object' && task.payload !== null
        ? (task.payload as Record<string, unknown>).workflow
        : undefined;
      if (typeof workflow === 'string' && workflow.trim() !== '') {
        sop = sopByWorkflow(workflow);
        if (!sop) {
          const reason = `no SOP catalogued for workflow "${workflow}" (skill ${task.requiredSkill ?? '(none)'})`;
          return {
            ok: false,
            code: EC.SOP_MISSING,
            reason,
            details: { workflow, ...(task.requiredSkill ? { skill: task.requiredSkill } : {}) },
          };
        }
      }
    }
    if (!sop) return { ok: true };

    const fit = fitPositionToSop({ allowedTools: [...subject.allowedTools], decisionScope: subject.decisionScope }, sop);
    if (!fit.ok) {
      const gaps = [
        ...(fit.missingTools.length ? [`missing tools [${fit.missingTools.join(', ')}]`] : []),
        ...(fit.scopeGap ? [`decisionScope ${subject.decisionScope} below SOP minimum ${fit.scopeGap}`] : []),
      ];
      const reason = `${subject.id} cannot execute SOP ${sop.skillId} (${sop.workflow}): ${gaps.join('; ')}`;
      return {
        ok: false,
        code: EC.SOP_INCOMPATIBLE,
        reason,
        details: {
          skillId: sop.skillId,
          workflow: sop.workflow,
          ...(fit.missingTools.length ? { missingTools: fit.missingTools } : {}),
          ...(fit.scopeGap ? { requiredScope: fit.scopeGap } : {}),
        },
      };
    }
    return { ok: true };
  }

  private assertSopFits(
    task: OrgTask,
    subject: { id: string; allowedTools: readonly string[]; decisionScope: Grade },
  ): void {
    const result = this.evaluateSopFit(task, subject);
    if (result.ok) return;
    this.persistUnmatched(task.id, result.reason);
    throw new OrgServiceError(result.code, result.reason, { retryable: false, details: result.details });
  }

  /**
   * Claim a pending task for execution: match → bind → dispatched → running,
   * without running the executor. Persists the handoff so an async worker (or
   * a restart recovery scan) can later run the claimed task. Idempotent: a
   * non-pending task is returned unchanged.
   */
  claim(taskId: string): OrgTask {
    const existing = this.getTask(taskId);
    if (existing.status !== 'pending') return existing;
    // F5.3: dependency gate precedes position matching, SOP checks and the
    // workspace side effect. A blocked task stays pending and retryable.
    const blockedBy = (existing.dependsOn ?? []).filter((dependencyId) => {
      const dependency = this.store.getTask(dependencyId);
      return !dependency || dependency.status !== 'done';
    });
    if (blockedBy.length) {
      throw new OrgServiceError(EC.TASK_BLOCKED, `task blocked by dependencies: ${blockedBy.join(', ')}`, {
        retryable: true,
        details: { blockedBy },
      });
    }
    const plan = this.dispatchPlan(existing);
    const staffId = plan.employee?.staffId;
    const employeeLabel = staffId ? `employee ${staffId}` : undefined;
    const subject = employeeLabel;
    if (!subject) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `task ${existing.id} resolved no execution subject`);
    }
    // T-M7-03: before the task leaves pending, resolve its SOP and verify the
    // run's authority surface can execute it. Failures persist unmatchedReason
    // and leave the task pending (never silently dispatched).
    this.assertSopFits(existing, {
      id: subject,
      allowedTools: plan.target.allowedTools,
      decisionScope: plan.target.decisionScope ?? 'D2',
    });
    // F1.2: acquire the isolated worktree before leaving pending so a bad or
    // disallowed repo fails the task instead of running it in place.
    let workspacePath: string | undefined;
    if (existing.workspaceBaseRepo) {
      if (existing.workspacePath && existsSync(existing.workspacePath)) {
        // A pipeline step continues on the same worktree: the previous step was
        // committed in place and the task was put back to pending without
        // releasing it. Re-acquiring would collide with the live worktree.
        workspacePath = existing.workspacePath;
      } else {
        if (!this.workspaces) {
          return this.failWorkspace(existing, 'no workspace manager configured');
        }
        try {
          workspacePath = this.workspaces.acquire({
            organizationId: existing.organizationId,
            taskId: existing.id,
            baseRepo: existing.workspaceBaseRepo,
            ...(existing.workspaceBaseRef ? { baseRef: existing.workspaceBaseRef } : {}),
          }).path;
        } catch (error) {
          return this.failWorkspace(existing, error instanceof Error ? error.message : String(error));
        }
      }
    }
    const now = this.clock();
    const dispatched: OrgTask = {
      ...existing,
      assignedAgentId: plan.agentId,
      ...(workspacePath ? { workspacePath } : {}),
      status: 'dispatched',
      updatedAt: now,
      transitions: [
        ...existing.transitions,
        { status: 'dispatched', at: now, note: staffId ?? 'employee' },
      ],
    };
    return this.transition(
      dispatched,
      'running',
      `${employeeLabel ?? 'employee'} · ${plan.agentId}`,
    );
  }

  /** Resolve the plan for a pending task: always its employee. */
  private dispatchPlan(task: OrgTask): ExecutionPlan {
    return this.employeePlan(task);
  }

  /** Fail a pending task because its workspace could not be prepared. */
  private failWorkspace(task: OrgTask, message: string): OrgTask {
    // A claim-time business failure still has a settle record worth learning
    // from (F4.2), so it carries an outcome like any other failed settlement.
    const outcome = this.buildOutcome(task, 'failed', 0, this.clock(), {
      failedKind: 'business',
      error: message,
    });
    const failed = this.transition(
      { ...task, error: message, failedKind: 'business', outcome },
      'failed',
      message,
    );
    this.recordExperience(task, outcome);
    return failed;
  }

  /**
   * Approve (or read) the blocking decision and move an awaiting_decision task
   * back to running, without running the executor. The async worker then runs
   * the claimed task.
   */
  async claimResume(taskId: string, approval?: ApprovalRequest): Promise<{ task: OrgTask; decision?: DecisionRecord }> {
    const task0 = this.getTask(taskId);
    if (task0.archived) {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is archived and cannot be resumed`);
    }
    if (task0.status !== 'awaiting_decision' || !task0.decisionId) {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not awaiting_decision`);
    }
    let decision: DecisionRecord | undefined;
    if (this.decisions && approval) {
      await this.assertApprovalAuthority(task0, approval.approver);
      decision = await this.decisions.approve(task0.decisionId, approval);
    } else if (this.decisions) {
      decision = await this.decisions.get(task0.decisionId);
      // The decision may have been settled straight through the decision face,
      // bypassing this route's approval argument. Judge whoever signed it. A
      // task parked on a blocking decision is resumed only by an approval
      // signature: a settled record with no signature (an SLA timeout-close,
      // or an auto verdict) was never approved by a judgeable approver, so it
      // must not be replayed as an approval. Fail closed instead of moving the
      // task to running on an unsigned or missing decision.
      const settledBy = decision?.approvals?.at(-1)?.approver;
      if (settledBy === undefined) {
        throw new OrgServiceError(
          EC.TASK_CONFLICT,
          `decision ${task0.decisionId} carries no approval signature; task ${task0.id} cannot be resumed without one`,
        );
      }
      await this.assertApprovalAuthority(task0, settledBy);
    } else {
      // No decision service is wired: the task is moved back to running without
      // checking the decision it is parked on or who signed it. Keep the
      // pre-wiring transition (in-memory tests) but report the gap instead of
      // failing open in silence.
      this.onEscalationSkipped?.(
        `task ${task0.id} resumed from awaiting_decision without an approval check: decisions service is absent`,
      );
    }
    // C-5: an owner cancel may have landed while we were awaiting the decision
    // verdict above. The transition must not be driven from the stale `task0`:
    // re-read and refuse if the task is no longer awaiting_decision, so a
    // terminal cancelled row is not overwritten back to running.
    const live = this.getTask(taskId);
    if (live.status !== 'awaiting_decision') {
      throw new OrgServiceError(
        EC.TASK_CONFLICT,
        `task ${taskId} left awaiting_decision (now ${live.status}) and cannot be resumed`,
      );
    }
    const task = this.transition(live, 'running', 'resumed after decision');
    return { task, ...(decision ? { decision } : {}) };
  }

  /**
   * D3 escalation (§4.2): a decision above the executing employee's own ceiling
   * must be signed by the owner/admin reached through `reportTo`. Decisions at or
   * below the ceiling keep the plain single-operator approval. Position-path
   * tasks (no employee) are untouched — that path is retired with P3-07.
   */
  private async assertApprovalAuthority(task: OrgTask, approver: string): Promise<void> {
    // Position-path tasks (no employee id) predate the employee model: they carry
    // no ceiling to escalate from, so there is nothing to judge (retired with
    // P3-07). A missing decision id is defensive — the caller already requires it.
    // Report the skip instead of failing open in silence.
    if (!task.employeeId || !task.decisionId) {
      this.onEscalationSkipped?.(
        `task ${task.id} resumed past decision ${task.decisionId ?? '(none)'} without an escalation check: ${
          task.employeeId ? 'decision id is absent' : 'task has no employeeId (legacy position path)'
        }`,
      );
      return;
    }
    // `decisions` is guaranteed by the caller; `roster` is not. Without the roster
    // the D3 escalation walk cannot run. Keep the historical skip for in-memory
    // tests, but report the gap instead of failing open in silence.
    if (!this.roster || !this.decisions) {
      this.onEscalationSkipped?.(
        `task ${task.id} resumed past decision ${task.decisionId} without an escalation check: roster is ${this.roster ? 'wired' : 'absent'}`,
      );
      return;
    }
    const employee = this.roster.getEmployee(task.employeeId);
    if (!employee) {
      throw new OrgServiceError(
        EC.TASK_CONFLICT,
        `cannot resume task ${task.id}: employee ${task.employeeId} no longer resolves`,
      );
    }
    const record = await this.decisions.get(task.decisionId);
    if (!record) {
      throw new OrgServiceError(
        EC.TASK_CONFLICT,
        `cannot resume task ${task.id}: decision ${task.decisionId} is missing`,
      );
    }
    const employees = this.roster.listEmployees?.(employee.organizationId) ?? [];
    const verdict = approvalAuthority(employee, record.grade, approver, employees);
    if (!verdict.allowed) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, verdict.reason);
    }
  }

  /**
   * Synchronous dispatch: claim and run to a settlement in one call. Used by
   * the in-process HTTP wiring and tests; async wiring claims and lets a
   * TaskWorker run the claimed task. Idempotent: a non-pending task is
   * returned as-is.
   */
  async dispatch(taskId: string, executor: OrgTaskExecutor): Promise<DispatchResult> {
    const existing = this.getTask(taskId);
    if (existing.status !== 'pending') return { task: existing };
    const claimed = this.claim(taskId);
    // F1.2: a workspace failure settles the task at claim; nothing to run.
    if (claimed.status !== 'running') return { task: claimed };
    return this.runClaimed(claimed.id, executor);
  }

  /** Synchronous resume: approve and run to a settlement in one call. */
  async resume(taskId: string, executor: OrgTaskExecutor, approval?: ApprovalRequest): Promise<DispatchResult> {
    const { task } = await this.claimResume(taskId, approval);
    return this.runClaimed(task.id, executor);
  }

  /**
   * Owner-initiated cancellation (apollo's `cancelled` state, mapped in per
   * Phase 1). Pending / dispatched / awaiting_decision tasks are marked
   * cancelled directly. A running task is marked cancelled *before* its runner
   * is aborted, so the settlement cannot overwrite the terminal state; the
   * abort uses the same signal path the deadline already honours.
   *
   * Cancelling an already-cancelled task is idempotent. Cancelling a task that
   * already settled (done / failed) is a conflict — that outcome is
   * authoritative and must not be rewritten.
   */
  cancel(taskId: string, note?: string): OrgTask {
    const task = this.getTask(taskId);
    if (task.archived) {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is archived and cannot be cancelled`);
    }
    if (task.status === 'cancelled') return task;
    if (task.status === 'done' || task.status === 'failed') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is already ${task.status}`);
    }
    const controller = this.activeRuns.get(taskId);
    const cancelled = this.transition(task, 'cancelled', note?.trim() || 'cancelled');
    this.activeRuns.delete(taskId);
    controller?.abort();
    // A running task's workspace is released by runClaimed right after the
    // abort settles. Only settle it here when no runner owns the task
    // (e.g. a `running` row recovered after a restart with no live controller).
    if (!controller) this.settleWorkspace(task);
    return cancelled;
  }

  /**
   * Apollo compatibility: merge fields into a task's payload projection without
   * replacing the task. Used for role/project-status updates; the apollo task
   * record remains a view over `org_tasks`, not a second task model.
   */
  updateTaskPayload(taskId: string, patch: Record<string, unknown>): OrgTask {
    const task = this.getTask(taskId);
    const base =
      task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload)
        ? (task.payload as Record<string, unknown>)
        : {};
    const next: OrgTask = {
      ...task,
      payload: { ...base, ...patch } as unknown as OrgTask['payload'],
      updatedAt: this.clock(),
    };
    this.store.putTask(next);
    return this.store.getTask(taskId)!;
  }

  /**
   * Pure normalization for pending-task operator edits. Used by both
   * `updatePendingTask` and `preflightTask` so a dry-run preview evaluates the
   * exact task object that saving would persist. Does not write the store.
   */
  private applyPendingTaskPatch(task: OrgTask, patch: PendingOrgTaskPatch): OrgTask {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'pending task patch must be an object');
    }
    const cleanText = (value: unknown, label: string, maxChars: number): string => {
      if (typeof value !== 'string' || !value.trim() || value.trim().length > maxChars) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `${label} must be a non-empty string of at most ${maxChars} characters`);
      }
      return value.trim();
    };
    const currentPayload = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload)
      ? (task.payload as Record<string, unknown>)
      : null;
    if (!currentPayload) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'this task has a non-object payload and cannot patch config fields');
    }
    const nextPayload: Record<string, unknown> = { ...currentPayload };
    const next: OrgTask = { ...task };
    if (patch.title !== undefined) {
      next.title = cleanText(patch.title, 'title', 200);
      nextPayload.title = next.title;
    }
    if (patch.goal !== undefined) nextPayload.goal = cleanText(patch.goal, 'goal', 2000);
    if (patch.constraints !== undefined) nextPayload.constraints = cleanText(patch.constraints, 'constraints', 2000);
    if (patch.acceptance !== undefined) nextPayload.acceptance = cleanText(patch.acceptance, 'acceptance', 2000);
    if (patch.deadlineMs !== undefined) {
      if (patch.deadlineMs === null) {
        delete nextPayload.deadlineMs;
      } else {
        const problem = validateTaskDeadlineMs(patch.deadlineMs);
        if (problem) throw new OrgServiceError(EC.VALIDATION_FAILED, problem);
        nextPayload.deadlineMs = patch.deadlineMs;
      }
    }
    if (patch.workspaceBaseRepo !== undefined) {
      if (patch.workspaceBaseRepo === null || (typeof patch.workspaceBaseRepo === 'string' && patch.workspaceBaseRepo.trim() === '')) {
        delete next.workspaceBaseRepo;
        delete next.workspaceBaseRef;
        delete next.workspacePolicy;
        delete nextPayload.workspaceRepo;
      } else if (typeof patch.workspaceBaseRepo !== 'string' || patch.workspaceBaseRepo.trim().length > 500) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspaceBaseRepo must be a string of at most 500 characters or null');
      } else {
        const repo = patch.workspaceBaseRepo.trim();
        next.workspaceBaseRepo = repo;
        if (!next.workspacePolicy) next.workspacePolicy = 'discard';
        nextPayload.workspaceRepo = repo;
        // A bound repo must pass human review before merge instead of auto-settling.
        next.reviewRequired = true;
      }
    }
    if (patch.employeeId !== undefined) {
      const employeeId = cleanText(patch.employeeId, 'employeeId', 200);
      const employee = this.resolveEmployee(employeeId);
      if (employee.organizationId !== task.organizationId) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'employee belongs to another organization');
      }
      next.employeeId = employee.id;
      delete next.assignedAgentId;
      const runtimeId = employee.profile?.runtimeId?.trim();
      if (runtimeId) nextPayload.runtimeId = runtimeId;
      else delete nextPayload.runtimeId;
    }
    delete next.unmatchedReason;
    next.updatedAt = this.clock();
    next.payload = nextPayload as Json;
    return next;
  }

  /** Update a pending task's config in place; refuses any non-pending status with TASK_CONFLICT. */
  updatePendingTask(taskId: string, patch: PendingOrgTaskPatch): OrgTask {
    const task = this.getTask(taskId);
    if (task.archived || task.status !== 'pending') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not pending (status=${task.status})`);
    }
    const next = this.applyPendingTaskPatch(task, patch);
    this.store.putTask(next);
    return this.store.getTask(taskId)!;
  }

  /**
   * Side-effect-free dispatch readiness check for a pending task. Mirrors the
   * `claim()` gates (dependencies → employeePlan → SOP fit → workspace) without
   * acquiring a worktree, persisting unmatchedReason or changing status, and
   * additionally checks executor-time chat payload/runtime requirements that
   * otherwise only fail after the run has already started.
   */
  preflightTask(taskId: string, patch?: PendingOrgTaskPatch): OrgTaskPreflightResult {
    const task = this.getTask(taskId);
    const candidate = patch !== undefined ? this.applyPendingTaskPatch(task, patch) : task;
    return this.evaluatePreflight(task, candidate, false);
  }

  /**
   * Side-effect-free retry readiness preview for a failed/review task. Applies
   * an optional RetryOrgTaskPatch to a candidate copy (never mutating the task
   * or its worktree) and runs the same dispatch gates as pending preflight.
   */
  preflightRetryTask(taskId: string, patch?: RetryOrgTaskPatch): OrgTaskPreflightResult {
    const task = this.getTask(taskId);
    const candidate = this.applyRetryTaskPatch(task, patch);
    return this.evaluatePreflight(task, candidate, true);
  }

  private evaluatePreflight(task: OrgTask, candidate: OrgTask, retry: boolean): OrgTaskPreflightResult {
    const p = candidate.payload && typeof candidate.payload === 'object' && !Array.isArray(candidate.payload)
      ? (candidate.payload as Record<string, unknown>)
      : {};
    const rawOverride = p.deadlineMs;
    const deadlineOverride = typeof rawOverride === 'number' && validateTaskDeadlineMs(rawOverride) === null ? rawOverride : null;
    const effectiveDeadlineMs = deadlineOverride ?? this.taskDeadlineMs;
    const initialEmployee = candidate.employeeId ? this.roster?.getEmployee(candidate.employeeId) : undefined;
    const baseEffective = {
      title: candidate.title,
      employeeId: candidate.employeeId ?? '',
      employeeName: initialEmployee?.name ?? '',
      staffId: initialEmployee?.staffId ?? '',
      runtimeId: initialEmployee?.profile?.runtimeId?.trim() ?? '',
      workspaceBaseRepo: candidate.workspaceBaseRepo ?? '',
      deadlineMs: deadlineOverride,
      effectiveDeadlineMs,
      defaultDeadlineMs: this.taskDeadlineMs,
      goal: typeof p.goal === 'string' ? p.goal : '',
      constraints: typeof p.constraints === 'string' ? p.constraints : '',
      acceptance: typeof p.acceptance === 'string' ? p.acceptance : '',
    };
    const mode: 'workspace' | 'chat' = candidate.workspaceBaseRepo ? 'workspace' : 'chat';
    if (retry) {
      if (task.archived || (task.status !== 'failed' && task.status !== 'review')) {
        const check: OrgTaskPreflightCheck = {
          id: 'status', severity: 'error', code: 'TASK_NOT_RETRYABLE', orgCode: EC.TASK_CONFLICT, retryable: false,
          message: `task ${task.id} is not failed or review (status=${task.status})`, params: { status: String(task.status) },
        };
        return { taskId: task.id, status: task.status, ready: false, mode, effective: baseEffective, checks: [check], blockers: [check], warnings: [] };
      }
    } else if (task.status !== 'pending' || task.archived) {
      const check: OrgTaskPreflightCheck = {
        id: 'status', severity: 'error', code: 'TASK_NOT_PENDING', orgCode: EC.TASK_CONFLICT, retryable: false,
        message: `task ${task.id} is not pending (status=${task.status})`, params: { status: String(task.status) },
      };
      return { taskId: task.id, status: task.status, ready: false, mode, effective: baseEffective, checks: [check], blockers: [check], warnings: [] };
    }

    const checks: OrgTaskPreflightCheck[] = [];
    // 1. Dependency gate (same order as claim()).
    const blockedBy = (candidate.dependsOn ?? []).filter(dependencyId => {
      const dependency = this.store.getTask(dependencyId);
      return !dependency || dependency.status !== 'done';
    });
    checks.push(blockedBy.length
      ? { id: 'dependencies', severity: 'error', code: 'TASK_BLOCKED', orgCode: EC.TASK_BLOCKED, retryable: true, details: { blockedBy }, message: `task blocked by dependencies: ${blockedBy.join(', ')}`, params: { ids: blockedBy.join(', ') } }
      : { id: 'dependencies', severity: 'ok', code: 'DEPENDENCIES_OK', message: 'all dependencies are done or none declared', params: {} });

    // 2. Employee / execution plan gates (mirror employeePlan() messages and orgCodes).
    const employee = initialEmployee;
    let plan: ReturnType<OrgService['employeePlan']> | undefined;
    let assigneeCheck: OrgTaskPreflightCheck;
    if (!candidate.employeeId) {
      assigneeCheck = { id: 'assignee', severity: 'error', code: 'EMPLOYEE_REQUIRED', orgCode: EC.VALIDATION_FAILED, retryable: false, message: `task ${candidate.id} names no employee`, params: {} };
    } else if (!employee) {
      assigneeCheck = { id: 'assignee', severity: 'error', code: 'EMPLOYEE_NOT_FOUND', orgCode: EC.EMPLOYEE_NOT_FOUND, retryable: false, message: `employee not found: ${candidate.employeeId}`, params: {} };
    } else if (employee.organizationId !== candidate.organizationId) {
      assigneeCheck = { id: 'assignee', severity: 'error', code: 'EMPLOYEE_ORG_MISMATCH', orgCode: EC.VALIDATION_FAILED, retryable: false, message: `employee ${employee.staffId} belongs to another organization`, params: { name: employee.name } };
    } else if (employee.status !== 'active') {
      assigneeCheck = { id: 'assignee', severity: 'error', code: 'EMPLOYEE_INACTIVE', orgCode: EC.EMPLOYEE_INACTIVE, retryable: false, message: `employee ${employee.staffId} (${employee.name}) is disabled and cannot run tasks`, params: { name: employee.name } };
    } else if (employee.type !== 'agent') {
      assigneeCheck = { id: 'assignee', severity: 'error', code: 'EMPLOYEE_HUMAN', orgCode: EC.VALIDATION_FAILED, retryable: false, message: `employee ${employee.staffId} (${employee.name}) is human; humans review cards, they do not execute them`, params: { name: employee.name } };
    } else if (!employee.profile?.runtimeId?.trim()) {
      assigneeCheck = { id: 'assignee', severity: 'error', code: 'RUNTIME_MISSING', orgCode: EC.VALIDATION_FAILED, retryable: false, message: `employee ${employee.staffId} has no profile.runtimeId`, params: { name: employee.name } };
    } else {
      try {
        plan = this.employeePlan(candidate);
        assigneeCheck = { id: 'assignee', severity: 'ok', code: 'ASSIGNEE_OK', message: `${employee.name} (${plan.agentId})`, params: { name: employee.name, runtime: plan.agentId } };
      } catch (err) {
        const problem = err instanceof Error ? err.message : String(err);
        assigneeCheck = { id: 'assignee', severity: 'error', code: 'SKILL_UNRESOLVED', orgCode: err instanceof OrgServiceError ? err.code : EC.VALIDATION_FAILED, retryable: false, message: problem, params: { msg: problem, name: employee.name } };
      }
    }
    checks.push(assigneeCheck);
    baseEffective.runtimeId = plan?.agentId ?? baseEffective.runtimeId;
    if (employee && plan) baseEffective.staffId = employee.staffId;

    // 3. SOP authority fit (pure evaluation, no unmatchedReason persistence).
    if (plan && employee) {
      const sopResult = this.evaluateSopFit(candidate, {
        id: `employee ${employee.staffId}`,
        allowedTools: plan.target.allowedTools,
        decisionScope: plan.target.decisionScope ?? 'D2',
      });
      checks.push(sopResult.ok
        ? { id: 'sop', severity: 'ok', code: 'SOP_OK', message: 'SOP fit', params: {} }
        : { id: 'sop', severity: 'error', code: sopResult.code, orgCode: sopResult.code, retryable: false, details: sopResult.details, message: sopResult.reason, params: { msg: sopResult.reason } });
    }

    // 4. Workspace dry-run (no worktree directory created).
    if (!candidate.workspaceBaseRepo) {
      checks.push({
        id: 'workspace', severity: 'warning', code: 'NO_WORKSPACE_CHAT_ONLY',
        message: 'no workspace repo bound: task runs in a temporary directory and will not modify a baseline repository', params: {},
      });
    } else if (!this.workspaces) {
      checks.push({
        id: 'workspace', severity: 'error', code: 'WORKSPACE_MANAGER_UNAVAILABLE', orgCode: 'WORKSPACE_MANAGER_UNAVAILABLE', retryable: false,
        message: 'no workspace manager configured', params: { repo: candidate.workspaceBaseRepo },
      });
    } else {
      const validation = this.workspaces.validate?.({
        organizationId: candidate.organizationId,
        taskId: candidate.id,
        baseRepo: candidate.workspaceBaseRepo,
        ...(candidate.workspaceBaseRef ? { baseRef: candidate.workspaceBaseRef } : {}),
      });
      if (validation && !validation.ok) {
        checks.push({
          id: 'workspace', severity: 'error', code: validation.code, orgCode: validation.code, retryable: false,
          message: validation.message, params: { repo: candidate.workspaceBaseRepo },
        });
      } else {
        checks.push({
          id: 'workspace', severity: 'ok', code: 'WORKSPACE_OK',
          message: `workspace repo ready: ${candidate.workspaceBaseRepo}`, params: { repo: candidate.workspaceBaseRepo },
        });
      }
    }

    // 5. Executor-time chat payload checks (failures that otherwise only surface mid-run).
    const isChatTask = p.system === 'chat' || p.source === 'chat_task_group';
    if (isChatTask) {
      const missing = (['goal', 'constraints', 'acceptance'] as const).filter(field => {
        const value = p[field];
        return typeof value !== 'string' || value.trim() === '';
      });
      if (missing.length) {
        checks.push({
          id: 'payload', severity: 'error', code: 'PAYLOAD_FIELDS_MISSING', retryable: false,
          message: `chat task payload missing non-empty fields: ${missing.join(', ')}`, params: { fields: missing.join(', ') },
        });
      } else if (plan && plan.agentId && typeof p.runtimeId === 'string' && p.runtimeId.trim() && p.runtimeId.trim() !== plan.agentId) {
        checks.push({
          id: 'payload', severity: 'error', code: 'RUNTIME_MISMATCH', retryable: false,
          message: `employee runs on "${plan.agentId}" but task payload names "${p.runtimeId.trim()}"`,
          params: { employeeRuntime: plan.agentId, payloadRuntime: p.runtimeId.trim() },
        });
      } else {
        checks.push({ id: 'payload', severity: 'ok', code: 'PAYLOAD_OK', message: 'chat payload fields valid', params: {} });
      }
    }

    // 6. Effective wall-clock deadline (informational).
    checks.push({
      id: 'deadline', severity: 'ok', code: deadlineOverride !== null ? 'DEADLINE_OVERRIDE' : 'DEADLINE_DEFAULT',
      message: `effective deadline ${Math.round(effectiveDeadlineMs / 60000)} min`,
      params: { m: Math.round(effectiveDeadlineMs / 60000) },
    });

    const blockers = checks.filter(item => item.severity === 'error');
    const warnings = checks.filter(item => item.severity === 'warning');
    return {
      taskId: task.id,
      status: task.status,
      ready: blockers.length === 0,
      mode,
      effective: baseEffective,
      checks,
      blockers,
      warnings,
    };
  }

  /** Delete a task row; false when it did not exist. Callers own evidence checks. */
  deleteTask(taskId: string): boolean {
    return this.store.deleteTask(taskId);
  }

  /** Whether an F1.2 workspace manager is assembled (tasks can run in worktrees). */
  hasWorkspaceManager(): boolean {
    return this.workspaces !== undefined;
  }

  /**
   * Create the task worktree ahead of execution. Apollo's `provision` exposed
   * this explicitly; normal dispatch still acquires lazily when no path exists.
   */
  provisionTaskWorkspace(taskId: string): OrgTask {
    const task = this.getTask(taskId);
    if (task.workspacePath) return task;
    if (!task.workspaceBaseRepo) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `task ${taskId} has no base repo to provision`);
    }
    if (!this.workspaces) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspace manager is not configured');
    }
    const acquired = this.workspaces.acquire({
      organizationId: task.organizationId,
      taskId: task.id,
      baseRepo: task.workspaceBaseRepo,
      ...(task.workspaceBaseRef ? { baseRef: task.workspaceBaseRef } : {}),
    });
    const next: OrgTask = { ...task, workspacePath: acquired.path, updatedAt: this.clock() };
    this.store.putTask(next);
    return this.store.getTask(taskId)!;
  }

  /**
   * Release a task worktree and clear `workspacePath`. The caller decides
   * whether a dirty worktree is allowed (apollo's explicit release refuses it;
   * task deletion force-removes a probe that never produced a run).
   */
  releaseTaskWorkspace(taskId: string): OrgTask {
    const task = this.getTask(taskId);
    if (!task.workspacePath) return task;
    if (!this.workspaces) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'workspace manager is not configured');
    }
    this.workspaces.release(task.workspacePath);
    const { workspacePath: _workspacePath, ...rest } = task;
    const next: OrgTask = { ...rest, updatedAt: this.clock() };
    this.store.putTask(next);
    return this.store.getTask(taskId)!;
  }

  /**
   * Accept a reviewed task: fold its worktree HEAD back into the base branch,
   * settle the workspace, write the final outcome and move it to `done`.
   *
   * The worktree is detached, so an agent commit lives only there until this
   * merge. A conflict (or a dirty checkout on either side) blocks the accept:
   * the task stays in `review`, the workspace is kept, and the error details
   * carry `workspaceMerge` so callers (board route, daily script) can tell the
   * operator why. Accepting anyway would mark the card done while the work
   * silently never reached the product repo (b-050, 2026-12-16).
   */
  acceptTaskReview(taskId: string): OrgTask {
    const task = this.getTask(taskId);
    if (task.archived) {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is archived and cannot be reviewed`);
    }
    if (task.status !== 'review') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not in review (status=${task.status})`);
    }
    const workspaceMerge = this.mergeReviewedWorkspace(task);
    const settled = !workspaceMerge || workspaceMerge.status === 'merged' || workspaceMerge.status === 'up-to-date';
    if (!settled && workspaceMerge) {
      const reason =
        workspaceMerge.status === 'conflict'
          ? `conflict${workspaceMerge.files?.length ? ` (${workspaceMerge.files.join(', ')})` : ''}`
          : workspaceMerge.detail
            ? `${workspaceMerge.status}: ${workspaceMerge.detail}`
            : workspaceMerge.status;
      throw new OrgServiceError(
        EC.TASK_CONFLICT,
        `workspace merge blocked (${reason}); task stays in review`,
        { details: { workspaceMerge: workspaceMerge as unknown as Record<string, unknown> } },
      );
    }
    const workspaceArtifact = settled ? this.settleWorkspace(task) : undefined;
    const baseResult =
      typeof task.result === 'object' && task.result !== null && !Array.isArray(task.result)
        ? (task.result as Record<string, Json>)
        : undefined;
    let result: Json | undefined = task.result;
    if (workspaceArtifact || workspaceMerge) {
      const patch: Record<string, Json> = {};
      if (workspaceArtifact) patch.workspaceArtifact = workspaceArtifact;
      // WorkspaceMergeResult is a flat JSON-safe record; the cast only bridges
      // the named interface to the Json index signature.
      if (workspaceMerge) patch.workspaceMerge = workspaceMerge as unknown as Json;
      result = { ...(baseResult ?? {}), ...patch };
    }
    const outcome = this.buildOutcome(task, 'done', task.attempts ?? 0, this.clock(), {
      ...(result !== undefined ? { result } : {}),
      ...(workspaceArtifact ? { workspaceArtifact } : {}),
    });
    const done = this.transition(
      {
        ...task,
        ...(result !== undefined ? { result } : {}),
        outcome,
      },
      'done',
      'review accepted',
    );
    this.recordExperience(task, outcome);
    return this.store.getTask(done.id)!;
  }

  /** Runtime label for the metrics: the executor this task is routed to. */
  private orgRuntimeLabel(task: OrgTask): string {
    const payload = task.payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const runtimeId = (payload as Record<string, Json>).runtimeId;
      if (typeof runtimeId === 'string' && runtimeId.trim().length > 0) return runtimeId;
    }
    return 'org';
  }

  /** Merge the reviewed workspace when the manager supports it; never throws. */
  private mergeReviewedWorkspace(task: OrgTask): WorkspaceMergeResult | undefined {
    const manager = this.workspaces;
    if (!manager || !task.workspacePath || typeof manager.merge !== 'function') return undefined;
    try {
      return manager.merge(task.workspacePath);
    } catch (err) {
      return { status: 'skipped', detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Reject a reviewed task: discard its changes, release the worktree and put
   * it back in `pending` for another claim. This mirrors apollo's
   * `rejectRun` → `queued` path without introducing a second task model.
   */
  rejectTaskReview(taskId: string, note?: string, patch?: RetryOrgTaskPatch): OrgTask {
    const task = this.getTask(taskId);
    if (task.archived) {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is archived and cannot be reviewed`);
    }
    if (task.status !== 'review') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not in review (status=${task.status})`);
    }
    // Validate operator edits BEFORE releasing the worktree so a rejected patch
    // leaves the review state and workspace untouched.
    const overrides = patch !== undefined ? this.normalizeOperatorTaskPatch(task, patch) : undefined;
    // Snapshot prior error/output before releasing the worktree mutates state.
    const p = task.payload as Record<string, unknown> | null;
    const isChatTask = !!p && typeof p === 'object' && !Array.isArray(p) && (p.system === 'chat' || p.source === 'chat_task_group');
    const rerunPayload = isChatTask
      ? this.withRerunContextPayload(
          overrides?.payload !== undefined ? overrides.payload : task.payload,
          this.buildChatRerunContext(task, overrides?.feedback ?? note),
        )
      : undefined;
    this.settleWorkspace(task);
    // A-3: a rejected run is re-claimed on the next dispatch, and the runner
    // replays its durable action cache. Without clearing it the re-run would
    // re-play the settled CLI results instead of spawning again. Discard this
    // task's cached effects so the next run re-executes them.
    this.actionStoreFor(taskId).clear();
    const {
      workspacePath: _workspacePath,
      decisionId: _decisionId,
      outcome: _outcome,
      result: _result,
      error: _error,
      failedKind: _failedKind,
      ...rest
    } = task;
    const baseNote = note?.trim() || (overrides ? 'review rejected (with operator edits)' : 'review rejected');
    const target = (overrides || rerunPayload !== undefined)
      ? {
          ...rest,
          title: overrides ? overrides.title : task.title,
          ...(rerunPayload !== undefined
            ? { payload: rerunPayload }
            : overrides?.payload !== undefined ? { payload: overrides.payload } : {}),
        }
      : rest;
    const pending = this.transition(target, 'pending', baseNote);
    return this.store.getTask(pending.id)!;
  }

  /**
   * Continue a reviewed task as the next pipeline step: keep its worktree and
   * evidence, clear the previous settlement, and put it back in pending so the
   * same executor can claim it again. Unlike `rejectTaskReview`, this does not
   * discard the worktree; the caller has already committed the step.
   */
  continuePipelineTask(taskId: string): OrgTask {
    const task = this.getTask(taskId);
    if (task.status !== 'review') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not in review (status=${task.status})`);
    }
    const {
      decisionId: _decisionId,
      outcome: _outcome,
      result: _result,
      error: _error,
      failedKind: _failedKind,
      runId: _runId,
      ...rest
    } = task;
    return this.transition(rest, 'pending', 'pipeline step accepted');
  }

  /**
   * Mark a pending pipeline task as review after its final DAG step. The DAG
   * leaves the worktree at the last executed step; no extra run is created.
   */
  submitTaskReview(taskId: string, note = 'pipeline completed'): OrgTask {
    const task = this.getTask(taskId);
    if (task.status !== 'pending') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not pending (status=${task.status})`);
    }
    const reviewing = this.transition(task, 'review', note);
    return this.store.getTask(reviewing.id)!;
  }

  /**
   * Reopen a failed pipeline task for retry: clear the failure settlement but
   * keep a still-present worktree so the caller can reset it to the last
   * completed prefix commit.
   */
  retryTask(taskId: string, patch?: RetryOrgTaskPatch): OrgTask {
    const task = this.getTask(taskId);
    if (task.status !== 'failed') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not failed (status=${task.status})`);
    }
    if (patch === undefined) return this.reopenForPipeline(task, 'pipeline retry');
    const overrides = this.normalizeOperatorTaskPatch(task, patch);
    const note = overrides.edited ? 'pipeline retry (with operator edits)' : 'pipeline retry';
    return this.reopenForPipeline(task, note, {
      title: overrides.title,
      ...(overrides.payload !== undefined ? { payload: overrides.payload } : {}),
      ...(overrides.feedback !== undefined ? { feedback: overrides.feedback } : {}),
    });
  }

  /** Apply a validated retry/reject patch to a candidate copy without touching the task or workspace. */
  private applyRetryTaskPatch(task: OrgTask, patch?: RetryOrgTaskPatch): OrgTask {
    if (patch === undefined) return task;
    const overrides = this.normalizeOperatorTaskPatch(task, patch);
    if (overrides.title === task.title && overrides.payload === undefined) return task;
    return {
      ...task,
      title: overrides.title,
      ...(overrides.payload !== undefined ? { payload: overrides.payload } : {}),
    };
  }

  /** Validate and normalize an operator retry/reject patch without mutating state. */
  private normalizeOperatorTaskPatch(
    task: OrgTask,
    patch: RetryOrgTaskPatch,
  ): { title: string; payload?: Json; edited: boolean; feedback?: string } {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'retry patch must be an object');
    }
    const cleanText = (value: unknown, label: string, maxChars: number): string => {
      if (typeof value !== 'string' || !value.trim() || value.trim().length > maxChars) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `${label} must be a non-empty string of at most ${maxChars} characters`);
      }
      return value.trim();
    };
    const nextTitle = patch.title !== undefined ? cleanText(patch.title, 'title', 200) : task.title;
    const hasBodyPatch = patch.goal !== undefined || patch.constraints !== undefined
      || patch.acceptance !== undefined || patch.deadlineMs !== undefined;
    const currentPayload = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload)
      ? task.payload as Record<string, unknown>
      : null;
    if (hasBodyPatch && !currentPayload) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'this task has a non-object payload and cannot patch goal/deadline fields');
    }
    let nextPayload: Json | undefined;
    if (currentPayload && hasBodyPatch) {
      const nextObj: Record<string, unknown> = { ...currentPayload };
      if (patch.goal !== undefined) nextObj.goal = cleanText(patch.goal, 'goal', 2000);
      if (patch.constraints !== undefined) nextObj.constraints = cleanText(patch.constraints, 'constraints', 2000);
      if (patch.acceptance !== undefined) nextObj.acceptance = cleanText(patch.acceptance, 'acceptance', 2000);
      if (patch.deadlineMs !== undefined) {
        if (patch.deadlineMs === null) {
          delete nextObj.deadlineMs;
        } else {
          const problem = validateTaskDeadlineMs(patch.deadlineMs);
          if (problem) throw new OrgServiceError(EC.VALIDATION_FAILED, problem);
          nextObj.deadlineMs = patch.deadlineMs;
        }
      }
      if (patch.title !== undefined) nextObj.title = nextTitle;
      nextPayload = nextObj as Json;
    }
    const nextFeedback = patch.feedback !== undefined ? cleanText(patch.feedback, 'feedback', 2000) : undefined;
    const edited = hasBodyPatch || patch.title !== undefined || nextFeedback !== undefined;
    return {
      title: nextTitle,
      ...(nextPayload !== undefined ? { payload: nextPayload } : {}),
      edited,
      ...(nextFeedback !== undefined ? { feedback: nextFeedback } : {}),
    };
  }

  /** Build a bounded, flat rerun context for chat tasks so the next prompt sees prior failure/review output and feedback. */
  private buildChatRerunContext(task: OrgTask, feedback?: string): Record<string, unknown> {
    const ctx: Record<string, unknown> = { priorStatus: task.status, at: this.clock() };
    if (typeof task.error === 'string' && task.error.trim()) {
      ctx.priorError = task.error.trim().slice(0, 2000);
    }
    const resultObj = task.result && typeof task.result === 'object' && !Array.isArray(task.result)
      ? task.result as Record<string, unknown>
      : null;
    if (resultObj && typeof resultObj.output === 'string' && resultObj.output.trim()) {
      ctx.priorOutput = resultObj.output.trim().slice(0, 1500);
    }
    const cleanFeedback = feedback?.trim();
    if (cleanFeedback) ctx.feedback = cleanFeedback.slice(0, 2000);
    return ctx;
  }

  private withRerunContextPayload(payload: Json | undefined, rerunContext: Record<string, unknown>): Json | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
    return { ...(payload as Record<string, unknown>), rerunContext } as Json;
  }

  /** Resolve the per-task wall-clock deadline (payload.deadlineMs) or server default. */
  private effectiveTaskDeadlineMs(task: OrgTask): number {
    const p = task.payload as Record<string, unknown> | null;
    const raw = p && typeof p === 'object' && !Array.isArray(p) ? p.deadlineMs : undefined;
    return typeof raw === 'number' && validateTaskDeadlineMs(raw) === null ? raw : this.taskDeadlineMs;
  }

  /**
   * Reopen a completed pipeline task for a full rerun. The old worktree was
   * settled on acceptance, so a missing directory is cleared and re-provisioned
   * from the task's base repo/ref by the caller.
   */
  reopenTask(taskId: string): OrgTask {
    const task = this.getTask(taskId);
    if (task.status !== 'done') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not done (status=${task.status})`);
    }
    return this.reopenForPipeline(task, 'pipeline rerun');
  }

  private reopenForPipeline(task: OrgTask, note: string, overrides?: { title?: string; payload?: Json; feedback?: string }): OrgTask {
    // A-3: a retried / re-run pipeline step re-claims the task and replays its
    // action cache; clear it so the re-run re-spawns rather than re-reading the
    // settled results of the previous attempt.
    this.actionStoreFor(task.id).clear();
    // Chat tasks are single-shot (no DAG prefix step) and never reset a worktree
    // to a prefix commit on rerun. Never carry over a leftover worktree path
    // (e.g. left on disk when a failed settlement release threw); release it
    // first so the next dispatch acquires a clean checkout from the base ref.
    const p = task.payload as Record<string, unknown> | null;
    const isChatTask = !!p && typeof p === 'object' && !Array.isArray(p) && (p.system === 'chat' || p.source === 'chat_task_group');
    // Snapshot prior error/output before worktree settlement mutates task state.
    const rerunContext = isChatTask ? this.buildChatRerunContext(task, overrides?.feedback) : undefined;
    if (isChatTask) this.settleWorkspace(task);
    const {
      error: _error,
      failedKind: _failedKind,
      outcome: _outcome,
      result: _result,
      runId: _runId,
      decisionId: _decisionId,
      workspacePath,
      ...rest
    } = task;
    const basePayload = overrides?.payload !== undefined ? overrides.payload : task.payload;
    const nextPayload = rerunContext !== undefined ? this.withRerunContextPayload(basePayload, rerunContext) : basePayload;
    const next: OrgTask = {
      ...rest,
      ...(overrides?.title !== undefined ? { title: overrides.title } : {}),
      ...(overrides?.payload !== undefined || rerunContext !== undefined
        ? { ...(nextPayload !== undefined ? { payload: nextPayload } : {}) }
        : {}),
      ...(workspacePath && existsSync(workspacePath) && !isChatTask ? { workspacePath } : {}),
      status: 'pending',
      updatedAt: this.clock(),
      transitions: [...task.transitions, { status: 'pending', at: this.clock(), note }],
    };
    this.store.putTask(next);
    return this.store.getTask(task.id)!;
  }

  /** Terminal failure for a pipeline step rejection or orchestration error. */
  failTask(taskId: string, message: string): OrgTask {
    const task = this.getTask(taskId);
    if (task.status === 'done' || task.status === 'cancelled') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is already ${task.status}`);
    }
    this.settleWorkspace(task);
    const outcome = this.buildOutcome(task, 'failed', task.attempts ?? 0, this.clock(), {
      failedKind: 'business',
      error: message,
    });
    const failed = this.transition(
      { ...task, error: message, failedKind: 'business', outcome },
      'failed',
      message,
    );
    this.recordExperience(task, outcome);
    return this.store.getTask(failed.id)!;
  }

  /**
   * Run the hardened runner for a task already in running (freshly claimed or
   * recovered after a restart) and map the settlement onto the task state.
   * Resume is inferred from a carried, already-decided decision.
   */
  async runClaimed(taskId: string, executor: OrgTaskExecutor): Promise<DispatchResult> {
    const task = this.getTask(taskId);
    if (task.status !== 'running') {
      throw new OrgServiceError(EC.TASK_CONFLICT, `task ${taskId} is not running (status=${task.status})`);
    }
    // Re-resolve instead of carrying the claim-time plan: an employee can be
    // disabled or lose its runtime between claim and the async worker run, and
    // that must fail the run rather than execute a stale profile.
    const plan = this.executionPlan(task);

    // T0-M4: one org run == one branch on the orchestrator's dashboard
    // vocabulary. The task id is the key, so a resume reuses the same branch
    // instead of inventing a second one; the runtime id is the executor label.
    const branchRunId = task.id;
    const runtimeId = this.orgRuntimeLabel(task);
    this.metrics?.branchStarted({
      intentId: task.id,
      runId: branchRunId,
      executor: runtimeId,
      skill: task.requiredSkill ?? 'org',
      startedAt: this.clock(),
    });
    const settleBranch = (outcome: BranchOutcomeKind): void => {
      this.metrics?.branchEnded(task.id, branchRunId, runtimeId, outcome);
    };

    let resumed = false;
    let lastDecision: DecisionRecord | undefined;
    if (task.decisionId && this.decisions) {
      const decided = await this.decisions.get(task.decisionId);
      if (decided && decided.status === 'decided') {
        resumed = true;
        lastDecision = decided;
      }
    }

    const actionStore = this.actionStoreFor(task.id);
    const progress: OrgTaskProgress[] = [...(task.progress ?? [])];

    const controller = new AbortController();
    this.activeRuns.set(task.id, controller);
    let settlement: TaskSettlement;
    try {
      settlement = await runTask({
        task,
        target: plan.target,
        agentId: plan.agentId,
        executor,
        abort: controller.signal,
        ...(this.decisions ? { decisions: this.decisions } : {}),
        ...(resumed ? { resumed: true } : {}),
        ...(lastDecision ? { lastDecision } : {}),
        actionStore,
        retryPolicy: this.retryPolicy,
        deadlineMs: this.effectiveTaskDeadlineMs(task),
        maxDecisionHops: this.maxDecisionHops,
        ...(plan.credentialRefs && plan.credentialRefs.length
          ? { credentialRefs: [...plan.credentialRefs] }
          : {}),
        ...(this.toolInvoker ? { toolInvoker: this.toolInvoker } : {}),
        iso: this.clock,
        onProgress: p => progress.push(p),
      });
    } catch (err) {
      // An executor that throws never reaches a settlement; without this the
      // branch would stay in flight forever on the dashboard.
      settleBranch('failed');
      throw err;
    } finally {
      this.activeRuns.delete(task.id);
    }

    // A cancel that landed while the runner was awaiting is authoritative: its
    // settlement (usually a timeout failure from the abort) must not rewrite
    // the terminal `cancelled` row.
    const live = this.store.getTask(task.id);
    if (live?.status === 'cancelled') {
      settleBranch('canceled');
      this.settleWorkspace(task);
      return { task: live };
    }

    const progressPatch = progress.length ? { progress } : {};

    if (settlement.outcome === 'complete') {
      // T0-M2: the code gate runs before any terminal transition. A failing
      // gate is a business failure — the same model output would fail it
      // again — and the worktree is archived so the report survives.
      const gate = await this.runAuditGate(task);
      // A-7: the gate is the one real await after the runner settled. An owner
      // cancel that lands during it is authoritative: re-read and hand back the
      // current terminal row instead of driving the settlement from the stale
      // running task (which would overwrite the cancelled row back to done/failed).
      // No controller is active here, so a cancel already settled the worktree
      // itself — do not settle it a second time.
      const afterGate = this.store.getTask(task.id);
      if (!afterGate || afterGate.status !== 'running') {
        settleBranch(afterGate?.status === 'cancelled' ? 'canceled' : 'failed');
        return { task: afterGate! };
      }
      const gatedResult = this.withAuditGate(settlement.result, gate);
      if (gate && gate.status === 'failed') {
        const workspaceArtifact = this.settleWorkspace(task);
        const error = describeAuditGateFailure(gate);
        const result = this.withWorkspaceArtifact(gatedResult, workspaceArtifact);
        const settledAt = this.clock();
        const outcome = this.buildOutcome(task, 'failed', settlement.attempts, settledAt, {
          failedKind: 'business',
          error,
          ...(result !== undefined ? { result } : {}),
          ...(workspaceArtifact ? { workspaceArtifact } : {}),
        });
        const failed = this.transition(
          {
            ...task,
            ...progressPatch,
            attempts: settlement.attempts,
            runId: task.runId ?? this.newId('run'),
            failedKind: 'business',
            error,
            ...(result !== undefined ? { result } : {}),
            outcome,
          },
          'failed',
          error,
        );
        this.recordExperience(task, outcome);
        settleBranch('failed');
        return { task: this.store.getTask(failed.id)! };
      }
      // Apollo's human gate: a successful run parks in `review` before the
      // worktree is settled, so a reviewer can inspect the diff and either
      // accept it into `done` or reject it back to `pending`.
      if (task.reviewRequired) {
        const reviewing = this.transition(
          {
            ...task,
            ...progressPatch,
            attempts: settlement.attempts,
            ...(gatedResult !== undefined ? { result: gatedResult } : {}),
          },
          'review',
          'awaiting review',
        );
        // The run itself completed; the card is parked for a human, not failed.
        settleBranch('completed');
        return { task: this.store.getTask(reviewing.id)! };
      }
      const workspaceArtifact = this.settleWorkspace(task);
      const result = this.withWorkspaceArtifact(gatedResult, workspaceArtifact);
      const settledAt = this.clock();
      const outcome = this.buildOutcome(task, 'done', settlement.attempts, settledAt, {
        ...(result !== undefined ? { result } : {}),
        ...(workspaceArtifact ? { workspaceArtifact } : {}),
      });
      const done = this.transition(
        {
          ...task,
          ...progressPatch,
          attempts: settlement.attempts,
          runId: task.runId ?? this.newId('run'),
          ...(result !== undefined ? { result } : {}),
          outcome,
        },
        'done',
      );
      this.recordExperience(task, outcome);
      settleBranch('completed');
      return { task: this.store.getTask(done.id)! };
    }

    if (settlement.outcome === 'awaiting_decision') {
      const paused = this.transition(
        { ...task, ...progressPatch, attempts: settlement.attempts, decisionId: settlement.decision.id },
        'awaiting_decision',
        settlement.decision.id,
      );
      // The runner finished this turn and parked; holding the branch open would
      // read as a stuck executor until a human decides.
      settleBranch('completed');
      return { task: this.store.getTask(paused.id)!, decision: settlement.decision };
    }

    const settledAt = this.clock();
    const outcome = this.buildOutcome(task, 'failed', settlement.attempts, settledAt, {
      failedKind: settlement.failureKind,
      error: settlement.error,
    });
    const failed = this.transition(
      {
        ...task,
        ...progressPatch,
        attempts: settlement.attempts,
        failedKind: settlement.failureKind,
        error: settlement.error,
        outcome,
      },
      'failed',
      settlement.error,
    );
    this.settleWorkspace(task);
    this.recordExperience(task, outcome);
    settleBranch(settlement.failureKind === 'timeout' ? 'timeout' : 'failed');
    return { task: this.store.getTask(failed.id)! };
  }

  // ── Experience candidates (F4.2) ───────────────────────────────────────

  /** Candidates for one organization (or all when omitted). Newest last. */
  listExperience(organizationId?: string): ExperienceCandidate[] {
    if (organizationId && !this.store.getOrganization(organizationId)) {
      throw new OrgServiceError(EC.ORGANIZATION_NOT_FOUND, `organization not found: ${organizationId}`);
    }
    return this.experience.listCandidates(organizationId);
  }

  /**
   * Human review gate: promote a pending candidate to an advisory on its
   * SOP. Idempotent — promoting twice returns the same record with the
   * original promotedAt. `skillId` can supply the target when the task's
   * skill did not map to a catalog SOP.
   */
  promoteExperience(id: string, skillId?: string): ExperienceCandidate {
    const candidate = this.experience.getCandidate(id);
    if (!candidate) {
      throw new OrgServiceError(EC.EXPERIENCE_NOT_FOUND, `experience candidate not found: ${id}`);
    }
    const target = skillId ?? candidate.skillId;
    if (!target || !sopBySkill(target)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `candidate has no catalog SOP; pass a valid skillId`);
    }
    if (candidate.status === 'promoted') return candidate;
    const promoted: ExperienceCandidate = {
      ...candidate,
      skillId: target,
      status: 'promoted',
      promotedAt: this.clock(),
    };
    this.experience.putCandidate(promoted);
    return promoted;
  }

  /**
   * Catalog view with promoted advisories merged in. Candidates still pending
   * are invisible here — that is the negative half of the review gate.
   */
  catalogView(organizationId?: string, skillId?: string): PositionSopView[] {
    const candidates = organizationId ? this.experience.listCandidates(organizationId) : this.experience.listCandidates();
    return catalogWithAdvisories(candidates, skillId);
  }

  /**
   * Auto stage: derive candidates from one settlement and persist those that
   * do not exist yet. Never updates an existing candidate (promotion state
   * must survive replayed settlements).
   */
  private recordExperience(task: OrgTask, outcome: OrgTaskOutcome): void {
    const skillId = this.skillIdForTask(task);
    for (const draft of deriveCandidateDrafts(task, outcome)) {
      if (this.experience.findCandidate(task.id, draft.ruleId)) continue;
      this.experience.putCandidate({
        format: 'zeus-experience-candidate',
        version: 1,
        id: this.newId('exp'),
        organizationId: task.organizationId,
        taskId: task.id,
        ...(skillId ? { skillId } : {}),
        ruleId: draft.ruleId,
        kind: draft.kind,
        title: draft.title,
        detail: draft.detail,
        createdAt: this.clock(),
        status: 'pending',
      });
    }
  }

  /** Map a task's declared skill/workflow to a catalog SOP skill id. */
  private skillIdForTask(task: OrgTask): string | undefined {
    const bySkill = sopBySkill(task.requiredSkill);
    if (bySkill) return bySkill.skillId;
    const payload = task.payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const workflow = (payload as Record<string, unknown>).workflow;
      if (typeof workflow === 'string') return sopByWorkflow(workflow)?.skillId;
    }
    return undefined;
  }

  /**
   * T0-M2: run the configured gate inside the task worktree. Returns undefined
   * when no gate is configured or the task never acquired a worktree (there is
   * nothing to audit). A gate that throws is reported as a failed gate, not
   * swallowed: an unrunnable check must not settle a task as done.
   */
  private async runAuditGate(task: OrgTask): Promise<AuditGateResult | undefined> {
    if (!this.auditGate || !task.workspacePath) return undefined;
    try {
      return await this.auditGate(task.workspacePath, task.workspaceBaseRepo, task.id);
    } catch (error) {
      return {
        profile: 'unknown',
        status: 'failed',
        exitCode: null,
        durationMs: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** Attach the gate record next to the run result without dropping either. */
  private withAuditGate(result: Json | undefined, gate: AuditGateResult | undefined): Json | undefined {
    if (!gate) return result;
    const gateJson = JSON.parse(JSON.stringify(gate)) as Json;
    if (result !== undefined && typeof result === 'object' && result !== null && !Array.isArray(result)) {
      return { ...(result as Record<string, Json>), auditGate: gateJson };
    }
    return { ...(result !== undefined ? { result } : {}), auditGate: gateJson };
  }

  /** Attach the archived workspace path to an existing result object. */
  private withWorkspaceArtifact(result: Json | undefined, workspaceArtifact: string | undefined): Json | undefined {
    if (!workspaceArtifact) return result;
    if (result !== undefined && typeof result === 'object' && result !== null && !Array.isArray(result)) {
      return { ...(result as Record<string, Json>), workspaceArtifact };
    }
    return { ...(result !== undefined ? { result } : {}), workspaceArtifact };
  }

  /**
   * F1.2: archive or discard the task worktree at settlement. Cleanup never
   * flips a settled task — a failure here is recorded but not re-raised.
   */
  private settleWorkspace(task: OrgTask): string | undefined {
    if (!task.workspacePath || !this.workspaces) return undefined;
    const workspacePath = task.workspacePath;
    try {
      if (task.workspacePolicy === 'archive') return this.workspaces.archive(workspacePath);
      this.workspaces.release(workspacePath);
    } catch {
      // leave the directory for manual inspection; task state stays settled
    }
    return undefined;
  }

  /**
   * F4.1: settlement record (attempts, failure kind, decision checkpoints,
   * wall clock and workspace artifact) written with done/failed.
   */
  private buildOutcome(
    task: OrgTask,
    status: 'done' | 'failed',
    attempts: number,
    settledAt: string,
    extra: {
      failedKind?: OrgTaskFailureKind;
      error?: string;
      result?: Json;
      workspaceArtifact?: string;
    },
  ): OrgTaskOutcome {
    const runningAt = [...task.transitions].reverse().find(t => t.status === 'running')?.at;
    const startedMs = runningAt ? Date.parse(runningAt) : Number.NaN;
    const settledMs = Date.parse(settledAt);
    const durationMs =
      Number.isFinite(startedMs) && Number.isFinite(settledMs)
        ? Math.max(0, settledMs - startedMs)
        : undefined;
    const decisions = task.transitions
      .filter(t => t.status === 'awaiting_decision' && t.note)
      .map(t => ({ id: t.note as string, status: 'decided' }));
    const resultSummary = extra.result !== undefined ? JSON.stringify(extra.result).slice(0, 200) : undefined;
    return {
      status,
      attempts,
      ...(extra.failedKind ? { failedKind: extra.failedKind } : {}),
      ...(extra.error ? { error: extra.error.slice(0, 500) } : {}),
      decisions,
      ...(runningAt ? { startedAt: runningAt } : {}),
      settledAt,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(task.workspacePath
        ? {
            workspace: {
              path: task.workspacePath,
              ...(extra.workspaceArtifact ? { artifact: extra.workspaceArtifact } : {}),
              policy: task.workspacePolicy ?? 'discard',
            },
          }
        : {}),
      ...(resultSummary ? { resultSummary } : {}),
    };
  }

  /** Per-task idempotent action store; durable when a factory is wired. */
  private actionStoreFor(taskId: string): ActionResultStore {
    if (this.actionStoreFactory) return this.actionStoreFactory(taskId);
    let store = this.actionStores.get(taskId);
    if (!store) {
      store = new InMemoryActionStore();
      this.actionStores.set(taskId, store);
    }
    return store;
  }

  private transition(task: OrgTask, status: OrgTask['status'], note?: string): OrgTask {
    const now = this.clock();
    const next: OrgTask = {
      ...task,
      status,
      updatedAt: now,
      transitions: [...task.transitions, { status, at: now, ...(note ? { note } : {}) }],
    };
    this.store.putTask(next);
    return this.store.getTask(next.id)!;
  }

  // ── Snapshot/restore (runtime state) ─────────────────────────────────────

  exportSnapshot() {
    return this.store.exportSnapshot();
  }

  importSnapshot(snapshot: ReturnType<MemoryOrgStore['exportSnapshot']>): void {
    this.store.importSnapshot(snapshot);
  }

  // ── Decision threshold configuration (T-M2-04) ──────────────────────────

  /**
   * Adjust amount thresholds (CNY) and/or default grade on the current policy.
   * Amount boundaries move together: d1-amount.max = d1Max; d2-amount spans
   * (d1Max, d2Max]; d3-amount-large starts at d2Max + 0.01. The new policy is
   * validated and versioned; old records keep their policyVersion.
   */
  async applyThresholds(
    patch: { d1MaxAmount?: number; d2MaxAmount?: number; defaultGrade?: Grade; actor?: string },
  ): Promise<DecisionPolicy> {
    if (!this.decisions) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'threshold configuration requires a DecisionService');
    }
    const current = this.decisions.getPolicy();
    const policy: DecisionPolicy = {
      ...current,
      rules: current.rules.map(r => ({ ...r, match: { ...r.match } })),
    };
    const byId = new Map(policy.rules.map(r => [r.id, r]));
    const d1 = byId.get('d1-amount');
    const d2 = byId.get('d2-amount');
    const d3 = byId.get('d3-amount-large');
    if (!d1 || !d2 || !d3 || !d1.match.amount || !d2.match.amount || !d3.match.amount) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'current policy lacks the standard amount rules');
    }
    const d1Max = patch.d1MaxAmount ?? d1.match.amount.max ?? 500;
    const d2Max = patch.d2MaxAmount ?? d2.match.amount.max ?? 5000;
    if (
      typeof d1Max !== 'number' ||
      typeof d2Max !== 'number' ||
      !Number.isFinite(d1Max) ||
      !Number.isFinite(d2Max) ||
      d1Max < 0 ||
      d2Max <= d1Max
    ) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `invalid thresholds: require 0 <= d1Max < d2Max (got ${d1Max}, ${d2Max})`,
      );
    }
    d1.match.amount = { min: 0, max: round2(d1Max), currency: 'CNY' };
    d2.match.amount = { min: round2(d1Max + 0.01), max: round2(d2Max), currency: 'CNY' };
    d3.match.amount = { min: round2(d2Max + 0.01), currency: 'CNY' };
    if (patch.defaultGrade !== undefined) {
      if (!VALID_GRADES.includes(patch.defaultGrade)) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid defaultGrade: ${patch.defaultGrade}`);
      }
      policy.defaultGrade = patch.defaultGrade;
    }
    const validated = parsePolicy({ ...policy, version: current.version + 1 });
    return this.decisions.updatePolicy(validated, patch.actor ?? 'org-config');
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
