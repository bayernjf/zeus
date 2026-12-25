/**
 * Shared HTTP route support: the response envelope, error classification and
 * mapping, request-shape parsers and cookie/token helpers that the route
 * modules and the registrations in `server.ts` share.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2) so route
 * modules can reuse these without importing the monolith. `server.ts`
 * re-exports the names that were part of its public export list.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { AggregationRule, FanOutResult } from '../core/orchestrator/types.js';
import type { DagNode, DagSpec } from '../core/orchestrator/dag.js';
import type { TaskState } from '../a2a/types.js';
import { DomainError, type DomainErrorKind } from '../util/domain-error.js';
import { SkillValidationError } from '../skills/validate-spec.js';
import type { ConnectorRecord } from '../mcp/types.js';
import {
  DataDomainError,
  DataDomainNotConnectedError,
  UnauthorizedDataDomainWriteError,
  UnsupportedQueryError,
  type DataDomainActor,
} from '../dataDomain/types.js';
import { DomainGrantError } from '../dataDomain/authorization.js';
import { DataDomainSourceError, type DataDomainSource } from '../dataDomain/source.js';
import { normalizeTenant } from '../dataDomain/tenant.js';
import { DiaryError, DiaryUnsupportedError } from '../diary/types.js';

const AGGREGATION_KINDS = new Set(['unanimous', 'majority', 'weighted']);

export function validAggregation(rule: unknown): rule is AggregationRule {
  if (typeof rule !== 'object' || rule === null) return false;
  const kind = (rule as { kind?: unknown }).kind;
  return typeof kind === 'string' && AGGREGATION_KINDS.has(kind);
}

/** Parse and structurally validate a caller-supplied DAG spec (the `body.dag`
 *  field). Graph validity (acyclicity, dependency existence) is left to
 *  validateDag; this only checks field shapes. Returns a DagSpec or an error
 *  string describing the first problem found. */
/** Validate the diary selection query once, so the read and export routes
 *  cannot drift into accepting different things. */
export function parseDiarySelection(query: Record<string, unknown>): { reject: string } | { options: { dataDomainId?: string; date?: string; timeZone?: string } } {
  const options: { dataDomainId?: string; date?: string; timeZone?: string } = {};
  if (query.dataDomainId !== undefined) {
    if (typeof query.dataDomainId !== 'string') return { reject: 'query.dataDomainId must be a string' };
    options.dataDomainId = query.dataDomainId;
  }
  if (query.date !== undefined) {
    if (!isValidDate(query.date)) return { reject: 'query.date must be YYYY-MM-DD' };
    options.date = query.date;
  }
  if (query.timeZone !== undefined) {
    if (typeof query.timeZone !== 'string') return { reject: 'query.timeZone must be a string' };
    options.timeZone = query.timeZone;
  }
  return { options };
}

/** Structural check for a caller-supplied memory snapshot. A rejected diff is a
 *  data question, so the message names the field and index that broke shape -
 *  "invalid body" would send the operator looking in the wrong place. */
export function memoryStateProblem(raw: unknown, field: string): string | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return `${field} must be a memory state object`;
  const state = raw as Record<string, unknown>;
  if (!Array.isArray(state.events)) return `${field}.events must be an array`;
  if (!Array.isArray(state.facts)) return `${field}.facts must be an array of [subject, facts] pairs`;
  for (const [index, pair] of state.facts.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || !Array.isArray(pair[1])) {
      return `${field}.facts[${index}] must be a [subject, FactRecord[]] pair`;
    }
  }
  for (const list of ['corrections', 'retractions'] as const) {
    if (state[list] !== undefined && !Array.isArray(state[list])) return `${field}.${list} must be an array`;
  }
  return null;
}

