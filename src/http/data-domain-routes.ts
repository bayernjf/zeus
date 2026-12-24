/**
 * Data domain governance HTTP handlers (E6.4, E3.5, deferred #14/#17/#33):
 * mounted-domain view, access dry-run, cross-domain grants, dataDomain
 * disconnect / tenant retarget, single-use operator write grants and
 * one-time execution delegations. No dataDomain content routes live here.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 third slice).
 * Route registrations and preHandler auth stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { decideDataDomainAccess } from '../dataDomain/authorization.js';
import { OperatorGrantError, issueOperatorWriteGrant } from '../dataDomain/grant.js';
import { formatTenant } from '../dataDomain/tenant.js';
import { DataDomainError } from '../dataDomain/types.js';
import type { DataDomainActor } from '../dataDomain/types.js';
import { ExecutionDelegationError, issueExecutionDelegation } from '../delegation/execution-delegation.js';
import { buildActor, error, isNonEmptyString, mapGrantError } from './route-support.js';
/** Connection lookup shared by the domain views and mutations below. */
function dataDomainScopeOf(deps: HttpDeps, dataDomainId: string) {
  return deps.dataDomainStore!.connections().find(entry => entry.dataDomainId === dataDomainId);
}

export async function listDomains(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
  const dataDomains = [];
  for (const connection of deps.dataDomainStore!.connections()) {
    const manifest = await deps.dataDomainStore!.manifest(connection.dataDomainId);
    dataDomains.push({
      dataDomainId: connection.dataDomainId,
      type: connection.type,
      ...(connection.tenant ? { tenant: connection.tenant } : {}),
      readOnly: connection.readOnly,
      itemCount: manifest.itemCount,
      contentDigest: manifest.contentDigest,
    });
  }
  return { dataDomains, grants: deps.domainGrants!.list() };
}

export async function probeDomainAccess(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { dataDomainId?: unknown; subject?: unknown; kind?: unknown; tenant?: unknown; access?: unknown };
  if (!isNonEmptyString(query.dataDomainId)) return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
  if (!isNonEmptyString(query.subject)) return error(reply, 400, 'invalid_request', 'query.subject is required');
  if (query.kind !== 'executor' && query.kind !== 'agent' && query.kind !== 'operator') {
    return error(reply, 400, 'invalid_request', 'query.kind must be operator | executor | agent');
  }
  if (query.access !== undefined && query.access !== 'read' && query.access !== 'write') {
    return error(reply, 400, 'invalid_request', 'query.access must be read | write');
  }
  const dataDomain = dataDomainScopeOf(deps, query.dataDomainId);
  if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${query.dataDomainId}`);
  let actor: DataDomainActor;
  try {
    actor = buildActor(query.kind, query.subject, query.tenant);
  } catch (e) {
    return error(reply, 400, 'invalid_request', (e as Error).message);
  }
  return decideDataDomainAccess({
    actor,
    dataDomain,
    access: (query.access ?? 'read'),
    grants: deps.domainGrants!.list(),
  });
}

export async function issueDomainGrant(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  for (const field of ['subject', 'dataDomainId', 'grantedBy'] as const) {
    if (!isNonEmptyString(body[field])) {
      return error(reply, 400, 'invalid_request', `body.${field} is required`);
    }
  }
  if (body.access !== 'read' && body.access !== 'write') {
    return error(reply, 400, 'invalid_request', 'body.access must be "read" or "write"');
  }
  if (body.expiresAt !== undefined && (typeof body.expiresAt !== 'string' || Number.isNaN(Date.parse(body.expiresAt)))) {
    return error(reply, 400, 'invalid_request', 'body.expiresAt must be an ISO date string');
  }
  const dataDomain = dataDomainScopeOf(deps, body.dataDomainId as string);
  if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${String(body.dataDomainId)}`);
  // A grant only ever opens personal -> enterprise. Asking for one against
  // a personal dataDomain has no meaning: the other direction is never grantable.
  if (dataDomain.type !== 'enterprise') {
    return error(reply, 400, 'invalid_request', `grants authorize enterprise dataDomains, not '${dataDomain.type}' dataDomains`);
  }
  try {
    const grant = deps.domainGrants!.issue({
      subject: body.subject as string,
      dataDomainId: body.dataDomainId as string,
      access: body.access,
      grantedBy: body.grantedBy as string,
      ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
      ...(typeof body.expiresAt === 'string' ? { expiresAt: body.expiresAt } : {}),
      ...(isNonEmptyString(body.grantId) ? { grantId: body.grantId } : {}),
      ...(isNonEmptyString(body.nonce) ? { nonce: body.nonce } : {}),
    });
    reply.code(201);
    return grant;
  } catch (thrown) {
    return mapGrantError(reply, thrown);
  }
}

export async function revokeDomainGrant(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  try {
    return deps.domainGrants!.revoke(id);
  } catch (thrown) {
    return mapGrantError(reply, thrown);
  }
}

