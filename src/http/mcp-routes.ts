/**
 * MCP streamable-HTTP handlers (E3.4 and G6): the dataDomain face (`/mcp`) and
 * the read-only runtime tool face (`/api/mcp`). Both feed the same
 * transport-agnostic JSON-RPC handler as their stdio siblings.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 fourth slice).
 * Route registrations and preHandler gates stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { createDataDomainMcpHandler, JSONRPC_VERSION, type DataDomainMcpActor } from '../dataDomain/mcp.js';
import { createRuntimeToolsMcpHandler, RUNTIME_MCP_PROTOCOL_VERSION, type RuntimeMcpActor } from '../mcp/runtime-tools.js';
import { constantTimeEqual, error } from './route-support.js';
export function createDataDomainMcpRoutes(deps: HttpDeps, ctx: { mcp: NonNullable<HttpDeps['dataDomainMcp']>; dataDomainStore: NonNullable<HttpDeps['dataDomainStore']>; actorHeader: string }) {
  const { mcp, dataDomainStore, actorHeader } = ctx;
  return {
    discovery: async () => ({
      jsonrpc: JSONRPC_VERSION,
      protocolVersion: '2025-06-18',
      capabilities: { resources: {}, tools: {} },
      serverInfo: { name: 'zeus-dataDomain', version: deps.version ?? '0.1.0' },
    }),
    rpc: async (request: FastifyRequest, reply: FastifyReply) => {
      const raw = request.body;
      let message: unknown;
      if (typeof raw === 'string') {
        try {
          message = JSON.parse(raw);
        } catch {
          return error(reply, 400, 'invalid_json', 'request body must be a JSON-RPC object');
        }
      } else {
        message = raw;
      }
      // Session-scoped actor: the host names the caller via a header; a client
      // can only narrow the host whitelist, never widen it.
      const actorHeaderValue = request.headers[actorHeader];
      const actor: DataDomainMcpActor | undefined =
        typeof actorHeaderValue === 'string' && actorHeaderValue.trim() !== ''
          ? { name: actorHeaderValue.trim() }
          : undefined;
      const handle = createDataDomainMcpHandler({
        store: dataDomainStore,
        dataDomainIds: mcp.dataDomainIds,
        ...(actor ? { actor } : {}),
        ...(deps.log ? { log: deps.log } : {}),
      });
      const response = await handle(message);
      reply.type('application/json; charset=utf-8');
      return response ?? {};
    },
  };
}
export function createRuntimeMcpRoutes(deps: HttpDeps, ctx: { operatorToken: string; memoryServiceTokens: HttpDeps['memoryServiceTokens'] }) {
  const { operatorToken, memoryServiceTokens } = ctx;
  return {
    discovery: async () => ({
      jsonrpc: JSONRPC_VERSION,
      protocolVersion: RUNTIME_MCP_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'zeus-runtime', version: deps.version ?? '0.1.0' },
    }),
    rpc: async (request: FastifyRequest, reply: FastifyReply) => {
      // Authn: operator bearer token or a memory service token, both compared
      // constant-time; anything else is a 401 challenge. Authz is per tool
      // inside the handler (actor kind), not per route: one endpoint serves
      // both identities, and the tools say which identity they accept.
      const header = request.headers.authorization ?? '';
      const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
      let actor: RuntimeMcpActor | undefined;
      if (presented && constantTimeEqual(presented, operatorToken)) {
        actor = { kind: 'operator' };
      } else if (presented && memoryServiceTokens) {
        for (const [namespace, token] of Object.entries(memoryServiceTokens)) {
          if (constantTimeEqual(presented, token)) {
            actor = { kind: 'memory-consumer', namespace };
            break;
          }
        }
      }
      if (actor === undefined) {
        await reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized' });
        return;
      }
      const raw = request.body;
      let message: unknown;
      if (typeof raw === 'string') {
        try {
          message = JSON.parse(raw);
        } catch {
          return error(reply, 400, 'invalid_json', 'request body must be a JSON-RPC object');
        }
      } else {
        message = raw;
      }
      const handle = createRuntimeToolsMcpHandler({
        actor,
        ...(deps.memoryStore ? { memoryStore: deps.memoryStore } : {}),
        ...(deps.traceExporter ? { traceExporter: deps.traceExporter } : {}),
        ...(deps.memoryServiceAudit ? { memoryServiceAudit: deps.memoryServiceAudit } : {}),
        ...(deps.log ? { log: deps.log } : {}),
      });
      const response = await handle(message);
      reply.type('application/json; charset=utf-8');
      return response ?? {};
    },
  };
}
