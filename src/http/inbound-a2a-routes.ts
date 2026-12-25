/**
 * Inbound A2A face (design-inbound-a2a v0.1, deferred #19): the published agent
 * card and the JSON-RPC `tasks/send` landing that maps a caller task onto the H2
 * intent surface. Caller identity is the optional `x-zeus-caller-card` header.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import type { FanOutRequest } from '../core/orchestrator/types.js';
import { SUPPORTED_HANDSHAKE_VERSIONS, type AgentCard } from '../a2a/types.js';
import { handshakeOathProblem } from '../registry/registry.js';
import { isReadOnlyTagged, trustTierOf } from '../trust/tier.js';
import { buildRosterAnchor } from '../trust/rosterAnchor.js';
import { DomainError } from '../util/domain-error.js';
import { error, mapInboundFanOutState, mapRuntimeError } from './route-support.js';
/** P3-1: an inbound caller's own name is untrusted unless the registry (or the
 *  signed roster) anchors it. For shape-trust (tier-1) callers the name is
 *  recorded with this prefix so a spoofed identity can never be mistaken for
 *  an account in the audit chain or in the fan-out params (memory). The peer
 *  controls both the content and the length, so it is flattened and bounded
 *  before it lands in an audit row. */
function untrustedCallerName(raw: unknown, limit = 64): string {
  const text = typeof raw === 'string' ? raw : '';
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const bounded = flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
  return `unverified:${bounded === '' ? 'unknown' : bounded}`;
}

