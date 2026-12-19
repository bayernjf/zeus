/**
 * Minimal MCP stdio bridge for zeus: the apollo control plane plus the Apollo
 * delivery board.
 *
 * This is deliberately protocol-direct (newline-delimited JSON-RPC 2.0) rather
 * than an SDK wrapper: the kernel must keep zero new runtime dependencies, and
 * the bridge is a thin, testable adapter over the same bearer HTTP surface the
 * CLI uses. Every advertised tool maps onto an existing service route, so the
 * board's validation, scope checks, state machine and audit stay in zeus; the
 * bridge owns no state and never talks to SQLite. Destructive or human-gated
 * routes (card deletion, review accept/reject) are intentionally not mapped —
 * see the `zeus:board:*` scope split discussion.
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
  method: 'GET' | 'POST' | 'PATCH';
  path: (args: ToolArgs) => string;
  query?: (args: ToolArgs) => Record<string, string>;
  body?: (args: ToolArgs) => unknown;
  readOnly: boolean;
};

const id = (args: ToolArgs): string => String(args.taskId ?? args.id ?? '');
const taskId = { taskId: { type: 'string', description: 'Apollo task id.' } };
const boardTaskId = {
  taskId: {
    type: 'string',
    description: 'Apollo delivery board card id (six-column kanban), as returned by board_create_task or board_get_task.',
  },
};
const BOARD_MOVE_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked'] as const;
const BOARD_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done'] as const;
/** Owner/origin can be an `@ref` string or a `{type,id,name}` object; the
 *  service normalizes both. `@agent:<profileId>` is the agent form. */
