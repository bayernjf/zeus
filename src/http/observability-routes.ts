/**
 * Observability HTTP handlers: trace query, eval-run query, audit summary and
 * trail, Prometheus scrape and metrics history. Every handler is read-only over
 * the store it is bound to.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { MAX_QUERY_LIMIT, queryTraceTrees } from '../observability/trace-query.js';
import { MAX_EVAL_RUN_QUERY_LIMIT, queryEvalRuns } from '../evals/runs-store.js';
import { PROMETHEUS_CONTENT_TYPE, renderPrometheusMetrics } from '../observability/prometheus.js';
import { readAuditLog } from '../dispatch/audit.js';
import { AUDIT_DECISIONS, type AuditDecision, type AuditEntry } from '../dispatch/dispatcher.js';
import { constantTimeEqual, error, isNonEmptyString, parsePositiveInt } from './route-support.js';
export function createTraceRoutes(_deps: HttpDeps, ctx: { traceExporter: NonNullable<HttpDeps['traceExporter']> }) {
  const { traceExporter } = ctx;
  return {
    listTraceTrees: async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as Record<string, string | undefined>;
      const param = (name: string): string | undefined => {
        const v = q[name];
        return v === undefined || v === '' ? undefined : v;
      };
      const from = param('from');
      const to = param('to');
      if (from !== undefined && Number.isNaN(Date.parse(from))) {
        return error(reply, 400, 'invalid_request', 'from must be an ISO timestamp');
      }
      if (to !== undefined && Number.isNaN(Date.parse(to))) {
        return error(reply, 400, 'invalid_request', 'to must be an ISO timestamp');
      }
      const microsOk = (v: string | undefined): boolean => {
        if (v === undefined) return true;
        const n = Number(v);
        return Number.isInteger(n) && n >= 0;
      };
      const minCostRaw = param('min_cost_micros');
      const maxCostRaw = param('max_cost_micros');
      if (!microsOk(minCostRaw)) return error(reply, 400, 'invalid_request', 'min_cost_micros must be a non-negative integer');
      if (!microsOk(maxCostRaw)) return error(reply, 400, 'invalid_request', 'max_cost_micros must be a non-negative integer');
      const limitRaw = param('limit');
      if (limitRaw !== undefined) {
        const n = Number(limitRaw);
        if (!Number.isInteger(n) || n < 1) return error(reply, 400, 'invalid_request', 'limit must be a positive integer');
      }
      const agent = param('agent');
      const traceId = param('trace_id');
      const trees = await traceExporter.readBack();
      return queryTraceTrees(trees, {
        ...(agent !== undefined ? { agent } : {}),
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
        ...(minCostRaw !== undefined ? { minCostMicros: Number(minCostRaw) } : {}),
        ...(maxCostRaw !== undefined ? { maxCostMicros: Number(maxCostRaw) } : {}),
        ...(traceId !== undefined ? { traceId } : {}),
        ...(limitRaw !== undefined ? { limit: Math.min(Number(limitRaw), MAX_QUERY_LIMIT) } : {}),
      });
    },
  };
}
export function createEvalRunRoutes(_deps: HttpDeps, ctx: { evalRunsStore: NonNullable<HttpDeps['evalRunsStore']> }) {
  const { evalRunsStore } = ctx;
  return {
    listEvalRuns: async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as Record<string, string | undefined>;
      const param = (name: string): string | undefined => {
        const v = q[name];
        return v === undefined || v === '' ? undefined : v;
      };
      const from = param('from');
      const to = param('to');
      if (from !== undefined && Number.isNaN(Date.parse(from))) {
        return error(reply, 400, 'invalid_request', 'from must be an ISO timestamp');
      }
      if (to !== undefined && Number.isNaN(Date.parse(to))) {
        return error(reply, 400, 'invalid_request', 'to must be an ISO timestamp');
      }
      const limitRaw = param('limit');
      if (limitRaw !== undefined) {
        const n = Number(limitRaw);
        if (!Number.isInteger(n) || n < 1) return error(reply, 400, 'invalid_request', 'limit must be a positive integer');
      }
      const suite = param('suite');
      const model = param('model');
      const runId = param('run_id');
      const runs = await evalRunsStore.readBack();
      return queryEvalRuns(runs, {
        ...(suite !== undefined ? { suite } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(runId !== undefined ? { runId } : {}),
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
        ...(limitRaw !== undefined ? { limit: Math.min(Number(limitRaw), MAX_EVAL_RUN_QUERY_LIMIT) } : {}),
      });
    },
  };
}
export function createAuditRoutes(deps: HttpDeps, ctx: { log: NonNullable<HttpDeps['log']>; now: () => Date; maxAge: number }) {
  const { log, now, maxAge } = ctx;
  return {
    auditSummary: async (_request: FastifyRequest, reply: FastifyReply) => {
      const generatedAt = now().toISOString();
      let entries: AuditEntry[] = [];
      if (deps.auditFile) {
        try {
          entries = readAuditLog(deps.auditFile, { limit: 1000 });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
            // The body stays generic: corruption messages and raw fs errors
            // (EACCES, ...) carry the dataDomain-local absolute audit path, which goes
            // to the server log instead of crossing the HTTP boundary.
            log('audit-trail-unreadable', e instanceof Error ? e.message : String(e), { file: deps.auditFile });
            return error(reply, 500, 'audit_unreadable', 'audit trail is not readable');
          }
        }
      }
      const byDecision: Record<string, number> = {};
      let earliest: string | null = null;
      let latest: string | null = null;
      for (const entry of entries) {
        byDecision[entry.decision] = (byDecision[entry.decision] ?? 0) + 1;
        if (earliest === null || entry.ts < earliest) earliest = entry.ts;
        if (latest === null || entry.ts > latest) latest = entry.ts;
      }
      reply.header('Cache-Control', `public, max-age=${maxAge}`);
      reply.type('application/json; charset=utf-8');
      return {
        issuer: 'zeus',
        generatedAt,
        window: { events: entries.length, ...(earliest !== null ? { earliest } : {}), ...(latest !== null ? { latest } : {}) },
        byDecision,
      };
    },
    auditTrail: async (request: FastifyRequest, reply: FastifyReply) => {
      const query = request.query as {
        runId?: unknown; executor?: unknown; decision?: unknown; limit?: unknown;
      };
      if (query.decision !== undefined && !AUDIT_DECISIONS.includes(query.decision as AuditDecision)) {
        return error(reply, 400, 'invalid_request', `query.decision must be one of ${AUDIT_DECISIONS.join(', ')}`);
      }
      if (query.runId !== undefined && !isNonEmptyString(query.runId)) {
        return error(reply, 400, 'invalid_request', 'query.runId must be a string');
      }
      if (query.executor !== undefined && !isNonEmptyString(query.executor)) {
        return error(reply, 400, 'invalid_request', 'query.executor must be a string');
      }
      const limit = query.limit === undefined ? undefined : parsePositiveInt(query.limit);
      if (query.limit !== undefined && limit === undefined) {
        return error(reply, 400, 'invalid_request', 'query.limit must be a positive integer');
      }
      try {
        const entries = readAuditLog(deps.auditFile!, {
          ...(isNonEmptyString(query.runId) ? { runId: query.runId } : {}),
          ...(isNonEmptyString(query.executor) ? { executor: query.executor } : {}),
          ...(query.decision !== undefined ? { decision: query.decision as AuditDecision } : {}),
          ...(limit !== undefined ? { limit } : {}),
        });
        return { file: deps.auditFile, entries };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { file: deps.auditFile, entries: [] };
        log('audit-trail-unreadable', e instanceof Error ? e.message : String(e), { file: deps.auditFile ?? null });
        return error(reply, 500, 'audit_unreadable', 'audit trail is not readable');
      }
    },
  };
}
export function createMetricsRoutes(deps: HttpDeps, ctx: { metricsToken: string | undefined; log: NonNullable<HttpDeps['log']> }) {
  const { metricsToken, log } = ctx;
  return {
    prometheus: async (request: FastifyRequest, reply: FastifyReply) => {
      if (metricsToken) {
        const header = request.headers.authorization ?? '';
        const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!presented || !constantTimeEqual(presented, metricsToken)) {
          return reply
            .code(401)
            .header('WWW-Authenticate', presented ? 'Bearer error="invalid_token"' : 'Bearer')
            .send({ error: 'unauthorized' });
        }
      }
      const body = renderPrometheusMetrics(deps.metrics!.snapshot(), {
        ...(deps.version ? { version: deps.version } : {}),
      });
      return reply.type(PROMETHEUS_CONTENT_TYPE).send(body);
    },
    history: async (_request: FastifyRequest, reply: FastifyReply) => {
      try {
        return await deps.metricsHistory!.read();
      } catch (e) {
        // Raw fs/parse errors (EISDIR, a torn index line, ...) may carry the
        // local history path; answer generically and keep the detail server-side.
        log('metrics-history-unreadable', e instanceof Error ? e.message : String(e));
        return error(reply, 500, 'metrics_history_unreadable', 'metrics history is not readable');
      }
    },
  };
}
