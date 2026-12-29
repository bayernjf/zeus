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
import { dirname, join } from 'node:path';
import {
  AcpClient,
  AcpError,
  probeCapabilities,
  type AcpChatEvent,
  type AcpContentBlock,
  type AcpPermissionOption,
  type AcpResumeParams,
  type AcpServerRequestReply,
  type AcpSystemPrompt,
} from './acp-client.js';
import { isAcpRuntime, resolveAcpRuntimeCommand } from './acp-runtime.js';
import {
  ChatRateLimited,
  buildChatHistorySection,
  buildChatSkillsSection,
  type ChatSkillInput,
} from './chat-turn-exec.js';
import {
  buildChatIdentityText,
  buildIdentityContextBlock,
} from './chat-identity.js';
import { describeRateLimit, detectRateLimit } from '../../execution/apollo/agent-runtime/rate-limit.js';
import { classifyRunFailure } from './run-failure.js';
import { CANCELLED_TURN_NOTE, ChatTurnLifecycle } from './chat-turn-lifecycle.js';
import type { ChatPermissionDetail } from './chat-stream.js';
import {
  PRIVATE_WORKSPACE_LABEL,
  buildChatChildEnv,
  classifyWorkspacePath,
  ensurePrivateChatWorkspace,
  resolveAllowedRepo,
  workspaceLabelFor,
  type ChatWorkspaceKind,
} from './chat-workspace.js';
import {
  chooseAllowOnceOption,
  chooseRejectOption,
  evaluatePermissionRequest,
  extractCommand,
  extractPaths,
  permissionGrantKey,
} from './chat-permission-policy.js';
import type {
  ChatMessage,
  ChatTurn,
  ChatTurnAttempt,
  Conversation,
} from './chat-store.js';
import type { Employee } from './roster.js';

import {
  ChatConcurrencyLimitError,
  ChatEmployeeUnavailableError,
  ChatQueueFullError,
  ChatTurnInProgressError,
  ChatWorkspaceNotAllowedError,
  DEFAULT_AGENT_QUEUE_LIMIT,
  DEFAULT_CANCEL_GRACE_MS,
  DEFAULT_PERMISSION_TTL_MS,
  DEFAULT_TURN_TIMEOUT_MS,
  FLUSH_CHAR_THRESHOLD,
  FLUSH_INTERVAL_MS,
  RETRYABLE_TURN_STATUSES,
  performFsRequest,
  type AcpSessionPlan,
  type AnswerPermissionResult,
  type CancelTurnResult,
  type ChatTurnServiceDeps,
  type CreateAsk,
  type PersistChatEvent,
  type RetryChatTurnInput,
  type RetryTurnResult,
  type StartChatTurnInput,
  type StartChatTurnResult,
  type SwitchChatWorkspaceResult,
  type SwitchChatWorkspaceTarget,
} from './chat-turn-contracts.js';
import { ChatPermissionBook } from './chat-turn-permissions.js';
import {
  appendReopenSystemMessage,
  makeTurnProfileSnapshot,
  planAcpGeneration,
  planTaskGroupGeneration,
  snapshotFields,
} from './chat-turn-generation.js';
import { buildTaskGroupContextProjection } from './chat-context-projection.js';

export {
  ChatConcurrencyLimitError,
  ChatEmployeeUnavailableError,
  ChatQueueFullError,
  ChatTurnInProgressError,
  ChatWorkspaceNotAllowedError,
  RETRYABLE_TURN_STATUSES,
} from './chat-turn-contracts.js';
export type {
  AnswerPermissionResult,
  CancelTurnResult,
  ChatTurnServiceDeps,
  RetryChatTurnInput,
  RetryTurnResult,
  StartChatTurnInput,
  StartChatTurnResult,
  SwitchChatWorkspaceResult,
  SwitchChatWorkspaceTarget,
} from './chat-turn-contracts.js';

export class ChatTurnService {
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly cancelGraceMs: number;
  private readonly workspacesRoot: string;
  private readonly permissionTtlMs: number;
  private readonly agentQueueLimit: number;
  private readonly queuedInputs = new Map<string, {
    employee?: Employee | undefined;
    systemPrompt?: string | undefined;
    skills: readonly ChatSkillInput[];
  }>();
  private readonly lifecycle: ChatTurnLifecycle;
  /**
   * M10b b1: turns an operator stopped. The registry entry is torn down in the
   * attempt's `finally`, i.e. *before* the failure path runs, so the stop intent
   * has to outlive the registry - otherwise a killed cancelled turn settles as
   * a crash. Entries are dropped when the turn settles.
   */
  private readonly cancelledTurnIds = new Set<string>();
  /** M10c: pending permission cards + per-conversation session grants. */
  private readonly permissions: ChatPermissionBook;

  constructor(private readonly deps: ChatTurnServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.cancelGraceMs = deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
    this.permissionTtlMs = deps.permissionTtlMs ?? DEFAULT_PERMISSION_TTL_MS;
    this.workspacesRoot = deps.workspacesRoot ?? join(dirname(deps.runsRoot), 'chat-workspaces');
    this.agentQueueLimit = deps.agentQueueLimit ?? DEFAULT_AGENT_QUEUE_LIMIT;
    this.lifecycle = new ChatTurnLifecycle({ store: deps.store, now: this.now });
    this.permissions = new ChatPermissionBook({
      store: deps.store,
      registry: deps.registry,
      hub: deps.hub,
      now: this.now,
      permissionTtlMs: this.permissionTtlMs,
    });
  }

  /**
   * Single-flight: one un-settled turn per conversation. Pass an employeeId
   * for the CHAT-TG-04 per-conversation+agent lock; without it, reports whether
   * the conversation has any running turn (delete/workspace guards).
   */
  hasRunningTurn(conversationId: string, employeeId?: string): boolean {
    return this.deps.registry.hasRunningTurn(conversationId, employeeId);
  }

  /**
   * a5/M10c: answer a pending permission card on a running turn.
   *
   * First-answer-wins is enforced by the conditional `chat_events` update
   * (`WHERE status='pending'`): a second tab or a late click gets
   * `already_resolved` and never reaches the ACP client again. `scope='session'`
   * records a grant for the conversation's current execution context; the
   * grant is cleared by a workspace switch or a retry.
   */
  answerPermissionDetailed(
    turnId: string,
    permissionId: string,
    outcome: 'selected' | 'cancelled',
    optionId?: string,
    scope?: 'once' | 'session',
  ): AnswerPermissionResult {
    return this.permissions.answerDetailed(turnId, permissionId, outcome, optionId, scope);
  }

