/**
 * T0-M10a a4: the streaming turn runner.
 *
 * `startTurn` creates the turn + user message, registers the turn as the
 * conversation's single-flight, and fires the attempt in the background. The
 * attempt publishes `status`/`delta`/`done`/`error` (and `thought`/`tool`/
 * `permission`) to the `ChatTurnEventHub` for the SSE face, and drives the
 * `ChatTurnLifecycle` so the durable rows stay consistent with what the client
 * saw. Body text is throttled to `messages.content`; non-body events land in
 * `chat_events` immediately (they are low-frequency).
 *
 * ACP-capable runtimes stream token-by-token; a runtime without an ACP command
 * (auriga) falls back to the one-shot executor, buffered into a single delta so
 * the non-streaming path still answers through the same turn service.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { spawn } from 'node:child_process';
import { AcpClient, type AcpChatEvent } from './acp-client.js';
import { isAcpRuntime, resolveAcpRuntimeCommand } from './acp-runtime.js';
import { buildChatPrompt, type ChatSkillInput, type ChatTurnExecutor } from './chat-turn-exec.js';
import { classifyRunFailure } from './run-failure.js';
import { ChatTurnLifecycle, type TurnRegistry } from './chat-turn-lifecycle.js';
import type { ChatTurnEventHub } from './chat-stream.js';
import type { ChatEvent, ChatMessage, ChatStore, ChatTurn, ChatTurnAttempt, Conversation } from './chat-store.js';
import type { Employee } from './roster.js';

/** Body text is flushed to the message row at least this often. */
const FLUSH_INTERVAL_MS = 500;
/** …or as soon as this many characters have accumulated since the last flush. */
const FLUSH_CHAR_THRESHOLD = 2000;
/** Wall-clock bound for a single attempt (matches the one-shot default). */
const DEFAULT_TURN_TIMEOUT_MS = 10 * 60_000;

export interface ChatTurnServiceDeps {
  store: ChatStore;
  hub: ChatTurnEventHub;
  registry: TurnRegistry;
  /** Root of the per-turn scratch directories, e.g. `data/chat-runs`. */
  runsRoot: string;
  defaultRuntime: string;
  /** One-shot executor for runtimes without an ACP command (auriga). */
  oneShotExecutor?: ChatTurnExecutor | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
  /** Extra env handed to the ACP process (board URL + token for the board skill). */
  env?: (() => Record<string, string>) | undefined;
  /** Injection seam for tests; forwarded to the ACP client. */
  spawnImpl?: typeof spawn;
}

export interface StartChatTurnInput {
  conversation: Conversation;
  employee?: Employee | undefined;
  systemPrompt?: string | undefined;
  skills: readonly ChatSkillInput[];
  history: readonly ChatMessage[];
  userText: string;
  /** Per-turn runtime override; falls back to the conversation's runtime. */
  runtimeId?: string | undefined;
}

export interface StartChatTurnResult {
  turn: ChatTurn;
  userMessage: ChatMessage;
}

/** A conversation already has one un-settled turn; the route maps this to 409. */
export class ChatTurnInProgressError extends Error {
  constructor(conversationId: string) {
    super(`conversation already has a running turn: ${conversationId}`);
    this.name = 'ChatTurnInProgressError';
  }
}

export class ChatTurnService {
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly lifecycle: ChatTurnLifecycle;

  constructor(private readonly deps: ChatTurnServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.lifecycle = new ChatTurnLifecycle({ store: deps.store, now: this.now });
  }

  /** Single-flight: one un-settled turn per conversation. */
  hasRunningTurn(conversationId: string): boolean {
    return this.deps.registry.hasRunningTurn(conversationId);
  }

  /**
   * a5: answer a pending permission card on a running turn. Forwards to the ACP
   * client, flips the stored `chat_events` row to `answered`/`cancelled`, and
   * forgets the permission. Returns false when the turn or permission is unknown.
   */
  answerPermission(turnId: string, permissionId: string, outcome: 'selected' | 'cancelled', optionId?: string): boolean {
    const entry = this.deps.registry.get(turnId);
    if (!entry || !entry.pendingPermissionIds.has(permissionId)) return false;
    this.deps.registry.answerPermission(turnId, permissionId, outcome, optionId);
    const eventId = this.deps.registry.permissionEventId(turnId, permissionId);
    if (eventId) {
      const status = outcome === 'selected' ? 'answered' : 'cancelled';
      this.deps.store.updateEventStatus(eventId, { status, answeredAt: this.now().toISOString() });
    }
    this.deps.registry.forgetPermission(turnId, permissionId);
    return true;
  }

  /** Resolve the runtime for a turn (no fallback yet; that lands in a6). */
  resolveRuntime(input: StartChatTurnInput): string {
    return (input.runtimeId ?? input.conversation.runtimeId ?? '').trim() || this.deps.defaultRuntime;
  }

