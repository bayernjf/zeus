/**
 * Operator sign-in through model-hub: login redirect, callback exchange,
 * logout and `/api/auth/me`. A hub session is an alternate credential for the
 * operator routes; the browser origin used for the redirect_uri comes from the
 * request itself, never from configured state.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { randomBytes } from 'node:crypto';
import { HubAuth, HUB_SESSION_COOKIE, HUB_STATE_COOKIE, HUB_STATE_TTL_SECONDS, HubAuthError } from './hub-auth.js';
import { constantTimeEqual, readCookie } from './route-support.js';
export function createAuthRoutes(deps: HttpDeps, ctx: { hub: HubAuth }) {
  const { hub } = ctx;
  // The browser's own origin, never a configured one: the redirect_uri the
  // hub will validate is the address the person actually typed, and a
  // proxy that rewrites Host is what tells us that.
  const originOf = (request: FastifyRequest): string => {
    const first = (value: string | string[] | undefined): string | undefined => {
      const raw = Array.isArray(value) ? value[0] : value;
      return raw?.split(',')[0]?.trim() || undefined;
    };
    const proto = first(request.headers['x-forwarded-proto']) ?? request.protocol;
    const host = first(request.headers['x-forwarded-host']) ?? request.headers.host;
    return `${proto}://${host}`;
  };
  const callbackUrl = (request: FastifyRequest): string => `${originOf(request)}/auth/model-hub/callback`;
  return {
    login: async (request: FastifyRequest, reply: FastifyReply) => {
      const state = randomBytes(18).toString('base64url');
      const redirectUri = callbackUrl(request);
      const query = request.query as Record<string, unknown>;
      // Only a same-origin absolute path is a legal return target. Anything
      // else (protocol-relative "//evil", an absolute URL, a backslash
      // variant) would turn the callback into an open redirect.
      const asked = typeof query.return_to === 'string' ? query.return_to : '';
      const returnTo = asked.startsWith('/') && !asked.startsWith('//') && !asked.includes('\\') ? asked : '/board';
      reply.header(
        'set-cookie',
        `${HUB_STATE_COOKIE}=${hub.sealState(state, redirectUri, returnTo)}; Path=/auth/model-hub; HttpOnly; SameSite=Lax; Max-Age=${HUB_STATE_TTL_SECONDS}`,
      );
      return reply.redirect(hub.authorizeUrl(state, redirectUri));
    },
    callback: async (request: FastifyRequest, reply: FastifyReply) => {
      const query = request.query as Record<string, unknown>;
      const pending = hub.openState(readCookie(request, HUB_STATE_COOKIE));
      const state = typeof query.state === 'string' ? query.state : '';
      // The state check is what makes the callback belong to a login this
      // process started; without it a stranger could feed us their own code.
      if (!pending || !constantTimeEqual(state, pending.state)) {
        return reply.code(400).send({ error: 'invalid_state', detail: 'login state missing, expired or not ours' });
      }
      const code = typeof query.code === 'string' ? query.code : '';
      if (!code) {
        return reply.code(400).send({ error: 'missing_code', detail: 'the hub returned no authorization code' });
      }
      let session: ReturnType<HubAuth['newSession']>;
      try {
        session = hub.newSession(await hub.exchangeCode(code, pending.redirectUri));
      } catch (thrown) {
        const detail = thrown instanceof HubAuthError ? thrown.message : String(thrown);
        reply.log.error({ err: thrown }, 'model-hub code exchange failed');
        return reply.code(502).send({ error: 'hub_exchange_failed', detail });
      }
      reply.header('set-cookie', [
        `${HUB_SESSION_COOKIE}=${hub.seal(session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, session.exp - Math.floor(Date.now() / 1000))}`,
        // The pending login is spent either way; leaving it would let a
        // replayed callback re-exchange a code the hub has already burned.
        `${HUB_STATE_COOKIE}=; Path=/auth/model-hub; HttpOnly; SameSite=Lax; Max-Age=0`,
      ]);
      return reply.redirect(pending.returnTo);
    },
    logout: async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.header('set-cookie', `${HUB_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return reply.code(204).send();
    },
    me: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = hub.open(readCookie(request, HUB_SESSION_COOKIE));
      if (session) {
        return reply.send({
          user: { id: session.sub, email: session.email, ...(session.name ? { name: session.name } : {}) },
          csrf: session.csrf,
          expiresAt: new Date(session.exp * 1000).toISOString(),
          kind: 'session',
        });
      }
      const header = request.headers.authorization ?? '';
      const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (presented && constantTimeEqual(presented, deps.internalToken as string)) {
        return reply.send({ user: null, kind: 'operator-token' });
      }
      return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized' });
    },
  };
}
