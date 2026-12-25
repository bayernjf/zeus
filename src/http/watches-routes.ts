/**
 * Watch trigger HTTP handlers (self-host loop): register/list/read/revoke a
 * watch and run one operator-driven tick. The runtime holds no timers; the
 * cadence stays with the operator's scheduler (design-self-host-loop §3.2).
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 third slice).
 * Route registrations and preHandler auth stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { WatchError } from '../watch/watch.js';
import { error, isNonEmptyString } from './route-support.js';
export async function registerWatch(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const predicate = body.predicate as Record<string, unknown> | undefined;
  const intent = body.intent as Record<string, unknown> | undefined;
  const budget = body.budget as Record<string, unknown> | undefined;
  if (!predicate || typeof predicate !== 'object') {
    return error(reply, 400, 'invalid_request', 'body.predicate { source, op, field, value? } is required');
  }
  if (!intent || typeof intent !== 'object') {
    return error(reply, 400, 'invalid_request', 'body.intent { skill, subject, mode, maxFanOut } is required');
  }
  if (!budget || typeof budget !== 'object') {
    return error(reply, 400, 'invalid_request', 'body.budget { fires, executes } is required');
  }
  const dataDomain = body.dataDomain;
  if (dataDomain !== 'personal' && dataDomain !== 'enterprise') {
    return error(reply, 400, 'invalid_request', "body.dataDomain must be 'personal' or 'enterprise'");
  }
  const mode = intent.mode;
  if (mode !== 'plan' && mode !== 'execute') {
    return error(reply, 400, 'invalid_request', "body.intent.mode must be 'plan' or 'execute'");
  }
  if (!isNonEmptyString(intent.skill)) {
    return error(reply, 400, 'invalid_request', 'body.intent.skill is required');
  }
  if (!isNonEmptyString(intent.subject)) {
    return error(reply, 400, 'invalid_request', 'body.intent.subject is required');
  }
  const maxFanOut = intent.maxFanOut;
  if (!Number.isInteger(maxFanOut) || (maxFanOut as number) < 1) {
    return error(reply, 400, 'invalid_request', 'body.intent.maxFanOut must be a positive integer');
  }
  if (!Number.isInteger(body.intervalSeconds) || (body.intervalSeconds as number) <= 0) {
    return error(reply, 400, 'invalid_request', 'body.intervalSeconds must be a positive integer');
  }
  if (!Number.isInteger(budget.fires) || (budget.fires as number) <= 0) {
    return error(reply, 400, 'invalid_request', 'body.budget.fires must be a positive integer');
  }
  if (!Number.isInteger(budget.executes) || (budget.executes as number) < 0) {
    return error(reply, 400, 'invalid_request', 'body.budget.executes must be a non-negative integer');
  }
  const p = predicate;
  const i = intent;
  try {
    const watch = deps.watches!.register({
      owner: isNonEmptyString(body.owner) ? (body.owner) : 'operator',
      dataDomain,
      ...(isNonEmptyString(body.dataDomainId) ? { dataDomainId: body.dataDomainId } : {}),
      ...(body.connector !== undefined ? { connector: body.connector as { id: string; tool: string; args?: Record<string, unknown> } } : {}),
      predicate: {
        source: p.source as never,
        op: p.op as never,
        field: typeof p.field === 'string' ? p.field : '',
        ...(p.value !== undefined ? { value: p.value as string | number } : {}),
      },
      intent: {
        skill: i.skill as string,
        subject: i.subject as string,
        mode,
        maxFanOut: maxFanOut as number,
      },
      intervalSeconds: body.intervalSeconds as number,
      startsAt: isNonEmptyString(body.startsAt) ? (body.startsAt) : (deps.now ?? (() => new Date()))().toISOString(),
      expiresAt: isNonEmptyString(body.expiresAt)
        ? (body.expiresAt)
        : new Date((deps.now ?? (() => new Date()))().getTime() + 7 * 24 * 3600_000).toISOString(),
      budget: {
        fires: budget.fires as number,
        executes: budget.executes as number,
      },
      ...(isNonEmptyString(body.delegationId) ? { delegationId: body.delegationId } : {}),
    });
    reply.code(201);
    return { watch };
  } catch (thrown) {
    if (thrown instanceof WatchError) return error(reply, 400, 'invalid_request', thrown.message);
    throw thrown;
  }
}

export async function listWatches(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
  return { watches: deps.watches!.list() };
}

export async function getWatch(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const watch = deps.watches!.get(id);
  if (!watch) return error(reply, 404, 'not_found', `unknown watch: ${id}`);
  return { watch };
}

export async function revokeWatch(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const existing = deps.watches!.get(id);
  if (!existing) return error(reply, 404, 'not_found', `unknown watch: ${id}`);
  // disable() and revoke() both settle enabled=false; a second revoke on a
  // settled row is a conflict, not a fresh lifecycle act.
  if (!existing.enabled) {
    return error(reply, 409, 'conflict', `watch already settled: ${id}`);
  }
  return { watch: deps.watches!.revoke(id) };
}

export async function runWatchTick(
  deps: HttpDeps,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  if (!deps.runWatchTick) {
    return error(reply, 503, 'not_assembled', 'watch tick is not assembled in this process');
  }
  return { report: await deps.runWatchTick() };
}
