import { describe, expect, it } from 'vitest';
import {
  ChatLatencyRecorder,
  computeChatMetrics,
  summarizeChatLatency,
} from '../src/core/org/chat-metrics.js';
import { MemoryChatStore } from '../src/core/org/chat-store.js';
import { MemoryChatIdentityStore } from '../src/core/org/chat-identity-store.js';

describe('chat latency summaries', () => {
  it('returns null for empty or invalid samples and computes p50/p95/max', () => {
    expect(summarizeChatLatency([])).toBeNull();
    expect(summarizeChatLatency([Number.NaN, -1, Number.POSITIVE_INFINITY])).toBeNull();
    expect(summarizeChatLatency([5])).toEqual({ count: 1, avgMs: 5, p50Ms: 5, p95Ms: 5, maxMs: 5 });
    const twenty = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(summarizeChatLatency(twenty)).toEqual({
      count: 20, avgMs: 10.5, p50Ms: 10, p95Ms: 19, maxMs: 20,
    });
  });

  it('keeps the search latency window bounded', () => {
    const recorder = new ChatLatencyRecorder();
    for (let i = 0; i < 205; i += 1) recorder.recordSearch(i);
    recorder.recordSearch(-5);
    recorder.recordSearch(Number.NaN);
    const summary = recorder.searchSummary();
    expect(summary).toMatchObject({ count: 200, maxMs: 204 });
    expect(summary?.p50Ms).toBe(104);
    recorder.reset();
    expect(recorder.searchSummary()).toBeNull();
  });
});

describe('computeChatMetrics', () => {
  it('reports honest empty metrics before any chat exists', () => {
    const store = new MemoryChatStore(() => new Date('2026-12-29T08:00:00.000Z'));
    const snapshot = computeChatMetrics({ store, now: () => new Date('2026-12-29T09:00:00.000Z') });
    expect(snapshot).toMatchObject({
      generatedAt: '2026-12-29T09:00:00.000Z',
      humanMessages: { total: 0, delivered: 0, deliveryLatency: null },
      inbox: { unreadTotal: 0, principalsWithUnread: 0 },
      queue: { running: 0, queued: 0, depth: 0 },
      triggers: { manual: 0, mention: 0, reply: 0, total: 0 },
      turns: { total: 0, completed: 0, failed: 0, cancelled: 0, interrupted: 0, failureRate: null },
      search: null,
      upgrades: { enabled: true, total: 0, completed: 0, failed: 0, cancelled: 0, requested: 0, successRate: null },
    });
  });

  it('projects messages, deliveries, unread inbox, queue, triggers, failure rate and search latency', () => {
    let nowMs = Date.parse('2026-12-29T08:00:00.000Z');
    const now = () => new Date(nowMs);
    const store = new MemoryChatStore(now);
    const identity = new MemoryChatIdentityStore(now, messageId => {
      const message = store.getMessage(messageId);
      return message ? { conversationId: message.conversationId, seq: message.seq ?? 0 } : undefined;
    });
    const conversation = store.createConversation({
      employeeId: 'agent-1', kind: 'task_group', organizationId: 'org-1',
      runtimeId: '', title: 'M2 metrics', createdByPrincipalId: 'prn_owner',
    });
    const owner = identity.createPrincipal({ username: 'owner', passwordHash: 'x' });
    const second = identity.createPrincipal({ username: 'second', passwordHash: 'x' });
    identity.addMember({ conversationId: conversation.id, employeeId: 'human-a', principalId: owner.id, role: 'owner' });
    identity.addMember({ conversationId: conversation.id, employeeId: 'human-b', principalId: second.id, role: 'participant' });

    const first = store.appendMessage({
      conversationId: conversation.id, role: 'user', senderKind: 'human',
      senderPrincipalId: owner.id, senderEmployeeId: 'human-a', content: 'hello metrics',
    });
    nowMs += 250;
    identity.deliverMessage(first.id, owner.id);
    identity.deliverMessage(first.id, second.id);
    identity.markRead(conversation.id, owner.id, first.seq ?? 1);

    nowMs += 750;
    store.appendMessage({
      conversationId: conversation.id, role: 'user', senderKind: 'human',
      senderPrincipalId: second.id, senderEmployeeId: 'human-b', content: 'second human message',
    });
    store.appendMessage({
      conversationId: conversation.id, role: 'agent', senderKind: 'agent',
      senderEmployeeId: 'agent-1', content: 'not a human message',
    });
    for (const [status, triggerPolicy] of [
      ['completed', 'manual'], ['failed', 'mention'], ['interrupted', 'reply'],
      ['cancelled', 'reply'], ['running', 'manual'], ['queued', 'mention'],
    ] as const) {
      store.createTurn({ conversationId: conversation.id, employeeId: 'agent-1', status, triggerPolicy });
    }
    const recorder = new ChatLatencyRecorder();
    recorder.recordSearch(10);
    recorder.recordSearch(30);

    const snapshot = computeChatMetrics({ store, identity, metrics: recorder, now });
    expect(snapshot.humanMessages.total).toBe(2);
    expect(snapshot.humanMessages.delivered).toBe(2);
    expect(snapshot.humanMessages.deliveryLatency).toEqual({
      count: 2, avgMs: 250, p50Ms: 250, p95Ms: 250, maxMs: 250,
    });
    expect(snapshot.inbox).toEqual({ unreadTotal: 1, principalsWithUnread: 1 });
    expect(snapshot.queue).toEqual({ running: 1, queued: 1, depth: 1 });
    expect(snapshot.triggers).toEqual({ manual: 2, mention: 2, reply: 2, total: 6 });
    expect(snapshot.turns).toEqual({
      total: 6, completed: 1, failed: 1, cancelled: 1, interrupted: 1, failureRate: 2 / 3,
    });
    expect(snapshot.search).toEqual({ count: 2, avgMs: 20, p50Ms: 10, p95Ms: 30, maxMs: 30 });
    expect(snapshot.upgrades).toEqual({ enabled: true, total: 0, completed: 0, failed: 0, cancelled: 0, requested: 0, successRate: null });
  });

  it('projects upgrade totals and terminal success rate without counting pending or cancelled', () => {
    const now = () => new Date('2026-12-29T08:00:00.000Z');
    const store = new MemoryChatStore(now);
    const conversation = store.createConversation({ employeeId: '', kind: 'task_group', runtimeId: '', title: 'M3 metrics' });
    const sourceSnapshot = {
      version: 1 as const,
      conversationId: conversation.id,
      capturedAt: now().toISOString(),
      messageIds: [],
      messages: [],
    };
    for (const [key, status] of [
      ['k-completed', 'completed'], ['k-failed', 'failed'], ['k-cancelled', 'cancelled'], ['k-requested', 'requested'],
    ] as const) {
      const upgrade = store.createConversationUpgrade({
        conversationId: conversation.id, kind: 'decision', actorPrincipalId: 'prn-owner',
        idempotencyKey: key, rationale: 'metrics', messageIds: ['msg-1'], sourceSnapshot,
        decision: { chosen: ['A'], rejected: [] },
      });
      if (status !== 'requested') store.updateConversationUpgrade(upgrade.id, { status });
    }
    const snapshot = computeChatMetrics({ store, now });
    expect(snapshot.upgrades).toEqual({
      enabled: true, total: 4, completed: 1, failed: 1, cancelled: 1, requested: 1, successRate: 0.5,
    });
  });
});
