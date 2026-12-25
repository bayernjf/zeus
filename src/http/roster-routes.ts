/**
 * Roster HTTP handlers: the public sealed roster, its root public key and
 * the internal roster (revoked rows included). The seal clock and TTLs are
 * bound once by the factory from the server clock.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { projectInternalRoster, projectPublicRoster } from '../registry/roster.js';
import { publishRootKey, sealSnapshot, type SignedRosterSnapshot } from '../registry/signing.js';
export function createRosterRoutes(deps: HttpDeps, ctx: { now: () => Date; maxAge: number; attestationTtl: number }) {
  const { now, maxAge, attestationTtl } = ctx;
  return {
    getPublicRoster: async (_request: FastifyRequest, reply: FastifyReply) => {
      const at = now();
      const all = deps.registry.listAll();
      const snapshot = projectPublicRoster(all, () => at);
      const sources = all
        .filter(entry => !entry.revoked)
        .map(entry => ({ name: entry.card.name, card: entry.card, cardUrl: entry.cardUrl }));
      const signed: SignedRosterSnapshot = await sealSnapshot(snapshot, deps.signer, {
        now: at,
        maxAgeSeconds: maxAge,
        sources,
        attestationTtlSeconds: attestationTtl,
      });
      reply.header('Cache-Control', `public, max-age=${maxAge}`);
      reply.type('application/json; charset=utf-8');
      return signed;
    },
    getRosterKeys: async (_request: FastifyRequest, reply: FastifyReply) => {
      const publicKey = deps.signer.publicKey;
      if (!publicKey) {
        // Loud, never empty: a verifier that saw `keys: []` could read "no keys to
        // pin" as "nothing to check" and carry on trusting the roster. The status
        // is a server error, not 501: this route IS implemented, the process just
        // cannot produce its key material. 501 would tell a client "this feature is
        // not supported here", leaving it unable to tell a broken deployment from a
        // version that never had the endpoint.
        await reply.code(500).type('application/json; charset=utf-8').send({
          error: 'key-material-unavailable',
          detail: 'this process signs with a backend that does not export its public half; publish the root key through the deployment record instead',
        });
        return;
      }
      let key;
      try {
        key = publishRootKey(deps.signer.keyId, publicKey);
      } catch (error) {
        // Same reasoning as the branch above: the route exists and was asked a
        // well-formed question; the server cannot answer it.
        await reply.code(500).type('application/json; charset=utf-8').send({
          error: 'key-material-unavailable',
          detail: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      reply.header('Cache-Control', `public, max-age=${maxAge}`);
      reply.type('application/json; charset=utf-8');
      return {
        issuer: 'zeus',
        keys: [key],
        // A dev process falls back to a fresh in-memory key each boot and warns once
        // on stderr; without this field a caller cannot tell that key from a custody
        // one, and a pin made from it is void the next restart.
        ...(deps.rosterKey ? { keySource: deps.rosterKey.source, survivesRestart: deps.rosterKey.source === 'configured' } : {}),
        trust: 'Served by the same process that produced the seals: this tells a verifier which keyId signed a roster, it does not establish that the key belongs to Zeus. Pin jwkThumbprint out of band (TOFU). A seal.keyId absent from keys[] must be rejected; a keyId present with a different thumbprint is either a rotation or an attack - check which before proceeding.',
      };
    },
    getInternalRoster: async (_request: FastifyRequest, reply: FastifyReply) => {
      const at = now();
      const all = deps.registry.listAll();
      const snapshot = projectInternalRoster(all, () => at);
      const sources = all.map(entry => ({
        name: entry.card.name,
        card: entry.card,
        cardUrl: entry.cardUrl,
        ...(entry.revoked ? { status: 'revoked' as const } : {}),
      }));
      const signed: SignedRosterSnapshot = await sealSnapshot(snapshot, deps.signer, {
        now: at,
        maxAgeSeconds: maxAge,
        sources,
        attestationTtlSeconds: attestationTtl,
      });
      reply.header('Cache-Control', 'no-store');
      reply.type('application/json; charset=utf-8');
      return signed;
    },
  };
}