export async function disconnectDataDomain(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const dataDomain = dataDomainScopeOf(deps, id);
  if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${id}`);
  await deps.dataDomainStore!.disconnect(id);
  deps.dataDomainAudit?.({
    ts: new Date().toISOString(),
    executor: 'operator',
    decision: 'dataDomain-disconnected',
    dataDomain: dataDomain.type,
    detail: `disconnected dataDomain ${id} (${dataDomain.type}${dataDomain.tenant ? ` tenant=${formatTenant(dataDomain.tenant)}` : ''})`,
  });
  return { dataDomainId: id, disconnected: true };
}

export async function retargetDataDomainTenant(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!isNonEmptyString(body.from)) return error(reply, 400, 'invalid_request', 'body.from is required');
  if (!isNonEmptyString(body.to)) return error(reply, 400, 'invalid_request', 'body.to is required');
  const dataDomain = dataDomainScopeOf(deps, id);
  if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${id}`);
  if (dataDomain.type !== 'enterprise') {
    return error(reply, 400, 'invalid_request', `only enterprise dataDomains carry a tenant scope, not '${dataDomain.type}'`);
  }
  try {
    await deps.dataDomainStore!.retargetTenant(id, body.from, body.to);
  } catch (thrown) {
    if (thrown instanceof DataDomainError) return error(reply, 409, 'conflict', thrown.message);
    throw thrown;
  }
  const updated = dataDomainScopeOf(deps, id);
  deps.dataDomainAudit?.({
    ts: new Date().toISOString(),
    executor: 'operator',
    decision: 'dataDomain-tenant-retargeted',
    dataDomain: dataDomain.type,
    detail: `retargeted ${id} tenant ${body.from} -> ${body.to}`,
  });
  return { dataDomainId: id, ...(updated?.tenant ? { tenant: updated.tenant } : {}) };
}

export async function issueWriteGrant(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!isNonEmptyString(body.dataDomainId)) return error(reply, 400, 'invalid_request', 'body.dataDomainId is required');
  if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
  if (body.reason !== undefined && !isNonEmptyString(body.reason)) {
    return error(reply, 400, 'invalid_request', 'body.reason must be a string');
  }
  if (body.ttlSeconds !== undefined && (typeof body.ttlSeconds !== 'number' || !Number.isFinite(body.ttlSeconds) || body.ttlSeconds <= 0)) {
    return error(reply, 400, 'invalid_request', 'body.ttlSeconds must be a positive number of seconds');
  }
  const dataDomain = deps.dataDomainStore!.connections().find(entry => entry.dataDomainId === body.dataDomainId);
  if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${String(body.dataDomainId)}`);
  // Personal dataDomains are writable by their owner without a credential; asking
  // for one means the caller pointed at the wrong dataDomain.
  if (dataDomain.type !== 'enterprise') {
    return error(reply, 400, 'invalid_request', `write grants authorize enterprise dataDomains, not '${dataDomain.type}' dataDomains`);
  }
  if (dataDomain.readOnly) {
    return error(reply, 409, 'conflict', `dataDomain is connected read-only; no grant can authorize a write into it: ${dataDomain.dataDomainId}`);
  }
  try {
    const grant = await issueOperatorWriteGrant(
      {
        dataDomainId: dataDomain.dataDomainId,
        grantedBy: body.grantedBy,
        ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
        ...(typeof body.ttlSeconds === 'number' ? { ttlMs: body.ttlSeconds * 1000 } : {}),
      },
      { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
    );
    deps.operatorGrantAudit?.({
      at: grant.grantedAt,
      decision: 'operator-grant-issued',
      dataDomainId: grant.dataDomainId,
      grantedBy: grant.grantedBy,
      keyId: grant.keyId,
      expiresAt: grant.expiresAt,
      ...(grant.reason ? { reason: grant.reason } : {}),
    });
    reply.code(201);
    return { grant, authority: deps.operatorGrantAuthority ?? 'signed', spentNonces: deps.operatorGrantLedger!.size };
  } catch (thrown) {
    if (thrown instanceof OperatorGrantError) return error(reply, 400, 'invalid_request', thrown.message);
    throw thrown;
  }
}

export async function createExecutionDelegation(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
const body = (request.body ?? {}) as Record<string, unknown>;
if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
if (!isNonEmptyString(body.skill)) return error(reply, 400, 'invalid_request', 'body.skill is required');
if (!Array.isArray(body.capabilities) || body.capabilities.some(c => !isNonEmptyString(c))) {
  return error(reply, 400, 'invalid_request', 'body.capabilities must be a non-empty array of strings');
}
if (body.executor !== undefined && !isNonEmptyString(body.executor)) {
  return error(reply, 400, 'invalid_request', 'body.executor must be a non-empty string');
}
if (body.reason !== undefined && !isNonEmptyString(body.reason)) {
  return error(reply, 400, 'invalid_request', 'body.reason must be a string');
}
if (body.ttlSeconds !== undefined && (typeof body.ttlSeconds !== 'number' || !Number.isFinite(body.ttlSeconds) || body.ttlSeconds <= 0)) {
  return error(reply, 400, 'invalid_request', 'body.ttlSeconds must be a positive number of seconds');
}
try {
  const delegation = await issueExecutionDelegation(
    {
      grantedBy: body.grantedBy,
      skill: body.skill,
      capabilities: body.capabilities as string[],
      ...(isNonEmptyString(body.executor) ? { executor: body.executor } : {}),
      ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
      ...(typeof body.ttlSeconds === 'number' ? { ttlMs: body.ttlSeconds * 1000 } : {}),
    },
    { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
  );
  deps.executionDelegationAudit?.({
    at: delegation.issuedAt,
    decision: 'execution-delegation-issued',
    grantedBy: delegation.grantedBy,
    skill: delegation.skill,
    ...(delegation.executor ? { executor: delegation.executor } : {}),
    capabilities: delegation.capabilities,
    keyId: delegation.keyId,
    nonce: delegation.nonce,
    expiresAt: delegation.expiresAt,
    ...(delegation.reason ? { reason: delegation.reason } : {}),
  });
  reply.code(201);
  return { delegation };
} catch (thrown) {
  if (thrown instanceof ExecutionDelegationError) return error(reply, 400, 'invalid_request', thrown.message);
  throw thrown;
}
}