export function createInboundA2aRoutes(deps: HttpDeps, ctx: { now: () => Date; maxAge: number; attestationTtl: number }) {
  const { now, maxAge, attestationTtl } = ctx;
  return {
    getAgentCard: async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'public, max-age=300');
      reply.type('application/json; charset=utf-8');
      return deps.agentCard;
    },
    postAgentCard: async (request: FastifyRequest, reply: FastifyReply) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const audit = deps.inboundAudit;
      const at = now().toISOString();
      if (body.jsonrpc !== '2.0' || body.method !== 'tasks/send') {
        return error(reply, 400, 'invalid_request', 'expected JSON-RPC 2.0 method tasks/send');
      }
      const params = (body.params ?? {}) as Record<string, unknown>;

      // Caller identity gate: a declared caller card must carry a handshake oath
      // that would survive the registration gate; anything else is refused
      // (fail-closed) and audited on both faces — the task face (inbound-task-*)
      // and the trust face (external-agent-*, PRD E9.4). No card header =
      // bearer-authenticated operator calling itself, which the token already
      // stands for.
      let callerName = 'operator';
      let callerTier: 'tier-1' | 'tier-2' | 'tier-3' | undefined;
      const callerCard = request.headers['x-zeus-caller-card'];
      if (typeof callerCard === 'string' && callerCard.trim() !== '') {
        let card: AgentCard;
        try {
          card = JSON.parse(callerCard) as AgentCard;
        } catch {
          return error(reply, 400, 'invalid_request', 'x-zeus-caller-card must be valid JSON');
        }
        const handshake = card['x-zeus-handshake'];
        if (!handshake || handshake.swornTo !== 'zeus' || !(SUPPORTED_HANDSHAKE_VERSIONS as readonly string[]).includes(handshake.version)) {
          audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'external-agent-refused', tier: 'tier-0', detail: 'caller card carries no valid zeus handshake' });
          audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'inbound-task-refused', detail: 'caller card carries no valid zeus handshake' });
          return error(reply, 403, 'caller_refused', 'caller card has no valid zeus handshake');
        }
        const oathProblem = handshakeOathProblem(handshake);
        if (oathProblem) {
          audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'external-agent-refused', tier: 'tier-0', detail: `caller handshake shape: ${oathProblem}` });
          audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'inbound-task-refused', detail: `caller handshake shape: ${oathProblem}` });
          return error(reply, 403, 'caller_refused', `invalid caller handshake: ${oathProblem}`);
        }
        // design-external-trust (PRD E9.4): the shape survived, so the caller
        // is admitted on a tier — tier-3 when the signed roster anchors the
        // exact card it presents (V3), tier-2 when it merely names a
        // registered active agent, tier-1 (shape-trust) otherwise. The anchor
        // is re-sealed and re-verified per request (§4: no session caching);
        // a signer without exportable key material fails closed to tier-2.
        callerName = card.name;
        const rosterAnchor = await buildRosterAnchor({
          registry: deps.registry,
          signer: deps.signer,
          now,
          maxAgeSeconds: maxAge,
          attestationTtlSeconds: attestationTtl,
        });
        callerTier = trustTierOf(card, name =>
          deps.registry?.listAll().some(entry => entry.card.name === name && entry.status === 'active') ?? false,
          rosterAnchor,
        ).tier;
        // P3-1: only a roster-anchored tier (tier-2 names a registered active
        // agent, tier-3 content-matches the signed attestation) lets the
        // reported name stand as an identity. Shape-trust (tier-1) callers
        // keep dispatch, but their name is marked untrusted everywhere it is
        // recorded — the audit chain below and the fan-out params (memory).
        if (callerTier === 'tier-1') {
          callerName = untrustedCallerName(card.name);
        }
        audit?.({
          ts: at,
          executor: callerName,
          decision: 'external-agent-admitted',
          tier: callerTier,
          detail: callerTier === 'tier-1'
            ? 'caller card admitted on shape trust; name not roster-anchored (recorded as untrusted)'
            : 'caller card admitted on trust tier',
        });
      }

      // Task mapping: skills[0] selects the runtime skill; message and the
      // caller's taskId ride along in params so the H2 intent carries the
      // caller's own correlation id; dataDomain defaults to personal (§2.3).
      const skills = params.skills;
      if (!Array.isArray(skills) || skills.length === 0 || typeof skills[0] !== 'string') {
        audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', detail: 'params.skills must be a non-empty array of skill ids' });
        return error(reply, 400, 'invalid_request', 'params.skills must be a non-empty array of skill ids');
      }
      const skill = skills[0];
      // design-external-trust V2 (PRD E9.4, capability face): tier-1
      // (shape-trust) callers may only dispatch skills tagged read-only —
      // the whitelist in its formal form (V1 fell back to plan-mode-only
      // because the tag semantics did not exist). A missing registry,
      // an unregistered skill or a non-read-only skill fails closed with
      // no outbound dispatch; tier-2/3 keep the current rules.
      if (callerTier === 'tier-1') {
        if (!deps.skillRegistry) {
          audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', tier: 'tier-1', detail: 'skill registry unavailable; tier-1 dispatch fails closed' });
          return error(reply, 403, 'skill_unavailable', 'tier-1 dispatch requires a skill registry');
        }
        const spec = deps.skillRegistry.get(skill);
        if (!spec) {
          audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', tier: 'tier-1', detail: `skill ${skill} not registered; tier-1 may only dispatch read-only skills` });
          return error(reply, 403, 'skill_unavailable', `tier-1 may only dispatch read-only skills (${skill} not registered)`);
        }
        if (!isReadOnlyTagged(spec)) {
          audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', tier: 'tier-1', detail: `skill ${skill} is not read-only; tier-1 capability face narrowed` });
          return error(reply, 403, 'skill_unavailable', `tier-1 may only dispatch read-only skills (${skill} is not tagged read-only)`);
        }
      }
      const dataDomain: 'personal' | 'enterprise' = params.dataDomain === 'enterprise' ? 'enterprise' : 'personal';
      const taskId = typeof params.taskId === 'string' ? params.taskId : undefined;
      const message = typeof params.message === 'string' ? params.message : '';
      const metadata =
        params.metadata && typeof params.metadata === 'object' && !Array.isArray(params.metadata)
          ? (params.metadata as Record<string, unknown>)
          : undefined;
      const fanOutRequest: FanOutRequest = {
        // The caller's taskId doubles as the idempotency key: re-sending the
        // same task replays the stored result instead of re-dispatching.
        ...(taskId ? { intentId: taskId } : {}),
        // design-external-trust (PRD E9.4): tier-1 (shape-trust) callers are
        // pinned to plan mode — read-only analysis, execute unreachable. The
        // tier's data face (dataPolicy 'none') and credential face (no
        // injection) hold by construction on this face: the inbound route has
        // no dataDomainHits channel and no credential passthrough, so a tier-1
        // task can never carry dataDomain content or an outbound bearer.
        ...(callerTier === 'tier-1' ? { mode: 'plan' as const } : {}),
        skill,
        dataDomain,
        params: {
          ...(message ? { message } : {}),
          ...(taskId ? { a2aTaskId: taskId } : {}),
          ...(metadata ? { a2aMetadata: metadata } : {}),
          a2aCaller: callerName,
        },
      };
      let result;
      try {
        result = await deps.orchestrator!.fanOut(fanOutRequest);
      } catch (thrown) {
        if (thrown instanceof DomainError) return mapRuntimeError(reply, thrown);
        throw thrown;
      }
      // S6 V2: an inbound caller may carry its own trace context (W3C
      // header, or the A2A task metadata field). It is recorded verbatim on
      // the acceptance audit row and surfaces as an external-link in the
      // intent trace tree — observation metadata, never validated, never an
      // authorization input (design-observability §3).
      const inboundTraceparent =
        typeof request.headers['traceparent'] === 'string' && request.headers['traceparent'].trim() !== ''
          ? request.headers['traceparent']
          : typeof metadata?.traceparent === 'string'
            ? metadata.traceparent
            : undefined;
      audit?.({
        ts: at,
        executor: callerName,
        decision: 'inbound-task-accepted',
        runId: result.runId,
        skill,
        dataDomain,
        ...(taskId ? { taskId } : {}),
        state: mapInboundFanOutState(result.status),
        detail: inboundTraceparent === undefined ? 'inbound A2A tasks/send accepted' : `traceparent=${inboundTraceparent}`,
      });
      reply.code(200);
      return {
        kind: 'task',
        id: result.intentId,
        contextId: result.runId,
        status: { state: mapInboundFanOutState(result.status), timestamp: result.createdAt },
        artifacts: [],
      };
    },
  };
}
