/**
 * M10a ACP (Agent Client Protocol) v1 stdio client.
 *
 * ACP is newline-delimited JSON-RPC 2.0 over stdio — the same wire shape as
 * `src/mcp/stdio-client.ts`, but a different exchange model:
 *   - a turn is a long-running `session/prompt` request while the agent pushes
 *     `session/update` notifications, ending in a `{stopReason}` response;
 *   - the agent can raise `session/request_permission` (a server→client request
 *     carrying its own id) that the client must answer;
 *   - `session/cancel` is a client→agent notification, and cancelling must
 *     answer every pending permission with a `cancelled` outcome.
 *
 * `McpStdioClient` is one-question-one-answer and drops any frame without a
 * correlating id. This client keeps that transport skeleton (detached spawn →
 * process-group SIGTERM/SIGKILL, readline framing, request timeout, bounded
 * stderr tail, env allow-list) but routes notifications and server-initiated
 * requests to event listeners, and maps `session/update` payloads to typed chat
 * events. The two paths coexist (§2.5.2.3): auriga-style one-shot runtimes keep
 * using `chat-turn-exec.ts`.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { unknownText } from '../../util/unknown-text.js';

const JSONRPC = '2.0' as const;
const PROTOCOL_VERSION = 1;
/** Bounded stderr ring kept on errors for local diagnostics (process memory only). */
const STDERR_TAIL_BYTES = 4000;
/**
 * Per-request bound for management RPCs (initialize, session/new|load|resume)
 * when the caller does not set `callTimeoutSeconds`. A wedged handshake or
 * session-management call would otherwise hold the whole turn slot until the
 * wall-clock bound; `session/prompt` is deliberately exempt because it runs the
 * model for the whole turn and is already capped by `maxWallSeconds`.
 */
const MANAGEMENT_CALL_TIMEOUT_SECONDS = 30;
/** Grace period between SIGTERM and the SIGKILL escalation. */
const SIGKILL_ESCALATION_MS = 2000;

export class AcpError extends Error {
  constructor(
    message: string,
    /**
     * Bounded tail of the child's stderr for local diagnostics. It travels with
     * the error inside the process only; HTTP error responses must not echo it.
     */
    readonly stderrTail?: string,
  ) {
    super(message);
    this.name = 'AcpError';
  }
}

/** One message block sent in a `session/prompt`. Only text is sent in M10a. */
export type AcpContentBlock = { type: 'text'; text: string };

export type AcpStopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

/** `session/request_permission` option: a choice the user can select or reject. */
export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export type AcpPermissionOutcome = 'selected' | 'cancelled';

export interface AcpClientInfo {
  /** Required by the wire protocol: missing/empty → the agent answers -32602. */
  name: string;
  version?: string;
}

/**
 * Agent capabilities as advertised by `initialize`. Kept open because the exact
 * members differ per runtime; the spike records the raw values, and
 * `probeCapabilities` normalizes only the fields Zeus branches on.
 */
export interface AcpSessionCapabilities {
  resume?: boolean;
  close?: boolean;
  /**
   * `boolean`, the spike's `{mode: 'append'|'override'}` shorthand, or the
   * schema 1.16 shape `{mode: {override: {}}}` (an object with no `mode` means
   * `append` only).
   */
  systemPrompt?: boolean | { mode?: 'append' | 'override' | { override?: unknown } | null } | null;
  [key: string]: unknown;
}

