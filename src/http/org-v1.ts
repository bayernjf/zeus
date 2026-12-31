/**
 * Org API v1 handlers (Tier0 M2, design §4.4). Pure mapping layer like
 * decision-v1: validation and orchestration live in the core OrgService.
 *
 * Routes (the legacy department/position surface was retired in P3-07;
 * dispatch is by employeeId only — design-org-model-phase3 §六.7):
 *   POST/GET /api/v1/org/organizations[/:id]
 *   POST/GET /api/v1/org/tasks, GET/PATCH /api/v1/org/tasks/:id
 *   GET/POST /api/v1/org/tasks/:id/preflight
 *   POST     /api/v1/org/tasks/:id/dispatch | /resume
 *   POST     /api/v1/org/policy/thresholds
 *   POST/GET /api/v1/org/goals, GET/PATCH/DELETE /api/v1/org/goals/:id
 *   GET      /api/v1/org/goal-templates (F5.3 built-in template catalog)
 *   GET      /api/v1/org/skill-catalog (phase-3 employee skill ids, picker read view)
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  DecisionError,
  DecisionRecordNotFoundError,
  OrgService,
  OrgServiceError,
  RosterService,
  TaskWorker,
  type CreateEmployeeInput,
  type CreateOrgGoalInput,
  type CreateOrganizationInput,
  type CreateOrgTaskInput,
  listGoalTemplates,
  type OrgTaskExecutor,
  type UpdateEmployeeInput,
  type UpdateOrgGoalInput,
} from '../core/index.js';
import type { CreateTeamInput, UpdateTeamInput } from '../core/org/roster.js';
import type { PendingOrgTaskPatch, RetryOrgTaskPatch, OrgTaskPreflightCheck, OrgTaskPreflightResult } from '../core/org/types.js';
import type { ApprovalRequest } from '../core/decision-service/types.js';
import type { Grade } from '../core/types.js';
import type { SkillSourceSpec } from '../core/org/skill-catalog.js';

/** Shared by every HTTP face that can surface an org-layer failure. */
export function statusForOrgError(code: string): number {
  if (code.endsWith('_NOT_FOUND')) return 404;
  if (code === 'VALIDATION_FAILED') return 400;
  if (code === 'NO_MATCHING_POSITION' || code === 'POSITION_UNBOUND') return 409;
  if (code === 'SOP_MISSING' || code === 'SOP_INCOMPATIBLE') return 409;
  if (code === 'TASK_BLOCKED') return 409;
  if (code === 'TASK_PREFLIGHT_BLOCKED') return 409;
  if (code === 'HIERARCHY_CYCLE' || code === 'REPORT_TO_CYCLE') return 409;
  if (code.endsWith('_CONFLICT') || code === 'TASK_CONFLICT') return 409;
  return 400;
}

/** Map a core DecisionError to its HTTP status (mirrors decision-v1); a
 *  rejected / timed-out decision re-entered through task resume is a 409
 *  state conflict, not a service outage (C-6). */
function statusForDecisionError(code: string): number {
  if (code === 'POLICY_NOT_FOUND') return 500;
  if (code === 'GRADE_REQUIRES_APPROVAL' || code === 'IDEMPOTENCY_CONFLICT' || code === 'APPROVAL_TIMEOUT') return 409;
  return 400;
}

export function sendOrgError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof OrgServiceError) {
    return reply.code(statusForOrgError(thrown.code)).send({
      code: thrown.code,
      message: thrown.message,
      retryable: thrown.retryable,
      ...(thrown.details !== undefined ? { details: thrown.details } : {}),
    });
  }
  // C-6: a resumed task re-enters the decision service. A decision already
  // settled (rejected / timed out / auto-closed) throws a typed DecisionError
  // or a missing-record error — an expected state, mapped to its real status
  // instead of a blanket 500 that reads like the service is down.
  if (thrown instanceof DecisionRecordNotFoundError) {
    return reply.code(404).send({
      code: 'DECISION_NOT_FOUND',
      message: thrown.message,
      retryable: false,
    });
  }
  if (thrown instanceof DecisionError) {
    return reply.code(statusForDecisionError(thrown.code)).send({
      code: thrown.code,
      message: thrown.message,
      retryable: thrown.retryable,
      ...(thrown.details !== undefined ? { details: thrown.details } : {}),
    });
  }
  // C-6: any other throw is an unexpected server bug. Surface a fixed 500
  // without echoing its message (paths, operator text) and log it server-side.
  reply.log.error({ err: thrown }, 'unhandled org error');
  return reply.code(500).send({
    code: 'INTERNAL_ERROR',
    message: 'org service failed',
    retryable: false,
  });
}

