/**
 * Delegation contract HTTP handlers (self-host loop step 5): issue a bounded,
 * signed contract that a watch derives one-time execute tickets from, list
 * contracts, read one, and revoke it.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 third slice).
 * Route registrations and preHandler auth stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { DelegationContractError, issueDelegationContract } from '../delegation/delegation-contract.js';
import { error, isNonEmptyString } from './route-support.js';
export async function createDelegationContract(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
  if (!isNonEmptyString(body.skill)) return error(reply, 400, 'invalid_request', 'body.skill is required');
  if (!Array.isArray(body.capabilities) || body.capabilities.length === 0 || body.capabilities.some(c => !isNonEmptyString(c))) {
    return error(reply, 400, 'invalid_request', 'body.capabilities must be a non-empty array of strings');
  }
  if (body.executor !== undefined && !isNonEmptyString(body.executor)) {
    return error(reply, 400, 'invalid_request', 'body.executor must be a non-empty string');
  }
  if (body.reason !== undefined && !isNonEmptyString(body.reason)) {
    return error(reply, 400, 'invalid_request', 'body.reason must be a string');
  }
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
  try {
    const contract = await issueDelegationContract(
      {
        grantedBy: body.grantedBy,
        skill: body.skill,
        capabilities: body.capabilities as string[],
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
      ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
    });
    reply.code(201);
    return { contract };
  } catch (thrown) {
    if (thrown instanceof DelegationContractError) return error(reply, 400, 'invalid_request', thrown.message);
    throw thrown;
  }
}

export async function listDelegationContracts(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
  return { contracts: deps.delegationContracts!.list() };
}

export async function getDelegationContract(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const contract = deps.delegationContracts!.get(id);
  if (!contract) return error(reply, 404, 'not_found', `unknown delegation contract: ${id}`);
  return { contract };
}

export async function revokeDelegationContract(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const existing = deps.delegationContracts!.get(id);
  if (!existing) return error(reply, 404, 'not_found', `unknown delegation contract: ${id}`);
  const at = (deps.now ?? (() => new Date()))();
  if (!deps.delegationContracts!.revoke(id, at)) {
    return error(reply, 409, 'conflict', `delegation contract already revoked: ${id}`);
  }
  deps.delegationContractAudit?.({
    at: at.toISOString(),
    decision: 'delegation-contract-revoked',
    contractId: existing.id,
    grantedBy: existing.grantedBy,
    skill: existing.skill,
    ...(existing.executor ? { executor: existing.executor } : {}),
    capabilities: existing.capabilities,
    keyId: existing.keyId,
    windowEndsAt: existing.limits.windowEndsAt,
    maxChildTickets: existing.limits.maxChildTickets,
    maxConcurrent: existing.limits.maxConcurrent,
  });
  return { contract: deps.delegationContracts!.get(id) };
}
