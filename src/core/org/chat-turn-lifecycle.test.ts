import { describe, expect, it } from 'vitest';
import { MemoryChatStore } from './chat-store.js';
import {
  INTERRUPTED_TURN_NOTE,
  ChatTurnLifecycle,
  TurnRegistry,
  assertTurnTransition,
  canTransition,
  isTerminalTurnStatus,
  reconcileInterruptedTurns,
  terminalMessageStatus,
} from './chat-turn-lifecycle.js';

function store() {
  return new MemoryChatStore(() => new Date('2026-12-18T08:00:00.000Z'));
}

/** The lifecycle and the store must share a clock so endedAt matches the fixture. */
const FIXED_NOW = () => new Date('2026-12-18T08:00:00.000Z');

function makeLifecycle(store_: ReturnType<typeof store>): ChatTurnLifecycle {
  return new ChatTurnLifecycle({ store: store_, now: FIXED_NOW });
}

function turnFixture() {
  const store_ = store();
  const conversation = store_.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
  const turn = store_.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', requestedRuntime: 'doubao' });
  return { store: store_, conversation, turn };
}

describe('turn state machine', () => {
  it('allows the queued/running edges and the retry edge out of a settled turn', () => {
    expect(canTransition('queued', 'running')).toBe(true);
    expect(canTransition('running', 'completed')).toBe(true);
    expect(canTransition('running', 'failed')).toBe(true);
    expect(canTransition('running', 'cancelled')).toBe(true);
    expect(canTransition('running', 'interrupted')).toBe(true);
    expect(canTransition('completed', 'failed')).toBe(false);
    expect(canTransition('running', 'queued')).toBe(false);
    // M10b b2: a settled turn reopens for another attempt, except `completed` -
    // an answer that landed is never rewritten.
    expect(canTransition('failed', 'running')).toBe(true);
    expect(canTransition('cancelled', 'running')).toBe(true);
    expect(canTransition('interrupted', 'running')).toBe(true);
    expect(canTransition('completed', 'running')).toBe(false);
    expect(canTransition('queued', 'completed')).toBe(false);
  });

  it('treats the four terminal states as terminal', () => {
    for (const status of ['completed', 'failed', 'cancelled', 'interrupted'] as const) {
      expect(isTerminalTurnStatus(status)).toBe(true);
    }
    expect(isTerminalTurnStatus('running')).toBe(false);
  });

  it('maps terminal statuses to the matching agent message-row status', () => {
    expect(terminalMessageStatus('completed')).toBe('complete');
    expect(terminalMessageStatus('failed')).toBe('failed');
    expect(terminalMessageStatus('interrupted')).toBe('failed');
    expect(terminalMessageStatus('cancelled')).toBe('cancelled');
    expect(terminalMessageStatus('running')).toBeUndefined();
  });

  it('throws on an illegal transition', () => {
    expect(() => assertTurnTransition('completed', 'failed')).toThrow(/illegal turn transition/);
    expect(() => assertTurnTransition('running', 'completed')).not.toThrow();
  });
});

