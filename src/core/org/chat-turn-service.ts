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
import { CANCELLED_TURN_NOTE, ChatTurnLifecycle, type TurnRegistry } from './chat-turn-lifecycle.js';
import type { ChatTurnEventHub } from './chat-stream.js';
import type {
  ChatEvent,
  ChatMessage,
  ChatStore,
  ChatTurn,
  ChatTurnAttempt,
  Conversation,
  TurnStatus,
} from './chat-store.js';
import type { Employee } from './roster.js';

/** Body text is flushed to the message row at least this often. */
const FLUSH_INTERVAL_MS = 500;
/** …or as soon as this many characters have accumulated since the last flush. */
const FLUSH_CHAR_THRESHOLD = 2000;
/** Wall-clock bound for a single attempt (matches the one-shot default). */
const DEFAULT_TURN_TIMEOUT_MS = 10 * 60_000;
/**
 * M10b b1: how long a cancelled turn may keep running before the process group
 * is killed. `session/cancel` is cooperative, so a wedged agent must not be
 * able to ignore the stop request forever.
 */
const DEFAULT_CANCEL_GRACE_MS = 5_000;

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
  /** M10b b1: grace period before a cancelled turn's process group is killed. */
  cancelGraceMs?: number | undefined;
  /** M10b b5: cap on turns running at once, all conversations (0/undefined = unlimited). */
  maxRunningTurns?: number | undefined;
  /** M10b b5: cap on turns running at once for one employee (0/undefined = unlimited). */
  maxRunningTurnsPerEmployee?: number | undefined;
}

/**
 * M10b b5: a new turn would exceed a configured concurrency cap. Nothing is
 * queued — the caller is told the cap and the current occupancy and can decide.
 */
export class ChatConcurrencyLimitError extends Error {
  constructor(
    readonly scope: 'global' | 'employee',
    readonly limit: number,
    readonly running: number,
    readonly employeeId?: string | undefined,
  ) {
    super(`chat concurrency limit reached (${scope}): ${running}/${limit}`);
    this.name = 'ChatConcurrencyLimitError';
  }
}

export type CancelTurnResult =
  | { ok: true; turn: ChatTurn }
  | { ok: false; reason: 'not_found' | 'not_running' };

/**
 * M10b b2: the settled statuses a turn may be retried from. `completed` stays
 * out — an answer that landed is never rewritten — and an un-settled turn is
 * still running, so there is nothing to retry yet.
 */
export const RETRYABLE_TURN_STATUSES: readonly TurnStatus[] = ['failed', 'cancelled', 'interrupted'];

export interface RetryChatTurnInput {
  employee?: Employee | undefined;
  systemPrompt?: string | undefined;
  /** Re-resolved from the turn's own `skillIdsJson` by the HTTP face. */
  skills: readonly ChatSkillInput[];
}

export type RetryTurnResult =
  | { ok: true; turn: ChatTurn }
  | { ok: false; reason: 'not_found' | 'not_retryable' | 'in_progress' | 'prompt_missing' };

export interface StartChatTurnInput {
  conversation: Conversation;
  employee?: Employee | undefined;
  systemPrompt?: string | undefined;
  skills: readonly ChatSkillInput[];
  history: readonly ChatMessage[];
  userText: string;
  /** Per-turn runtime override; falls back to the conversation's runtime. */
  runtimeId?: string | undefined;
  /**
   * M10b b3: idempotency key, scoped to the conversation. A repeat with the
   * same key answers with the turn the first call created and starts nothing.
   */
  clientRequestId?: string | undefined;
}

export interface StartChatTurnResult {
  turn: ChatTurn;
  userMessage: ChatMessage;
  /** M10b b3: true when this call matched an existing turn and ran nothing. */
  duplicate?: boolean;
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
  private readonly cancelGraceMs: number;
  private readonly lifecycle: ChatTurnLifecycle;
  /**
   * M10b b1: turns an operator stopped. The registry entry is torn down in the
   * attempt's `finally`, i.e. *before* the failure path runs, so the stop intent
   * has to outlive the registry - otherwise a killed cancelled turn settles as
   * a crash. Entries are dropped when the turn settles.
   */
  private readonly cancelledTurnIds = new Set<string>();

