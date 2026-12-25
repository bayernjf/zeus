/**
 * Permission-card bookkeeping for chat turns (M10c), split out of
 * `ChatTurnService`: the in-memory map of pending asks, the per-conversation
 * "allow for this session" grants and the TTL timer that expires unanswered
 * cards. The store / turn registry / event hub are the same dependencies the
 * service holds, so behaviour is unchanged — the service just delegates.
 */
import { chooseAllowOnceOption, chooseAllowSessionOption } from './chat-permission-policy.js';
import type { ChatEvent, ChatStore, ChatTurn, ChatTurnAttempt } from './chat-store.js';
import type { ChatTurnEventHub } from './chat-stream.js';
import type { TurnRegistry } from './chat-turn-lifecycle.js';
import type {
  AnswerPermissionResult,
  CreateAskSpec,
  PendingAsk,
  PersistChatEvent,
} from './chat-turn-contracts.js';

export interface ChatPermissionBookDeps {
  store: ChatStore;
  registry: TurnRegistry;
  hub: ChatTurnEventHub;
  now: () => Date;
  permissionTtlMs: number;
}

export class ChatPermissionBook {
  /** M10c: pending permission cards (agent requests + fs client-service asks). */
  private readonly pendingAsks = new Map<string, PendingAsk>();
  /**
   * M10c: "allow for this session" grants, keyed by conversation. Bound to the
   * current execution context: cleared on a workspace switch, a retry/new ACP
   * session and (naturally) a new conversation.
   */
  private readonly sessionGrants = new Map<string, Set<string>>();

  constructor(private readonly deps: ChatPermissionBookDeps) {}

