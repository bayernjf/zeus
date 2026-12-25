/**
 * Executor onboarding HTTP handlers: register (fetch and validate the agent
 * card), revoke and reinstate. The registry is the single source of truth.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { CardFetchError, ExecutorConflictError, ExecutorRevokedError } from '../registry/registry.js';
import { error } from './route-support.js';
export function createExecutorRoutes(deps: HttpDeps) {
  return {
    registerExecutor: async (request: FastifyRequest, reply: FastifyReply) => {
      const body = (request.body ?? {}) as { cardUrl?: unknown; taskUrl?: unknown; token?: unknown };
      // A-03: replacing an already-active same-name executor re-points dispatch
      // and swaps its bearer; that overwrite must be asked for explicitly.
      const force = (request.query as { force?: unknown } | undefined)?.force === 'true';
      if (typeof body.cardUrl !== 'string' || body.cardUrl.trim() === '') {
        return error(reply, 400, 'invalid_request', 'body.cardUrl is required');
      }
      if (body.taskUrl !== undefined && typeof body.taskUrl !== 'string') {
        return error(reply, 400, 'invalid_request', 'body.taskUrl must be a string');
      }
      // A credentialed agent onboards over this route too, not only through
      // ZEUS_EXECUTOR_SEEDS: without a token here the dispatcher would call the
      // peer with no Authorization at all and the branch would fail in a way
      // that reads like the peer's fault. An empty string is refused rather
      // than silently meaning "no credential".
      if (body.token !== undefined && (typeof body.token !== 'string' || body.token.trim() === '')) {
        return error(reply, 400, 'invalid_request', 'body.token must be a non-empty string');
      }
      try {
        const entry = await deps.registry.register(body.cardUrl, {
          ...(typeof body.taskUrl === 'string' ? { taskUrl: body.taskUrl } : {}),
          ...(body.token !== undefined ? { token: body.token } : {}),
          ...(force ? { force: true } : {}),
        });
        // The registry already hands back an entry without the stored credential,
        // so this route (and every other) echoes a token-free view by construction.
        return reply.code(201).send(entry);
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        // Classified by error identity, not by message shape: a transport failure
        // is the peer's fault (502) — including a 200 whose body is not JSON,
        // which is the peer failing to serve a card — while a card that was
        // fetched and parsed but refused on content (bad handshake, unsupported
        // version, a body that is not a card) is something the caller or the
        // executor can actually fix (400).
        if (e instanceof CardFetchError) return error(reply, 502, 'bad_gateway', detail);
        // A-02: a revoked name cannot be brought back by re-registering, so this
        // is a state conflict (409), not a malformed request (400). A-03: an
        // active duplicate is refused the same way until `?force=true` asks
        // for the replacement.
        if (e instanceof ExecutorRevokedError || e instanceof ExecutorConflictError) return error(reply, 409, 'conflict', detail);
        return error(reply, 400, 'invalid_request', detail);
      }
    },
    revokeExecutor: async (request: FastifyRequest, reply: FastifyReply) => {
      const { name } = request.params as { name: string };
      if (!deps.registry.revoke(name)) return error(reply, 404, 'not_found', `unknown executor: ${name}`);
      return { name, revoked: true };
    },
    reinstateExecutor: async (request: FastifyRequest, reply: FastifyReply) => {
      const { name } = request.params as { name: string };
      if (!deps.registry.reinstate(name)) {
        return error(reply, 404, 'not_found', `no revoked executor named '${name}'`);
      }
      return { name, revoked: false };
    },
  };
}
