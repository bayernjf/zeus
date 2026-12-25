/**
 * Intent orchestration HTTP handlers (H2 operator face): fan-out submission
 * (including DAG intents), intent read/cancel/DAG views, active-intents
 * stream view, cost readout, decision replay, trace tree and the E4.11 A2A
 * push-notification callback. The SSE handler GET /api/intents/:id/events
 * stays in server.ts because it shares the liveSseStreams capacity counter
 * with the chat turn stream.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 third slice).
 * Route registrations and preHandler auth stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import type { Task, TaskState } from '../a2a/types.js';
import { DagValidationError, topologicalLayers } from '../core/orchestrator/dag.js';
import type { DagSpec } from '../core/orchestrator/dag.js';
import { settledCounts, streamViewFromProgress } from '../core/orchestrator/progress-view.js';
import { ReplayError, renderReplay, replayDecision } from '../core/orchestrator/replay.js';
import type { DecisionReplay } from '../core/orchestrator/replay.js';
import type { FanOutRequest } from '../core/orchestrator/types.js';
import { DataDomainSourceError, resolveDataDomainSource } from '../dataDomain/source.js';
import { readAuditLog } from '../dispatch/audit.js';
import type { AuditEntry } from '../dispatch/dispatcher.js';
import { buildTraceTree } from '../observability/trace.js';
import { recognizeIntent } from '../intent/recognize.js';
import { DomainError } from '../util/domain-error.js';
import { error, mapDataDomainQueryError, mapRuntimeError, parseDagSpec, parseDataDomainSource, validAggregation } from './route-support.js';

const VALID_TASK_STATES = new Set<TaskState>(['submitted', 'working', 'input-required', 'completed', 'failed', 'canceled']);

export async function receivePushNotification(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const raw = request.body;
  const candidate = raw as { id?: unknown; status?: { state?: unknown } };
  if (
    candidate === null || typeof candidate !== 'object' ||
    typeof candidate.id !== 'string' || candidate.id.length === 0 ||
    candidate.status === null || typeof candidate.status !== 'object' ||
    typeof candidate.status.state !== 'string' ||
    !VALID_TASK_STATES.has(candidate.status.state as TaskState)
  ) {
    return error(reply, 400, 'invalid_push', 'body must be an A2A task with a non-empty id and a known status.state');
  }
  const result = await deps.orchestrator!.receivePushNotification(candidate as unknown as Task);
  if (!result.ok) {
    return error(reply, 404, 'unknown_task', 'no push-armed branch is waiting for this task id');
  }
  reply.code(200);
  return { ok: true, idempotent: result.idempotent, state: result.state, at: result.at };
}

export async function createIntent(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as Partial<FanOutRequest>;
  // S3: a multi-stage dependency intent. Runs as one DAG (wave by wave)
  // instead of a single fan-out. Mutually exclusive with body.skill.
  const dagInput = (request.body as { dag?: unknown } | undefined)?.dag;
  if (dagInput !== undefined) {
    if (body.skill !== undefined) {
      return error(reply, 400, 'invalid_request', 'body.dag and body.skill are mutually exclusive');
    }
    if (body.dataDomain !== 'personal' && body.dataDomain !== 'enterprise') {
      return error(reply, 400, 'invalid_request', 'body.dataDomain must be "personal" or "enterprise"');
    }
    const parsedDag = parseDagSpec(dagInput);
    if (typeof parsedDag === 'string') return error(reply, 400, 'invalid_request', parsedDag);
    if (!deps.dagRunner) {
      return error(reply, 503, 'unavailable', 'the DAG runner is not assembled in this process');
    }
    const spec: DagSpec = { ...parsedDag, dataDomain: body.dataDomain };
    try {
      const result = await deps.dagRunner.run(spec);
      reply.code(200);
      // Include the wave plan so the operator sees layering at submission.
      return { ...result, layers: topologicalLayers(spec.nodes) };
    } catch (thrown) {
      if (thrown instanceof DagValidationError) return error(reply, 400, 'invalid_dag', thrown.message);
      if (thrown instanceof DomainError) return mapRuntimeError(reply, thrown);
      throw thrown;
    }
  }
  if (typeof body.skill !== 'string' || body.skill.trim() === '') {
    return error(reply, 400, 'invalid_request', 'body.skill is required');
  }
  if (body.dataDomain !== 'personal' && body.dataDomain !== 'enterprise') {
    return error(reply, 400, 'invalid_request', 'body.dataDomain must be "personal" or "enterprise"');
  }
  if (body.executors !== undefined && !(Array.isArray(body.executors) && body.executors.every(v => typeof v === 'string'))) {
    return error(reply, 400, 'invalid_request', 'body.executors must be an array of executor names');
  }
  // Caller-asserted dataDomain content must at least be shaped like a list; the
  // per-item fields are the operator's to assert (they are the data
  // sovereign), and the dispatch gate decides by origin whether they may
  // go out at all.
  if (body.dataDomainHits !== undefined && !Array.isArray(body.dataDomainHits)) {
    return error(reply, 400, 'invalid_request', 'body.dataDomainHits must be an array of dataDomain hits');
  }
  if (body.aggregation !== undefined && !validAggregation(body.aggregation)) {
    return error(reply, 400, 'invalid_request', 'body.aggregation must be { kind: "unanimous" | "majority" | "weighted" }');
  }
  if (body.branchTimeoutMs !== undefined && (typeof body.branchTimeoutMs !== 'number' || body.branchTimeoutMs <= 0)) {
    return error(reply, 400, 'invalid_request', 'body.branchTimeoutMs must be a positive number');
  }
  // deferred #33: execute mode needs a mode value we understand; the
  // delegation itself is shape-checked inside the runtime gate (fail-closed,
  // consumed once) rather than re-implemented here.
  if (body.mode !== undefined && body.mode !== 'plan' && body.mode !== 'execute') {
    return error(reply, 400, 'invalid_request', 'body.mode must be "plan" or "execute"');
  }
  if (body.executionDelegation !== undefined && (typeof body.executionDelegation !== 'object' || body.executionDelegation === null || Array.isArray(body.executionDelegation))) {
    return error(reply, 400, 'invalid_request', 'body.executionDelegation must be an execution delegation object');
  }
  const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params : {};
  // E6.4: runtime-resolved dataDomain content. Preferred over pasted dataDomainHits,
  // because then the runtime knows which dataDomain the content came from and can
  // gate the crossing, instead of trusting a caller's provenance claim.
  const sourceSpec = (request.body as { dataDomainSource?: unknown } | undefined)?.dataDomainSource;
  let resolved: Awaited<ReturnType<typeof resolveDataDomainSource>> | undefined;
  if (sourceSpec !== undefined) {
    if (!deps.dataDomainStore) {
      return error(reply, 400, 'invalid_request', 'dataDomainSource requires the dataDomain store to be assembled');
    }
    if (body.dataDomainHits) {
      return error(reply, 400, 'invalid_request', 'send either dataDomainSource or dataDomainHits, not both');
    }
    const parsed = parseDataDomainSource(sourceSpec);
    if (typeof parsed === 'string') return error(reply, 400, 'invalid_request', parsed);
    try {
      resolved = await resolveDataDomainSource({
        store: deps.dataDomainStore,
        actor: parsed.onBehalfOf ?? { kind: 'operator', id: 'operator' },
        source: parsed,
        declaredDataDomain: body.dataDomain,
        ...(deps.domainGrants ? { grants: deps.domainGrants.list() } : {}),
        ...(deps.dataDomainAudit ? { audit: deps.dataDomainAudit } : {}),
      });
    } catch (thrown) {
      if (thrown instanceof DataDomainSourceError) {
        return error(reply, 403, 'dataDomain_source_refused', thrown.message);
      }
      return mapDataDomainQueryError(reply, thrown);
    }
  }
  const fanOutRequest: FanOutRequest = {
    skill: body.skill,
    dataDomain: body.dataDomain,
    params,
    ...(typeof body.intentId === 'string' ? { intentId: body.intentId } : {}),
    ...(body.executors ? { executors: body.executors } : {}),
    ...(body.aggregation ? { aggregation: body.aggregation } : {}),
    ...(typeof body.branchTimeoutMs === 'number' ? { branchTimeoutMs: body.branchTimeoutMs } : {}),
    ...(body.dataDomainHits ? { dataDomainHits: body.dataDomainHits, dataDomainHitsOrigin: 'caller-asserted' as const } : {}),
    ...(body.runId ? { runId: body.runId } : {}),
    ...(typeof body.dataDomainId === 'string' ? { dataDomainId: body.dataDomainId } : {}),
    ...(body.mode === 'execute' ? { mode: 'execute' as const } : {}),
    ...(body.executionDelegation ? { executionDelegation: body.executionDelegation } : {}),
    ...(resolved
      ? {
          dataDomainId: resolved.dataDomainId,
          dataDomainHits: resolved.hits,
          dataDomainHitsOrigin: 'runtime-resolved' as const,
        }
      : {}),
  };
  let result;
  try {
    result = await deps.orchestrator!.fanOut(fanOutRequest);
  } catch (thrown) {
    // A domain error is the caller's problem, not ours: an idempotency key
    // reused with different fields is a conflict (409), never a 500.
    // Anything else keeps propagating so a real bug still surfaces as one.
    if (thrown instanceof DomainError) return mapRuntimeError(reply, thrown);
    throw thrown;
  }
  reply.code(200);
  return result;
}

export async function getIntent(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const result = deps.orchestrator!.getIntent(id);
  if (!result) return error(reply, 404, 'not_found', `unknown intent: ${id}`);
  return result;
}

export async function cancelIntent(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  try {
    return await deps.orchestrator!.cancelIntent(id);
  } catch (e) {
    return mapRuntimeError(reply, e);
  }
}

export async function getIntentDag(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  if (!deps.dagRunner) return error(reply, 503, 'unavailable', 'the DAG runner is not assembled in this process');
  const dag = deps.dagRunner.getDag(id);
  if (!dag) return error(reply, 404, 'not_found', `unknown dag: ${id}`);
  return {
    dagId: dag.result.dagId,
    state: dag.result.state,
    criticalPath: dag.result.criticalPath,
    layers: topologicalLayers(dag.spec.nodes),
    nodes: dag.result.nodes.map(node => ({
      nodeId: node.nodeId,
      state: node.state,
      ...(node.skippedReason ? { skippedReason: node.skippedReason } : {}),
    })),
  };
}

export async function listActiveIntents(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
  const intents = deps.orchestrator!.activeIntents().map(entry => {
    const events = deps.progressHub ? deps.progressHub.eventsOf(entry.intentId) : [];
    const view = streamViewFromProgress(events);
    const { settled, total } = settledCounts(view);
    return { ...entry, settledCount: settled, totalCount: total, view };
  });
  return { intents };
}

export async function readCost(
  deps: HttpDeps,
  _request: FastifyRequest,
  _reply: FastifyReply,
): Promise<unknown> {
return deps.orchestrator!.costReadout();
}

export async function replayIntent(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const { format } = request.query as { format?: unknown };
  if (format !== undefined && format !== 'json' && format !== 'text') {
    return error(reply, 400, 'invalid_request', 'query.format must be json | text');
  }
  const stored = deps.orchestrator!.getIntent(id);
  let replay: DecisionReplay;
  if (stored) {
    try {
      replay = replayDecision(stored, deps.orchestrator!.getRequest(id));
    } catch (e) {
      // An unreplayable record is a corrupt stored decision, not a bad
      // request: fail loud instead of serving a partial timeline.
      if (e instanceof ReplayError) return error(reply, 500, 'replay_failed', e.message);
      throw e;
    }
  } else {
    // deferred #42: a settled intent may live in the out-window archive.
    const archived = await deps.intentArchive?.find(id);
    if (archived) {
      try {
        replay = replayDecision(archived.result, archived.request);
      } catch (e) {
        // An archived record that cannot rebuild a timeline is an honest
        // 501, not a half timeline (design §4.3).
        if (e instanceof ReplayError) return error(reply, 501, 'replay_failed', e.message);
        throw e;
      }
    } else {
      // Eviction mode deletes out-window records instead of archiving
      // them; a miss then cannot tell "never existed" from "evicted", so
      // the mode is surfaced rather than silently guessed (design §4.5).
      return error(reply, 404, 'not_found', `unknown intent: ${id}`, deps.retention === 'evict' ? { archived: false, evicted: true } : undefined);
    }
  }
  if (format === 'text') {
    reply.type('text/plain; charset=utf-8');
    return renderReplay(replay);
  }
  return replay;
}

export async function getIntentTrace(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
const log = deps.log ?? (() => {});
  const { id } = request.params as { id: string };
  const progress = deps.progressHub ? deps.progressHub.eventsOf(id) : [];
  if (progress.length === 0 || !deps.auditFile) {
    return error(reply, 404, 'not_found', `unknown intent or retention-evicted: ${id}`);
  }
  const runIds = new Set<string>();
  for (const e of progress) {
    if ('runId' in e && e.runId !== undefined) runIds.add(e.runId);
  }
  let audit: AuditEntry[];
  try {
    audit = readAuditLog(deps.auditFile);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      audit = [];
    } else {
      log('audit-trail-unreadable', e instanceof Error ? e.message : String(e), { file: deps.auditFile });
      return error(reply, 500, 'audit_unreadable', 'audit trail is not readable');
    }
  }
  const scoped = audit.filter(a => a.runId !== undefined && runIds.has(a.runId));
  // TracePort v1 §2: model spans from the intent's DecisionTrace records
  // and decision-step spans from the settled decision layer's facts.
  const result = deps.orchestrator?.getIntent(id);
  const conclusion = result?.decision.conclusion;
  return buildTraceTree({
    audit: scoped,
    progress,
    ...(deps.decisionTraceBuffer ? { traces: deps.decisionTraceBuffer.forRuns(runIds) } : {}),
    ...(result
      ? {
          steps: {
            ...(result.backendArbitration ? { arbitration: result.backendArbitration } : {}),
            ...(result.judgeReview ? { judge: result.judgeReview } : {}),
            ...(conclusion !== null && conclusion !== undefined ? { conclusion } : {}),
          },
        }
      : {}),
  });
}

/** E2.6: recognize an operator instruction as a plan-only intent. Recognition
 *  never authorizes execution; the execution-delegation gate is the only path
 *  to execute. Moved out of `server.ts` (structural debt 6.2 fourth slice). */
export async function recognizeIntentRoute(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as { text?: unknown; dataDomain?: unknown; useModel?: unknown };
  if (typeof body.text !== 'string' || body.text.trim() === '') {
    return error(reply, 400, 'invalid_request', 'body.text must be a non-empty string');
  }
  if (body.dataDomain !== undefined && body.dataDomain !== 'personal' && body.dataDomain !== 'enterprise') {
    return error(reply, 400, 'invalid_request', 'body.dataDomain must be "personal" or "enterprise"');
  }
  if (body.useModel !== undefined && typeof body.useModel !== 'boolean') {
    return error(reply, 400, 'invalid_request', 'body.useModel must be a boolean');
  }
  const catalog = deps.skillRegistry!.list().map(spec => ({
    id: spec.id,
    name: spec.name,
    description: spec.description ?? '',
    ...(spec.aliases !== undefined ? { aliases: spec.aliases } : {}),
  }));
  const result = await recognizeIntent({
    text: body.text,
    ...(deps.decisionBackend ? { backend: deps.decisionBackend } : {}),
    catalog,
    dataDomain: body.dataDomain === undefined ? 'personal' : body.dataDomain,
    useModel: body.useModel === true,
  });
  reply.code(result.ok ? 200 : 422);
  return result;
}