// ── Organizations ─────────────────────────────────────────────────────────

export async function createOrganizationRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const created = org.createOrganization(request.body as CreateOrganizationInput);
    return reply.code(201).send(created);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function listOrganizationsRoute(org: OrgService, _request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  return reply.send({ organizations: org.listOrganizations() });
}

export async function getOrganizationRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    return reply.send(org.getOrganization((request.params as { id: string }).id));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

// ── Departments ─────────────────────────────────────────────────────────

// ── Positions ─────────────────────────────────────────────────────────────

// ── Tasks ─────────────────────────────────────────────────────────────────

export async function createTaskRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const created = org.createTask(request.body as CreateOrgTaskInput);
    return reply.code(201).send(created);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function listTasksRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const organizationId = (request.query as { organizationId?: string }).organizationId;
  return reply.send({ tasks: org.listTasks(organizationId) });
}

export async function getTaskRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    return reply.send(org.getTask((request.params as { id: string }).id));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

function preflightBlockerStatus(check: OrgTaskPreflightCheck): number {
  if (check.code === 'PAYLOAD_FIELDS_MISSING') return 400;
  if (check.code.startsWith('WORKSPACE_')) return 409;
  if (check.orgCode) return statusForOrgError(check.orgCode);
  return 409;
}

export function sendPreflightBlocked(reply: FastifyReply, preflight: OrgTaskPreflightResult): FastifyReply {
  const primary = preflight.blockers[0];
  if (!primary) {
    return reply.code(409).send({
      code: 'TASK_PREFLIGHT_BLOCKED',
      message: 'task preflight blocked dispatch',
      retryable: false,
      details: { preflight },
    });
  }
  return reply.code(preflightBlockerStatus(primary)).send({
    code: primary.orgCode || primary.code || 'TASK_PREFLIGHT_BLOCKED',
    message: primary.message,
    retryable: primary.retryable ?? false,
    details: { ...(primary.details ?? {}), preflight },
  });
}

/** Side-effect-free dispatch readiness read; POST previews a PendingOrgTaskPatch or a retry {retry:true, patch} candidate. */
export async function preflightTaskRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = request.body as { patch?: PendingOrgTaskPatch | RetryOrgTaskPatch; retry?: boolean } | undefined;
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body.patch : undefined;
    if (patch !== undefined && (!patch || typeof patch !== 'object' || Array.isArray(patch))) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'patch must be an object', retryable: false });
    }
    if (body && typeof body === 'object' && body.retry === true) {
      return reply.send(org.preflightRetryTask(id, patch as RetryOrgTaskPatch | undefined));
    }
    return reply.send(org.preflightTask(id, patch as PendingOrgTaskPatch | undefined));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/** Operator edit of a pending task before dispatch; returns the updated task plus its fresh preflight. */
export async function updateTaskRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = request.body as { patch?: PendingOrgTaskPatch } | undefined;
    const patch = body && typeof body === 'object' && !Array.isArray(body) ? body.patch : undefined;
    if (patch === undefined || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'patch is required and must be an object', retryable: false });
    }
    const task = org.updatePendingTask(id, patch);
    return reply.send({ task, preflight: org.preflightTask(task.id) });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/** Dispatch needs the assembled executor; the server passes it in explicitly. */
