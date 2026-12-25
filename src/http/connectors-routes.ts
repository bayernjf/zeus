/**
 * Connector face HTTP handlers (E7): list/read declarations (tokens always
 * redacted), declare, run the MCP handshake, revoke and invoke a discovered
 * tool through the minimum-privilege boundary.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 third slice).
 * Route registrations and preHandler auth stay in `server.ts`.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import { ConnectorError } from '../mcp/connectors.js';
import type { ConnectorStatus } from '../mcp/types.js';
import { error, isNonEmptyString, mapConnectorError, redactConnector } from './route-support.js';

const CONNECTOR_STATUSES: ConnectorStatus[] = ['declared', 'connected', 'revoked'];

export async function listConnectors(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { status?: unknown };
  if (query.status !== undefined && !CONNECTOR_STATUSES.includes(query.status as ConnectorStatus)) {
    return error(reply, 400, 'invalid_request', `query.status must be one of ${CONNECTOR_STATUSES.join(', ')}`);
  }
  return {
    connectors: deps.connectorRegistry!
      .list(query.status as ConnectorStatus | undefined)
      .map(redactConnector),
  };
}

export async function getConnector(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const record = deps.connectorRegistry!.get(id);
  if (!record) return error(reply, 404, 'not_found', `unknown connector: ${id}`);
  return redactConnector(record);
}

export async function declareConnector(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as {
    id?: unknown; name?: unknown; endpoint?: unknown; permissions?: unknown; token?: unknown;
    command?: unknown; args?: unknown; env?: unknown;
    envAllowList?: unknown; maxWallSeconds?: unknown;
  };
  if (!isNonEmptyString(body.id)) {
    return error(reply, 400, 'invalid_request', 'body.id is required');
  }
  if (!isNonEmptyString(body.name)) {
    return error(reply, 400, 'invalid_request', 'body.name is required');
  }
  if (!(Array.isArray(body.permissions) && body.permissions.every(c => typeof c === 'string'))) {
    return error(reply, 400, 'invalid_request', 'body.permissions must be an array of permission claims');
  }
  if (body.token !== undefined && !isNonEmptyString(body.token)) {
    return error(reply, 400, 'invalid_request', 'body.token must be a string');
  }
  const hasEndpoint = isNonEmptyString(body.endpoint);
  const hasCommand = isNonEmptyString(body.command);
  if (!hasEndpoint && !hasCommand) {
    return error(reply, 400, 'invalid_request', 'one of body.endpoint (http) or body.command (stdio) is required');
  }
  if (hasEndpoint && hasCommand) {
    return error(reply, 400, 'invalid_request', 'body.endpoint and body.command are mutually exclusive');
  }
  if (body.args !== undefined && !(Array.isArray(body.args) && body.args.every(a => typeof a === 'string'))) {
    return error(reply, 400, 'invalid_request', 'body.args must be an array of strings');
  }
  if (body.env !== undefined && !(typeof body.env === 'object' && body.env !== null
    && Object.entries(body.env).every(([k, v]) => typeof k === 'string' && typeof v === 'string'))) {
    return error(reply, 400, 'invalid_request', 'body.env must be an object of string values');
  }
  if (body.envAllowList !== undefined
    && !(Array.isArray(body.envAllowList)
      && body.envAllowList.every(v => typeof v === 'string' && v.trim().length > 0))) {
    return error(reply, 400, 'invalid_request', 'body.envAllowList must be an array of non-empty strings');
  }
  if (body.maxWallSeconds !== undefined
    && !(typeof body.maxWallSeconds === 'number'
      && Number.isFinite(body.maxWallSeconds) && body.maxWallSeconds > 0)) {
    return error(reply, 400, 'invalid_request', 'body.maxWallSeconds must be a finite positive number');
  }
  try {
    const record = deps.connectorRegistry!.declare({
      id: body.id,
      name: body.name,
      ...(hasEndpoint ? { endpoint: body.endpoint as string } : {}),
      ...(hasCommand
        ? {
            command: body.command as string,
            ...(Array.isArray(body.args) ? { args: body.args } : {}),
            ...(body.env ? { env: body.env as Record<string, string> } : {}),
            ...(Array.isArray(body.envAllowList) ? { envAllowList: body.envAllowList as string[] } : {}),
            ...(typeof body.maxWallSeconds === 'number' ? { maxWallSeconds: body.maxWallSeconds } : {}),
          }
        : {}),
      permissions: body.permissions,
      ...(isNonEmptyString(body.token) ? { token: body.token } : {}),
    });
    return reply.code(201).send(redactConnector(record));
  } catch (e) {
    return mapConnectorError(reply, e, 400);
  }
}

export async function connectConnector(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  try {
    const record = await deps.connectorRegistry!.connect(id);
    return redactConnector(record);
  } catch (e) {
    return mapConnectorError(reply, e, 502);
  }
}

export async function revokeConnector(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  try {
    return redactConnector(deps.connectorRegistry!.revoke(id));
  } catch (e) {
    return mapConnectorError(reply, e, 400);
  }
}

export async function callConnectorTool(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id, name } = request.params as { id: string; name: string };
  const body = (request.body ?? {}) as { arguments?: unknown };
  if (body.arguments !== undefined && (typeof body.arguments !== 'object' || body.arguments === null || Array.isArray(body.arguments))) {
    return error(reply, 400, 'invalid_request', 'body.arguments must be an object');
  }
  try {
    const result = await deps.connectorRegistry!.callTool(id, name, body.arguments as Record<string, unknown> | undefined);
    return { result };
  } catch (e) {
    if (e instanceof ConnectorError) return mapConnectorError(reply, e, 400);
    return mapConnectorError(reply, e, 502);
  }
}
