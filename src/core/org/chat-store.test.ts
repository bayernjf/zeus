import { describe, expect, it, vi } from 'vitest';
import { MemoryChatStore } from './chat-store.js';

describe('MemoryChatStore message pagination', () => {
  it('pages newest-first cursors without skipping tied timestamps and keeps legacy full reads', () => {
    const store = new MemoryChatStore(() => new Date('2026-12-26T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const messages = Array.from({ length: 5 }, (_, i) => store.appendMessage({ conversationId: conversation.id, role: 'user', content: `m${i}` }));
    const other = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const otherMessage = store.appendMessage({ conversationId: other.id, role: 'user', content: 'other' });
    const first = store.listMessagesPage(conversation.id, { limit: 2 });
    expect(first?.messages.map(m => m.id)).toEqual(messages.slice(3).map(m => m.id));
    expect(first).toMatchObject({ hasMore: true, nextBefore: messages[3]?.id });
    const second = store.listMessagesPage(conversation.id, { limit: 2, before: first?.nextBefore ?? undefined });
    expect(second?.messages.map(m => m.id)).toEqual(messages.slice(1, 3).map(m => m.id));
    const last = store.listMessagesPage(conversation.id, { limit: 2, before: second?.nextBefore ?? undefined });
    expect(last).toEqual({ messages: [messages[0]], nextBefore: null, hasMore: false });
    expect(store.listMessages(conversation.id)).toEqual(messages);
    expect(store.listMessagesPage(conversation.id, { limit: 2, before: otherMessage.id })).toBeNull();
  });
});

describe('MemoryChatStore retention', () => {
  it('trims chat_events to the newest keepEvents per conversation', () => {
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new MemoryChatStore(() => now, { keepEvents: 3 });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    store.updateTurn(turn.id, { status: 'completed' });
    const other = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const otherTurn = store.createTurn({ conversationId: other.id, employeeId: 'emp-1', runtime: 'doubao' });
    store.updateTurn(otherTurn.id, { status: 'completed' });

    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      now = new Date(`2026-12-18T08:00:0${i}.000Z`);
      ids.push(store.appendEvent({
        turnId: turn.id,
        conversationId: conversation.id,
        kind: 'thought',
        payloadJson: JSON.stringify({ i }),
      }).id);
      store.appendEvent({
        turnId: otherTurn.id,
        conversationId: other.id,
        kind: 'thought',
        payloadJson: JSON.stringify({ i }),
      });
    }
    expect(store.listEvents(turn.id).map(e => e.id)).toEqual(ids.slice(-3));
    expect(store.listEvents(otherTurn.id)).toHaveLength(3);
  });

  it('never trims a pending permission or a running turn event', () => {
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new MemoryChatStore(() => now, { keepEvents: 2 });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const settled = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    store.updateTurn(settled.id, { status: 'completed' });

    now = new Date('2026-12-18T08:00:01.000Z');
    const pending = store.appendEvent({
      turnId: settled.id,
      conversationId: conversation.id,
      kind: 'permission',
      status: 'pending',
      payloadJson: JSON.stringify({ permissionId: 'perm-1' }),
    });
    now = new Date('2026-12-18T08:00:02.000Z');
    const oldestThought = store.appendEvent({
      turnId: settled.id,
      conversationId: conversation.id,
      kind: 'thought',
      payloadJson: JSON.stringify({ i: 0 }),
    });
    now = new Date('2026-12-18T08:00:03.000Z');
    const newestThought = store.appendEvent({
      turnId: settled.id,
      conversationId: conversation.id,
      kind: 'thought',
      payloadJson: JSON.stringify({ i: 1 }),
    });

    expect(store.listEvents(settled.id).map(e => e.id)).toEqual([pending.id, newestThought.id]);
    expect(store.getEvent(oldestThought.id)).toBeUndefined();

    const running = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    for (let i = 0; i < 4; i += 1) {
      now = new Date(`2026-12-18T08:00:1${i}.000Z`);
      store.appendEvent({
        turnId: running.id,
        conversationId: conversation.id,
        kind: 'thought',
        payloadJson: JSON.stringify({ i }),
      });
    }
    expect(store.listEvents(running.id)).toHaveLength(4);
  });

  it('trims messages to the newest keepMessages per conversation', () => {
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new MemoryChatStore(() => now, { keepMessages: 2 });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      now = new Date(`2026-12-18T08:00:0${i}.000Z`);
      ids.push(store.appendMessage({ conversationId: conversation.id, role: 'user', content: `m${i}` }).id);
    }
    expect(store.listMessages(conversation.id).map(m => m.content)).toEqual(['m3', 'm4']);
    expect(store.listMessages(conversation.id).map(m => m.id)).toEqual(ids.slice(-2));
  });

  it('reports a trim through onTrim and stays silent when nothing is dropped', () => {
    let now = new Date('2026-12-18T08:00:00.000Z');
    const onTrim = vi.fn();
    const store = new MemoryChatStore(() => now, { keepMessages: 2, onTrim });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });

    // Under cap: no trim, no report.
    store.appendMessage({ conversationId: conversation.id, role: 'user', content: 'm0' });
    expect(onTrim).not.toHaveBeenCalled();

    for (let i = 1; i < 5; i += 1) {
      now = new Date(`2026-12-18T08:00:0${i}.000Z`);
      store.appendMessage({ conversationId: conversation.id, role: 'user', content: `m${i}` });
    }
    expect(onTrim).toHaveBeenCalledTimes(3);
    expect(onTrim).toHaveBeenLastCalledWith({
      conversationId: conversation.id,
      kind: 'messages',
      dropped: 1,
      keep: 2,
    });
  });
});

