/**
 * Minimal MCP stdio bridge for the apollo control plane.
 *
 * This is deliberately protocol-direct (newline-delimited JSON-RPC 2.0) rather
 * than an SDK wrapper: the kernel must keep zero new runtime dependencies, and
 * the bridge is a thin, testable adapter over the same bearer HTTP surface the
 * CLI uses. Only migrated apollo tools are advertised; product tools stay out
 * until their capabilities move.
 */
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { guardedFetch } from './util/outbound-dns.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type ToolArgs = Record<string, unknown>;

type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  method: 'GET' | 'POST';
  path: (args: ToolArgs) => string;
  query?: (args: ToolArgs) => Record<string, string>;
  body?: (args: ToolArgs) => unknown;
  readOnly: boolean;
};

const id = (args: ToolArgs): string => String(args.taskId ?? args.id ?? '');
const taskId = { taskId: { type: 'string', description: 'Apollo task id.' } };
const runId = { runId: { type: 'string', description: 'Apollo run id.' } };
const stepSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: { type: 'string' },
    roleId: { type: 'string' },
    prompt: { type: 'string' },
    requiresApproval: { type: 'boolean' },
    dependsOn: { type: 'array', items: { type: 'string' } },
  },
};
const taskSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    organizationId: { type: 'string' },
    title: { type: 'string' },
    runtimeId: { type: 'string' },
    instruction: { type: 'string' },
    objective: { type: 'string' },
    roleId: { type: 'string' },
    teamId: { type: 'string' },
    baseRepo: { type: 'string' },
    baseRef: { type: 'string' },
    baseCommit: { type: 'string' },
    idempotencyKey: { type: 'string' },
    priority: { type: 'string', enum: ['low', 'normal', 'high', 'urgent'] },
    pipeline: {
      type: 'object',
      additionalProperties: true,
      properties: {
        executionMode: { type: 'string', enum: ['serial', 'dag'] },
        maxConcurrency: { type: 'number' },
        steps: { type: 'array', items: stepSchema },
      },
      required: ['steps'],
    },
  },
  required: ['organizationId', 'title', 'runtimeId', 'instruction'],
};

const tool = (
  name: string,
  description: string,
  method: ToolDef['method'],
  path: ToolDef['path'],
  extra: Partial<ToolDef> = {},
): ToolDef => {
  const schema = extra.inputSchema ?? {};
  return {
    name,
    description,
    method,
    path,
    readOnly: method === 'GET',
    ...extra,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      ...schema,
      properties: { ...((schema as { properties?: object }).properties ?? {}) },
    },
  };
};

