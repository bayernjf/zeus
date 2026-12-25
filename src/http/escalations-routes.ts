/**
 * Escalation queue HTTP handlers (H2, E6.1–E6.3): list/read the oversight
 * queue, approve or reject a task-input escalation, approve-and-resume with
 * parameters, approve a bounded delegation contract for a delegation-limit
 * escalation, and resolve an intent conflict.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 third slice).
 * Route registrations and preHandler auth stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import type { FanOutRequest } from '../core/orchestrator/types.js';
import { DelegationContractError, issueDelegationContract } from '../delegation/delegation-contract.js';
import type { EscalationKind, EscalationStatus } from '../oversight/types.js';
import { error, isNonEmptyString, mapRuntimeError, optionalNote } from './route-support.js';

const ESCALATION_STATUSES: EscalationStatus[] = ['pending', 'approved', 'rejected'];
const ESCALATION_KINDS: EscalationKind[] = ['task-input', 'intent-conflict', 'memory-dispute', 'delegation-limit'];

export async function listEscalations(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { status, kind } = request.query as { status?: string; kind?: string };
  if (status !== undefined && !ESCALATION_STATUSES.includes(status as EscalationStatus)) {
    return error(reply, 400, 'invalid_request', `status must be one of ${ESCALATION_STATUSES.join(', ')}`);
  }
  if (kind !== undefined && !ESCALATION_KINDS.includes(kind as EscalationKind)) {
    return error(reply, 400, 'invalid_request', `kind must be one of ${ESCALATION_KINDS.join(', ')}`);
  }
  return {
    escalations: deps.oversight!.list(
      status as EscalationStatus | undefined,
      kind as EscalationKind | undefined,
    ),
  };
}

export async function getEscalation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const escalation = deps.oversight!.get(id);
  if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
  return escalation;
}

export async function approveEscalation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const note = optionalNote(request.body);
  try {
    return deps.oversight!.approve(id, note);
  } catch (e) {
    return mapRuntimeError(reply, e);
  }
}

export async function rejectEscalation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const note = optionalNote(request.body);
  try {
    return await deps.oversight!.reject(id, note);
  } catch (e) {
    return mapRuntimeError(reply, e);
  }
}

export async function approveResumeEscalation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as { params?: unknown; note?: unknown; executionDelegation?: unknown };
  if (!body.params || typeof body.params !== 'object' || Array.isArray(body.params)) {
    return error(reply, 400, 'invalid_request', 'body.params object is required');
  }
  if (body.executionDelegation !== undefined && (typeof body.executionDelegation !== 'object' || body.executionDelegation === null || Array.isArray(body.executionDelegation))) {
    return error(reply, 400, 'invalid_request', 'body.executionDelegation must be an execution delegation object');
  }
  const escalation = deps.oversight!.get(id);
  if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
  if (escalation.kind !== 'task-input') {
    return error(reply, 400, 'invalid_request', `escalation ${id} is ${escalation.kind}; only task-input can resume`);
  }
  const intentId = await deps.orchestrator!.findIntentForBranchRun(escalation.runId, escalation.executor);
  if (!intentId) return error(reply, 409, 'conflict', `no stored intent branch matches escalation ${id}`);
  const note = typeof body.note === 'string' ? body.note : undefined;
  try {
    const intent = await deps.orchestrator!.resumeBranch(
      intentId,
      escalation.executor,
      body.params as Record<string, unknown>,
      body.executionDelegation as FanOutRequest['executionDelegation'],
    );
    const approved = deps.oversight!.approve(id, note);
    return { escalation: approved, intent };
  } catch (e) {
    return mapRuntimeError(reply, e);
  }
}

export async function approveContractEscalation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { grantedBy?: unknown; limits?: unknown; reason?: unknown; executor?: unknown };
    const escalation = deps.oversight!.get(id);
    if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
    if (escalation.kind !== 'delegation-limit') {
      return error(reply, 400, 'invalid_request', `escalation ${id} is ${escalation.kind}; only delegation-limit can approve a contract`);
    }
    if (!escalation.watchId) {
      return error(reply, 409, 'conflict', `escalation ${id} names no watch to rebind`);
    }
    const watch = deps.watches!.get(escalation.watchId);
    if (!watch) return error(reply, 409, 'conflict', `watch no longer registered: ${escalation.watchId}`);
    if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
    const limits = body.limits as Record<string, unknown> | undefined;
    if (!limits || typeof limits !== 'object') {
      return error(reply, 400, 'invalid_request', 'body.limits { maxChildTickets, maxConcurrent, windowEndsAt } is required');
    }
    if (!Number.isInteger(limits.maxChildTickets) || (limits.maxChildTickets as number) <= 0) {
      return error(reply, 400, 'invalid_request', 'body.limits.maxChildTickets must be a positive integer');
    }
    if (!Number.isInteger(limits.maxConcurrent) || (limits.maxConcurrent as number) <= 0) {
      return error(reply, 400, 'invalid_request', 'body.limits.maxConcurrent must be a positive integer');
    }
    if ((limits.maxConcurrent as number) > (limits.maxChildTickets as number)) {
      return error(reply, 400, 'invalid_request', 'body.limits.maxConcurrent cannot exceed maxChildTickets');
    }
    if (!isNonEmptyString(limits.windowEndsAt) || Number.isNaN(Date.parse(limits.windowEndsAt))) {
      return error(reply, 400, 'invalid_request', 'body.limits.windowEndsAt must be a parseable future date');
    }
    if (body.executor !== undefined && !isNonEmptyString(body.executor)) {
      return error(reply, 400, 'invalid_request', 'body.executor must be a non-empty string');
    }
    try {
      const contract = await issueDelegationContract(
        {
          grantedBy: body.grantedBy,
          skill: escalation.skill,
          // An execute contract must cover the execute gate's capability;
          // the caller cannot widen past what this escalation needs.
          capabilities: ['execute'],
          ...(isNonEmptyString(body.executor) ? { executor: body.executor } : {}),
          limits: {
            maxChildTickets: limits.maxChildTickets as number,
            maxConcurrent: limits.maxConcurrent as number,
            windowEndsAt: limits.windowEndsAt,
          },
        },
        { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
      );
      deps.delegationContracts!.add(contract);
      deps.watches!.bindDelegation(watch.id, contract.id);
      deps.delegationContractAudit?.({
        at: contract.issuedAt,
        decision: 'delegation-contract-issued',
        contractId: contract.id,
        grantedBy: contract.grantedBy,
        skill: contract.skill,
        ...(contract.executor ? { executor: contract.executor } : {}),
        capabilities: contract.capabilities,
        keyId: contract.keyId,
        windowEndsAt: contract.limits.windowEndsAt,
        maxChildTickets: contract.limits.maxChildTickets,
        maxConcurrent: contract.limits.maxConcurrent,
        reason: `approved from escalation ${id} (watch ${watch.id}${escalation.limitReason ? `, was ${escalation.limitReason}` : ''})`,
      });
      const approved = deps.oversight!.approve(
        id,
        isNonEmptyString(body.reason)
          ? (body.reason)
          : `new contract ${contract.id} bound to watch ${watch.id}`,
      );
      reply.code(201);
      return { escalation: approved, contract, watch: deps.watches!.get(watch.id) };
    } catch (thrown) {
      if (thrown instanceof DelegationContractError) return error(reply, 400, 'invalid_request', thrown.message);
      return mapRuntimeError(reply, thrown);
    }
}

export async function resolveEscalation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { stance?: unknown; note?: unknown };
    if (typeof body.stance !== 'string' || body.stance.trim() === '') {
      return error(reply, 400, 'invalid_request', 'body.stance is required');
    }
    const escalation = deps.oversight!.get(id);
    if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
    if (escalation.kind !== 'intent-conflict') {
      return error(reply, 400, 'invalid_request', `escalation ${id} is ${escalation.kind}; use approve/reject`);
    }
    if (!escalation.intentId) return error(reply, 409, 'conflict', `escalation ${id} is not linked to an intent`);
    const note = typeof body.note === 'string' ? body.note : undefined;
    try {
      const decided = deps.oversight!.decideConflict(id, body.stance, note);
      const intent = deps.orchestrator!.resolveIntent(escalation.intentId, {
        escalationId: id,
        stance: body.stance,
        ...(note ? { note } : {}),
      });
      return { escalation: decided, intent };
    } catch (e) {
      return mapRuntimeError(reply, e);
    }
}
