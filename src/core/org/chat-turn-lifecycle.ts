/**
 * T0-M10a a3: the turn state machine, the agent message-row lifecycle, the
 * in-process turn registry and the startup reconciliation that drains turns left
 * `running` by a process restart.
 *
 * The four-tier model (generation → turn → attempt → event) was landed in a2 as
 * tables and types; this module owns the *behaviour* on top of them. It is
 * deliberately store-agnostic — it operates through the `ChatStore` interface —
 * so the HTTP tests exercise it against `MemoryChatStore` while serve runs it
 * against `SqliteChatStore`.
 *
 * The streaming SSE path (a4) will drive `beginAttempt`/`finishAttempt`/`settle`
 * from the ACP client; the registry is the single-flight gate it shares with the
 * one-shot `postChatMessageRoute`.
 */
import type {
  ChatMessage,
  ChatStore,
  ChatTurn,
  ChatTurnAttempt,
  MessageStatus,
  TurnStatus,
} from './chat-store.js';

/**
 * Which transitions are legal. A terminal status has no outgoing edge except the
 * explicit M10b b2 retry edge: a turn that failed, was cancelled or was
 * interrupted by a restart may be reopened for a new attempt. `completed` stays
 * closed - a finished answer is never rewritten.
 */
export const TURN_TRANSITIONS: Record<TurnStatus, readonly TurnStatus[]> = {
  queued: ['running', 'cancelled', 'interrupted'],
  running: ['completed', 'failed', 'cancelled', 'interrupted'],
  completed: [],
  failed: ['running'],
  cancelled: ['running'],
  interrupted: ['running'],
};

export const TERMINAL_TURN_STATUSES: readonly TurnStatus[] = ['completed', 'failed', 'cancelled', 'interrupted'];

export function isTerminalTurnStatus(status: TurnStatus): boolean {
  return (TERMINAL_TURN_STATUSES as readonly string[]).includes(status);
}

export function canTransition(from: TurnStatus, to: TurnStatus): boolean {
  return (TURN_TRANSITIONS[from] as readonly TurnStatus[]).includes(to);
}

/** Throw when a transition is not on the machine; the service layer owns legality. */
export function assertTurnTransition(from: TurnStatus, to: TurnStatus): void {
  if (canTransition(from, to)) return;
  throw new Error(`illegal turn transition: ${from} -> ${to}`);
}

/** The agent message-row status a terminal turn status maps to. */
export function terminalMessageStatus(status: TurnStatus): MessageStatus | undefined {
  switch (status) {
    case 'completed':
      return 'complete';
    case 'failed':
    case 'interrupted':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return undefined;
  }
}

export interface BeginAttemptInput {
  turnId: string;
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  cwd?: string | undefined;
  generationId?: string | undefined;
  acpSessionId?: string | undefined;
}

export interface FinishAttemptInput {
  attemptId: string;
  closeReason: ChatTurnAttempt['closeReason'];
  failureKind?: string | undefined;
  durationMs?: number | undefined;
}

export interface SettleTurnInput {
  turnId: string;
  status: Exclude<TurnStatus, 'queued' | 'running'>;
  failureKind?: string | undefined;
  /** Reason-only system note; the partial agent text stays on its own row. */
  reason?: string | undefined;
}

export interface ChatTurnLifecycleDeps {
  store: ChatStore;
  now?: (() => Date) | undefined;
}

/**
 * Owns the turn/attempt/message transitions. Every write is a single store call
 * so the durable path can make it one statement; the order matters:
 * attempt → message → turn, so a crash mid-settle never leaves a turn pointing
 * at an attempt that does not exist.
 */
export class ChatTurnLifecycle {
  private readonly now: () => Date;