export function parseDagSpec(input: unknown): Omit<DagSpec, 'dataDomain'> | string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return 'body.dag must be an object';
  }
  const obj = input as Record<string, unknown>;
  const nodes = obj.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) return 'body.dag.nodes must be a non-empty array';
  const parsedNodes: DagNode[] = [];
  for (const raw of nodes) {
    if (typeof raw !== 'object' || raw === null) return 'each dag node must be an object';
    const node = raw as Record<string, unknown>;
    if (typeof node.id !== 'string' || node.id.trim() === '') return 'each dag node must have a non-empty id';
    if (typeof node.skill !== 'string' || node.skill.trim() === '') return `dag node ${node.id} must have a non-empty skill`;
    const dependsOn = node.dependsOn;
    if (dependsOn !== undefined && (!Array.isArray(dependsOn) || !dependsOn.every(d => typeof d === 'string'))) {
      return `dag node ${node.id} dependsOn must be an array of strings`;
    }
    const executors = node.executors;
    if (executors !== undefined && (!Array.isArray(executors) || !executors.every(v => typeof v === 'string'))) {
      return `dag node ${node.id} executors must be an array of strings`;
    }
    if (node.params !== undefined && (typeof node.params !== 'object' || node.params === null || Array.isArray(node.params))) {
      return `dag node ${node.id} params must be an object`;
    }
    if (node.aggregation !== undefined && !validAggregation(node.aggregation)) {
      return `dag node ${node.id} aggregation must be unanimous | majority | weighted`;
    }
    parsedNodes.push({
      id: node.id,
      skill: node.skill,
      ...(dependsOn ? { dependsOn: dependsOn } : {}),
      ...(executors ? { executors: executors } : {}),
      ...(node.params ? { params: node.params as Record<string, unknown> } : {}),
      ...(node.aggregation ? { aggregation: node.aggregation } : {}),
    });
  }
  const branchTimeoutMs = obj.branchTimeoutMs;
  if (branchTimeoutMs !== undefined && (typeof branchTimeoutMs !== 'number' || branchTimeoutMs <= 0)) {
    return 'body.dag.branchTimeoutMs must be a positive number';
  }
  return {
    nodes: parsedNodes,
    ...(typeof branchTimeoutMs === 'number' ? { branchTimeoutMs } : {}),
  };
}

export function optionalNote(body: unknown): string | undefined {
  const note = (body as { note?: unknown } | null | undefined)?.note;
  return typeof note === 'string' ? note : undefined;
}

export function error(reply: FastifyReply, status: number, code: string, detail: string, extra?: Record<string, unknown>): FastifyReply {
  return reply.code(status).send({ error: code, detail, ...extra });
}

/** A domain failure names what went wrong; the transport decides what that is
 *  worth. A refused precondition gate is a conflict. The seatGrant path keeps
 *  its own richer response shape, so `gate` only needs a
 *  sane default here. */
export function statusForKind(kind: DomainErrorKind): { status: number; code: string } {
  if (kind === 'not-found') return { status: 404, code: 'not_found' };
  if (kind === 'conflict' || kind === 'gate') return { status: 409, code: 'conflict' };
  return { status: 400, code: 'invalid_request' };
}

export function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/** Classify an orchestrator / oversight failure. Read from the error type,
 *  never from its message: rewriting "unknown intent" as "no such intent" must
 *  not silently turn a 404 into a 400. */
/** Inbound A2A (design-inbound-a2a §2.3): FanOutStatus → standard A2A TaskState.
 *  'partial' completes from the caller's perspective (some executors answered);
 *  'needs-operator' becomes input-required (a human must settle the conflict). */
export function mapInboundFanOutState(status: FanOutResult['status']): TaskState {
  switch (status) {
    case 'completed':
    case 'partial':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'canceled':
      return 'canceled';
    case 'needs-operator':
      return 'input-required';
  }
}

export function classifyRuntimeError(thrown: unknown): { status: number; code: string } {
  return thrown instanceof DomainError ? statusForKind(thrown.kind) : INTERNAL_ERROR_CLASSIFICATION;
}