  /**
   * M10c: persist a pending permission card, register it on the turn and arm
   * the TTL timer; publishes the `permission` event the SSE clients render.
   */
  createAsk(
    turn: ChatTurn,
    attempt: ChatTurnAttempt,
    persistEvent: PersistChatEvent,
    spec: CreateAskSpec,
  ): PendingAsk {
    const payload = {
      permissionId: spec.permissionId,
      toolCallId: spec.toolCallId,
      options: spec.options,
      ...(spec.detail ? { detail: spec.detail } : {}),
    };
    const persisted = persistEvent('permission', payload, 'pending');
    const ask: PendingAsk = {
      permissionId: spec.permissionId,
      turnId: turn.id,
      conversationId: turn.conversationId,
      attempt: attempt.attempt,
      eventId: persisted.id,
      toolCallId: spec.toolCallId,
      options: spec.options,
      kind: spec.kind,
      ...(spec.grantKey !== undefined ? { grantKey: spec.grantKey } : {}),
      ...(spec.detail !== undefined ? { detail: spec.detail } : {}),
      ...(spec.reply ? { reply: spec.reply } : {}),
    };
    this.pendingAsks.set(ask.permissionId, ask);
    const entry = this.deps.registry.get(turn.id);
    entry?.pendingPermissionIds.add(ask.permissionId);
    if (entry) {
      const ids = entry.permissionEventIds ?? (entry.permissionEventIds = new Map());
      ids.set(ask.permissionId, persisted.id);
    }
    ask.timer = setTimeout(() => this.expireAsk(ask), this.deps.permissionTtlMs);
    ask.timer.unref?.();
    this.deps.hub.publish(turn.id, {
      type: 'permission',
      turnId: turn.id,
      attempt: attempt.attempt,
      permissionId: ask.permissionId,
      toolCallId: ask.toolCallId,
      options: ask.options,
      status: 'pending',
      ...(ask.detail ? { detail: ask.detail } : {}),
    });
    return ask;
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
  answerDetailed(
    turnId: string,
    permissionId: string,
    outcome: 'selected' | 'cancelled',
    optionId?: string,
    scope?: 'once' | 'session',
  ): AnswerPermissionResult {
    const ask = this.pendingAsks.get(permissionId);
    if (!ask || ask.turnId !== turnId) {
      // The ask was already resolved and dropped from the in-memory map. Look
      // it up in `chat_events` so a second tab gets `already_resolved` (409)
      // instead of a misleading 404.
      const resolved = this.findPermissionEvent(turnId, permissionId);
      if (resolved && resolved.status && resolved.status !== 'pending') {
        return { ok: false, reason: 'already_resolved', status: resolved.status };
      }
      return { ok: false, reason: 'not_found' };
    }
    const current = this.deps.store.getEvent(ask.eventId);
    if (current && current.status !== 'pending') {
      return { ok: false, reason: 'already_resolved', ...(current.status ? { status: current.status } : {}) };
    }
    let resolvedOptionId = optionId;
    if (outcome === 'selected') {
      if (scope === 'session') {
        resolvedOptionId = resolvedOptionId
          ?? chooseAllowSessionOption(ask.options)?.optionId
          ?? chooseAllowOnceOption(ask.options)?.optionId;
        if (ask.grantKey) this.rememberGrant(ask.conversationId, ask.grantKey);
      } else {
        resolvedOptionId = resolvedOptionId
          ?? chooseAllowOnceOption(ask.options)?.optionId
          ?? ask.options[0]?.optionId;
      }
    }
    const status = outcome === 'selected' ? 'answered' : 'cancelled';
    const changed = this.deps.store.resolvePendingEvent(ask.eventId, {
      status,
      answeredAt: this.deps.now().toISOString(),
    });
    if (!changed) {
      const latest = this.deps.store.getEvent(ask.eventId);
      return { ok: false, reason: 'already_resolved', ...(latest?.status ? { status: latest.status } : {}) };
    }
    this.finishAsk(ask, outcome, resolvedOptionId, status);
    return { ok: true, outcome, ...(resolvedOptionId ? { optionId: resolvedOptionId } : {}) };
  }

  /** Complete one pending ask: clear timer, drop bookkeeping, reply, publish status. */
  private finishAsk(
    ask: PendingAsk,
    outcome: 'selected' | 'cancelled',
    optionId?: string,
    statusOverride?: string,
  ): void {
    if (ask.timer) clearTimeout(ask.timer);
    this.pendingAsks.delete(ask.permissionId);
    this.deps.registry.forgetPermission(ask.turnId, ask.permissionId);
    if (ask.kind === 'client') {
      ask.reply?.(outcome === 'selected');
    } else {
      this.deps.registry.answerPermission(ask.turnId, ask.permissionId, outcome, optionId);
    }
    const status = statusOverride ?? (outcome === 'selected' ? 'answered' : 'cancelled');
    this.deps.hub.publish(ask.turnId, {
      type: 'permission',
      turnId: ask.turnId,
      attempt: ask.attempt,
      permissionId: ask.permissionId,
      toolCallId: ask.toolCallId,
      options: ask.options,
      status,
      ...(ask.detail ? { detail: ask.detail } : {}),
    });
  }

  /** TTL reached with no answer: reject the request and record `expired`. */
  private expireAsk(ask: PendingAsk): void {
    if (!this.pendingAsks.has(ask.permissionId)) return;
    const changed = this.deps.store.resolvePendingEvent(ask.eventId, {
      status: 'expired',
      answeredAt: this.deps.now().toISOString(),
    });
    if (!changed) return;
    this.finishAsk(ask, 'cancelled', undefined, 'expired');
  }

  /** Cancel every still-pending ask of one turn (stop, crash, teardown). */
  cancelForTurn(turnId: string, status: 'cancelled' | 'expired' = 'cancelled'): void {
    for (const ask of [...this.pendingAsks.values()]) {
      if (ask.turnId !== turnId) continue;
      const changed = this.deps.store.resolvePendingEvent(ask.eventId, {
        status,
        answeredAt: this.deps.now().toISOString(),
      });
      if (changed) this.finishAsk(ask, 'cancelled', undefined, status);
      else {
        if (ask.timer) clearTimeout(ask.timer);
        this.pendingAsks.delete(ask.permissionId);
      }
    }
  }

  private rememberGrant(conversationId: string, grantKey: string): void {
    let set = this.sessionGrants.get(conversationId);
    if (!set) {
      set = new Set();
      this.sessionGrants.set(conversationId, set);
    }
    set.add(grantKey);
  }

  hasGrant(conversationId: string, grantKey: string | undefined): boolean {
    return grantKey !== undefined && (this.sessionGrants.get(conversationId)?.has(grantKey) ?? false);
  }

  /** Drop every "allow for this session" grant of one conversation. */
  clearGrants(conversationId: string): void {
    this.sessionGrants.delete(conversationId);
  }

  /** Find the stored permission row for a permissionId (used for late answers). */
  private findPermissionEvent(turnId: string, permissionId: string): ChatEvent | undefined {
    for (const event of this.deps.store.listEvents(turnId)) {
      if (event.kind !== 'permission') continue;
      try {
        const payload = JSON.parse(event.payloadJson) as { permissionId?: unknown };
        if (payload.permissionId === permissionId) return event;
      } catch {
        // Malformed payload: keep scanning.
      }
    }
    return undefined;
  }
}