  constructor(private readonly deps: ChatTurnLifecycleDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Open an attempt: create the agent message row (empty, `streaming`) *before*
   * execution, then the attempt record, then point the turn at it. attempt = the
   * turn's existing count + 1; a retry / fallback produces a new attempt and a
   * new agent row, never a continuation of the previous one.
   */
  beginAttempt(input: BeginAttemptInput): { turn: ChatTurn; attempt: ChatTurnAttempt; agentMessage: ChatMessage } {
    const turn = this.deps.store.getTurn(input.turnId);
    if (!turn) throw new Error(`turn not found: ${input.turnId}`);
    const attemptNumber = turn.attemptCount + 1;
    const agentMessage = this.deps.store.appendMessage({
      conversationId: turn.conversationId,
      role: 'agent',
      senderKind: 'agent',
      senderEmployeeId: turn.employeeId,
      content: '',
      turnId: turn.id,
      attempt: attemptNumber,
      status: 'streaming',
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.requestedRuntime !== undefined ? { requestedRuntime: input.requestedRuntime } : {}),
    });
    const attempt = this.deps.store.createTurnAttempt({
      turnId: turn.id,
      attempt: attemptNumber,
      agentMessageId: agentMessage.id,
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.requestedRuntime !== undefined ? { requestedRuntime: input.requestedRuntime } : {}),
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
      ...(input.generationId !== undefined ? { generationId: input.generationId } : {}),
      ...(input.acpSessionId !== undefined ? { acpSessionId: input.acpSessionId } : {}),
    });
    const updated = this.deps.store.updateTurn(turn.id, {
      attemptCount: attemptNumber,
      currentAttemptId: attempt.id,
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
    });
    return { turn: updated ?? turn, attempt, agentMessage };
  }

  /** Record why an attempt ended and finalize its agent message row status. */
  finishAttempt(input: FinishAttemptInput): ChatTurnAttempt | undefined {
    const attempt = this.deps.store.getTurnAttempt(input.attemptId);
    if (!attempt) return undefined;
    const endedAt = this.now().toISOString();
    const closeReason = input.closeReason;
    const durationMs =
      input.durationMs ??
      (attempt.startedAt ? Math.max(0, Date.parse(endedAt) - Date.parse(attempt.startedAt)) : undefined);
    const updated = this.deps.store.updateTurnAttempt(attempt.id, {
      closeReason,
      endedAt,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(input.failureKind !== undefined ? { failureKind: input.failureKind } : {}),
    });
    if (attempt.agentMessageId) {
      const status = terminalMessageStatus(closeReason === 'completed' ? 'completed' : closeReason === 'cancelled' ? 'cancelled' : 'failed');
      this.deps.store.updateMessage(attempt.agentMessageId, {
        ...(status !== undefined ? { status } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(input.failureKind !== undefined ? { failureKind: input.failureKind } : {}),
      });
    }
    return updated;
  }

  /**
   * M10b b2: reopen a settled turn for another attempt. No user row is appended
   * (the turn keeps its question) and the previous attempt's agent row stays as
   * history; only the turn's own outcome columns are cleared so a running retry
   * never reads as the old failure. The next `beginAttempt` opens attempt n+1
   * with a fresh agent row.
   */
  reopenTurn(turnId: string): ChatTurn {
    const turn = this.deps.store.getTurn(turnId);
    if (!turn) throw new Error(`turn not found: ${turnId}`);
    assertTurnTransition(turn.status, 'running');
    const updated = this.deps.store.updateTurn(turnId, {
      status: 'running',
      startedAt: this.now().toISOString(),
      endedAt: null,
      durationMs: null,
      failureKind: null,
      cancelRequested: false,
    });
    return updated ?? turn;
  }

  /**
   * Settle a turn into a terminal status. The partial agent text stays on its
   * agent row (status set to the matching terminal), and `failed`/`cancelled`/
   * `interrupted` append a reason-only system row — the body is never copied.
   */
  settleTurn(input: SettleTurnInput): ChatTurn {
    const turn = this.deps.store.getTurn(input.turnId);
    if (!turn) throw new Error(`turn not found: ${input.turnId}`);
    assertTurnTransition(turn.status, input.status);
    const endedAt = this.now().toISOString();
    const durationMs = turn.startedAt ? Math.max(0, Date.parse(endedAt) - Date.parse(turn.startedAt)) : undefined;
    const failureKind = input.failureKind ?? (input.status === 'failed' || input.status === 'interrupted' ? 'unknown' : undefined);

    if (input.status === 'failed' || input.status === 'cancelled' || input.status === 'interrupted') {
      const reason = input.reason?.trim();
      if (reason) {
        this.deps.store.appendMessage({
          conversationId: turn.conversationId,
          role: 'system',
          content: reason,
          turnId: turn.id,
          ...(failureKind !== undefined ? { failureKind } : {}),
        });
      }
    }
    // Finalize the current attempt's agent row to match the terminal status.
    if (turn.currentAttemptId) {
      const attempt = this.deps.store.getTurnAttempt(turn.currentAttemptId);
      if (attempt?.agentMessageId) {
        const status = terminalMessageStatus(input.status);
        this.deps.store.updateMessage(attempt.agentMessageId, {
          ...(status !== undefined ? { status } : {}),
          ...(durationMs !== undefined ? { durationMs } : {}),
          ...(failureKind !== undefined ? { failureKind } : {}),
        });
      }
    }
    const updated = this.deps.store.updateTurn(turn.id, {
      status: input.status,
      endedAt,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(failureKind !== undefined ? { failureKind } : {}),
      ...(input.status === 'cancelled' ? { cancelRequested: true } : {}),
    });
    return updated ?? turn;
  }
}