  /**
   * Create the turn + user row, register it, and fire the attempt. Returns once
   * the durable rows exist; the attempt continues in the background and reports
   * through the hub.
   */
  startTurn(input: StartChatTurnInput): StartChatTurnResult {
    const conversation = input.conversation;
    if (this.hasRunningTurn(conversation.id)) throw new ChatTurnInProgressError(conversation.id);

    const runtime = this.resolveRuntime(input);
    const employeeId = input.employee?.id ?? conversation.employeeId;
    const turn = this.deps.store.createTurn({
      conversationId: conversation.id,
      employeeId,
      requestedRuntime: runtime,
      runtime,
      ...(input.skills.length > 0 ? { skillIdsJson: JSON.stringify(input.skills.map(skill => skill.id)) } : {}),
    });
    const userMessage = this.deps.store.appendMessage({
      conversationId: conversation.id,
      role: 'user',
      content: input.userText,
      turnId: turn.id,
    });

    this.deps.registry.register({
      turnId: turn.id,
      conversationId: conversation.id,
      employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });

    void this.runTurn(input, turn).catch(() => {
      // Defensive: runTurn settles every terminal path itself; a stray throw must
      // not become an unhandled rejection.
    });

    return { turn, userMessage };
  }

  private async runTurn(input: StartChatTurnInput, turn: ChatTurn): Promise<void> {
    const runtime = turn.runtime ?? this.resolveRuntime(input);
    const startedAt = this.now();
    const attemptInput = {
      turnId: turn.id,
      runtime,
      requestedRuntime: input.runtimeId ?? turn.requestedRuntime ?? runtime,
      cwd: this.scratchDir(input.conversation.id),
    };

    // Re-read the fresh attempt number and agent row from the lifecycle.
    const { attempt, agentMessage } = this.lifecycle.beginAttempt(attemptInput);
    this.deps.hub.publish(turn.id, {
      type: 'status',
      turnId: turn.id,
      attempt: attempt.attempt,
      status: 'running',
      requestedRuntime: attemptInput.requestedRuntime,
      runtime,
    });

    try {
      if (isAcpRuntime(runtime)) {
        await this.runAcpAttempt(input, turn, attempt, agentMessage, runtime, attemptInput.requestedRuntime);
      } else {
        await this.runOneShotAttempt(input, turn, attempt, agentMessage, runtime);
      }
    } catch (error) {
      await this.settleFailure(turn, attempt, agentMessage, runtime, attemptInput.requestedRuntime, startedAt, error);
      return;
    }
    // The success path settles inside runAcpAttempt/runOneShotAttempt.
  }

  private scratchDir(conversationId: string): string {
    const dir = join(this.deps.runsRoot, conversationId, this.now().toISOString().replace(/[:.]/g, '-'));
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Stream one attempt through the ACP client, throttling body writes. */
  private async runAcpAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    attempt: ChatTurnAttempt,
    agentMessage: ChatMessage,
    runtime: string,
    requestedRuntime: string,
  ): Promise<void> {
    const startedAt = this.now();
    const command = resolveAcpRuntimeCommand(runtime)!;

    let accumulated = '';
    let flushedLength = 0;
    const flush = (): void => {
      if (flushedLength === accumulated.length) return;
      this.deps.store.updateMessage(agentMessage.id, { content: accumulated });
      flushedLength = accumulated.length;
    };
    const flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);
    flushTimer.unref();

    const persistEvent = (kind: 'thought' | 'tool_call' | 'tool_update' | 'permission', payload: unknown, status?: 'pending') => {
      return this.deps.store.appendEvent({
        turnId: turn.id,
        attemptId: attempt.id,
        conversationId: turn.conversationId,
        kind,
        status,
        payloadJson: JSON.stringify(payload),
      });
    };

    const client = new AcpClient({
      command: command.command,
      args: command.args,
      maxWallSeconds: Math.max(1, Math.ceil(this.timeoutMs / 1000)),
      ...(this.deps.env ? { env: this.deps.env() } : {}),
      ...(this.deps.spawnImpl ? { spawnImpl: this.deps.spawnImpl } : {}),
    });

    // a5: expose answerPermission so an HTTP route can answer a pending
    // permission card while this attempt is streaming.
    const registered = this.deps.registry.get(turn.id);
    if (registered) {
      registered.answerPermission = (permissionId, outcome, optionId) => {
        client.answerPermission(permissionId, outcome === 'cancelled' ? 'cancelled' : 'selected', optionId);
      };
    }