export async function dispatchTaskRoute(
  org: OrgService,
  executor: OrgTaskExecutor | undefined,
  request: FastifyRequest,
  reply: FastifyReply,
  worker?: TaskWorker,
): Promise<unknown> {
  if (!executor) {
    return reply.code(503).send({
      code: 'ORG_EXECUTOR_UNCONFIGURED',
      message: 'no task executor assembled at this process',
      retryable: true,
    });
  }
  try {
    const id = (request.params as { id: string }).id;
    const body = request.body as { retry?: boolean; patch?: PendingOrgTaskPatch & RetryOrgTaskPatch } | undefined;
    const retry = body?.retry === true;
    const retryPatch = body?.patch;
    if (retryPatch !== undefined && (!retryPatch || typeof retryPatch !== 'object' || Array.isArray(retryPatch))) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'patch must be an object when retrying', retryable: false });
    }
    const current = org.getTask(id);
    if (!retry) {
      if (current.status === 'pending' && !current.archived) {
        // Pending tasks may carry operator edits and are gated by side-effect-free
        // preflight before claim: blockers return a structured 4xx and leave the
        // task pending instead of claim failing its workspace into `failed`.
        if (retryPatch !== undefined) org.updatePendingTask(id, retryPatch);
        const preflight = org.preflightTask(id);
        if (!preflight.ready) return sendPreflightBlocked(reply, preflight);
      }
    } else if (current.status === 'failed' || current.status === 'review') {
      // Retry/reject is gated by the same side-effect-free preflight before the
      // task is reopened: blockers leave failed/review state and worktree intact.
      const preflight = org.preflightRetryTask(id, retryPatch);
      if (!preflight.ready) return sendPreflightBlocked(reply, preflight);
    }
    const reopenFailed = (): void => {
      if (!retry) return;
      const currentStatus = org.getTask(id).status;
      if (currentStatus === 'failed') org.retryTask(id, retryPatch);
      else if (currentStatus === 'review') org.rejectTaskReview(id, undefined, retryPatch);
    };
    if (worker) {
      // Async: claim synchronously and persist the handoff, then execute on the
      // worker. Returns 202 with the running task; callers poll GET /tasks/:id.
      reopenFailed();
      const claimed = org.claim(id);
      if (claimed.status === 'running') worker.enqueue(id);
      return reply.code(202).send({ task: claimed });
    }
    reopenFailed();
    const res = await org.dispatch(id, executor);
    return reply.send(res);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/**
 * Owner-initiated cancellation. A cancel for a running task marks the row
 * cancelled and aborts the runner through the signal the deadline already
 * uses; the caller polls GET /tasks/:id for the terminal `cancelled` state.
 */