/** One running turn's in-process bookkeeping (replaces the M9 `inFlight` set). */
export interface RegisteredTurn {
  turnId: string;
  conversationId: string;
  employeeId: string;
  controller: AbortController;
  pendingPermissionIds: Set<string>;
  /**
   * permissionId → chat_events.id, so an answer can flip the stored permission
   * row to `answered`/`cancelled`. Lazily created on the first permission event.
   */
  permissionEventIds?: Map<string, string>;
  /**
   * ACP `answerPermission` bound to the running client (present only while an
   * ACP attempt is streaming). Absent on the one-shot path and after teardown.
   */
  answerPermission?: (permissionId: string, outcome: string, optionId?: string) => void;
  /**
   * M10b b1: ACP `session/cancel` bound to the running client *and* its session
   * (cancels the current turn only; the session stays open).
   */
  cancelSession?: () => void;
  /**
   * M10b b1: last-resort teardown. Closing the ACP client terminates the child
   * process group, so a wedged turn cannot outlive its cancel request.
   */
  hardStop?: () => void;
  /** M10b b1: set by `cancelTurn`; the runner settles the attempt as cancelled. */
  cancelRequested?: boolean;
}

/**
 * Single-flight per conversation enforced by turn id. The HTTP layer registers a
 * turn when it starts and unregisters when it settles, so `stop` can abort the
 * controller and cancel can answer every pending permission id at once.
 */
export class TurnRegistry {
  private readonly byTurnId = new Map<string, RegisteredTurn>();
  private readonly byConversationAgent = new Map<string, string>();

  private agentKey(conversationId: string, employeeId: string): string {
    return `${conversationId}\u0000${employeeId}`;
  }

  register(entry: RegisteredTurn): void {
    this.byTurnId.set(entry.turnId, entry);
    this.byConversationAgent.set(this.agentKey(entry.conversationId, entry.employeeId), entry.turnId);
  }

  unregister(turnId: string): void {
    const entry = this.byTurnId.get(turnId);
    if (!entry) return;
    this.byTurnId.delete(turnId);
    const key = this.agentKey(entry.conversationId, entry.employeeId);
    if (this.byConversationAgent.get(key) === turnId) this.byConversationAgent.delete(key);
  }

  get(turnId: string): RegisteredTurn | undefined {
    return this.byTurnId.get(turnId);
  }