export interface AcpAgentCapabilities {
  loadSession?: boolean;
  sessionCapabilities?: AcpSessionCapabilities;
  promptCapabilities?: Record<string, unknown>;
  mcpCapabilities?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AcpInitializeResult {
  protocolVersion: number;
  agentCapabilities: AcpAgentCapabilities;
  agentInfo?: Record<string, unknown>;
  authMethods?: unknown[];
}

/** The normalized capability view the spike table and M10d both branch on. */
export interface AcpCapabilityProbe {
  protocolVersion: number;
  loadSession: boolean;
  resume: boolean;
  close: boolean;
  systemPrompt: { supported: boolean; mode?: 'append' | 'override' };
  promptCapabilities: Record<string, unknown>;
  mcpCapabilities: Record<string, unknown>;
  authMethods: unknown[];
}

/** A `session/update` payload mapped to a typed chat event. */
export type AcpChatEvent =
  | { kind: 'message_chunk'; sessionId: string; text: string }
  | { kind: 'thought_chunk'; sessionId: string; text: string }
  | { kind: 'tool_call'; sessionId: string; toolCallId: string; title?: string; toolKind?: string; status?: string }
  | { kind: 'tool_call_update'; sessionId: string; toolCallId: string; status?: string }
  | { kind: 'plan'; sessionId: string; data: Record<string, unknown> }
  | {
      kind: 'permission_request';
      permissionId: string;
      sessionId: string;
      toolCallId: string;
      options: AcpPermissionOption[];
      /** M10c: what the agent wants to do — drives policy and the card label. */
      toolName?: string;
      toolKind?: string;
      title?: string;
      rawInput?: unknown;
    }
  | { kind: 'server_request'; method: string; sessionId?: string; params: Record<string, unknown> };

/** What a client-service handler may return for a server→client request. */
export type AcpServerRequestReply =
  | { result: unknown }
  | { error: { code: number; message: string } }
  | undefined;

export type AcpServerRequestHandler = (input: {
  id: string | number;
  method: string;
  sessionId?: string;
  params: Record<string, unknown>;
}) => AcpServerRequestReply | Promise<AcpServerRequestReply>;

export type AcpEventListener = (event: AcpChatEvent) => void;

export interface AcpNewSessionParams {
  cwd?: string;
  mcpServers?: unknown[];
  /** Identity injection via the protocol field (only when the agent advertises it). */
  systemPrompt?: AcpSystemPrompt;
}

/** Schema 1.16 client-authored instructions: `{ mode, content: ContentBlock[] }`. */
export interface AcpSystemPrompt {
  mode: 'append' | 'override';
  content: { type: 'text'; text: string }[];
}

export interface AcpResumeParams {
  sessionId: string;
  cwd?: string;
  mcpServers?: unknown[];
  /** Clients SHOULD re-send the system prompt on load/resume. */
  systemPrompt?: AcpSystemPrompt;
}

export interface AcpNewSessionResult {
  sessionId: string;
  modes?: string[];
}

export interface AcpPromptResult {
  stopReason: AcpStopReason;
}

export interface AcpSessionResult {
  /** `session/new` returns it; `session/load` / `session/resume` may omit it. */
  sessionId?: string;
  modes?: unknown;
  [key: string]: unknown;
}

export interface AcpClientOptions {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /**
   * When set, the child inherits nothing but the listed variables — the
   * allow-list from an IsolationManifest. Unset keeps the full-environment
   * behaviour (matching `StdioSpawnOptions`).
   */
  envAllowList?: string[];
  /** Wall-clock bound; the child is killed when exceeded. */
  maxWallSeconds?: number;
  /**
   * Per-request bound: a wedged call rejects and the child process is killed.
   * Applies to every call when set. When left unset, management RPCs
   * (initialize, session/new|load|resume) fall back to the 30s default while
   * `session/prompt` is governed by `maxWallSeconds` instead.
   */
  callTimeoutSeconds?: number;
  /** Injection seam for tests; defaults to node:child_process spawn. */
  spawnImpl?: typeof spawn;
  /**
   * M10c: handles client-service requests the agent sends to us
   * (`fs/read_text_file`, `fs/write_text_file`, `terminal/*`, …). Without a
   * handler each request is answered with JSON-RPC -32601 instead of leaving
   * the agent waiting forever.
   */
  onServerRequest?: AcpServerRequestHandler;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

interface AcpWireMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string };
  params?: Record<string, unknown>;
}