const participantRefSchema = {
  oneOf: [
    { type: 'string' },
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        type: { type: 'string', enum: ['human', 'agent', 'role', 'team'] },
        id: { type: 'string' },
        name: { type: 'string' },
      },
      required: ['type', 'id'],
    },
  ],
};
const nullableParticipantRefSchema = {
  oneOf: [...participantRefSchema.oneOf, { type: 'null' }],
};
const pickDefined = (args: ToolArgs, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).filter(([key, value]) => keys.includes(key) && value !== undefined));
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
  tool('apollo_list_tasks', 'List legacy Apollo orchestration tasks (not kanban cards), optionally by organization. For delivery board cards use board_get_task.', 'GET', () => '/api/v1/apollo/tasks', { query: args => (typeof args.organizationId === 'string' ? { organizationId: args.organizationId } : {}) }),
  tool('apollo_get_task', 'Read one legacy Apollo orchestration task (not a kanban card). For a board card use board_get_task.', 'GET', args => `/api/v1/apollo/tasks/${encodeURIComponent(id(args))}`, { inputSchema: { properties: taskId, required: ['taskId'] } }),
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
  // --- Apollo delivery board: thin typed tools over /api/v1/board/* ----------
  // Every tool maps 1:1 onto an existing board route, so validation, scopes,
  // the six-column state machine and audit all stay in the board service.
  // Destructive or human-gated routes (DELETE /tasks/:id, review accept and
  // reject) are deliberately not mapped; a Chat agent should not be able to
  // settle a card without the human gate.
  tool(
    'board_list_participants',
    'List who can be assigned on the Apollo delivery board (humans and agent employees). Call this before board_create_task to obtain a valid assignee `@ref` such as `@agent:<profileId>`.',
    'GET',
    () => '/api/v1/board/participants',
    {
      query: args => (typeof args.organizationId === 'string' && args.organizationId ? { organizationId: args.organizationId } : {}),
      inputSchema: { properties: { organizationId: { type: 'string', description: 'Restrict the roster to one organization.' } } },
    },
  ),
  tool(
    'board_search_tasks',
    'Search Apollo delivery board cards. `q` is matched case-insensitively across id, title, description, acceptance, repo, clientRef and evidence; all whitespace-separated terms must appear. Optional status / assignee / organizationId narrow the set. Results are newest-updated first when `q` is present; default limit 50, max 100.',
    'GET',
    () => '/api/v1/board/tasks',
    {
      query: args => {
        const out: Record<string, string> = {};
        if (typeof args.q === 'string' && args.q.trim()) out.q = args.q.trim();
        if (typeof args.organizationId === 'string' && args.organizationId.trim()) out.organizationId = args.organizationId.trim();
        if (typeof args.status === 'string' && args.status) out.status = args.status;
        if (typeof args.assignee === 'string' && args.assignee.trim()) out.assignee = args.assignee.trim();
        out.limit = String(typeof args.limit === 'number' ? args.limit : 50);
        return out;
      },
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          q: { type: 'string', description: 'Search terms (all whitespace-separated terms must match).' },
          status: { type: 'string', enum: [...BOARD_STATUSES], description: 'Restrict to one board column.' },
          assignee: { type: 'string', description: 'Assignee id, staffId or name, with optional @agent:/@human: prefix.' },
          organizationId: { type: 'string', description: 'Restrict to one organization.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum cards to return (default 50).' },
        },
      },
    },
  ),
  tool(
    'board_create_task',
    'Create a card on the Apollo delivery board (six-column kanban). Only `title` is required; a card with an assignee lands in todo, otherwise backlog. This tool does not choose a starting status and cannot create a card in `done`; humans settle review. Pass `clientRef` (unique per organization) to make retries idempotent: replaying the same key returns the existing card with `duplicate: true` instead of creating another card.',
    'POST',
    () => '/api/v1/board/tasks',
    {
      body: args => pickDefined(args, ['title', 'description', 'acceptance', 'repo', 'assignee', 'origin', 'organizationId', 'dependsOn', 'clientRef']),
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string', description: 'Card title.' },
          description: { type: 'string', description: 'Card body: what to build and why.' },
          acceptance: { type: 'string', description: 'Definition of done, checked at review.' },
          repo: { type: 'string', description: 'Repository path this card runs in; board_run_task defaults to it.' },
          assignee: { ...participantRefSchema, description: 'Who owns the card: `@ref` string (e.g. `@agent:doubao`) or {type,id,name}.' },
          origin: { ...participantRefSchema, description: 'Who/what the card came from, e.g. the agent that noticed the work. Describes provenance, not permissions.' },
          organizationId: { type: 'string', description: 'Owning organization.' },
          dependsOn: { type: 'array', items: { type: 'string' }, description: 'Ids of cards that must finish first.' },
          clientRef: { type: 'string', description: 'Optional idempotency key, unique per organization (max 200 chars).' },
        },
        required: ['title'],
      },
    },
  ),
  tool(
    'board_get_task',
    'Read one Apollo delivery board card: its column, assignee, acceptance, evidence and diagnostics. Not the legacy apollo orchestration task (that is apollo_get_task).',
    'GET',
    args => `/api/v1/board/tasks/${encodeURIComponent(id(args))}`,
    { inputSchema: { properties: boardTaskId, required: ['taskId'] } },
  ),
  tool(
    'board_update_task',
    'Edit an Apollo delivery board card: title, description, acceptance, repo or assignee. Sending null clears the field. Moving the card between columns is board_move_task, not this tool.',
    'PATCH',
    args => `/api/v1/board/tasks/${encodeURIComponent(id(args))}`,
    {
      body: args => pickDefined(args, ['title', 'description', 'acceptance', 'repo', 'assignee']),
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          taskId: boardTaskId.taskId,
          title: { type: 'string' },
          description: { type: ['string', 'null'], description: 'null clears it.' },
          acceptance: { type: ['string', 'null'], description: 'null clears it.' },
          repo: { type: ['string', 'null'], description: 'null clears it.' },
          assignee: { ...nullableParticipantRefSchema, description: 'null unassigns.' },
        },
        required: ['taskId'],
      },
    },
  ),
  tool(
    'board_move_task',
    'Move an Apollo delivery board card between working columns (backlog, todo, in_progress, in_review, blocked). Unassigned cards with no run are personal tracking notes and accept any working-column status; assigned or executed cards follow the strict workflow and illegal edges return BOARD_CONFLICT. `done` is not accepted here: review settlement is a human gate (operator/admin only).',
    'POST',
    args => `/api/v1/board/tasks/${encodeURIComponent(id(args))}/move`,
    {
      body: args => ({ status: args.status }),
      inputSchema: {
        properties: {
          ...boardTaskId,
          status: { type: 'string', enum: [...BOARD_MOVE_STATUSES], description: 'Target column (not `done`).' },
        },
        required: ['taskId', 'status'],
      },
    },
  ),
  tool(
    'board_add_comment',
    'Leave a message on an Apollo delivery board card. Use authorKind `agent` with the agent employee id when speaking as a worker, so the thread shows who said it.',
    'POST',
    args => `/api/v1/board/tasks/${encodeURIComponent(id(args))}/comments`,
    {
      body: args => pickDefined(args, ['content', 'authorKind', 'authorId', 'authorName']),
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          taskId: boardTaskId.taskId,
          content: { type: 'string', description: 'Comment text (non-empty, bounded by the service).' },
          authorKind: { type: 'string', enum: ['human', 'agent'], description: 'Defaults to human.' },
          authorId: { type: 'string', description: 'Employee id, staff id or name; used to resolve the display name for agents.' },
          authorName: { type: 'string', description: 'Explicit display name; overrides roster lookup.' },
        },
        required: ['taskId', 'content'],
      },
    },
  ),
  tool(
    'board_run_task',
    'Dispatch a run for an Apollo delivery board card. The run stays subject to the card repo, assignee and the service-side review gate — this only starts it and cannot disable review. `repo` falls back to the repo set on the card, so pass one only when overriding. Returns 202 with the card linked to its org task; read progress with board_get_run.',
    'POST',
    args => `/api/v1/board/tasks/${encodeURIComponent(id(args))}/run`,
    {
      body: args => pickDefined(args, ['repo', 'baseRef', 'instruction']),
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...boardTaskId,
          repo: { type: 'string', description: 'Repository to run in; defaults to the card repo.' },
          baseRef: { type: 'string', description: 'Branch or commit to start from.' },
          instruction: { type: 'string', description: 'Per-run instruction, in addition to the card body.' },
        },
        required: ['taskId'],
      },
    },
  ),
  tool(
    'board_get_run',
    'Read the execution state of an Apollo delivery board card (convenience alias of board_get_task): the linked org task status, runtime, repo/ref, worktree, timing, output tail, gate result and failure diagnosis. These live in the card diagnostics; a card with no run yet reports them as absent.',
    'GET',
    args => `/api/v1/board/tasks/${encodeURIComponent(id(args))}`,
    { inputSchema: { properties: boardTaskId, required: ['taskId'] } },
  ),
];

