/**
 * Memory HTTP route handlers (operator face + MemoryPort v1 §7 service face):
 * events/facts/replay/recall reads, retraction/forget-subject erasure, integrity
 * and reconciliation, plus the token-bound namespace recall/remember/forget/
 * counts methods. PreHandler auth (`requireBearer` / `requireMemoryServiceToken`)
 * stays at the registration site in `server.ts`; this module owns only handler
 * bodies.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 second slice).
 * Route registrations stay in `server.ts` so the route census and operator-surface
 * gates keep scanning them.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import type { MemoryEvent, MemoryState } from '../memory/types.js';
import { reconcileMemoryStates } from '../memory/reconcile.js';
import { factId } from '../memory/consolidate.js';
import { sha256Hex } from '../util/crypto.js';
import {
  error,
  isNonEmptyString,
  memoryStateProblem,
  parsePositiveInt,
  parseUnitInterval,
  retractionContext,
} from './route-support.js';

const MEMORY_KINDS = ['preference', 'fact', 'decision', 'episodic'] as const;


export async function listEvents(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { dataDomainId?: unknown; runId?: unknown };
  if (!isNonEmptyString(query.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
  }
  if (query.runId !== undefined && !isNonEmptyString(query.runId)) {
    return error(reply, 400, 'invalid_request', 'query.runId must be a string');
  }
  return { events: deps.memoryStore!.read(query.dataDomainId, query.dataDomainId, query.runId) };
}

export async function listFacts(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { dataDomainId?: unknown };
  if (!isNonEmptyString(query.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
  }
  return { facts: deps.memoryStore!.facts(query.dataDomainId, query.dataDomainId) };
}

export async function replay(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { dataDomainId?: unknown; runId?: unknown };
  if (!isNonEmptyString(query.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
  }
  if (!isNonEmptyString(query.runId)) {
    return error(reply, 400, 'invalid_request', 'query.runId is required');
  }
  return deps.memoryStore!.replay(query.dataDomainId, query.runId);
}

export async function recall(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { dataDomainId?: unknown; q?: unknown; limit?: unknown; alpha?: unknown };
  if (!isNonEmptyString(query.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
  }
  if (!isNonEmptyString(query.q)) {
    return error(reply, 400, 'invalid_request', 'query.q is required');
  }
  const limit = query.limit === undefined ? undefined : parsePositiveInt(query.limit);
  if (query.limit !== undefined && limit === undefined) {
    return error(reply, 400, 'invalid_request', 'query.limit must be a positive integer');
  }
  const alpha = query.alpha === undefined ? undefined : parseUnitInterval(query.alpha);
  if (query.alpha !== undefined && alpha === undefined) {
    return error(reply, 400, 'invalid_request', 'query.alpha must be a number in [0,1]');
  }
  const hits = await deps.memoryStore!.searchRecall(query.dataDomainId, query.dataDomainId, query.q, {
    ...(limit !== undefined ? { limit } : {}),
    ...(alpha !== undefined ? { alpha } : {}),
  });
  return { hits };
}

export async function retract(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as {
    dataDomainId?: unknown; factIds?: unknown; reason?: unknown; requestedBy?: unknown;
  };
  if (!isNonEmptyString(body.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'body.dataDomainId is required');
  }
  if (!(Array.isArray(body.factIds) && body.factIds.length > 0 && body.factIds.every(isNonEmptyString))) {
    return error(reply, 400, 'invalid_request', 'body.factIds must be a non-empty array of fact ids');
  }
  const context = retractionContext(body.reason, body.requestedBy);
  if (!context) {
    return error(reply, 400, 'invalid_request', 'body.reason and body.requestedBy are required');
  }
  const retractions = deps.memoryStore!.retractFacts(body.dataDomainId, body.factIds, context);
  // A no-op retraction (unknown / already-retracted ids) changes no
  // state; a real erasure is flushed before the answer so it survives a
  // crash before the next periodic save.
  if (retractions.length > 0) {
    try {
      await deps.persistState?.();
    } catch (err) {
      return error(
        reply, 500, 'state_not_persisted',
        `retraction applied in memory but the state flush failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { retractions };
}

export async function forgetSubject(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as {
    dataDomainId?: unknown; subject?: unknown; reason?: unknown; requestedBy?: unknown;
  };
  if (!isNonEmptyString(body.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'body.dataDomainId is required');
  }
  if (!isNonEmptyString(body.subject)) {
    return error(reply, 400, 'invalid_request', 'body.subject is required');
  }
  const context = retractionContext(body.reason, body.requestedBy);
  if (!context) {
    return error(reply, 400, 'invalid_request', 'body.reason and body.requestedBy are required');
  }
  const retractions = deps.memoryStore!.forgetSubject(body.dataDomainId, body.subject, context);
  if (retractions.length > 0) {
    try {
      await deps.persistState?.();
    } catch (err) {
      return error(
        reply, 500, 'state_not_persisted',
        `retraction applied in memory but the state flush failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { retractions };
}

export async function listRetractions(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
return ({
  retractions: deps.memoryStore!.listRetractions(),
});
}

export async function checkIntegrity(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
  const violations = deps.memoryStore!.verifyIntegrity();
  return { ok: violations.length === 0, violations };
}

export async function snapshot(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
const now = deps.now ?? (() => new Date());
  return ({
  capturedAt: now().toISOString(),
  state: deps.memoryStore!.exportState(),
});
}

export async function reconcile(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as { previous?: unknown; current?: unknown };
  const previousProblem = memoryStateProblem(body.previous, 'body.previous');
  if (previousProblem) return error(reply, 400, 'invalid_request', previousProblem);
  if (body.current !== undefined) {
    const problem = memoryStateProblem(body.current, 'body.current');
    if (problem) return error(reply, 400, 'invalid_request', problem);
  }
  // Read-only on both sides: this never imports a state into the running
  // runtime, so a stale snapshot cannot overwrite live facts.
  return reconcileMemoryStates(
    body.previous as MemoryState,
    (body.current ?? deps.memoryStore!.exportState()) as MemoryState
  );
}

export async function serviceRecall(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
    const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
    const body = (request.body ?? {}) as { namespace?: unknown; query?: unknown; k?: unknown; kinds?: unknown };
    if (body.namespace !== undefined && body.namespace !== namespace) {
      return error(reply, 403, 'forbidden', 'body.namespace does not match the token-bound namespace');
    }
    if (!isNonEmptyString(body.query)) {
      return error(reply, 400, 'invalid_request', 'body.query is required');
    }
    const k = body.k === undefined ? undefined : parsePositiveInt(body.k);
    if (body.k !== undefined && k === undefined) {
      return error(reply, 400, 'invalid_request', 'body.k must be a positive integer');
    }
    if (body.kinds !== undefined && !(Array.isArray(body.kinds) && body.kinds.every(isNonEmptyString))) {
      return error(reply, 400, 'invalid_request', 'body.kinds must be an array of strings');
    }
    const hits = await deps.memoryStore!.searchRecall(namespace, namespace, body.query, {
      ...(k !== undefined ? { limit: k } : {}),
    });
    const filtered = Array.isArray(body.kinds)
      ? hits.filter(hit => (body.kinds as string[]).includes(hit.fact.kind ?? 'fact'))
      : hits;
    deps.memoryServiceAudit?.(
      'memory-service-call',
      `namespace=${namespace} action=recall queryHash=${sha256Hex(body.query).slice(0, 16)} hits=${filtered.length}`,
    );
    return {
      hits: filtered.map(hit => ({
        factId: hit.fact.factId,
        kind: hit.fact.kind ?? 'fact',
        subject: hit.fact.subject,
        predicate: hit.fact.predicate,
        object: hit.fact.object,
        confidence: hit.fact.confidence,
        score: Number(hit.score.toFixed(4)),
        provenance: hit.fact.provenance,
      })),
    };
}

export async function serviceRemember(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
    const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (body.namespace !== undefined && body.namespace !== namespace) {
      return error(reply, 403, 'forbidden', 'body.namespace does not match the token-bound namespace');
    }
    const kind = body.kind === undefined ? 'fact' : body.kind;
    if (typeof kind !== 'string' || !(MEMORY_KINDS as readonly string[]).includes(kind)) {
      return error(reply, 400, 'invalid_request', 'body.kind must be preference|fact|decision|episodic');
    }
    const importance = body.importance === undefined ? undefined : parseUnitInterval(body.importance);
    if (body.importance !== undefined && importance === undefined) {
      return error(reply, 400, 'invalid_request', 'body.importance must be a number in [0,1]');
    }
    // Contract §7 shape: { kind, content, importance? } lands as a
    // single SPO claim rooted at the namespace; the SPO triple form is
    // the structured alternative. provenance flows into the event refs.
    let subject: string;
    let predicate: string;
    let object: unknown;
    if (body.content !== undefined) {
      if (!isNonEmptyString(body.content)) {
        return error(reply, 400, 'invalid_request', 'body.content must be a non-empty string');
      }
      subject = namespace;
      predicate = 'note';
      object = body.content;
    } else {
      if (!isNonEmptyString(body.subject) || !isNonEmptyString(body.predicate)) {
        return error(reply, 400, 'invalid_request', 'body.content, or body.subject and body.predicate, is required');
      }
      if (body.object === undefined) {
        return error(reply, 400, 'invalid_request', 'body.object is required with body.subject/body.predicate');
      }
      subject = body.subject;
      predicate = body.predicate;
      object = body.object;
    }
    if (JSON.stringify(object ?? null).length > 65_536) {
      return error(reply, 400, 'invalid_request', 'body.object exceeds the 64KB limit');
    }
    if (body.provenance !== undefined && !(Array.isArray(body.provenance) && body.provenance.every(isNonEmptyString))) {
      return error(reply, 400, 'invalid_request', 'body.provenance must be an array of strings');
    }
    const event: MemoryEvent = {
      eventId: `mem-svc-${crypto.randomUUID()}`,
      dataDomainId: namespace,
      runId: 'memory-service',
      source: { agentId: namespace },
      kind: 'claim',
      content: {
        subject,
        predicate,
        object,
        ...(kind !== 'fact' ? { category: kind as (typeof MEMORY_KINDS)[number] } : {}),
        ...(importance !== undefined ? { importance } : {}),
      },
      refs: Array.isArray(body.provenance) ? [...(body.provenance)] : [],
      confidence: 0.9,
      occurredAt: new Date().toISOString(),
    };
    deps.memoryStore!.append(event);
    await deps.memoryStore!.consolidateDataDomain(namespace);
    deps.memoryServiceAudit?.(
      'memory-service-call',
      `namespace=${namespace} action=remember factId=${factId(namespace, subject, predicate, object)}`,
    );
    return {
      factId: factId(namespace, subject, predicate, object),
      status: 'remembered',
    };
}

export async function serviceForget(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
    const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (body.namespace !== undefined && body.namespace !== namespace) {
      return error(reply, 403, 'forbidden', 'body.namespace does not match the token-bound namespace');
    }
    if (!isNonEmptyString(body.reason)) {
      return error(reply, 400, 'invalid_request', 'body.reason is required');
    }
    const context = { reason: body.reason, requestedBy: namespace };
    let records;
    if (Array.isArray(body.factIds) && body.factIds.length > 0 && body.factIds.every(isNonEmptyString)) {
      records = deps.memoryStore!.retractFacts(namespace, body.factIds, context);
    } else if (isNonEmptyString(body.subject)) {
      records = deps.memoryStore!.forgetSubject(namespace, body.subject, context);
    } else {
      return error(reply, 400, 'invalid_request', 'body.factIds (non-empty array) or body.subject is required');
    }
    // M-12 parity with the internal face: a real erasure is flushed
    // before the answer, so a crash cannot resurrect the memory.
    if (records.length > 0) {
      try {
        await deps.persistState?.();
      } catch (err) {
        return error(
          reply,
          500,
          'state_not_persisted',
          `retraction applied but persistence failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
      }
    }
    deps.memoryServiceAudit?.(
      'memory-service-call',
      `namespace=${namespace} action=forget retracted=${records.length}`,
    );
    return { retracted: records.length, records };
}

export async function serviceCounts(
  deps: HttpDeps,
  request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
    const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
    const facts = deps.memoryStore!.facts(namespace, namespace)
      .filter(fact => fact.status !== 'retracted');
    const byKind: Record<string, number> = {};
    for (const fact of facts) {
      const kind = fact.kind ?? 'fact';
      byKind[kind] = (byKind[kind] ?? 0) + 1;
    }
    deps.memoryServiceAudit?.(
      'memory-service-call',
      `namespace=${namespace} action=counts facts=${facts.length}`,
    );
    return { namespace, facts: facts.length, byKind };
}