export const MCP_TOOLS: ToolDef[] = [
  tool('apollo_list_roles', 'List Apollo roles.', 'GET', () => '/api/v1/apollo/roles'),
  tool('apollo_get_role', 'Read one Apollo role by id.', 'GET', args => `/api/v1/apollo/roles/${encodeURIComponent(id(args))}`, { inputSchema: { properties: { id: { type: 'string' } }, required: ['id'] } }),
  tool('apollo_list_teams', 'List Apollo teams.', 'GET', () => '/api/v1/apollo/teams'),
  tool('apollo_get_team', 'Read one Apollo team by id.', 'GET', args => `/api/v1/apollo/teams/${encodeURIComponent(id(args))}`, { inputSchema: { properties: { id: { type: 'string' } }, required: ['id'] } }),
  tool('apollo_list_team_tasks', 'List tasks bound to a team.', 'GET', args => `/api/v1/apollo/teams/${encodeURIComponent(id(args))}/tasks`, { inputSchema: { properties: { teamId: { type: 'string' } }, required: ['teamId'] } }),
  tool('apollo_list_tasks', 'List Apollo tasks, optionally by organization.', 'GET', () => '/api/v1/apollo/tasks', { query: args => (typeof args.organizationId === 'string' ? { organizationId: args.organizationId } : {}) }),
  tool('apollo_get_task', 'Read one Apollo task.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_create_task', 'Create an Apollo task, optionally with a serial or DAG pipeline.', 'POST', () => '/api/v1/apollo/tasks', { inputSchema: taskSchema, body: args => args }),
  tool('apollo_cancel_task', 'Cancel a pending or running Apollo task.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/cancel`, { inputSchema: { properties: { ...taskId, note: { type: 'string' } }, required: ['taskId'] }, body: args => (typeof args.note === 'string' ? { note: args.note } : {}) }),
  tool('apollo_list_handoffs', 'List step handoff receipts for a task.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/handoffs`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_get_pipeline', 'Read a task pipeline and step results.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_execute_pipeline', 'Execute a task serial pipeline.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline/execute`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_execute_dag', 'Execute a task DAG pipeline with the migrated serial scheduler.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline/dag`, { inputSchema: { properties: { ...taskId, maxConcurrency: { type: 'number' } }, required: ['taskId'] }, body: args => (typeof args.maxConcurrency === 'number' ? { maxConcurrency: args.maxConcurrency } : {}) }),
  tool('apollo_approve_pipeline', 'Approve the step currently awaiting review.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline/approve`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_reject_pipeline', 'Reject the step currently awaiting review and return the task to pending.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline/reject`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_retry_pipeline', 'Retry a failed serial pipeline, keeping completed prefix commits.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline/retry`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_rerun_pipeline', 'Rerun a completed pipeline and preserve previousRun evidence.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/pipeline/rerun`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_execute_parallel', 'Run one bounded parallel lane per team role and report file conflicts.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/parallel/execute`, { inputSchema: { properties: { ...taskId, maxConcurrency: { type: 'number' } }, required: ['taskId'] }, body: args => (typeof args.maxConcurrency === 'number' ? { maxConcurrency: args.maxConcurrency } : {}) }),
  tool('apollo_select_final_lane', 'Select an accepted parallel lane as the task final deliverable.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/final-lane`, { inputSchema: { properties: { ...taskId, runId: { type: 'string' } }, required: ['taskId', 'runId'] }, body: args => ({ runId: args.runId }) }),
  tool('apollo_get_coordinator', 'Read a coordinator summary: steps, blockers, handoffs and owner output.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/coordinator`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_plan_coordinator', 'Plan a team pipeline from roster and handoffs.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/coordinator/plan`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_apply_coordinator', 'Apply a planned team pipeline as the human gate.', 'POST', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/coordinator/apply`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_get_budget', 'Read role and team budget status for a task.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/budget`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_export_task', 'Export task evidence: task, pipeline, runs, events, handoffs and totals.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/export`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_list_runs', 'List runs recorded for a task.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}/runs`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
  tool('apollo_get_run', 'Read one run.', 'GET', args => `/api/v1/apollo/runs/${encodeURIComponent(id(args))}`, { inputSchema: { properties: runId, required: ['runId'] } }),
  tool('apollo_accept_run', 'Accept a run under review, optionally pinning reviewed files.', 'POST', args => `/api/v1/apollo/runs/${encodeURIComponent(id(args))}/accept`, { inputSchema: { properties: { ...runId, files: { type: 'array', items: { type: 'string' } } }, required: ['runId'] }, body: args => (Array.isArray(args.files) ? { files: args.files } : {}) }),
  tool('apollo_reject_run', 'Reject a run under review.', 'POST', args => `/api/v1/apollo/runs/${encodeURIComponent(id(args))}/reject`, { inputSchema: { properties: { ...runId, resetTo: { type: 'string' }, note: { type: 'string' } }, required: ['runId'] }, body: args => Object.fromEntries(Object.entries({ resetTo: args.resetTo, note: args.note }).filter(([, value]) => typeof value === 'string')) }),
  tool('apollo_list_audit', 'List audit entries, optionally filtered by run, executor, decision or limit.', 'GET', () => '/api/audit', {
    query: args => Object.fromEntries(Object.entries({ runId: args.runId, executor: args.executor, decision: args.decision, limit: args.limit }).filter(([, value]) => typeof value === 'string' || typeof value === 'number').map(([key, value]) => [key, String(value)])),
    inputSchema: { properties: { runId: { type: 'string' }, executor: { type: 'string' }, decision: { type: 'string' }, limit: { type: 'number' } } },
  }),
];

export type McpBridgeOptions = {
  input: Readable;
  output: Writable;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: unknown };
type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

function write(output: Writable, message: unknown): void {
  output.write(`${JSON.stringify(message)}\n`);
}


function errorRpc(idValue: RpcRequest['id'], code: number, message: string): unknown {
  return { jsonrpc: '2.0', id: idValue ?? null, error: { code, message } };
}

function okRpc(idValue: RpcRequest['id'], result: unknown): unknown {
  return { jsonrpc: '2.0', id: idValue ?? null, result };
}

function toolByName(name: unknown): ToolDef | undefined {
  return typeof name === 'string' ? MCP_TOOLS.find(candidate => candidate.name === name) : undefined;
}

async function callTool(def: ToolDef, args: ToolArgs, baseUrl: string, token: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<ToolResult> {
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${def.path(args)}`);
  for (const [key, value] of Object.entries(def.query?.(args) ?? {})) url.searchParams.set(key, value);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const body = def.body?.(args);
  if (def.method === 'POST') headers['content-type'] = 'application/json';
  try {
    const response = await fetchImpl(url, {
      method: def.method,
      headers,
      ...(def.method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let payload: unknown = text;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      // Non-JSON upstream bodies are returned verbatim; the caller still sees status.
    }
    if (!response.ok) {
      return { content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }], isError: true };
    }
    return { content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }] };
  } catch (error) {
    return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
  }
}

export async function runMcpServer(options: McpBridgeOptions): Promise<void> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? guardedFetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const baseUrl = env.ZEUS_MCP_BASE_URL ?? env.ZEUS_BASE_URL ?? `http://127.0.0.1:${env.ZEUS_PORT ?? '8787'}`;
  const token = env.ZEUS_MCP_TOKEN ?? env.ZEUS_INTERNAL_TOKEN ?? '';
  const lines = createInterface({ input: options.input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let request: RpcRequest;
    try {
      request = JSON.parse(line) as RpcRequest;
    } catch {
      write(options.output, errorRpc(null, -32700, 'parse error'));
      continue;
    }
    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      write(options.output, errorRpc(request.id, -32600, 'invalid request'));
      continue;
    }
    if (request.method === 'initialize') {
      const requested = (request.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
      write(options.output, okRpc(request.id, {
        protocolVersion: typeof requested === 'string' ? requested : MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'zeus-apollo', version: '1.0.0' },
      }));
      continue;
    }
    if (request.method === 'notifications/initialized' || request.method === 'initialized') continue;
    if (request.method === 'ping') {
      write(options.output, okRpc(request.id, {}));
      continue;
    }
    if (request.method === 'tools/list') {
      write(options.output, okRpc(request.id, {
        tools: MCP_TOOLS.map(def => ({ name: def.name, description: def.description, inputSchema: def.inputSchema, annotations: { readOnlyHint: def.readOnly } })),
      }));
      continue;
    }
    if (request.method === 'tools/call') {
      const params = (request.params ?? {}) as { name?: unknown; arguments?: unknown };
      const def = toolByName(params.name);
      if (!def) {
        write(options.output, okRpc(request.id, { content: [{ type: 'text', text: `unknown tool: ${String(params.name)}` }], isError: true }));
        continue;
      }
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments as ToolArgs : {};
      write(options.output, okRpc(request.id, await callTool(def, args, baseUrl, token, fetchImpl, timeoutMs)));
      continue;
    }
    write(options.output, errorRpc(request.id, -32601, `method not found: ${request.method}`));
  }
}

export type { Json };