  constructor(private readonly deps: ChatTurnServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.cancelGraceMs = deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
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
   * M10b b1: stop a running turn. Five steps, in order:
   *   ① persist `cancel_requested` so a crash mid-cancel still reads as "stopped";
   *   ② answer every pending permission with `cancelled` (stored row + client);
   *   ③ send ACP `session/cancel` (current turn only, the session stays open);
   *   ④ after a grace period, kill the process group if the turn still runs;
   *   ⑤ the runner settles the turn as `cancelled` once the agent acknowledges,
   *      the kill lands, or the attempt returns.
   *
   * The one-shot path cannot be interrupted (its child is owned by the
   * executor), so step ③ is a no-op there and step ⑤ happens when it returns.
   */
  cancelTurn(turnId: string): CancelTurnResult {
    const turn = this.deps.store.getTurn(turnId);
    if (!turn) return { ok: false, reason: 'not_found' };
    const entry = this.deps.registry.requestCancel(turnId);
    if (!entry) return { ok: false, reason: 'not_running' };

    this.cancelledTurnIds.add(turnId);
    this.deps.store.updateTurn(turnId, { cancelRequested: true });

    for (const permissionId of this.deps.registry.pendingPermissionIds(turnId)) {
      const eventId = this.deps.registry.permissionEventId(turnId, permissionId);
      if (eventId) {
        this.deps.store.updateEventStatus(eventId, { status: 'cancelled', answeredAt: this.now().toISOString() });
      }
      this.deps.registry.answerPermission(turnId, permissionId, 'cancelled');
      this.deps.registry.forgetPermission(turnId, permissionId);
    }

    entry.cancelSession?.();

    const timer = setTimeout(() => {
      // Still registered = still not settled; escalate to the kill.
      if (this.deps.registry.get(turnId)) this.deps.registry.get(turnId)?.hardStop?.();
    }, this.cancelGraceMs);
    timer.unref?.();

    return { ok: true, turn: this.deps.store.getTurn(turnId) ?? turn };
  }

  /**
   * Settle a turn an operator stopped. The partial body stays on its agent row
   * (status `cancelled`) and a reason-only system row records the stop.
   */
  private settleCancelled(
    turn: ChatTurn,
    attempt: { id: string; attempt: number },
    durationMs: number,
    runtime: string,
    requestedRuntime: string,
  ): void {
    this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'cancelled', durationMs });
    this.lifecycle.settleTurn({ turnId: turn.id, status: 'cancelled', reason: CANCELLED_TURN_NOTE });
    this.deps.hub.publish(turn.id, {
      type: 'cancelled',
      turnId: turn.id,
      attempt: attempt.attempt,
      durationMs,
      runtime,
      requestedRuntime,
    });
    this.deps.registry.unregister(turn.id);
    this.cancelledTurnIds.delete(turn.id);
  }

  /** Whether an operator asked this turn to stop (survives registry teardown). */
  private isCancelRequested(turnId: string): boolean {
    return this.cancelledTurnIds.has(turnId) || this.deps.registry.isCancelRequested(turnId);
  }

  /**
   * M10b b5: refuse a new running turn when a configured cap is already full.
   * Counting is durable (store rows with `status = 'running'`), so the cap holds
   * for every entry point — send and retry alike — and nothing is queued.
   */
  private assertConcurrency(employeeId: string): void {
    const globalCap = this.deps.maxRunningTurns ?? 0;
    const employeeCap = this.deps.maxRunningTurnsPerEmployee ?? 0;
    if (globalCap <= 0 && employeeCap <= 0) return;
    const running = this.deps.store.listRunningTurns();
    if (globalCap > 0 && running.length >= globalCap) {
      throw new ChatConcurrencyLimitError('global', globalCap, running.length);
    }
    if (employeeCap > 0) {
      const mine = running.filter(turn => turn.employeeId === employeeId).length;
      if (mine >= employeeCap) throw new ChatConcurrencyLimitError('employee', employeeCap, mine, employeeId);
    }
  }

  /**
   * M10b b2: run a settled turn again. Nothing new is asked — the turn keeps its
   * own user row, the next `beginAttempt` opens attempt n+1 with a fresh agent
   * row, and the previous attempt's body stays in the transcript as history.
   * Only `failed` / `cancelled` / `interrupted` reopen; a completed answer is
   * never rewritten and a running turn is not retried (it is stopped first).
   */
  retryTurn(turnId: string, input: RetryChatTurnInput): RetryTurnResult {
    const existing = this.deps.store.getTurn(turnId);
    if (!existing) return { ok: false, reason: 'not_found' };
    if (!(RETRYABLE_TURN_STATUSES as readonly string[]).includes(existing.status)) {
      return { ok: false, reason: 'not_retryable' };
    }
    const conversation = this.deps.store.getConversation(existing.conversationId);
    if (!conversation) return { ok: false, reason: 'not_found' };
    if (this.hasRunningTurn(conversation.id)) return { ok: false, reason: 'in_progress' };
    // A retry puts a turn back into `running`, so it answers to the same caps.
    this.assertConcurrency(existing.employeeId);

    const messages = this.deps.store.listMessages(conversation.id);
    const userText = [...messages].reverse().find(m => m.turnId === existing.id && m.role === 'user')?.content;
    if (userText === undefined || userText.trim() === '') return { ok: false, reason: 'prompt_missing' };

    const turn = this.lifecycle.reopenTurn(existing.id);
    // A retry must not inherit the previous attempt's stop intent, and a client
    // that subscribes to the retry must not replay the old terminal event.
    this.cancelledTurnIds.delete(turn.id);
    this.deps.hub.release(turn.id);
    this.deps.registry.register({
      turnId: turn.id,
      conversationId: conversation.id,
      employeeId: turn.employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });

    void this.runTurn(
      {
        conversation,
        employee: input.employee,
        systemPrompt: input.systemPrompt,
        skills: input.skills,
        // The transcript keeps every earlier agent row (previous attempts
        // included); this turn's own question travels as `userText` instead of
        // being replayed as history.
        history: messages.filter(m => !(m.turnId === existing.id && m.role === 'user')),
        userText,
      },
      turn,
    ).catch(() => {
      // Same defensive net as startTurn: runTurn settles every terminal path.
    });

    return { ok: true, turn: this.deps.store.getTurn(turn.id) ?? turn };
  }

  /**
   * Create the turn + user row, register it, and fire the attempt. Returns once
   * the durable rows exist; the attempt continues in the background and reports
   * through the hub.
   */
  startTurn(input: StartChatTurnInput): StartChatTurnResult {
    const conversation = input.conversation;

    // M10b b3: idempotency before the single-flight gate — a double submit must
    // answer with the turn it already created, even while that turn is still
    // running (the gate below would otherwise turn the repeat into a 409).
    if (input.clientRequestId !== undefined) {
      const existing = this.deps.store.getTurnByClientRequestId(conversation.id, input.clientRequestId);
      const userMessage = existing
        ? this.deps.store.listMessages(conversation.id).find(m => m.turnId === existing.id && m.role === 'user')
        : undefined;
      if (existing && userMessage) return { turn: existing, userMessage, duplicate: true };
      if (existing) {
        // The turn row exists but its question row does not (a crash between the
        // two writes). Replaying is impossible and creating a second turn under
        // the same key would break the unique index — fail loudly instead.
        throw new Error(`chat turn ${existing.id} has no user row; cannot replay client request ${input.clientRequestId}`);
      }
    }

    const employeeId = input.employee?.id ?? conversation.employeeId;
    this.assertConcurrency(employeeId);
    if (this.hasRunningTurn(conversation.id)) throw new ChatTurnInProgressError(conversation.id);

    const runtime = this.resolveRuntime(input);
    const turn = this.deps.store.createTurn({
      conversationId: conversation.id,
      employeeId,
      requestedRuntime: runtime,
      runtime,
      ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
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
      // b1: the session id only exists now, so the cancel/kill hooks are bound
      // here rather than at registration time.
      const entry = this.deps.registry.get(turn.id);
      if (entry) {
        entry.cancelSession = () => client.cancel(session.sessionId);
        entry.hardStop = () => client.close();
      }
      const promptText = buildChatPrompt({
        systemPrompt: input.systemPrompt,
        skills: input.skills,
        history: input.history,
        userText: input.userText,
      });
      const result = await client.prompt(session.sessionId, [{ type: 'text', text: promptText }]);

      flush();
      const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
      // A cancelled prompt answers with stopReason 'cancelled'; the in-process
      // flag also covers a turn stopped between the last chunk and the answer.
      if (result.stopReason === 'cancelled' || this.isCancelRequested(turn.id)) {
        this.settleCancelled(turn, attempt, durationMs, runtime, requestedRuntime);
        return;
      }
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
      // b1: this path owns its child process, so a stop request cannot interrupt
      // it. The answer is dropped and the turn settles as cancelled instead.
      if (this.isCancelRequested(turn.id)) {
        this.settleCancelled(turn, attempt, result.durationMs, result.runtime, result.requestedRuntime);
        return;
      }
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
    const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
    // b1: a turn that was stopped and then died (killed by the grace-period
    // teardown, or the agent rejected the cancel) is a cancellation, not a
    // failure - never show an error card for a stop the operator asked for.
    if (this.isCancelRequested(turn.id)) {
      this.settleCancelled(turn, attempt, durationMs, runtime, requestedRuntime);
      return;
    }
    const kind = classifyRunFailure(error);
    const message = error instanceof Error ? error.message : String(error);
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