// An untyped throw is a server bug: classifying it as 400 would tell the
// client to change a request that cannot succeed, and echoing its message
// leaks internals (operator text, file paths). Surface a fixed 500 instead;
// the original error is logged server-side by the mappers below. The body
// follows the batch-wide unified error contract: a minimal RFC 9457
// ProblemDetails object, while DomainError bodies keep their
// `{ error, detail }` envelope unchanged.
const INTERNAL_ERROR_CLASSIFICATION = { status: 500, code: 'internal_error' } as const;
const INTERNAL_ERROR_DETAIL = 'internal error';

/** Send the fixed unhandled-failure body (RFC 9457 ProblemDetails). `about:blank`
 *  means the status code carries the meaning; the path-only `instance` never
 *  echoes query parameters. */
export function problemDetails(reply: FastifyReply, detail: string): FastifyReply {
  return reply.code(500).send({
    type: 'about:blank',
    title: 'Internal Server Error',
    status: 500,
    detail,
    instance: reply.request.url.split('?')[0],
  });
}

export function mapRuntimeError(reply: FastifyReply, thrown: unknown): FastifyReply {
  const { status, code } = classifyRuntimeError(thrown);
  if (thrown instanceof DomainError) return error(reply, status, code, messageOf(thrown));
  reply.log.error({ err: thrown }, 'unhandled runtime error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/** Validate a YYYY-MM-DD date string. */
export function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** Parse a positive integer query/body value; undefined when not one. */
export function parsePositiveInt(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Parse a number in [0,1]; undefined when out of range or not finite. */
export function parseUnitInterval(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : undefined;
}

/** A retraction/forget request must say why and on whose behalf. */
export function retractionContext(
  reason: unknown,
  requestedBy: unknown,
): { reason: string; requestedBy: string } | null {
  if (!isNonEmptyString(reason) || !isNonEmptyString(requestedBy)) return null;
  return { reason, requestedBy };
}

/** Optional explicit spec version from a body or query; null when present but
 *  not a usable string (absent means "latest", which the registry resolves). */
export function optionalVersion(source: unknown): string | undefined | null {
  const version = (source as { version?: unknown } | null | undefined)?.version;
  if (version === undefined) return undefined;
  return isNonEmptyString(version) ? version : null;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isLessonList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(lesson =>
    isPlainObject(lesson) &&
    isNonEmptyString(lesson.topic) &&
    (lesson.ref === undefined || isNonEmptyString(lesson.ref)));
}

export function isCheckList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(check =>
    isPlainObject(check) &&
    isNonEmptyString(check.criterion) &&
    typeof check.passed === 'boolean' &&
    typeof check.score === 'number');
}

/** Map ConnectorRegistry / MCP client throws to HTTP status: unknown id → 404,
 *  duplicate declaration or a revoked connector → 409, out-of-vocabulary
 *  permission claims → 400, anything else → `unreachable` (502 when a handshake
 *  against a real endpoint failed, 400 elsewhere). */
/**
 * E6.4: parse body.dataDomainSource. A returned string is the rejection reason
 * (400) rather than a thrown error, so one function owns the shape rules.
 */
export function parseDataDomainSource(
  raw: unknown,
): (DataDomainSource & { onBehalfOf?: DataDomainActor }) | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return 'body.dataDomainSource must be an object with a dataDomainId';
  }
  const source = raw as Record<string, unknown>;
  if (!isNonEmptyString(source.dataDomainId)) return 'body.dataDomainSource.dataDomainId is required';
  for (const field of ['text', 'since'] as const) {
    if (source[field] !== undefined && typeof source[field] !== 'string') {
      return `body.dataDomainSource.${field} must be a string`;
    }
  }
  const limit = source.limit === undefined ? undefined : parsePositiveInt(source.limit);
  if (source.limit !== undefined && limit === undefined) {
    return 'body.dataDomainSource.limit must be a positive integer';
  }
  const parsed: DataDomainSource & { onBehalfOf?: DataDomainActor } = {
    dataDomainId: source.dataDomainId,
    ...(isNonEmptyString(source.text) ? { text: source.text } : {}),
    ...(isNonEmptyString(source.since) ? { since: source.since } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
  if (source.onBehalfOf !== undefined) {
    const raw2 = source.onBehalfOf as Record<string, unknown>;
    if (typeof raw2 !== 'object' || raw2 === null) return 'body.dataDomainSource.onBehalfOf must be an object';
    // Deliberately narrower than the access probe: a caller may ask on behalf of
    // a executor or agent, never as a second 'operator' — that identity is exactly
    // the one the domain gate does not apply to.
    if (raw2.kind !== 'executor' && raw2.kind !== 'agent') {
      return 'body.dataDomainSource.onBehalfOf.kind must be "executor" or "agent"';
    }
    if (!isNonEmptyString(raw2.id)) return 'body.dataDomainSource.onBehalfOf.id is required';
    try {
      parsed.onBehalfOf = buildActor(raw2.kind, raw2.id, raw2.tenant);
    } catch (e) {
      return (e as Error).message;
    }
  }
  return parsed;
}

export function buildActor(kind: string, id: string, tenant: unknown): DataDomainActor {
  if (kind !== 'operator' && kind !== 'executor' && kind !== 'agent') {
    throw new DataDomainError(`actor kind must be operator | executor | agent, got ${String(kind)}`);
  }
  if (tenant === undefined) return { kind, id };
  if (typeof tenant !== 'string') throw new DataDomainError('actor tenant must be "org[/department[/member]]"');
  const normalized = normalizeTenant(tenant);
  return normalized === undefined ? { kind, id } : { kind, id, tenant: normalized };
}

export function mapGrantError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof DomainGrantError) {
    const message = thrown.message;
    if (message.startsWith('unknown grant')) return error(reply, 404, 'not_found', message);
    if (message.includes('already exists') || message.includes('already used')) {
      return error(reply, 409, 'conflict', message);
    }
    return error(reply, 400, 'invalid_request', message);
  }
  return mapDataDomainQueryError(reply, thrown);
}