describe('ChatTurnLifecycle', () => {
  it('opens an attempt as an empty streaming agent row and links it', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { turn: updatedTurn, attempt, agentMessage } = lifecycle.beginAttempt({ turnId: turn.id, runtime: 'doubao' });

    expect(agentMessage).toMatchObject({ role: 'agent', content: '', status: 'streaming', turnId: turn.id, attempt: 1 });
    expect(attempt).toMatchObject({ turnId: turn.id, attempt: 1, agentMessageId: agentMessage.id, runtime: 'doubao' });
    expect(updatedTurn.attemptCount).toBe(1);
    expect(updatedTurn.currentAttemptId).toBe(attempt.id);
  });

  it('finishes an attempt and finalizes its agent row status', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { attempt } = lifecycle.beginAttempt({ turnId: turn.id });
    const finished = lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'completed', durationMs: 1200 });

    expect(finished?.closeReason).toBe('completed');
    expect(finished?.endedAt).toBe('2026-12-18T08:00:00.000Z');
    expect(store_.getMessage(attempt.agentMessageId!)?.status).toBe('complete');
  });

  it('settles completed without a system row', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { attempt } = lifecycle.beginAttempt({ turnId: turn.id });
    const settled = lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });

    expect(settled.status).toBe('completed');
    expect(settled.endedAt).toBe('2026-12-18T08:00:00.000Z');
    expect(store_.getMessage(attempt.agentMessageId!)?.status).toBe('complete');
    expect(store_.listMessages(turn.conversationId).filter(m => m.role === 'system')).toHaveLength(0);
  });

  it('settles failed: keeps partial agent text, appends a reason-only system row', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { attempt } = lifecycle.beginAttempt({ turnId: turn.id });
    store_.updateMessage(attempt.agentMessageId!, { content: 'partial answer…' });
    const settled = lifecycle.settleTurn({ turnId: turn.id, status: 'failed', failureKind: 'timeout', reason: '运行时超时' });

    expect(settled.status).toBe('failed');
    expect(settled.failureKind).toBe('timeout');
    // Partial text stays on the agent row, marked failed, never cleared.
    expect(store_.getMessage(attempt.agentMessageId!)).toMatchObject({ content: 'partial answer…', status: 'failed' });
    const system = store_.listMessages(turn.conversationId).filter(m => m.role === 'system');
    expect(system).toHaveLength(1);
    expect(system[0]).toMatchObject({ content: '运行时超时', failureKind: 'timeout', turnId: turn.id });
  });

  it('settles cancelled: marks cancelRequested and the agent row cancelled', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { attempt } = lifecycle.beginAttempt({ turnId: turn.id });
    const settled = lifecycle.settleTurn({ turnId: turn.id, status: 'cancelled', reason: '已取消' });

    expect(settled.status).toBe('cancelled');
    expect(settled.cancelRequested).toBe(true);
    expect(store_.getMessage(attempt.agentMessageId!)?.status).toBe('cancelled');
    expect(store_.listMessages(turn.conversationId).filter(m => m.role === 'system')).toHaveLength(1);
  });

  it('rejects a settle that is not on the machine', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });
    expect(() => lifecycle.settleTurn({ turnId: turn.id, status: 'failed' })).toThrow(/illegal turn transition/);
  });

  it('reopens a settled turn without a new user row and clears its outcome (M10b b2)', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { attempt } = lifecycle.beginAttempt({ turnId: turn.id, runtime: 'doubao' });
    store_.updateMessage(attempt.agentMessageId!, { content: 'partial…' });
    lifecycle.settleTurn({ turnId: turn.id, status: 'cancelled', reason: '已停止这一轮' });
    const before = store_.listMessages(turn.conversationId);

    const reopened = lifecycle.reopenTurn(turn.id);

    expect(reopened).toMatchObject({ status: 'running', cancelRequested: false });
    // A running retry must not read as the previous attempt's outcome.
    expect(reopened.endedAt).toBeUndefined();
    expect(reopened.durationMs).toBeUndefined();
    expect(reopened.failureKind).toBeUndefined();
    // Nothing is asked again: the turn keeps its own question row.
    expect(store_.listMessages(turn.conversationId)).toEqual(before);
    // …and the previous attempt's agent row stays exactly as it settled.
    expect(store_.getMessage(attempt.agentMessageId!)).toMatchObject({ content: 'partial…', status: 'cancelled' });
  });

  it('opens attempt n+1 with a fresh agent row after a reopen', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const first = lifecycle.beginAttempt({ turnId: turn.id, runtime: 'doubao' });
    lifecycle.settleTurn({ turnId: turn.id, status: 'failed', failureKind: 'timeout', reason: '运行时超时' });
    lifecycle.reopenTurn(turn.id);

    const second = lifecycle.beginAttempt({ turnId: turn.id, runtime: 'doubao' });

    expect(second.attempt.attempt).toBe(2);
    expect(second.agentMessage).toMatchObject({ attempt: 2, content: '', status: 'streaming' });
    expect(second.agentMessage.id).not.toBe(first.agentMessage.id);
    expect(second.turn).toMatchObject({ attemptCount: 2, currentAttemptId: second.attempt.id });
  });

  it('refuses to reopen a completed or running turn', () => {
    const { store: store_, conversation, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });
    expect(() => lifecycle.reopenTurn(turn.id)).toThrow(/illegal turn transition/);

    const running = store_.createTurn({ conversationId: conversation.id, employeeId: 'emp-1' });
    expect(() => lifecycle.reopenTurn(running.id)).toThrow(/illegal turn transition/);

    // `queued -> running` is a legal edge on the machine; the retry face is the
    // layer that decides which settled statuses may be reopened.
    const queued = store_.createTurn({ conversationId: conversation.id, employeeId: 'emp-1' });
    store_.updateTurn(queued.id, { status: 'queued' });
    expect(lifecycle.reopenTurn(queued.id).status).toBe('running');

    expect(() => lifecycle.reopenTurn('missing')).toThrow(/turn not found/);
  });
});