export type McpProfile = 'all' | 'board';

export type McpBridgeOptions = {
  input: Readable;
  output: Writable;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** `board` exposes only board_* tools; default `all` keeps legacy apollo_* tools. */
  profile?: McpProfile;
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

export function mcpToolsForProfile(profile: McpProfile): ToolDef[] {
  return profile === 'board' ? MCP_TOOLS.filter(candidate => candidate.name.startsWith('board_')) : MCP_TOOLS;
}

function toolByName(name: unknown, tools: ToolDef[]): ToolDef | undefined {
  return typeof name === 'string' ? tools.find(candidate => candidate.name === name) : undefined;
}

async function callTool(def: ToolDef, args: ToolArgs, baseUrl: string, token: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<ToolResult> {
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${def.path(args)}`);
  for (const [key, value] of Object.entries(def.query?.(args) ?? {})) url.searchParams.set(key, value);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const body = def.body?.(args);
  if (def.method !== 'GET') headers['content-type'] = 'application/json';
  try {
    const response = await fetchImpl(url, {
      method: def.method,
      headers,
      ...(def.method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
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

function isLoopbackBaseUrl(raw: string): boolean {
  try {
    const hostname = new URL(raw).hostname.replace(/^\[|\]$/g, '');
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}

export async function runMcpServer(options: McpBridgeOptions): Promise<void> {
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const baseUrl = env.ZEUS_MCP_BASE_URL ?? env.ZEUS_BASE_URL ?? `http://127.0.0.1:${env.ZEUS_PORT ?? '8787'}`;
  // The bridge targets Zeus itself. A loopback base (the default, and what
  // chat attaches) is not outbound traffic and should use the runtime's plain
  // fetch; guardedFetch's undici dispatcher is incompatible with Node 26's
  // native fetch (UND_ERR_INVALID_ARG), which broke real CodeBuddy MCP calls.
  const fetchImpl = options.fetchImpl ?? (isLoopbackBaseUrl(baseUrl) ? fetch : guardedFetch);
  const token = env.ZEUS_MCP_TOKEN ?? env.ZEUS_INTERNAL_TOKEN ?? '';
  const profile: McpProfile = options.profile ?? (env.ZEUS_MCP_PROFILE === 'board' ? 'board' : 'all');
  const exposedTools = mcpToolsForProfile(profile);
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
        serverInfo: { name: 'zeus', version: '1.1.0' },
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
        tools: exposedTools.map(def => ({ name: def.name, description: def.description, inputSchema: def.inputSchema, annotations: { readOnlyHint: def.readOnly } })),
      }));
      continue;
    }
    if (request.method === 'tools/call') {
      const params = (request.params ?? {}) as { name?: unknown; arguments?: unknown };
      const def = toolByName(params.name, exposedTools);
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