export async function cancelTaskRoute(
  org: OrgService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = request.body as { note?: string } | undefined;
    const task = org.cancel(id, body?.note);
    return reply.send({ task });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/**
 * Human review of an org task parked in `review` (e.g. a workspace-bound task):
 * accept merges the task worktree HEAD back into the base branch and marks it
 * `done`; a merge block returns 409 TASK_CONFLICT with `details.workspaceMerge`.
 */
export async function acceptTaskReviewRoute(
  org: OrgService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const task = org.acceptTaskReview(id);
    return reply.send({ task });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/** Reject a review: discard/release the worktree and reopen the task to `pending` (optional operator patch). */
export async function rejectTaskReviewRoute(
  org: OrgService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = request.body as { note?: string; patch?: RetryOrgTaskPatch } | undefined;
    if (body?.patch !== undefined && (!body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch))) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'patch must be an object', retryable: false });
    }
    const task = org.rejectTaskReview(id, typeof body?.note === 'string' ? body.note : undefined, body?.patch);
    return reply.send({ task });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function resumeTaskRoute(
  org: OrgService,
  executor: OrgTaskExecutor | undefined,
  request: FastifyRequest,
  reply: FastifyReply,
  worker?: TaskWorker,
): Promise<unknown> {
  if (!executor) {
    return reply.code(503).send({
      code: 'ORG_EXECUTOR_UNCONFIGURED',
      message: 'no task executor assembled at this process',
      retryable: true,
    });
  }
  try {
    const id = (request.params as { id: string }).id;
    const body = request.body as { decision?: string; approver?: string; comment?: string } | undefined;
    let approval: ApprovalRequest | undefined;
    if (body && body.decision && body.approver) {
      // C-6: validate the verdict before it reaches the decision service; an
      // unknown value must be a 400, not a pass-through that surfaces later
      // as an opaque 500.
      if (body.decision !== 'approve' && body.decision !== 'reject') {
        return reply.code(400).send({
          code: 'VALIDATION_FAILED',
          message: `decision must be "approve" or "reject", got "${body.decision}"`,
          retryable: false,
        });
      }
      approval = {
        decision: body.decision as 'approve' | 'reject',
        approver: body.approver,
        ...(body.comment !== undefined ? { comment: body.comment } : {}),
      };
    }
    if (worker) {
      // Async: approve + claim synchronously, then run on the worker.
      const { task } = await org.claimResume(id, approval);
      worker.enqueue(id);
      return reply.code(202).send({ task });
    }
    const res = await org.resume(id, executor, approval);
    return reply.send(res);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

// ── Goals (F5.1) ──────────────────────────────────────────────────────────

/** F5.3: read-only built-in template catalog for operator discovery. */
export async function listGoalTemplatesRoute(_org: OrgService, _request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  return reply.send({ templates: listGoalTemplates() });
}

export async function createGoalRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    return reply.code(201).send(org.createGoal(request.body as CreateOrgGoalInput));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function listGoalsRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const organizationId = (request.query as { organizationId?: string }).organizationId;
    return reply.send({ goals: org.listGoals(organizationId) });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function getGoalRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    return reply.send(org.getGoal((request.params as { id: string }).id));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function updateGoalRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    return reply.send(org.updateGoal(id, (request.body ?? {}) as UpdateOrgGoalInput));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function deleteGoalRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    org.deleteGoal((request.params as { id: string }).id);
    return reply.code(204).send();
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

// ── Experience candidates (F4.2) ──────────────────────────────────────────

export async function listExperienceRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const organizationId = (request.query as { organizationId?: string }).organizationId;
    return reply.send({ candidates: org.listExperience(organizationId) });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/** Human review gate: a candidate only reaches the catalog through this call. */
export async function promoteExperienceRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as { skillId?: string };
    return reply.send(org.promoteExperience(id, body.skillId));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function listSopsRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const query = request.query as { organizationId?: string; skillId?: string };
  return reply.send({ sops: org.catalogView(query.organizationId, query.skillId) });
}

// ── Threshold configuration (T-M2-04) ─────────────────────────────────────

export async function applyThresholdsRoute(org: OrgService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const body = request.body as {
      d1MaxAmount?: number;
      d2MaxAmount?: number;
      defaultGrade?: Grade;
      actor?: string;
    };
    const policy = await org.applyThresholds({
      ...(body.d1MaxAmount !== undefined ? { d1MaxAmount: body.d1MaxAmount } : {}),
      ...(body.d2MaxAmount !== undefined ? { d2MaxAmount: body.d2MaxAmount } : {}),
      ...(body.defaultGrade !== undefined ? { defaultGrade: body.defaultGrade } : {}),
      ...(body.actor !== undefined ? { actor: body.actor } : {}),
    });
    return reply.send(policy);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

// ── Roster: teams + employees (phase-2 §5) ────────────────────────────────

function requireOrgQuery(request: FastifyRequest): string {
  const organizationId = (request.query as { organizationId?: string }).organizationId?.trim();
  if (!organizationId) {
    throw new OrgServiceError('VALIDATION_FAILED', 'organizationId is required');
  }
  return organizationId;
}

export async function createTeamRoute(roster: RosterService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const created = roster.createTeam(request.body as CreateTeamInput);
    return reply.code(201).send(created);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function listTeamsRoute(roster: RosterService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    return reply.send({ teams: roster.listTeams(requireOrgQuery(request)) });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function updateTeamRoute(roster: RosterService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    return reply.send(roster.updateTeam(id, request.body as UpdateTeamInput));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function createEmployeeRoute(roster: RosterService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const created = roster.createEmployee(request.body as CreateEmployeeInput);
    return reply.code(201).send(created);
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function listEmployeesRoute(roster: RosterService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    return reply.send({ employees: roster.listEmployees(requireOrgQuery(request)) });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

export async function updateEmployeeRoute(roster: RosterService, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    return reply.send(roster.updateEmployee(id, request.body as UpdateEmployeeInput));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/**
 * Phase-3 employee skill catalog read view (design-org-model-phase3 §3): the
 * ids `employee_profiles.skills_json` accepts. The SKILL.md instructions body
 * stays server-side — the console picker only needs id / name / description /
 * version / tags / status.
 */
export async function listSkillCatalogRoute(
  catalog: { list(): SkillSourceSpec[] },
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const skills = catalog.list().map(spec => ({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    version: spec.version,
    tags: spec.tags,
    status: spec.status,
  }));
  return reply.send({ skills });
}