    client.onEvent(event => {
      if (event.kind === 'message_chunk') {
        accumulated += event.text;
        this.deps.hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: attempt.attempt, text: event.text });
        if (accumulated.length - flushedLength >= FLUSH_CHAR_THRESHOLD) flush();
        return;
      }
      this.mapNonBodyEvent(turn.id, attempt, event, persistEvent);
    });

    try {
      await client.initialize({ name: 'zeus', version: '0.1.0' });
      const session = await client.newSession({ cwd: attempt.cwd ?? '', mcpServers: [] });
      const promptText = buildChatPrompt({
        systemPrompt: input.systemPrompt,
        skills: input.skills,
        history: input.history,
        userText: input.userText,
      });
      await client.prompt(session.sessionId, [{ type: 'text', text: promptText }]);

      flush();
      const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
      this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'completed', durationMs });
      this.lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });
      this.deps.hub.publish(turn.id, {
        type: 'done',
        turnId: turn.id,
        attempt: attempt.attempt,
        durationMs,
        runtime,
        requestedRuntime,
      });
    } finally {
      flush();
      clearInterval(flushTimer);
      client.close();
      this.deps.registry.unregister(turn.id);
    }
  }

  /** Non-ACP runtime: buffer the one-shot output into a single delta. */
  private async runOneShotAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    attempt: { id: string; attempt: number },
    agentMessage: ChatMessage,
    runtime: string,
  ): Promise<void> {
    try {
      if (!this.deps.oneShotExecutor) {
        throw new Error(`runtime "${runtime}" does not stream and no one-shot executor is assembled`);
      }
      const result = await this.deps.oneShotExecutor.run({
        conversation: input.conversation,
        systemPrompt: input.systemPrompt,
        skills: input.skills,
        history: input.history,
        userText: input.userText,
        runtimeId: runtime,
      });
      this.deps.store.updateMessage(agentMessage.id, {
        content: result.output,
        runtime: result.runtime,
        requestedRuntime: result.requestedRuntime,
        durationMs: result.durationMs,
      });
      if (result.output) {
        this.deps.hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: attempt.attempt, text: result.output });
      }
      this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'completed', durationMs: result.durationMs });
      this.lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });
      this.deps.hub.publish(turn.id, {
        type: 'done',
        turnId: turn.id,
        attempt: attempt.attempt,
        durationMs: result.durationMs,
        runtime: result.runtime,
        requestedRuntime: result.requestedRuntime,
      });
    } finally {
      this.deps.registry.unregister(turn.id);
    }
  }

  private mapNonBodyEvent(
    turnId: string,
    attempt: { id: string; attempt: number },
    event: AcpChatEvent,
    persist: (kind: 'thought' | 'tool_call' | 'tool_update' | 'permission', payload: unknown, status?: 'pending') => ChatEvent,
  ): void {
    switch (event.kind) {
      case 'thought_chunk':
        persist('thought', { text: event.text });
        this.deps.hub.publish(turnId, { type: 'thought', turnId, attempt: attempt.attempt, text: event.text });
        return;
      case 'tool_call':
        persist('tool_call', { toolCallId: event.toolCallId, title: event.title, kind: event.toolKind, status: event.status });
        this.deps.hub.publish(turnId, {
          type: 'tool_call',
          turnId,
          attempt: attempt.attempt,
          toolCallId: event.toolCallId,
          ...(event.title !== undefined ? { title: event.title } : {}),
          ...(event.toolKind !== undefined ? { kind: event.toolKind } : {}),
          ...(event.status !== undefined ? { status: event.status } : {}),
        });
        return;
      case 'tool_call_update':
        persist('tool_update', { toolCallId: event.toolCallId, status: event.status });
        this.deps.hub.publish(turnId, {
          type: 'tool_update',
          turnId,
          attempt: attempt.attempt,
          toolCallId: event.toolCallId,
          ...(event.status !== undefined ? { status: event.status } : {}),
        });
        return;
      case 'permission_request': {
        const entry = this.deps.registry.get(turnId);
        entry?.pendingPermissionIds.add(event.permissionId);
        const payload = {
          permissionId: event.permissionId,
          toolCallId: event.toolCallId,
          options: event.options,
        };
        const persisted = persist('permission', payload, 'pending');
        // a5: remember the stored row so an answer can flip it to answered/cancelled.
        if (entry) {
          const eventIds = entry.permissionEventIds ?? (entry.permissionEventIds = new Map());
          eventIds.set(event.permissionId, persisted.id);
        }
        this.deps.hub.publish(turnId, {
          type: 'permission',
          turnId,
          attempt: attempt.attempt,
          permissionId: event.permissionId,
          toolCallId: event.toolCallId,
          options: event.options,
        });
        return;
      }
      default:
        return; // plan / server_request are out of scope for the thin client in a4
    }
  }

  private async settleFailure(
    turn: ChatTurn,
    attempt: { id: string; attempt: number },
    agentMessage: ChatMessage,
    runtime: string,
    requestedRuntime: string,
    startedAt: Date,
    error: unknown,
  ): Promise<void> {
    const kind = classifyRunFailure(error);
    const message = error instanceof Error ? error.message : String(error);
    const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
    const closeReason = kind === 'timeout' ? 'timeout' : 'crashed';

    this.deps.store.updateMessage(agentMessage.id, {
      runtime,
      requestedRuntime,
      durationMs,
      failureKind: kind,
    });
    this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason, failureKind: kind, durationMs });
    this.lifecycle.settleTurn({
      turnId: turn.id,
      status: 'failed',
      failureKind: kind,
      reason: `运行时 "${runtime}" 没答上来：${message}`,
    });
    this.deps.hub.publish(turn.id, {
      type: 'error',
      turnId: turn.id,
      attempt: attempt.attempt,
      kind,
      message,
      retryable: kind !== 'auth',
    });
    this.deps.registry.unregister(turn.id);
  }
}