  /** A conversation (optionally one agent) already has a running turn. */
  hasRunningTurn(conversationId: string, employeeId?: string): boolean {
    if (employeeId !== undefined) return this.byConversationAgent.has(this.agentKey(conversationId, employeeId));
    for (const entry of this.byTurnId.values()) {
      if (entry.conversationId === conversationId) return true;
    }
    return false;
  }

  turnIdFor(conversationId: string, employeeId?: string): string | undefined {
    if (employeeId !== undefined) return this.byConversationAgent.get(this.agentKey(conversationId, employeeId));
    for (const entry of this.byTurnId.values()) {
      if (entry.conversationId === conversationId) return entry.turnId;
    }
    return undefined;
  }

  /** Abort the turn's controller (the stop path escalates to kill elsewhere). */
  abort(turnId: string): void {
    this.byTurnId.get(turnId)?.controller.abort();
  }

  /** M10b b1: flag a running turn as cancel-requested; returns its entry. */
  requestCancel(turnId: string): RegisteredTurn | undefined {
    const entry = this.byTurnId.get(turnId);
    if (entry) entry.cancelRequested = true;
    return entry;
  }

  /** M10b b1: whether an operator asked this turn to stop. */
  isCancelRequested(turnId: string): boolean {
    return this.byTurnId.get(turnId)?.cancelRequested === true;
  }

  trackPermission(turnId: string, permissionId: string): void {
    this.byTurnId.get(turnId)?.pendingPermissionIds.add(permissionId);
  }

  clearPermission(turnId: string, permissionId: string): void {
    this.byTurnId.get(turnId)?.pendingPermissionIds.delete(permissionId);
  }

  pendingPermissionIds(turnId: string): string[] {
    return [...(this.byTurnId.get(turnId)?.pendingPermissionIds ?? [])];
  }

  /** Forward an operator's permission answer to the running ACP client. */
  answerPermission(turnId: string, permissionId: string, outcome: string, optionId?: string): boolean {
    const entry = this.byTurnId.get(turnId);
    if (!entry?.answerPermission) return false;
    entry.answerPermission(permissionId, outcome, optionId);
    return true;
  }

  /** Map a permission id to its stored chat_events row (for status flips). */
  permissionEventId(turnId: string, permissionId: string): string | undefined {
    return this.byTurnId.get(turnId)?.permissionEventIds?.get(permissionId);
  }

  /** Drop the permission bookkeeping once answered (single-shot). */
  forgetPermission(turnId: string, permissionId: string): void {
    const entry = this.byTurnId.get(turnId);
    if (!entry) return;
    entry.pendingPermissionIds.delete(permissionId);
    entry.permissionEventIds?.delete(permissionId);
  }
}

/** Human note for a turn drained by a restart (failureKind 'unknown'). */
export const INTERRUPTED_TURN_NOTE = '服务重启，这一轮中断了，可以重试';

/** Human note for a turn an operator stopped. */
export const CANCELLED_TURN_NOTE = '已停止这一轮';

/**
 * Startup reconciliation: any turn still `running` after a restart can never
 * finish (its process is gone). Mark each `interrupted`, finalize its current
 * attempt's agent row and append a reason-only system note.
 */
export function reconcileInterruptedTurns(store: ChatStore, now: () => Date = () => new Date()): number {
  const lifecycle = new ChatTurnLifecycle({ store, now });
  const running = store.listRunningTurns();
  for (const turn of running) {
    // M10c: pending permission rows cannot outlive the turn that raised them —
    // record them cancelled so a reconnect never replays a dead card.
    const nowIso = now().toISOString();
    for (const event of store.listEvents(turn.id)) {
      if (event.kind === 'permission' && event.status === 'pending') {
        store.resolvePendingEvent(event.id, { status: 'cancelled', answeredAt: nowIso });
      }
    }
    // Interrupting a running turn is a legal edge on the machine; drive it
    // through the lifecycle so the agent row and system note stay consistent.
    lifecycle.settleTurn({
      turnId: turn.id,
      status: 'interrupted',
      failureKind: 'unknown',
      reason: INTERRUPTED_TURN_NOTE,
    });
  }
  return running.length;
}