describe('TurnRegistry', () => {
  it('enforces single-flight per conversation and aborts by turn id', () => {
    const registry = new TurnRegistry();
    const controller = new AbortController();
    registry.register({ turnId: 'turn-1', conversationId: 'cv-1', employeeId: 'emp-1', controller, pendingPermissionIds: new Set() });

    expect(registry.hasRunningTurn('cv-1')).toBe(true);
    expect(registry.turnIdFor('cv-1')).toBe('turn-1');
    registry.abort('turn-1');
    expect(controller.signal.aborted).toBe(true);

    registry.unregister('turn-1');
    expect(registry.hasRunningTurn('cv-1')).toBe(false);
  });

  it('tracks and clears pending permission ids', () => {
    const registry = new TurnRegistry();
    registry.register({ turnId: 'turn-1', conversationId: 'cv-1', employeeId: 'emp-1', controller: new AbortController(), pendingPermissionIds: new Set() });
    registry.trackPermission('turn-1', 'perm-1');
    registry.trackPermission('turn-1', 'perm-2');
    expect(registry.pendingPermissionIds('turn-1')).toEqual(['perm-1', 'perm-2']);
    registry.clearPermission('turn-1', 'perm-1');
    expect(registry.pendingPermissionIds('turn-1')).toEqual(['perm-2']);
  });
});

describe('reconcileInterruptedTurns', () => {
  it('drains running turns to interrupted with a system note and leaves others', () => {
    const { store: store_, conversation, turn } = turnFixture();
    const other = store_.createTurn({ conversationId: conversation.id, employeeId: 'emp-1' });
    store_.updateTurn(other.id, { status: 'completed' });

    const reconciled = reconcileInterruptedTurns(store_, () => new Date('2026-12-18T08:05:00.000Z'));

    expect(reconciled).toBe(1);
    expect(store_.getTurn(turn.id)?.status).toBe('interrupted');
    expect(store_.getTurn(turn.id)?.failureKind).toBe('unknown');
    const system = store_.listMessages(conversation.id).filter(m => m.role === 'system');
    expect(system).toHaveLength(1);
    expect(system[0]?.content).toBe(INTERRUPTED_TURN_NOTE);
    expect(store_.getTurn(other.id)?.status).toBe('completed');
  });

  it('finalizes a running turn with an in-flight attempt agent row', () => {
    const { store: store_, turn } = turnFixture();
    const lifecycle = makeLifecycle(store_);
    const { attempt } = lifecycle.beginAttempt({ turnId: turn.id });
    store_.updateMessage(attempt.agentMessageId!, { content: 'half…' });

    reconcileInterruptedTurns(store_, () => new Date('2026-12-18T08:05:00.000Z'));

    expect(store_.getMessage(attempt.agentMessageId!)).toMatchObject({ content: 'half…', status: 'failed' });
  });
});