  /** Backwards-compatible boolean wrapper (M10a a5 callers and tests). */
  answerPermission(turnId: string, permissionId: string, outcome: 'selected' | 'cancelled', optionId?: string): boolean {
    const result = this.answerPermissionDetailed(turnId, permissionId, outcome, optionId);
    return result.ok;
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
    if (turn.status === 'queued') {
      this.queuedInputs.delete(turnId);
      const cancelled = this.lifecycle.settleTurn({ turnId, status: 'cancelled', reason: CANCELLED_TURN_NOTE });
      this.deps.hub.publish(turnId, {
        type: 'cancelled',
        turnId,
        attempt: turn.attemptCount,
        durationMs: 0,
        runtime: turn.runtime ?? '',
        requestedRuntime: turn.requestedRuntime ?? turn.runtime ?? '',
      });
      return { ok: true, turn: cancelled };
    }
    const entry = this.deps.registry.requestCancel(turnId);
    if (!entry) {
      // Durable `running` with nothing registered: no attempt will ever settle
      // it (an `abandonTurn` whose store write failed). The stop finishes that
      // job; until it succeeds the turn still reads as not running.
      if (turn.status === 'running') {
        try {
          this.lifecycle.settleTurn({ turnId, status: 'cancelled', reason: CANCELLED_TURN_NOTE });
        } catch {
          // Still unwritable; the startup reconciliation settles it.
        }
        if (this.deps.store.getTurn(turnId)?.status === 'cancelled') {
          this.deps.hub.publish(turnId, {
            type: 'cancelled',
            turnId,
            attempt: turn.attemptCount,
            durationMs: 0,
            runtime: turn.runtime ?? '',
            requestedRuntime: turn.requestedRuntime ?? turn.runtime ?? '',
          });
          this.drainQueue(turn.conversationId, turn.employeeId);
          return { ok: true, turn: this.deps.store.getTurn(turnId) ?? turn };
        }
      }
      return { ok: false, reason: 'not_running' };
    }

    this.cancelledTurnIds.add(turnId);
    this.deps.store.updateTurn(turnId, { cancelRequested: true });

    // M10c: every pending ask (agent permission card and fs client service) is
    // answered with cancelled and recorded as `cancelled`, timed-out or not.
    this.permissions.cancelForTurn(turnId, 'cancelled');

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
    this.permissions.cancelForTurn(turn.id, 'cancelled');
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
    this.cancelledTurnIds.delete(turn.id);
    this.releaseTurn(turn);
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
   * M10c: a repo workspace is only usable while its path is still on the
   * allow-list. A conversation bound to a removed repo is refused before a new
   * turn starts (readable error; the repo's files are never touched).
   */
  assertWorkspaceAllowed(conversation: Conversation): void {
    if ((conversation.workspaceKind ?? 'private') !== 'repo') return;
    const dir = conversation.workspaceDir ?? '';
    const allowed = this.deps.workspaceAllowedRepos?.() ?? [];
    if (!dir || !resolveAllowedRepo(dir, allowed)) {
      throw new ChatWorkspaceNotAllowedError(conversation.id, dir);
    }
  }

  /**
   * Resolve (and lazily create for private workspaces) the conversation's cwd.
   * Updates the stored workspace_dir when a legacy row had none.
   */
  private resolveConversationWorkspace(conversation: Conversation): { dir: string; conversation: Conversation } {
    if ((conversation.workspaceKind ?? 'private') === 'repo') {
      this.assertWorkspaceAllowed(conversation);
      return { dir: conversation.workspaceDir ?? '', conversation };
    }
    const dir = ensurePrivateChatWorkspace(this.workspacesRoot, conversation.id);
    if (conversation.workspaceKind !== 'private' || conversation.workspaceDir !== dir) {
      const updated = this.deps.store.updateConversation(conversation.id, {
        workspaceKind: 'private',
        workspaceDir: dir,
        workspaceLabel: conversation.workspaceLabel || PRIVATE_WORKSPACE_LABEL,
      });
      return { dir, conversation: updated ?? conversation };
    }
    return { dir, conversation };
  }

  /**
   * M10c: switch the conversation workspace (idle only). Creates a new ACP
   * session generation, closes the open one with `cwd_switch`, clears every
   * "allow for this session" grant and appends a system note describing the
   * move. Only repos from `ZEUS_WORKSPACE_ALLOWED_REPOS` are accepted.
   */
  switchWorkspace(conversationId: string, target: SwitchChatWorkspaceTarget): SwitchChatWorkspaceResult {
    const conversation = this.deps.store.getConversation(conversationId);
    if (!conversation) return { ok: false, reason: 'not_found' };
    if (this.hasRunningTurn(conversationId)
      || this.deps.store.listTurns(conversationId).some(turn => turn.status === 'running' || turn.status === 'queued')) {
      return { ok: false, reason: 'running' };
    }

    let kind: ChatWorkspaceKind;
    let dir: string;
    let label: string;
    if (target.kind === 'repo') {
      const allowed = resolveAllowedRepo(target.repoPath, this.deps.workspaceAllowedRepos?.() ?? []);
      if (!allowed) return { ok: false, reason: 'not_allowed' };
      kind = 'repo';
      dir = allowed;
      label = workspaceLabelFor('repo', allowed);
    } else {
      kind = 'private';
      dir = ensurePrivateChatWorkspace(this.workspacesRoot, conversationId);
      label = PRIVATE_WORKSPACE_LABEL;
    }

    const currentKind = conversation.workspaceKind ?? 'private';
    const currentLabel = conversation.workspaceLabel || workspaceLabelFor(currentKind, conversation.workspaceDir);
    this.permissions.clearGrants(conversationId);
    if (currentKind === kind && conversation.workspaceDir === dir) {
      const updated = this.deps.store.updateConversation(conversationId, {
        workspaceKind: kind,
        workspaceDir: dir,
        workspaceLabel: label,
      });
      return { ok: true, conversation: updated ?? conversation };
    }

    const at = this.now().toISOString();
    for (const generation of this.deps.store.listSessionGenerations(conversationId)) {
      if (!generation.closedAt) this.deps.store.closeSessionGeneration(generation.id, 'cwd_switch', at);
    }
    const generation = this.deps.store.createSessionGeneration({
      conversationId,
      runtime: conversation.runtimeId,
      cwd: dir,
      kind: 'new',
    });
    const updated = this.deps.store.updateConversation(conversationId, {
      workspaceKind: kind,
      workspaceDir: dir,
      workspaceLabel: label,
      harnessSessionId: null,
    }) ?? conversation;
    const message = this.deps.store.appendMessage({
      conversationId,
      role: 'system',
      content: `工作区已切换：${currentLabel} → ${label}；已开启新的执行上下文，之前的本会话授权已清空。`,
    });
    return { ok: true, conversation: updated, generation, message };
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
    if (this.hasRunningTurn(conversation.id, existing.employeeId)) return { ok: false, reason: 'in_progress' };
    this.assertEmployeeRunnable(input.employee, existing.employeeId);
    // M10c: a repo workspace removed from the allow-list refuses to run again.
    this.assertWorkspaceAllowed(conversation);
    // A retry puts a turn back into `running`, so it answers to the same caps.
    this.assertConcurrency(existing.employeeId);

    const messages = this.deps.store.listMessages(conversation.id);
    const ownUser = [...messages].reverse().find(m => m.turnId === existing.id && m.role === 'user');
    const triggerMessage = existing.triggerMessageId ? this.deps.store.getMessage(existing.triggerMessageId) : undefined;
    const userText = ownUser?.content ?? triggerMessage?.content;
    if (userText === undefined || userText.trim() === '') return { ok: false, reason: 'prompt_missing' };

    const turn = this.lifecycle.reopenTurn(existing.id);
    // A retry must not inherit the previous attempt's stop intent, and a client
    // that subscribes to the retry must not replay the old terminal event.
    this.cancelledTurnIds.delete(turn.id);
    // A new attempt opens a new ACP session → session-scoped grants are cleared.
    this.permissions.clearGrants(conversation.id);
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
        history: messages.filter(m => !(m.turnId === existing.id && m.role === 'user') && m.id !== existing.triggerMessageId),
        userText,
      },
      turn,
    ).catch((error: unknown) => {
      // Same defensive net as startTurn.
      this.abandonTurn(turn, error);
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
          ?? (existing.triggerMessageId ? this.deps.store.getMessage(existing.triggerMessageId) : undefined)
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
    this.assertEmployeeRunnable(input.employee, employeeId);
    const appendUserMessage = input.appendUserMessage !== false;
    const triggerMessage = appendUserMessage
      ? undefined
      : (input.triggerMessageId ? this.deps.store.getMessage(input.triggerMessageId) : undefined);
    if (!appendUserMessage) {
      if (!triggerMessage || triggerMessage.conversationId !== conversation.id) {
        throw new Error(`trigger message not found in conversation: ${input.triggerMessageId ?? '(missing)'}`);
      }
      if (triggerMessage.senderKind === 'agent' || triggerMessage.role === 'agent') {
        throw new Error('agent messages cannot trigger agent turns');
      }
    }
    const isTaskGroup = conversation.kind === 'task_group';
    const agentBusy = this.hasRunningTurn(conversation.id, employeeId)
      || this.deps.store.listTurns(conversation.id).some(turn => turn.employeeId === employeeId && turn.status === 'running');
    if (agentBusy) {
      if (!isTaskGroup) throw new ChatTurnInProgressError(conversation.id);
      if (!triggerMessage) throw new Error('queued task-group turns require an existing trigger message');
      if (this.deps.store.listQueuedTurns(conversation.id, employeeId).length + 1 >= this.agentQueueLimit) {
        throw new ChatQueueFullError(conversation.id, employeeId, this.agentQueueLimit);
      }
      const runtime = this.resolveRuntime(input);
      const queuedTurn = this.deps.store.createTurn({
        conversationId: conversation.id,
        employeeId,
        status: 'queued',
        requestedRuntime: runtime,
        runtime,
        ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
        triggerMessageId: triggerMessage.id,
        ...(input.triggerPolicy ? { triggerPolicy: input.triggerPolicy } : {}),
        ...(input.skills.length > 0 ? { skillIdsJson: JSON.stringify(input.skills.map(skill => skill.id)) } : {}),
      });
      this.queuedInputs.set(queuedTurn.id, {
        ...(input.employee ? { employee: input.employee } : {}),
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        skills: input.skills,
      });
      return { turn: queuedTurn, userMessage: triggerMessage, queued: true };
    }
    this.assertConcurrency(employeeId);
    this.assertWorkspaceAllowed(conversation);
    // Ensure the private workspace directory exists and the row records it.
    this.resolveConversationWorkspace(conversation);

    const runtime = this.resolveRuntime(input);
    const turn = this.deps.store.createTurn({
      conversationId: conversation.id,
      employeeId,
      requestedRuntime: runtime,
      runtime,
      ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
      ...(triggerMessage ? { triggerMessageId: triggerMessage.id } : {}),
      ...(input.triggerPolicy ? { triggerPolicy: input.triggerPolicy } : {}),
      ...(input.skills.length > 0 ? { skillIdsJson: JSON.stringify(input.skills.map(skill => skill.id)) } : {}),
    });
    let userMessage: ChatMessage;
    if (appendUserMessage) {
      try {
        userMessage = this.deps.store.appendMessage({
          conversationId: conversation.id,
          role: 'user',
          senderKind: input.senderPrincipalId ? 'human' : 'operator',
          ...(input.senderPrincipalId !== undefined ? { senderPrincipalId: input.senderPrincipalId } : {}),
          ...(input.senderEmployeeId !== undefined ? { senderEmployeeId: input.senderEmployeeId } : {}),
          content: input.userText,
          turnId: turn.id,
        });
      } catch (error) {
        // The turn row is durable already. Left alone it stays `running` with no
        // attempt to settle it: the conversation refuses messages and deletion,
        // and the employee's concurrency slot stays taken for the life of the process.
        this.abandonTurn(turn, error);
        throw error;
      }
    } else {
      userMessage = triggerMessage!;
    }

    this.deps.registry.register({
      turnId: turn.id,
      conversationId: conversation.id,
      employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });

    const runInput = triggerMessage
      ? { ...input, history: input.history.filter(message => message.id !== triggerMessage.id) }
      : input;
    void this.runTurn(runInput, turn).catch((error: unknown) => {
      // Defensive: runTurn settles every terminal path itself; a stray throw must
      // not become an unhandled rejection — nor leave the turn unsettled.
      this.abandonTurn(turn, error);
    });

    return { turn, userMessage };
  }

  /**
   * A turn only ever runs for an active agent employee — the rule the board
   * enforces in `requireAgentEmployee`. The HTTP face resolves the employee and
   * refuses a missing one before it gets here; a caller that passes none (tests,
   * internal use) is trusted with the conversation's own `employeeId`.
   */
  private assertEmployeeRunnable(employee: Employee | undefined, employeeId: string): void {
    if (!employee) return;
    if (employee.type !== 'agent') throw new ChatEmployeeUnavailableError(employeeId, `not an agent (${employee.type})`);
    if (employee.status !== 'active') throw new ChatEmployeeUnavailableError(employeeId, `status is ${employee.status}`);
  }

  /**
   * Settle a turn whose attempt never got under way: a durable `running` row
   * exists but a later write threw, so no path will ever settle it. The store
   * write may fail again (the store is what broke); the in-memory teardown runs
   * regardless, and the startup reconciliation finishes the row on the next boot.
   */
  private abandonTurn(turn: ChatTurn, error: unknown): void {
    const kind = classifyRunFailure(error);
    const message = error instanceof Error ? error.message : String(error);
    this.permissions.cancelForTurn(turn.id, 'cancelled');
    try {
      this.lifecycle.settleTurn({
        turnId: turn.id,
        status: 'failed',
        failureKind: kind,
        reason: `这一轮没能启动：${message}`,
      });
    } catch {
      // The store itself is failing; `reconcileInterruptedTurns` settles it at boot.
    }
    this.deps.hub.publish(turn.id, {
      type: 'error',
      turnId: turn.id,
      attempt: turn.attemptCount,
      kind,
      message,
      retryable: true,
    });
    this.cancelledTurnIds.delete(turn.id);
    this.releaseTurn(turn);
  }

  private shortError(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  /** T0-M10d: the allowed fallback runtime for an ACP primary (never a silent third runtime). */
  private fallbackRuntimeFor(runtime: string): string | undefined {
    const fallback = (this.deps.fallbackRuntime ?? '').trim();
    if (!fallback || fallback === runtime) return undefined;
    if (!isAcpRuntime(fallback)) return undefined;
    return fallback;
  }

  /**
   * Automatic fallback is allowed only when the provider throttled us before any
   * body text or tool side effect: a new generation + new attempt on the backup
   * runtime, with recent context rebuilt from `messages` and a system note.
   */
  private canAutoFallback(error: unknown, runtime: string): boolean {
    return (
      error instanceof ChatRateLimited &&
      !error.producedOutput &&
      this.fallbackRuntimeFor(runtime) !== undefined
    );
  }

  private async runFallbackAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    primaryAttempt: ChatTurnAttempt,
    primaryAgentMessage: ChatMessage,
    primaryRuntime: string,
    requestedRuntime: string,
    cwd: string,
    startedAt: Date,
    error: unknown,
  ): Promise<void> {
    const fallback = this.fallbackRuntimeFor(primaryRuntime);
    if (!fallback) {
      await this.settleFailure(turn, primaryAttempt, primaryAgentMessage, primaryRuntime, requestedRuntime, startedAt, error);
      return;
    }
    const at = this.now().toISOString();
    const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
    this.permissions.cancelForTurn(turn.id, 'cancelled');
    this.lifecycle.finishAttempt({
      attemptId: primaryAttempt.id,
      closeReason: 'crashed',
      failureKind: 'rate_limit',
      durationMs,
    });
    this.deps.store.updateMessage(primaryAgentMessage.id, {
      runtime: primaryRuntime,
      requestedRuntime,
      failureKind: 'rate_limit',
      durationMs,
    });

    for (const generation of this.deps.store.listSessionGenerations(turn.conversationId)) {
      if (!generation.closedAt) this.deps.store.closeSessionGeneration(generation.id, 'fallback', at);
    }
    this.permissions.clearGrants(turn.conversationId);

    const isTaskGroup = (input.conversation.kind ?? 'agent_dm') === 'task_group';
    const messages = this.deps.store.listMessages(turn.conversationId);
    const history = isTaskGroup
      ? []
      : messages.filter(message => !(message.turnId === turn.id && message.role === 'user')
        && message.id !== turn.triggerMessageId);
    const section = isTaskGroup ? undefined : buildChatHistorySection(history);
    const snapshot = makeTurnProfileSnapshot(input, fallback, this.now());
    const generation = this.deps.store.createSessionGeneration({
      conversationId: turn.conversationId,
      runtime: fallback,
      cwd,
      kind: 'reopen',
      ...snapshotFields(snapshot),
    });
    this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
    const carried = isTaskGroup
      ? '已按任务群上下文投影重建上下文'
      : section && section.messageCount > 0
        ? `已从本会话最近 ${section.messageCount} 条消息重建上下文${section.truncated ? '（较早部分超出预算，已截断）' : ''}`
        : '此前没有可携带的对话消息';
    this.deps.store.appendMessage({
      conversationId: turn.conversationId,
      role: 'system',
      content: `运行时 ${primaryRuntime} 被限流，已自动切换到 ${fallback} 执行（新一轮执行上下文，不会续写上一段输出）；${carried}。`,
    });

    const { attempt, agentMessage } = this.lifecycle.beginAttempt({
      turnId: turn.id,
      runtime: fallback,
      requestedRuntime,
      cwd,
      generationId: generation.id,
    });
    this.deps.registry.register({
      turnId: turn.id,
      conversationId: turn.conversationId,
      employeeId: turn.employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });
    this.deps.hub.publish(turn.id, {
      type: 'status',
      turnId: turn.id,
      attempt: attempt.attempt,
      status: 'running',
      requestedRuntime,
      runtime: fallback,
    });
    const fallbackInput: StartChatTurnInput = {
      ...input,
      conversation: this.deps.store.getConversation(turn.conversationId) ?? input.conversation,
      history,
      runtimeId: fallback,
    };
    const plan: AcpSessionPlan = {
      generation,
      resume: false,
      fresh: true,
      rebuildContext: !isTaskGroup,
      profileSnapshot: snapshot,
    };
    try {
      await this.runAcpAttempt(fallbackInput, turn, attempt, agentMessage, fallback, requestedRuntime, plan);
    } catch (second) {
      await this.settleFailure(turn, attempt, agentMessage, fallback, requestedRuntime, startedAt, second);
    }
  }

  /**
   * CHAT-TG-05: replace caller-provided raw history with the deterministic
   * task-group projection and persist its audit manifest on the turn.
   */
  private prepareTaskGroupProjection(rawInput: StartChatTurnInput, turn: ChatTurn): StartChatTurnInput {
    const conversation = rawInput.conversation;
    const context = this.deps.resolveProjectionContext?.(conversation, turn.employeeId);
    const triggerMessageId = turn.triggerMessageId ?? rawInput.triggerMessageId;
    const projection = buildTaskGroupContextProjection({
      conversation: { id: conversation.id, ...(conversation.kind ? { kind: conversation.kind } : {}) },
      targetEmployeeId: turn.employeeId,
      ...(triggerMessageId ? { triggerMessageId } : {}),
      currentTurnId: turn.id,
      ...(context?.anchor ? { anchor: context.anchor } : {}),
      participants: context?.participants ?? [],
      workspace: context?.workspace ?? {
        kind: conversation.workspaceKind ?? 'private',
        ...(conversation.workspaceLabel ? { label: conversation.workspaceLabel } : {}),
        permissionMode: conversation.permissionMode ?? 'ask',
      },
      messages: this.deps.store.listMessages(conversation.id),
      ...(this.deps.projectionMaxChars !== undefined ? { maxChars: this.deps.projectionMaxChars } : {}),
      ...(this.deps.projectionWindowLimit !== undefined ? { maxWindowMessages: this.deps.projectionWindowLimit } : {}),
    });
    this.deps.store.updateTurn(turn.id, {
      projectionVersion: projection.projectionVersion,
      projectionJson: JSON.stringify(projection.manifest),
    });
    return {
      ...rawInput,
      ...(triggerMessageId ? { triggerMessageId } : {}),
      history: [],
      projectionText: projection.contextText,
    };
  }

  private async runTurn(rawInput: StartChatTurnInput, turn: ChatTurn): Promise<void> {
    const input = (rawInput.conversation.kind ?? 'agent_dm') === 'task_group'
      ? this.prepareTaskGroupProjection(rawInput, turn)
      : rawInput;
    const runtime = turn.runtime ?? this.resolveRuntime(input);
    const startedAt = this.now();
    const requestedRuntime = input.runtimeId ?? turn.requestedRuntime ?? runtime;
    let cwd: string;
    try {
      cwd = this.resolveConversationWorkspace(input.conversation).dir;
    } catch (error) {
      // Workspace resolution failed between startTurn and the attempt start
      // (e.g. the repo vanished). Settle through the normal failure path.
      const { attempt, agentMessage } = this.lifecycle.beginAttempt({
        turnId: turn.id,
        runtime,
        requestedRuntime,
      });
      await this.settleFailure(turn, attempt, agentMessage, runtime, requestedRuntime, startedAt, error);
      return;
    }

    let plan: AcpSessionPlan | undefined;
    if (isAcpRuntime(runtime)) {
      try {
        const generationDeps = { store: this.deps.store, now: this.now, clearSessionGrants: (id: string) => this.permissions.clearGrants(id) };
        plan = (input.conversation.kind ?? 'agent_dm') === 'task_group'
          ? planTaskGroupGeneration(generationDeps, input, turn, runtime, cwd)
          : planAcpGeneration(generationDeps, input, turn, runtime, cwd);
      } catch (error) {
        const { attempt, agentMessage } = this.lifecycle.beginAttempt({
          turnId: turn.id,
          runtime,
          requestedRuntime,
          cwd,
        });
        await this.settleFailure(turn, attempt, agentMessage, runtime, requestedRuntime, startedAt, error);
        return;
      }
    }

    // Re-read the fresh attempt number and agent row from the lifecycle.
    const { attempt, agentMessage } = this.lifecycle.beginAttempt({
      turnId: turn.id,
      runtime,
      requestedRuntime,
      cwd,
      ...(plan ? { generationId: plan.generation.id } : {}),
    });
    this.deps.hub.publish(turn.id, {
      type: 'status',
      turnId: turn.id,
      attempt: attempt.attempt,
      status: 'running',
      requestedRuntime,
      runtime,
    });

    try {
      if (isAcpRuntime(runtime) && plan) {
        await this.runAcpAttempt(input, turn, attempt, agentMessage, runtime, requestedRuntime, plan);
      } else {
        await this.runOneShotAttempt(input, turn, attempt, agentMessage, runtime);
      }
    } catch (error) {
      if (this.canAutoFallback(error, runtime)) {
        await this.runFallbackAttempt(input, turn, attempt, agentMessage, runtime, requestedRuntime, cwd, startedAt, error);
        return;
      }
      await this.settleFailure(turn, attempt, agentMessage, runtime, requestedRuntime, startedAt, error);
      return;
    }
    // The success path settles inside runAcpAttempt/runOneShotAttempt.
  }

  /**
   * Stream one attempt through the ACP client, throttling body writes.
   *
   * T0-M10d: the attempt first establishes the generation's ACP session —
   * resuming it with `session/load` / `session/resume` when possible, else
   * opening a fresh `session/new` (identity via the protocol `systemPrompt`
   * field when advertised, else a first-prompt context block; reopened
   * generations also carry the rebuilt recent transcript).
   */
  private async runAcpAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    attempt: ChatTurnAttempt,
    agentMessage: ChatMessage,
    runtime: string,
    requestedRuntime: string,
    plan: AcpSessionPlan,
  ): Promise<void> {
    const startedAt = this.now();
    const command = resolveAcpRuntimeCommand(runtime)!;
    const workspaceRoot = attempt.cwd ?? '';

    let accumulated = '';
    let flushedLength = 0;
    // History replay during `session/load` also arrives as session/update
    // notifications; drop them until the prompt actually starts.
    let acceptingEvents = false;
    let sawToolEvent = false;
    const flush = (): void => {
      if (flushedLength === accumulated.length) return;
      this.deps.store.updateMessage(agentMessage.id, { content: accumulated });
      flushedLength = accumulated.length;
    };
    const flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);
    flushTimer.unref();

    const persistEvent: PersistChatEvent = (kind, payload, status) => {
      return this.deps.store.appendEvent({
        turnId: turn.id,
        attemptId: attempt.id,
        conversationId: turn.conversationId,
        kind,
        ...(status !== undefined ? { status } : {}),
        payloadJson: JSON.stringify(payload),
      });
    };

    const createAsk: CreateAsk = (spec) => this.permissions.createAsk(turn, attempt, persistEvent, spec);
    // M10c: explicit child-process environment. The ACP runtime gets base keys
    // plus its registered keys only — never the inherited process.env that
    // carries ZEUS_*TOKEN*, DB paths or cloud credentials.
    const childEnv = buildChatChildEnv({ runtimeId: runtime, extraEnv: this.deps.env?.() });

    const client = new AcpClient({
      command: command.command,
      args: command.args,
      maxWallSeconds: Math.max(1, Math.ceil(this.timeoutMs / 1000)),
      envAllowList: Object.keys(childEnv),
      env: childEnv,
      onServerRequest: ctx => this.handleClientServiceRequest(ctx, workspaceRoot, turn, createAsk),
      ...(this.deps.spawnImpl ? { spawnImpl: this.deps.spawnImpl } : {}),
    });

    // a5: expose answerPermission so an HTTP route can answer a pending
    // permission card while this attempt is streaming. hardStop is bound now so
    // a stop during initialize/load can still tear the child down.
    const registered = this.deps.registry.get(turn.id);
    if (registered) {
      registered.answerPermission = (permissionId, outcome, optionId) => {
        client.answerPermission(permissionId, outcome === 'cancelled' ? 'cancelled' : 'selected', optionId);
      };
      registered.hardStop = () => client.close();
    }

    client.onEvent(event => {
      if (!acceptingEvents) return;
      if (event.kind === 'message_chunk') {
        accumulated += event.text;
        this.deps.hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: attempt.attempt, text: event.text });
        if (accumulated.length - flushedLength >= FLUSH_CHAR_THRESHOLD) flush();
        return;
      }
      if (event.kind === 'permission_request') {
        this.handleAgentPermissionRequest(turn, attempt, event, client, workspaceRoot, createAsk, persistEvent);
        return;
      }
      if (event.kind === 'tool_call' || event.kind === 'tool_call_update') sawToolEvent = true;
      this.mapNonBodyEvent(turn.id, attempt, event, persistEvent);
    });

    try {
      const init = await client.initialize({ name: 'zeus', version: '0.1.0' });
      const capabilities = probeCapabilities(init);
      let generation = plan.generation;
      let snapshot = plan.profileSnapshot;
      let rebuildContext = plan.rebuildContext;
      let freshSession = false;
      let sessionId: string | undefined;

      const protocolSystemPrompt = (): AcpSystemPrompt | undefined => {
        if (!capabilities.systemPrompt.supported) return undefined;
        const identity = buildChatIdentityText(snapshot);
        if (!identity) return undefined;
        return { mode: 'append', content: [{ type: 'text', text: identity }] };
      };

      const mcpServers = this.deps.mcpServers?.() ?? [];
      if (plan.resume && generation.acpSessionId) {
        const existingId = generation.acpSessionId;
        const systemPrompt = protocolSystemPrompt();
        const resumeParams: AcpResumeParams = {
          sessionId: existingId,
          cwd: workspaceRoot,
          mcpServers,
          ...(systemPrompt ? { systemPrompt } : {}),
        };
        try {
          if (capabilities.loadSession) await client.load(resumeParams);
          else if (capabilities.resume) await client.resume(resumeParams);
          else throw new Error('agent advertises neither loadSession nor resume');
          sessionId = existingId;
          freshSession = false;
        } catch (error) {
          // The old session cannot be resumed: close that generation and open a
          // fresh one with a new profile snapshot + rebuilt context.
          const at = this.now().toISOString();
          this.deps.store.closeSessionGeneration(generation.id, 'session_lost', at);
          this.permissions.clearGrants(turn.conversationId);
          snapshot = makeTurnProfileSnapshot(input, runtime, this.now());
          generation = this.deps.store.createSessionGeneration({
            conversationId: turn.conversationId,
            runtime,
            cwd: workspaceRoot,
            kind: 'reopen',
            ...snapshotFields(snapshot),
          });
          rebuildContext = true;
          appendReopenSystemMessage(this.deps.store, turn.conversationId, `原执行会话无法恢复：${this.shortError(error)}`, input.history);
          this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
        }
      }

      if (!sessionId) {
        const systemPrompt = protocolSystemPrompt();
        const session = await client.newSession({
          cwd: workspaceRoot,
          mcpServers,
          ...(systemPrompt ? { systemPrompt } : {}),
        });
        sessionId = session.sessionId;
        freshSession = true;
        this.deps.store.updateSessionGeneration(generation.id, {
          runtime,
          cwd: workspaceRoot,
          acpSessionId: sessionId,
          ...snapshotFields(snapshot),
        });
        this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: sessionId });
      }

      this.deps.store.updateTurnAttempt(attempt.id, {
        ...(attempt.generationId !== generation.id ? { generationId: generation.id } : {}),
        acpSessionId: sessionId,
      });

      // b1: the session id only exists now, so the cancel/kill hooks are bound
      // here rather than at registration time.
      const entry = this.deps.registry.get(turn.id);
      if (entry) {
        entry.cancelSession = () => client.cancel(sessionId);
        entry.hardStop = () => client.close();
      }

      // T0-M10d prompt blocks: identity (degraded path only, first turn of a
      // fresh session) → rebuilt history (reopen/fallback) → this turn's skills
      // → the user message. A resumed session keeps its own ACP-side history.
      const blocks: AcpContentBlock[] = [];
      const identityText = buildChatIdentityText(snapshot);
      if (freshSession && !capabilities.systemPrompt.supported && identityText) {
        blocks.push({ type: 'text', text: buildIdentityContextBlock(identityText) });
      }
      if (input.projectionText) {
        blocks.push({ type: 'text', text: input.projectionText });
      }
      if (rebuildContext && !input.projectionText) {
        const historySection = buildChatHistorySection(input.history);
        if (historySection.text) {
          blocks.push({
            type: 'text',
            text: `[对话历史（重建）]\n${historySection.text}${historySection.truncated ? '\n（较早的历史超出预算，已截断）' : ''}`,
          });
        }
      }
      const skillsText = buildChatSkillsSection(input.skills);
      if (skillsText) blocks.push({ type: 'text', text: skillsText });
      blocks.push({ type: 'text', text: input.userText.trim() });

      // A stop requested while initialize/load/new was in flight settles before
      // any prompt goes out to the agent.
      if (this.isCancelRequested(turn.id)) {
        const elapsed = Math.max(0, this.now().getTime() - startedAt.getTime());
        this.settleCancelled(turn, attempt, elapsed, runtime, requestedRuntime);
        return;
      }

      acceptingEvents = true;
      let result: { stopReason: string };
      try {
        result = await client.prompt(sessionId, blocks);
      } catch (error) {
        if (this.isCancelRequested(turn.id)) throw error;
        const detail = `${error instanceof Error ? error.message : String(error)}${error instanceof AcpError && error.stderrTail ? `\n${error.stderrTail}` : ''}`;
        const throttle = detectRateLimit(detail);
        if (throttle.limited) {
          throw new ChatRateLimited(describeRateLimit(throttle, runtime), runtime, {
            producedOutput: accumulated.length > 0 || sawToolEvent,
          });
        }
        throw error;
      }

      flush();
      const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
      // A cancelled prompt answers with stopReason 'cancelled'; the in-process
      // flag also covers a turn stopped between the last chunk and the answer.
      if (result.stopReason === 'cancelled' || this.isCancelRequested(turn.id)) {
        this.settleCancelled(turn, attempt, durationMs, runtime, requestedRuntime);
        return;
      }
      // A throttled runtime may print the 429 notice as its answer and still
      // end the turn cleanly; treat that as a rate-limit failure, not an answer.
      const answerThrottle = detectRateLimit(accumulated);
      if (answerThrottle.limited && !sawToolEvent) {
        throw new ChatRateLimited(describeRateLimit(answerThrottle, runtime), runtime, { producedOutput: true });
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
      this.permissions.cancelForTurn(turn.id, 'cancelled');
      client.close();
      this.releaseTurn(turn);
    }
  }

  /**
   * M10c: apply the permission policy to an agent-raised
   * `session/request_permission`. Inside-workspace read/edit is auto-allowed,
   * sensitive/destructive requests are denied outright, session grants skip the
   * card, and anything else persists a pending card and waits for an answer.
   */
  private handleAgentPermissionRequest(
    turn: ChatTurn,
    attempt: ChatTurnAttempt,
    event: Extract<AcpChatEvent, { kind: 'permission_request' }>,
    client: AcpClient,
    workspaceRoot: string,
    createAsk: CreateAsk,
    persistEvent: PersistChatEvent,
  ): void {
    const subject = {
      sessionId: event.sessionId,
      toolCallId: event.toolCallId,
      ...(event.toolName !== undefined ? { toolName: event.toolName } : {}),
      ...(event.toolKind !== undefined ? { toolKind: event.toolKind } : {}),
      ...(event.title !== undefined ? { title: event.title } : {}),
      ...(event.rawInput !== undefined ? { rawInput: event.rawInput } : {}),
    };
    const evaluation = evaluatePermissionRequest({ workspaceRoot, subject });
    const grantKey = evaluation.grantKey || permissionGrantKey(subject);
    const command = extractCommand(event.rawInput);
    const [firstPath] = extractPaths(event.rawInput);
    const detail: ChatPermissionDetail = {
      ...(event.toolName ? { toolName: event.toolName } : {}),
      ...(event.toolKind ? { toolKind: event.toolKind } : {}),
      ...(event.title ? { title: event.title } : {}),
      ...(command ? { command: command.slice(0, 1000) } : {}),
      ...(firstPath ? { path: firstPath } : {}),
      reason: evaluation.reason,
      grantKey,
    };
    const recordAuto = (status: 'answered' | 'cancelled', auto: NonNullable<ChatPermissionDetail['auto']>): void => {
      persistEvent(
        'permission',
        {
          permissionId: event.permissionId,
          toolCallId: event.toolCallId,
          options: event.options,
          detail: { ...detail, auto },
        },
        status,
      );
    };
    const allowOnce = chooseAllowOnceOption(event.options);

    if (evaluation.action === 'deny') {
      recordAuto('cancelled', 'denied');
      const reject = chooseRejectOption(event.options);
      if (reject) client.answerPermission(event.permissionId, 'selected', reject.optionId);
      else client.answerPermission(event.permissionId, 'cancelled');
      return;
    }
    // Auto-allow and session grants mean "allow once" and nothing else. An
    // option list without a once option used to fall through to any `allow*`
    // option — `allow_always` lets the agent stop asking for the rest of the
    // session — or even to the first option, which may be the reject one.
    // Those lists go to the operator instead.
    if (allowOnce && (evaluation.action === 'allow' || this.permissions.hasGrant(turn.conversationId, grantKey))) {
      recordAuto('answered', evaluation.action === 'allow' ? 'allowed' : 'session-grant');
      client.answerPermission(event.permissionId, 'selected', allowOnce.optionId);
      return;
    }
    void attempt;
    createAsk({
      permissionId: event.permissionId,
      toolCallId: event.toolCallId,
      options: event.options,
      grantKey,
      detail,
      kind: 'agent',
    });
  }

  /**
   * M10c: ACP client-service requests (`fs/read_text_file`, `fs/write_text_file`,
   * `terminal/*`). Workspace-inside reads/writes are served directly (after the
   * realpath guard), outside-workspace paths raise a confirmation card, and
   * terminal requests fail closed (the agent's own terminal tool asks for
   * permission through `session/request_permission`).
   */
  private handleClientServiceRequest(
    ctx: { id: string | number; method: string; sessionId?: string; params: Record<string, unknown> },
    workspaceRoot: string,
    turn: ChatTurn,
    createAsk: CreateAsk,
  ): AcpServerRequestReply | Promise<AcpServerRequestReply> {
    const method = ctx.method;
    if (method === 'fs/read_text_file' || method === 'fs/write_text_file') {
      const rawPath = typeof ctx.params.path === 'string' ? ctx.params.path : '';
      const verdict = classifyWorkspacePath(workspaceRoot, rawPath);
      if (verdict === 'sensitive' || verdict === 'invalid') {
        return { error: { code: -32000, message: `path denied by workspace policy (${verdict})` } };
      }
      if (verdict === 'inside') {
        const outcome = performFsRequest(method, workspaceRoot, ctx.params);
        return outcome.ok ? { result: outcome.result } : { error: { code: -32000, message: outcome.message } };
      }
      const grantKey = `fs:${rawPath}`;
      if (this.permissions.hasGrant(turn.conversationId, grantKey)) {
        const outcome = performFsRequest(method, workspaceRoot, ctx.params);
        return outcome.ok ? { result: outcome.result } : { error: { code: -32000, message: outcome.message } };
      }
      return new Promise<AcpServerRequestReply>(resolve => {
        const options: AcpPermissionOption[] = [
          { optionId: 'allow-once', name: '允许一次', kind: 'allow_once' },
          { optionId: 'reject', name: '拒绝', kind: 'reject_once' },
        ];
        const detail: ChatPermissionDetail = {
          toolName: method,
          title: method === 'fs/read_text_file' ? '读取工作区外文件' : '写入工作区外文件',
          path: rawPath,
          reason: 'path is outside the conversation workspace',
          grantKey,
        };
        createAsk({
          permissionId: `fs-${turn.id}-${String(ctx.id)}`,
          toolCallId: String(ctx.id),
          options,
          grantKey,
          detail,
          kind: 'client',
          reply: (allowed: boolean) => {
            if (!allowed) {
              resolve({ error: { code: -32000, message: 'outside-workspace path denied by the operator' } });
              return;
            }
            const outcome = performFsRequest(method, workspaceRoot, ctx.params);
            resolve(outcome.ok ? { result: outcome.result } : { error: { code: -32000, message: outcome.message } });
          },
        });
      });
    }
    if (method.startsWith('terminal/')) {
      return {
        error: {
          code: -32000,
          message: 'terminal client service is not available; use the agent terminal tool which asks for permission',
        },
      };
    }
    return { error: { code: -32601, message: `client does not implement ${method}` } };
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
        ...(input.projectionText ? { projectionText: input.projectionText } : {}),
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
      this.releaseTurn(turn);
    }
  }

  private mapNonBodyEvent(
    turnId: string,
    attempt: { id: string; attempt: number },
    event: AcpChatEvent,
    persist: PersistChatEvent,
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
      default:
        // permission_request goes through handleAgentPermissionRequest; plan and
        // server_request are not chat events.
        return;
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
    this.permissions.cancelForTurn(turn.id, 'cancelled');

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
    this.releaseTurn(turn);
  }

  private releaseTurn(turn: ChatTurn): void {
    this.deps.registry.unregister(turn.id);
    this.drainQueue(turn.conversationId, turn.employeeId);
  }

  private resolveQueuedSkills(skillIdsJson?: string): readonly ChatSkillInput[] {
    if (!skillIdsJson) return [];
    let ids: string[] = [];
    try {
      const parsed: unknown = JSON.parse(skillIdsJson);
      if (Array.isArray(parsed)) {
        ids = parsed.filter((value): value is string => typeof value === 'string' && value.trim() !== '');
      }
    } catch {
      return [];
    }
    return this.deps.resolveSkills?.(ids) ?? [];
  }

  private failQueuedTurn(turn: ChatTurn, failureKind: string, reason: string): void {
    try {
      this.lifecycle.settleTurn({ turnId: turn.id, status: 'failed', failureKind, reason });
    } catch {
      // The store is failing; recovery on the next boot settles the row.
    }
    this.deps.hub.publish(turn.id, {
      type: 'error',
      turnId: turn.id,
      attempt: turn.attemptCount,
      kind: failureKind,
      message: reason,
      retryable: true,
    });
  }

  /**
   * CHAT-TG-04: start the first queued turn for an idle conversation+agent.
   * Queued turns that lost their employee/trigger or hit a concurrency cap are
   * settled observably and the next FIFO item is tried.
   */
  private drainQueue(conversationId: string, employeeId: string): boolean {
    const conversation = this.deps.store.getConversation(conversationId);
    if (!conversation || conversation.kind !== 'task_group') return false;
    for (;;) {
      if (this.deps.registry.hasRunningTurn(conversationId, employeeId)) return false;
      const [queued] = this.deps.store.listQueuedTurns(conversationId, employeeId);
      if (!queued) return false;
      const cached = this.queuedInputs.get(queued.id);
      this.queuedInputs.delete(queued.id);
      const employee = cached?.employee ?? this.deps.resolveEmployee?.(employeeId);
      if (!employee || employee.type !== 'agent' || employee.status !== 'active') {
        this.failQueuedTurn(queued, 'employee_unavailable', '员工已不可用，排队中的这一轮未执行');
        continue;
      }
      const trigger = queued.triggerMessageId ? this.deps.store.getMessage(queued.triggerMessageId) : undefined;
      if (!trigger || trigger.conversationId !== conversationId
        || trigger.senderKind === 'agent' || trigger.role === 'agent') {
        this.failQueuedTurn(queued, 'unknown', '触发消息已不可用，排队中的这一轮未执行');
        continue;
      }
      try {
        this.assertConcurrency(employeeId);
        this.assertWorkspaceAllowed(conversation);
        this.resolveConversationWorkspace(conversation);
      } catch (error) {
        this.failQueuedTurn(queued, classifyRunFailure(error), `排队中的这一轮未执行：${this.shortError(error)}`);
        continue;
      }
      const updated = this.deps.store.updateTurn(queued.id, {
        status: 'running',
        startedAt: this.now().toISOString(),
        endedAt: null,
        durationMs: null,
        failureKind: null,
        cancelRequested: false,
      });
      const runningTurn = updated ?? queued;
      const skills = cached?.skills ?? this.resolveQueuedSkills(runningTurn.skillIdsJson);
      this.deps.registry.register({
        turnId: runningTurn.id,
        conversationId,
        employeeId,
        controller: new AbortController(),
        pendingPermissionIds: new Set(),
      });
      const runtime = runningTurn.runtime ?? employee.profile?.runtimeId ?? this.deps.defaultRuntime;
      const input: StartChatTurnInput = {
        conversation,
        employee,
        systemPrompt: cached?.systemPrompt ?? employee.profile?.systemPrompt,
        skills,
        history: this.deps.store.listMessages(conversationId).filter(message => message.id !== trigger.id),
        userText: trigger.content,
        appendUserMessage: false,
        triggerMessageId: trigger.id,
        ...(runningTurn.triggerPolicy ? { triggerPolicy: runningTurn.triggerPolicy } : {}),
        runtimeId: runtime,
        ...(runningTurn.clientRequestId ? { clientRequestId: runningTurn.clientRequestId } : {}),
      };
      void this.runTurn(input, runningTurn).catch((error: unknown) => {
        this.abandonTurn(runningTurn, error);
      });
      return true;
    }
  }

  /**
   * CHAT-TG-04 boot recovery: queued turns survive a restart. Start one FIFO
   * head per conversation+agent; the rest stay queued until their turn settles.
   */
  recoverQueuedTurns(): number {
    const queued = this.deps.store.listAllQueuedTurns();
    const keys = new Map<string, { conversationId: string; employeeId: string }>();
    for (const turn of queued) {
      const conversation = this.deps.store.getConversation(turn.conversationId);
      if (!conversation || conversation.kind !== 'task_group') continue;
      keys.set(`${turn.conversationId}\u0000${turn.employeeId}`, {
        conversationId: turn.conversationId,
        employeeId: turn.employeeId,
      });
    }
    let started = 0;
    for (const key of keys.values()) {
      if (this.deps.registry.hasRunningTurn(key.conversationId, key.employeeId)) continue;
      if (this.drainQueue(key.conversationId, key.employeeId)) started += 1;
    }
    return started;
  }
}