/** A seatGrant failure keeps its reason machine-readable: which gate refused is
 *  the answer the operator needs, not an implementation detail of one. */
export function mapDataDomainQueryError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof UnsupportedQueryError) return error(reply, 400, 'invalid_request', thrown.message);
  if (thrown instanceof DataDomainNotConnectedError) return error(reply, 404, 'not_found', thrown.message);
  if (thrown instanceof DataDomainSourceError) {
    return error(reply, 403, 'dataDomain_source_refused', thrown.message);
  }
  // An untyped throw is a server bug: rethrowing used to land in Fastify's
  // default 500 body, which echoes err.message. Send the fixed RFC 9457
  // ProblemDetails body instead; the original error is logged server-side.
  reply.log.error({ err: thrown }, 'unhandled dataDomain query error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/** Classify a connector-registry failure. A `SkillValidationError` is a bad
 *  declaration (400); a typed domain failure carries its own kind; anything else
 *  is the transport outcome the caller passed in — a failed handshake against a
 *  real endpoint is 502, a local misuse 400. */
export function classifyConnectorError(
  thrown: unknown,
  unreachable: 400 | 502,
): { status: number; code: string } {
  if (thrown instanceof SkillValidationError) return { status: 400, code: 'invalid_request' };
  if (thrown instanceof DomainError) return statusForKind(thrown.kind);
  return { status: unreachable, code: unreachable === 502 ? 'bad_gateway' : 'invalid_request' };
}

export function mapConnectorError(reply: FastifyReply, thrown: unknown, unreachable: 400 | 502): FastifyReply {
  const { status, code } = classifyConnectorError(thrown, unreachable);
  return error(reply, status, code, messageOf(thrown));
}

/** A connector record carries the bearer token it presents upstream. The operator
 *  face reports that a token exists, never the token. */
export function redactConnector(
  record: ConnectorRecord,
): Omit<ConnectorRecord, 'token' | 'env'> & { hasToken: boolean; envKeys?: string[] } {
  const { token, env, ...rest } = record;
  return {
    ...rest,
    hasToken: token !== undefined,
    // stdio env may carry credentials; expose key names only, never values.
    ...(env ? { envKeys: Object.keys(env) } : {}),
  };
}

/** Classify a skill-catalogue / mentorship failure: unknown id → 404, a
 *  duplicate or a closed/locked state → 409, an invalid spec or malformed
 *  competency check → 400. The kind rides on the error type. */
export function classifyCatalogueError(thrown: unknown): { status: number; code: string } {
  if (thrown instanceof SkillValidationError) return { status: 400, code: 'invalid_request' };
  return thrown instanceof DomainError ? statusForKind(thrown.kind) : INTERNAL_ERROR_CLASSIFICATION;
}

export function mapCatalogueError(reply: FastifyReply, thrown: unknown): FastifyReply {
  const { status, code } = classifyCatalogueError(thrown);
  if (thrown instanceof DomainError || thrown instanceof SkillValidationError) {
    return error(reply, status, code, messageOf(thrown));
  }
  reply.log.error({ err: thrown }, 'unhandled catalogue error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/** Map DiaryError to HTTP status: unauthorized writes → 403, unsupported/no
 *  writable dataDomain → 409, typed diary/dataDomain failures (boundary, malformed) →
 *  400. An untyped throw is a server bug: it gets the fixed RFC 9457
 *  ProblemDetails 500 — never classified by its message text, never echoed —
 *  and the original error is logged server-side. */
export function mapDiaryError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof UnauthorizedDataDomainWriteError) {
    // A well-formed request that lacked authorization is a 403, not a 400: the
    // caller needs to know to go mint a grant, not to fix their JSON.
    return error(reply, 403, 'forbidden', thrown.message);
  }
  if (thrown instanceof DiaryUnsupportedError || thrown instanceof DataDomainNotConnectedError) {
    return error(reply, 409, 'conflict', thrown.message);
  }
  if (thrown instanceof DiaryError || thrown instanceof DataDomainError) {
    return error(reply, 400, 'invalid_request', thrown.message);
  }
  reply.log.error({ err: thrown }, 'unhandled diary error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/**
 * Read one cookie without pulling in @fastify/cookie: the operator face needs
 * exactly one name, and a parser dependency for that would be a new runtime
 * surface on the auth path. The first occurrence wins, per RFC 6265 §5.4.
 */
export function readCookie(
  request: { headers: Record<string, string | string[] | undefined> },
  name: string,
): string | undefined {
  const raw = request.headers.cookie;
  const header = Array.isArray(raw) ? raw.join('; ') : raw;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    // A quoted cookie value is legal; the quotes are not part of it.
    return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  }
  return undefined;
}

/**
 * Safe methods are replayable and only read, so a cookie alone authorizes them
 * (SameSite=Lax already keeps them off cross-site subresource requests). A
 * write additionally needs the CSRF half of the seal: a cookie rides along on
 * any request the browser is tricked into making, a bearer header never does.
 */
export function isSafeMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
}

/**
 * Constant-time comparison for bearer tokens.
 *
 * Both sides are reduced to a fixed-length SHA-256 digest before comparing, so
 * the comparison never short-circuits on a length mismatch. Returning early
 * when the lengths differ (the obvious `Buffer.from(...).length !== ...` shape)
 * is a length oracle: the response time tells an attacker how long the expected
 * token is, which is exactly the half of the secret a length-safe compare is
 * supposed to hide. `compare` is injectable so a test can assert the digest
 * path is taken regardless of input lengths.
 */
export function constantTimeEqual(
  presented: string,
  expected: string,
  compare: (a: Buffer, b: Buffer) => boolean = timingSafeEqual
): boolean {
  const a = createHash('sha256').update(presented, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return compare(a, b);
}