/** Copy only the allow-listed variables that actually exist. */
function pickEnv(allowList: string[], source: NodeJS.ProcessEnv): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of allowList) {
    const value = source[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

/**
 * Normalize `initialize`'s capability bag into the flat view Zeus branches on.
 * `systemPrompt` may be advertised as a boolean or a `{mode}` object.
 */
export function probeCapabilities(result: AcpInitializeResult): AcpCapabilityProbe {
  const caps = result.agentCapabilities ?? {};
  const session = caps.sessionCapabilities ?? {};
  const sp = session.systemPrompt;
  let supported = false;
  let mode: 'append' | 'override' | undefined;
  if (sp === true) {
    supported = true;
    mode = 'append';
  } else if (typeof sp === 'object' && sp !== null) {
    supported = true;
    const rawMode = (sp as Record<string, unknown>).mode;
    if (rawMode === 'append' || rawMode === 'override') mode = rawMode;
    else if (rawMode && typeof rawMode === 'object' && (rawMode as Record<string, unknown>).override != null) mode = 'override';
    else mode = 'append';
  }
  return {
    protocolVersion: result.protocolVersion,
    loadSession: caps.loadSession === true,
    resume: session.resume === true,
    close: session.close === true,
    systemPrompt: { supported, ...(mode === undefined ? {} : { mode }) },
    promptCapabilities: (caps.promptCapabilities ?? {}) as Record<string, unknown>,
    mcpCapabilities: (caps.mcpCapabilities ?? {}) as Record<string, unknown>,
    authMethods: (result.authMethods ?? []) as unknown[],
  };
}

export class AcpClient {
  private child: ChildProcessWithoutNullStreams | undefined;
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Set<AcpEventListener>();
  /** permission request id (string key) → raw JSON-RPC id + session, so cancel/answer preserve the wire id type. */
  private readonly permissions = new Map<string, { id: AcpWireMessage['id']; sessionId?: string }>();
  private startError: Error | null = null;
  private stderrTail = '';
  private wallTimer: NodeJS.Timeout | undefined;
  private killTimer: NodeJS.Timeout | undefined;
  private closed = false;
  private requestCounter = 0;

  constructor(private readonly options: AcpClientOptions) {}

  /** Subscribe to session updates and server-initiated requests. Returns an unsubscribe fn. */
  onEvent(listener: AcpEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    if (this.closed) throw new AcpError('ACP client is closed');
    const spawnImpl = this.options.spawnImpl ?? spawn;
    const env = this.options.envAllowList
      ? pickEnv(this.options.envAllowList, { ...process.env, ...(this.options.env ?? {}) })
      : { ...process.env, ...(this.options.env ?? {}) };
    // Detached: the child leads its own process group so signalling -pid takes
    // any grandchildren (an ACP runtime that spawns helpers) down with it.
    const child = spawnImpl(this.options.command, this.options.args ?? [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      detached: true,
    });
    this.child = child;
    this.stderrTail = '';

    if (this.options.maxWallSeconds !== undefined && this.options.maxWallSeconds > 0) {
      const seconds = this.options.maxWallSeconds;
      this.wallTimer = setTimeout(() => {
        // Capture the target: a respawned process after a natural exit must not
        // be killed by the previous process's timer.
        if (this.child !== child) return;
        this.failAll(new AcpError(`ACP process exceeded its wall-clock bound (${seconds}s)`, this.stderrTail || undefined));
        this.terminate(child);
      }, seconds * 1000);
      this.wallTimer.unref();
    }

    const rl = createInterface({ input: child.stdout });
    rl.on('line', line => {
      if (!line.trim()) return;
      let message: AcpWireMessage;
      try {
        message = JSON.parse(line) as AcpWireMessage;
      } catch {
        return;
      }
      this.dispatch(message);
    });

    child.on('error', error => {
      this.startError = error;
      this.failAll(error);
    });
    // A broken stdin kills the channel; reject every in-flight call instead of
    // letting an unhandled stream 'error' crash the process.
    child.stdin.on('error', error => {
      this.failAll(new AcpError(`ACP stdin error: ${error.message}`));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-STDERR_TAIL_BYTES);
    });
    child.on('exit', code => {
      if (this.child === child) this.child = undefined;
      clearTimeout(this.wallTimer);
      // Keep the SIGKILL escalation when this exit was caused by terminate():
      // the direct child leaving on SIGTERM must not strand grandchildren that
      // ignore SIGTERM. A natural exit has no killTimer, so clearing here would
      // be a no-op; leaving it in place lets terminate()'s escalation fire.
      const error =
        this.startError ??
        new AcpError(`ACP process exited early (code ${code})`, this.stderrTail || undefined);
      this.failAll(error);
    });
    return child;
  }

  /** Signal the whole process group; fall back to the child when the group is already gone. */
  private signalGroup(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
    if (child.pid === undefined) {
      this.killChild(child, signal);
      return;
    }
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // ESRCH: the group is already gone. EPERM: the group leader dropped the
      // privileges we once held to signal it. Neither is fatal — fall back to
      // the direct child and swallow a now-dead target.
      if (code !== 'ESRCH' && code !== 'EPERM') throw error;
      this.killChild(child, signal);
    }
  }

  /** Signal the direct child, swallowing the ESRCH a dead target raises. */
  private killChild(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
    try {
      child.kill(signal);
    } catch {
      // The child is already gone.
    }
  }

  /** SIGTERM the group, then escalate to SIGKILL even if the leader exits first. */
  private terminate(child: ChildProcessWithoutNullStreams): void {
    try {
      this.signalGroup(child, 'SIGTERM');
    } catch {
      // Never let a signalling failure escape into a caller or a timer callback.
    }
    clearTimeout(this.killTimer);
    this.killTimer = setTimeout(() => {
      this.killTimer = undefined;
      try {
        // Signal the whole group: the direct child may already have exited on
        // SIGTERM (its 'exit' handler keeps this timer alive for exactly that
        // case), but grandchildren that ignore SIGTERM must still be reaped.
        this.signalGroup(child, 'SIGKILL');
      } catch {
        // Never let a signalling failure escape a timer callback; an uncaught
        // exception here would take the whole zeus process down.
      }
    }, SIGKILL_ESCALATION_MS);
    this.killTimer.unref();
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  private writeLine(child: ChildProcessWithoutNullStreams, line: string): Promise<void> {
    return new Promise((resolve, reject) => {
      child.stdin.write(line, error => {
        if (error) {
          reject(new AcpError(`failed writing to the ACP process: ${error.message}`));
          return;
        }
        resolve();
      });
    });
  }

  private dispatch(message: AcpWireMessage): void {
    const hasId = message.id !== undefined && message.id !== null;
    if (typeof message.method === 'string') {
      if (hasId) this.handleServerRequest(message, message.method);
      else this.handleNotification(message, message.method);
      return;
    }
    if (hasId) this.handleResponse(message);
  }

  private handleResponse(message: AcpWireMessage): void {
    const key = String(message.id);
    const waiter = this.pending.get(key);
    if (!waiter) return;
    this.pending.delete(key);
    clearTimeout(waiter.timer);
    if (message.error) {
      waiter.reject(new AcpError(`ACP error ${message.error.code}: ${message.error.message}`, this.stderrTail || undefined));
    } else {
      waiter.resolve(message.result);
    }
  }

  private handleNotification(message: AcpWireMessage, method: string): void {
    if (method === 'session/update') {
      const update = message.params?.update;
      if (update && typeof update === 'object' && typeof (update as Record<string, unknown>).sessionUpdate === 'string') {
        const sessionId = typeof message.params?.sessionId === 'string' ? message.params.sessionId : '';
        const event = this.toChatEvent(sessionId, update as Record<string, unknown>);
        if (event) this.emit(event);
      }
    }
    // Other notifications (e.g. a session/cancel acknowledgement) need no reply.
  }

  private handleServerRequest(message: AcpWireMessage, method: string): void {
    const params = message.params ?? {};
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;
    if (method === 'session/request_permission') {
      const permissionId = String(message.id);
      const toolCall = params.toolCall as
        | { toolCallId?: string; title?: unknown; kind?: unknown; rawInput?: unknown; _meta?: unknown }
        | undefined;
      this.permissions.set(permissionId, { id: message.id, ...(sessionId === undefined ? {} : { sessionId }) });
      const meta = toolCall?._meta && typeof toolCall._meta === 'object'
        ? (toolCall._meta as Record<string, unknown>)
        : undefined;
      const toolName = typeof meta?.['codebuddy.ai/toolName'] === 'string'
        ? (meta['codebuddy.ai/toolName'] as string)
        : typeof meta?.toolName === 'string'
          ? (meta.toolName as string)
          : undefined;
      this.emit({
        kind: 'permission_request',
        permissionId,
        sessionId: sessionId ?? '',
        toolCallId: toolCall?.toolCallId ?? '',
        options: (params.options ?? []) as AcpPermissionOption[],
        ...(toolName !== undefined ? { toolName } : {}),
        ...(typeof toolCall?.kind === 'string' ? { toolKind: toolCall.kind } : {}),
        ...(typeof toolCall?.title === 'string' ? { title: toolCall.title } : {}),
        ...(toolCall?.rawInput !== undefined ? { rawInput: toolCall.rawInput } : {}),
      });
      return;
    }
    // M10c: fs/*, terminal/* and other client services go through the
    // configured handler; with no handler the agent gets an explicit JSON-RPC
    // error so it can react instead of hanging on a missing response.
    this.emit({
      kind: 'server_request',
      method,
      ...(sessionId === undefined ? {} : { sessionId }),
      params,
    });
    const handler = this.options.onServerRequest;
    if (!handler) {
      this.respondError(message.id, -32601, `client does not implement ${method}`);
      return;
    }
    const replyTo = message.id;
    void Promise.resolve()
      .then(() =>
        handler({
          id: message.id as string | number,
          method,
          ...(sessionId === undefined ? {} : { sessionId }),
          params,
        }),
      )
      .then(reply => {
        if (this.closed) return;
        if (!reply) {
          this.respondError(replyTo, -32601, `client does not implement ${method}`);
        } else if ('result' in reply) {
          this.respond(replyTo, reply.result);
        } else {
          this.respondError(replyTo, reply.error.code, reply.error.message);
        }
      })
      .catch(error => {
        if (this.closed) return;
        this.respondError(replyTo, -32000, error instanceof Error ? error.message : String(error));
      });
  }

  /** Write a JSON-RPC result frame for a server→client request. */
  respond(id: AcpWireMessage['id'], result: unknown): void {
    if (this.closed || !this.child) return;
    void this.writeLine(this.child, `${JSON.stringify({ jsonrpc: JSONRPC, id: id ?? null, result })}\n`).catch(() => {
      // Channel errors reject in-flight calls via the stdin listener.
    });
  }

  /** Write a JSON-RPC error frame for a server→client request. */
  respondError(id: AcpWireMessage['id'], code: number, message: string): void {
    if (this.closed || !this.child) return;
    void this.writeLine(this.child, `${JSON.stringify({ jsonrpc: JSONRPC, id: id ?? null, error: { code, message } })}\n`).catch(() => {
      // Same as respond().
    });
  }

  private toChatEvent(sessionId: string, update: Record<string, unknown>): AcpChatEvent | null {
    const kind = update.sessionUpdate;
    const content = update.content as { text?: string } | undefined;
    switch (kind) {
      case 'agent_message_chunk':
        return { kind: 'message_chunk', sessionId, text: content?.text ?? '' };
      case 'agent_thought_chunk':
        return { kind: 'thought_chunk', sessionId, text: content?.text ?? '' };
      case 'tool_call':
        return {
          kind: 'tool_call',
          sessionId,
          toolCallId: unknownText(update.toolCallId ?? ''),
          ...(typeof update.title === 'string' ? { title: update.title } : {}),
          ...(typeof update.kind === 'string' ? { toolKind: update.kind } : {}),
          ...(typeof update.status === 'string' ? { status: update.status } : {}),
        };
      case 'tool_call_update':
        return {
          kind: 'tool_call_update',
          sessionId,
          toolCallId: unknownText(update.toolCallId ?? ''),
          ...(typeof update.status === 'string' ? { status: update.status } : {}),
        };
      case 'plan':
        return { kind: 'plan', sessionId, data: update };
      default:
        return null;
    }
  }

  private emit(event: AcpChatEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private call<T>(method: string, params?: unknown): Promise<T> {
    if (this.closed) return Promise.reject(new AcpError('ACP client was closed'));
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.start();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new AcpError(unknownText(error)));
    }
    if (this.startError) return Promise.reject(this.startError);
    const id = ++this.requestCounter;
    const key = String(id);
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { resolve: resolve as (value: unknown) => void, reject };
      this.pending.set(key, entry);
      // A per-request bound: an explicit `callTimeoutSeconds` applies to every
      // call (including prompt). When it is unset, management RPCs fall back to
      // the default; `session/prompt` is left to the turn's `maxWallSeconds` so
      // a long model run is not cut short by a per-request timer.
      const explicit = this.options.callTimeoutSeconds;
      const seconds =
        explicit !== undefined
          ? explicit
          : method === 'session/prompt'
            ? undefined
            : MANAGEMENT_CALL_TIMEOUT_SECONDS;
      if (seconds !== undefined && seconds > 0) {
        entry.timer = setTimeout(() => {
          if (!this.pending.delete(key)) return;
          reject(new AcpError(`ACP request '${method}' timed out after ${seconds}s`, this.stderrTail || undefined));
          this.terminate(child);
        }, seconds * 1000);
        entry.timer.unref();
      }
      void this.writeLine(child, `${JSON.stringify({ jsonrpc: JSONRPC, id, method, params })}\n`).catch((error: unknown) => {
        if (!this.pending.delete(key)) return;
        clearTimeout(entry.timer);
        reject(error instanceof Error ? error : new AcpError(unknownText(error)));
      });
    });
  }

  private notify(method: string, params?: unknown): void {
    if (this.closed || !this.child) return;
    void this.writeLine(this.child, `${JSON.stringify({ jsonrpc: JSONRPC, method, params })}\n`).catch(() => {
      // Channel errors reject in-flight calls via the stdin listener; a
      // notification has no caller to reject.
    });
  }

  /** Handshake. `clientInfo.name` is mandatory; the agent answers -32602 without it. */
  initialize(clientInfo: AcpClientInfo): Promise<AcpInitializeResult> {
    return this.call<AcpInitializeResult>('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientInfo,
    });
  }

  newSession(params?: AcpNewSessionParams): Promise<AcpNewSessionResult> {
    return this.call<AcpNewSessionResult>('session/new', params ?? {});
  }

  /**
   * Start a turn. The promise resolves with the final `{stopReason}`; the
   * streamed `session/update` events are delivered to `onEvent` listeners while
   * the request is in flight.
   */
  prompt(sessionId: string, blocks: AcpContentBlock[]): Promise<AcpPromptResult> {
    return this.call<AcpPromptResult>('session/prompt', { sessionId, prompt: blocks });
  }

  /**
   * Cancel a running turn. Per the ACP spec this answers every pending
   * `session/request_permission` for the session with a `cancelled` outcome and
   * then sends the `session/cancel` notification.
   */
  cancel(sessionId: string): void {
    const toAnswer: string[] = [];
    for (const [permissionId, info] of this.permissions) {
      if (info.sessionId === sessionId) toAnswer.push(permissionId);
    }
    for (const permissionId of toAnswer) this.answerPermission(permissionId, 'cancelled');
    this.notify('session/cancel', { sessionId });
  }

  /** `session/load`: resume and replay history notifications (top-level `loadSession` capability). */
  load(params: AcpResumeParams): Promise<AcpSessionResult> {
    return this.call<AcpSessionResult>('session/load', {
      sessionId: params.sessionId,
      ...(params.cwd !== undefined ? { cwd: params.cwd } : {}),
      mcpServers: params.mcpServers ?? [],
      ...(params.systemPrompt !== undefined ? { systemPrompt: params.systemPrompt } : {}),
    });
  }

  /** `session/resume`: resume without replaying history (sessionCapabilities.resume). */
  resume(params: AcpResumeParams): Promise<AcpSessionResult> {
    return this.call<AcpSessionResult>('session/resume', {
      sessionId: params.sessionId,
      ...(params.cwd !== undefined ? { cwd: params.cwd } : {}),
      mcpServers: params.mcpServers ?? [],
      ...(params.systemPrompt !== undefined ? { systemPrompt: params.systemPrompt } : {}),
    });
  }

  /** `session/close`: release a session (sessionCapabilities.close). Fire-and-forget. */
  closeSession(sessionId: string): void {
    this.notify('session/close', { sessionId });
  }

  /** Answer a `session/request_permission`; `optionId` is required for `selected`. */
  answerPermission(permissionId: string, outcome: AcpPermissionOutcome, optionId?: string): void {
    if (this.closed || !this.child) return;
    const pending = this.permissions.get(permissionId);
    this.permissions.delete(permissionId);
    const wireId = pending?.id ?? permissionId;
    const result = { outcome: { outcome, ...(optionId === undefined ? {} : { optionId }) } };
    void this.writeLine(this.child, `${JSON.stringify({ jsonrpc: JSONRPC, id: wireId, result })}\n`).catch(() => {
      // The channel listener already fails in-flight calls on a broken pipe.
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const child = this.child;
    this.failAll(new AcpError('ACP client was closed'));
    clearTimeout(this.wallTimer);
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // stdin already ended.
    }
    this.terminate(child);
  }
}