describe('MemoryChatStore message search (6.17)', () => {
  it('matches ASCII case-insensitively, newest-first, bounded with hasMore and conversation-scoped', () => {
    const store = new MemoryChatStore(() => new Date('2026-12-26T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const messages = [
      store.appendMessage({ conversationId: conversation.id, role: 'user', content: '部署 AUTH 失败' }),
      store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '与 auth 无关' }),
      store.appendMessage({ conversationId: conversation.id, role: 'user', content: '再看 Auth 日志' }),
      store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '无关消息' }),
    ];
    const other = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    store.appendMessage({ conversationId: other.id, role: 'user', content: 'auth 在别的会话' });

    // Tied timestamps (fixed clock) keep insertion order, so newest-first is the reversed match list.
    expect(store.searchMessages(conversation.id, { query: 'auth', limit: 10 }))
      .toEqual({ hits: [messages[2], messages[1], messages[0]], hasMore: false });
    expect(store.searchMessages(conversation.id, { query: 'AUTH', limit: 2 }))
      .toEqual({ hits: [messages[2], messages[1]], hasMore: true });
    expect(store.searchMessages(conversation.id, { query: '', limit: 10 })).toEqual({ hits: [], hasMore: false });
    expect(store.searchMessages(conversation.id, { query: '缺失', limit: 10 })).toEqual({ hits: [], hasMore: false });
    // LIKE wildcards are literal, and non-ASCII letters stay case-sensitive (SQLite lower() is ASCII-only).
    expect(store.searchMessages(conversation.id, { query: '%', limit: 10 }).hits).toEqual([]);
    const umlaut = store.appendMessage({ conversationId: conversation.id, role: 'user', content: 'Ärger' });
    expect(store.searchMessages(conversation.id, { query: 'ärger', limit: 10 }).hits).toEqual([]);
    expect(store.searchMessages(conversation.id, { query: 'Ärger', limit: 10 }).hits).toEqual([umlaut]);
    // The legacy full read is untouched.
    expect(store.listMessages(conversation.id)).toHaveLength(5);
  });

  it('searches across conversations with role, date and conversation filters', () => {
    let now = new Date('2026-12-26T08:00:00.000Z');
    const store = new MemoryChatStore(() => now);
    const first = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const second = store.createConversation({ employeeId: 'emp-2', runtimeId: 'doubao' });
    const firstHit = store.appendMessage({ conversationId: first.id, role: 'user', content: '部署 AUTH 失败' });
    now = new Date('2026-12-27T08:00:00.000Z');
    const agentHit = store.appendMessage({ conversationId: first.id, role: 'agent', content: 'Auth 已恢复' });
    now = new Date('2026-12-28T08:00:00.000Z');
    const otherHit = store.appendMessage({ conversationId: second.id, role: 'user', content: '另一个会话的 auth' });

    expect(store.searchAllMessages({ query: 'auth', limit: 10 }).hits.map(message => message.id))
      .toEqual([otherHit.id, agentHit.id, firstHit.id]);
    expect(store.searchAllMessages({ query: 'auth', limit: 1 })).toMatchObject({ hasMore: true });
    expect(store.searchAllMessages({ query: 'auth', limit: 10, role: 'agent' }).hits.map(message => message.id))
      .toEqual([agentHit.id]);
    expect(store.searchAllMessages({ query: 'auth', limit: 10, conversationId: first.id }).hits.map(message => message.id))
      .toEqual([agentHit.id, firstHit.id]);
    expect(store.searchAllMessages({ query: 'auth', limit: 10, from: '2026-12-27T00:00:00.000Z', to: '2026-12-27T23:59:59.999Z' }).hits.map(message => message.id))
      .toEqual([agentHit.id]);
    expect(store.searchAllMessages({ query: '', limit: 10 })).toEqual({ hits: [], hasMore: false });
  });
});

describe('MemoryChatStore conversation summaries', () => {
  it('returns newest conversations with bounded last-message previews and active-turn state', () => {
    let now = new Date('2026-12-29T08:00:00.000Z');
    const store = new MemoryChatStore(() => now);
    const first = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao', title: 'First' });
    const second = store.createConversation({ employeeId: 'emp-2', runtimeId: 'codebuddy', title: 'Second' });
    now = new Date('2026-12-29T08:01:00.000Z');
    store.appendMessage({ conversationId: first.id, role: 'user', content: 'old' });
    now = new Date('2026-12-29T08:02:00.000Z');
    const last = store.appendMessage({ conversationId: second.id, role: 'agent', content: `line one\nline two ${'x'.repeat(200)}` });
    const turn = store.createTurn({ conversationId: second.id, employeeId: 'emp-2', runtime: 'codebuddy' });

    const summaries = store.listConversationSummaries();
    expect(summaries.map(item => item.id)).toEqual([second.id, first.id]);
    expect(summaries[0]).toMatchObject({
      title: 'Second',
      activeTurn: true,
      lastMessage: { id: last.id, role: 'agent', createdAt: last.createdAt },
    });
    expect(summaries[0]?.lastMessage?.preview).toContain('line one line two');
    expect(summaries[0]?.lastMessage?.preview.length).toBeLessThanOrEqual(140);
    expect(summaries[1]).toMatchObject({ activeTurn: false, lastMessage: { preview: 'old' } });
    expect(store.listConversationSummaries({ employeeId: 'emp-1' }).map(item => item.id)).toEqual([first.id]);
    store.updateTurn(turn.id, { status: 'completed' });
    expect(store.listConversationSummaries()[0]?.activeTurn).toBe(false);
  });
});
