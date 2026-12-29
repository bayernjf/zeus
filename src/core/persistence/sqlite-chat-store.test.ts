import { describe, expect, it, vi } from 'vitest';
import { openSqlite, migrate } from './index.js';
import { SqliteChatStore } from './sqlite-chat-store.js';

describe('SqliteChatStore message pagination', () => {
  it('uses the same chronological cursor contract as memory, including tied timestamps', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-26T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const messages = Array.from({ length: 5 }, (_, i) => store.appendMessage({ conversationId: conversation.id, role: 'user', content: `m${i}` }));
    const other = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const otherMessage = store.appendMessage({ conversationId: other.id, role: 'user', content: 'other' });
    const first = store.listMessagesPage(conversation.id, { limit: 2 });
    expect(first?.messages.map(m => m.id)).toEqual(messages.slice(3).map(m => m.id));
    const second = store.listMessagesPage(conversation.id, { limit: 2, before: first?.nextBefore ?? undefined });
    expect(second?.messages.map(m => m.id)).toEqual(messages.slice(1, 3).map(m => m.id));
    const last = store.listMessagesPage(conversation.id, { limit: 2, before: second?.nextBefore ?? undefined });
    expect(last).toEqual({ messages: [messages[0]], nextBefore: null, hasMore: false });
    expect(store.listMessages(conversation.id)).toEqual(messages);
    expect(store.listMessagesPage(conversation.id, { limit: 2, before: otherMessage.id })).toBeNull();
    db.close();
  });
});

describe('SqliteChatStore', () => {
  it('builds conversation summaries in one query shape with previews and active turns', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-29T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const first = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao', title: 'First' });
    const second = store.createConversation({ employeeId: 'emp-2', runtimeId: 'codebuddy', title: 'Second' });
    now = new Date('2026-12-29T08:01:00.000Z');
    store.appendMessage({ conversationId: first.id, role: 'user', content: 'old' });
    now = new Date('2026-12-29T08:02:00.000Z');
    const last = store.appendMessage({ conversationId: second.id, role: 'agent', content: `line one\nline two ${'x'.repeat(200)}` });
    store.createTurn({ conversationId: second.id, employeeId: 'emp-2', runtime: 'codebuddy' });

    const summaries = store.listConversationSummaries();
    expect(summaries.map(item => item.id)).toEqual([second.id, first.id]);
    expect(summaries[0]).toMatchObject({
      title: 'Second',
      activeTurn: true,
      lastMessage: { id: last.id, role: 'agent', createdAt: last.createdAt },
    });
    expect(summaries[0]?.lastMessage?.preview).toContain('line one line two');
    expect(summaries[0]?.lastMessage?.preview.length).toBeLessThanOrEqual(140);
    expect(store.listConversationSummaries({ employeeId: 'emp-1' }).map(item => item.id)).toEqual([first.id]);
    db.close();
  });

  it('creates conversations and messages through migration 0031', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('conversations','messages')")
      .all() as { name: string }[];
    expect(tables.map(t => t.name).sort()).toEqual(['conversations', 'messages']);
    const migration = db
      .prepare("SELECT id FROM schema_migrations WHERE id='0031_chat'")
      .get() as { id: string } | undefined;
    expect(migration?.id).toBe('0031_chat');
    const columns = db.prepare('PRAGMA table_info(messages)').all() as { name: string }[];
    expect(columns.map(c => c.name)).toContain('requested_runtime');
  });

  it('round-trips a conversation and its messages', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-16T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);

    const created = store.createConversation({
      employeeId: 'emp-1',
      organizationId: 'org-1',
      runtimeId: 'doubao',
    });
    expect(created.id.startsWith('cv_')).toBe(true);
    expect(created.title).toBe('新对话');
    expect(store.getConversation(created.id)?.runtimeId).toBe('doubao');
    expect(store.listConversations({ employeeId: 'emp-1' })).toHaveLength(1);
    expect(store.listConversations({ employeeId: 'emp-2' })).toHaveLength(0);

    const user = store.appendMessage({ conversationId: created.id, role: 'user', content: '你好' });
    now = new Date('2026-12-16T08:00:05.000Z');
    const agent = store.appendMessage({
      conversationId: created.id,
      role: 'agent',
      content: '你好，我是 doubao',
      runtime: 'doubao',
      requestedRuntime: 'codebuddy',
      durationMs: 4200,
    });
    now = new Date('2026-12-16T08:00:06.000Z');
    const failed = store.appendMessage({
      conversationId: created.id,
      role: 'system',
      content: '运行时 "doubao" 没答上来：rate limited',
      failureKind: 'rate_limit',
    });

    const messages = store.listMessages(created.id);
    expect(messages.map(m => m.id)).toEqual([user.id, agent.id, failed.id]);
    expect(messages[1]).toMatchObject({
      role: 'agent',
      runtime: 'doubao',
      requestedRuntime: 'codebuddy',
      durationMs: 4200,
    });
    expect(messages[2]).toMatchObject({ role: 'system', failureKind: 'rate_limit' });
    expect(store.getConversation(created.id)?.updatedAt).toBe('2026-12-16T08:00:06.000Z');
  });

  it('orders conversations by latest activity and patches title/runtime', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-16T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const first = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    now = new Date('2026-12-16T08:01:00.000Z');
    const second = store.createConversation({ employeeId: 'emp-1', runtimeId: 'codebuddy' });
    now = new Date('2026-12-16T08:02:00.000Z');
    store.appendMessage({ conversationId: first.id, role: 'user', content: '再来一句' });

    expect(store.listConversations().map(c => c.id)).toEqual([first.id, second.id]);

    const patched = store.updateConversation(second.id, { title: '建卡任务', runtimeId: 'doubao' });
    expect(patched).toMatchObject({ title: '建卡任务', runtimeId: 'doubao' });
    expect(store.updateConversation('missing', { title: 'x' })).toBeUndefined();
  });

  it('creates the four-tier chat tables and message columns through 0035', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('chat_turns','chat_turn_attempts','chat_session_generations','chat_events')",
      )
      .all() as { name: string }[];
    expect(tables.map(t => t.name).sort()).toEqual([
      'chat_events',
      'chat_session_generations',
      'chat_turn_attempts',
      'chat_turns',
    ]);
    const columns = db.prepare('PRAGMA table_info(messages)').all() as { name: string }[];
    expect(columns.map(c => c.name)).toEqual(expect.arrayContaining(['turn_id', 'attempt', 'status']));
    const index = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_chat_turns_client_request'")
      .get() as { sql: string } | undefined;
    expect(index?.sql).toContain('client_request_id IS NOT NULL');
  });

  it('round-trips turn/attempt/status on a message', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    db.prepare(
      `INSERT INTO chat_turns (id, conversation_id, employee_id, status) VALUES ('turn-1', ?, 'emp-1', 'running')`,
    ).run(conversation.id);
    store.appendMessage({
      conversationId: conversation.id,
      role: 'agent',
      content: 'partial…',
      turnId: 'turn-1',
      attempt: 2,
      status: 'streaming',
    });
    const [message] = store.listMessages(conversation.id);
    expect(message).toMatchObject({ turnId: 'turn-1', attempt: 2, status: 'streaming' });
  });

  it('deletes a conversation and every hanging row in one transaction', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const cid = conversation.id;

    db.prepare(
      `INSERT INTO chat_session_generations (id, conversation_id, kind, created_at) VALUES ('gen-1', ?, 'new', ?)`,
    ).run(cid, now.toISOString());
    db.prepare(
      `INSERT INTO chat_turns (id, conversation_id, employee_id, status) VALUES ('turn-1', ?, 'emp-1', 'completed')`,
    ).run(cid);
    db.prepare(
      `INSERT INTO chat_turn_attempts (id, turn_id, attempt, generation_id) VALUES ('att-1', 'turn-1', 1, 'gen-1')`,
    ).run();
    db.prepare(
      `INSERT INTO chat_events (id, turn_id, attempt_id, conversation_id, kind, payload_json, created_at)
       VALUES ('evt-1', 'turn-1', 'att-1', ?, 'thought', '{}', ?)`,
    ).run(cid, now.toISOString());
    store.appendMessage({ conversationId: cid, role: 'user', content: 'hi' });

    expect(store.deleteConversation(cid)).toBe(true);
    expect(store.getConversation(cid)).toBeUndefined();
    expect(store.listMessages(cid)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM chat_turns').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM chat_turn_attempts').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM chat_session_generations').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM chat_events').get()).toMatchObject({ n: 0 });
    expect(store.deleteConversation(cid)).toBe(false);
  });

  it('round-trips turn and attempt records and updates a message row', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });

    const turn = store.createTurn({
      conversationId: conversation.id,
      employeeId: 'emp-1',
      requestedRuntime: 'doubao',
      clientRequestId: 'req-1',
      skillIdsJson: '["s1"]',
    });
    expect(store.getTurn(turn.id)).toMatchObject({ status: 'running', requestedRuntime: 'doubao', clientRequestId: 'req-1' });
    expect(store.listTurns(conversation.id)).toHaveLength(1);
    expect(store.listRunningTurns().map(t => t.id)).toEqual([turn.id]);

    const agent = store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '', turnId: turn.id, attempt: 1, status: 'streaming' });
    const attempt = store.createTurnAttempt({ turnId: turn.id, attempt: 1, agentMessageId: agent.id, runtime: 'doubao' });
    expect(store.getTurnAttempt(attempt.id)).toMatchObject({ attempt: 1, agentMessageId: agent.id, runtime: 'doubao' });
    expect(store.listTurnAttempts(turn.id)).toHaveLength(1);

    now = new Date('2026-12-18T08:01:00.000Z');
    const updatedAttempt = store.updateTurnAttempt(attempt.id, { closeReason: 'completed', endedAt: now.toISOString(), durationMs: 5000 });
    expect(updatedAttempt).toMatchObject({ closeReason: 'completed', durationMs: 5000 });

    const updatedMessage = store.updateMessage(agent.id, { content: 'answer', status: 'complete', durationMs: 5000 });
    expect(updatedMessage).toMatchObject({ content: 'answer', status: 'complete', durationMs: 5000 });
    expect(store.getMessage(agent.id)?.status).toBe('complete');

    const updatedTurn = store.updateTurn(turn.id, { status: 'completed', attemptCount: 1, currentAttemptId: attempt.id, endedAt: now.toISOString(), durationMs: 5000 });
    expect(updatedTurn).toMatchObject({ status: 'completed', attemptCount: 1, currentAttemptId: attempt.id });
    expect(store.listRunningTurns()).toHaveLength(0);
  });

  it('clears a turn outcome when the patch passes null (M10b b2 retry)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    store.updateTurn(turn.id, {
      status: 'cancelled',
      endedAt: now.toISOString(),
      durationMs: 5000,
      failureKind: 'timeout',
      cancelRequested: true,
    });
    expect(store.getTurn(turn.id)).toMatchObject({ endedAt: now.toISOString(), durationMs: 5000, failureKind: 'timeout' });

    // `null` clears the column; `undefined` would leave it untouched.
    const reopened = store.updateTurn(turn.id, {
      status: 'running',
      endedAt: null,
      durationMs: null,
      failureKind: null,
      cancelRequested: false,
    });
    expect(reopened).toMatchObject({ status: 'running', cancelRequested: false });
    expect(reopened?.endedAt).toBeUndefined();
    expect(reopened?.durationMs).toBeUndefined();
    expect(reopened?.failureKind).toBeUndefined();
    // …and the row itself, not just the returned object, lost the old outcome.
    const reread = store.getTurn(turn.id);
    expect(reread?.endedAt).toBeUndefined();
    expect(reread?.durationMs).toBeUndefined();
    expect(reread?.failureKind).toBeUndefined();
  });

  it('looks a turn up by client request id and keeps the key unique per conversation (M10b b3)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-18T08:00:00.000Z'));
    const first = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const other = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: first.id, employeeId: 'emp-1', runtime: 'doubao', clientRequestId: 'req-1' });

    expect(store.getTurnByClientRequestId(first.id, 'req-1')?.id).toBe(turn.id);
    // The key is scoped to the conversation, exactly like the unique index.
    expect(store.getTurnByClientRequestId(other.id, 'req-1')).toBeUndefined();
    expect(store.getTurnByClientRequestId(first.id, 'req-2')).toBeUndefined();
    // A second turn under the same key in the same conversation is refused by
    // the index — this is what makes a double submit safe across processes.
    expect(() =>
      store.createTurn({ conversationId: first.id, employeeId: 'emp-1', runtime: 'doubao', clientRequestId: 'req-1' }),
    ).toThrow();
    // …while the same key in another conversation is a different turn.
    expect(store.createTurn({ conversationId: other.id, employeeId: 'emp-1', runtime: 'doubao', clientRequestId: 'req-1' }).id)
      .not.toBe(turn.id);
  });

  it('round-trips chat_events and transitions a permission status', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now);
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    const attempt = store.createTurnAttempt({ turnId: turn.id, attempt: 1 });

    store.appendEvent({
      turnId: turn.id,
      attemptId: attempt.id,
      conversationId: conversation.id,
      kind: 'thought',
      payloadJson: JSON.stringify({ text: 'thinking' }),
    });
    now = new Date('2026-12-18T08:00:01.000Z');
    const permission = store.appendEvent({
      turnId: turn.id,
      attemptId: attempt.id,
      conversationId: conversation.id,
      kind: 'permission',
      status: 'pending',
      payloadJson: JSON.stringify({ permissionId: 'perm-1' }),
    });

    expect(store.listEvents(turn.id).map(e => e.kind)).toEqual(['thought', 'permission']);
    expect(store.listEvents(turn.id)[1]).toMatchObject({ status: 'pending' });

    now = new Date('2026-12-18T08:00:02.000Z');
    const answered = store.updateEventStatus(permission.id, { status: 'answered', answeredAt: now.toISOString() });
    expect(answered).toMatchObject({ status: 'answered', answeredAt: now.toISOString() });
    expect(store.listEvents(turn.id)[1]?.status).toBe('answered');
    expect(store.updateEventStatus('missing', { status: 'cancelled' })).toBeUndefined();
  });

  it('trims chat_events to the newest keepEvents per conversation', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now, { keepEvents: 3 });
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
    // Each conversation keeps its own newest 3; trimming one never touches the other.
    expect(store.listEvents(turn.id).map(e => e.id)).toEqual(ids.slice(-3));
    expect(store.listEvents(otherTurn.id)).toHaveLength(3);
  });

  it('never trims a pending permission or a running turn_event', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now, { keepEvents: 2 });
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

    // 3 rows with keep 2: the surplus is taken from the oldest eligible row (the
    // thought), not from the pending permission that happens to be older.
    expect(store.listEvents(settled.id).map(e => e.id)).toEqual([pending.id, newestThought.id]);
    expect(store.getEvent(oldestThought.id)).toBeUndefined();

    // A running turn's events are protected even when they exceed the cap.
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
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-18T08:00:00.000Z');
    const store = new SqliteChatStore(db, () => now, { keepMessages: 2 });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      now = new Date(`2026-12-18T08:00:0${i}.000Z`);
      ids.push(store.appendMessage({ conversationId: conversation.id, role: 'user', content: `m${i}` }).id);
    }
    expect(store.listMessages(conversation.id).map(m => m.content)).toEqual(['m3', 'm4']);
    expect(store.listMessages(conversation.id).map(m => m.id)).toEqual(ids.slice(-2));
  });

  it('reports a trim through onTrim with the dropped count and cap', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-18T08:00:00.000Z');
    const onTrim = vi.fn();
    const store = new SqliteChatStore(db, () => now, { keepMessages: 2, onTrim });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });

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

  it('persists workspace binding columns and permission mode (0036)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-18T08:00:00.000Z'));
    const created = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    expect(created.workspaceKind).toBe('private');
    expect(created.permissionMode).toBe('ask');
    expect(store.getConversation(created.id)?.workspaceKind).toBe('private');

    const updated = store.updateConversation(created.id, {
      workspaceKind: 'repo',
      workspaceDir: '/Users/x/repo',
      workspaceLabel: 'repo',
      harnessSessionId: null,
    });
    expect(updated).toMatchObject({ workspaceKind: 'repo', workspaceDir: '/Users/x/repo', workspaceLabel: 'repo' });
    const reread = store.getConversation(created.id);
    expect(reread).toMatchObject({ workspaceKind: 'repo', workspaceDir: '/Users/x/repo', workspaceLabel: 'repo' });
  });

  it('resolves a pending event only once (first-answer-wins)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-18T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    const event = store.appendEvent({
      turnId: turn.id,
      conversationId: conversation.id,
      kind: 'permission',
      status: 'pending',
      payloadJson: JSON.stringify({ permissionId: 'perm-1' }),
    });
    expect(store.resolvePendingEvent(event.id, { status: 'answered', answeredAt: '2026-12-18T08:00:01.000Z' })).toBe(true);
    expect(store.resolvePendingEvent(event.id, { status: 'cancelled', answeredAt: '2026-12-18T08:00:02.000Z' })).toBe(false);
    expect(store.getEvent(event.id)?.status).toBe('answered');
    expect(store.resolvePendingEvent('missing', { status: 'expired' })).toBe(false);
  });

  it('creates, lists and closes session generations (cwd switch)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-18T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const first = store.createSessionGeneration({ conversationId: conversation.id, runtime: 'doubao', cwd: '/ws/1', kind: 'new' });
    const closed = store.closeSessionGeneration(first.id, 'cwd_switch', '2026-12-18T08:01:00.000Z');
    expect(closed).toMatchObject({ closedReason: 'cwd_switch', closedAt: '2026-12-18T08:01:00.000Z' });
    const second = store.createSessionGeneration({ conversationId: conversation.id, runtime: 'doubao', cwd: '/repo/a', kind: 'new' });
    const list = store.listSessionGenerations(conversation.id);
    expect(list.map(g => g.id)).toEqual([first.id, second.id]);
    expect(list[0]?.closedReason).toBe('cwd_switch');
    expect(list[1]?.closedAt).toBeUndefined();
    expect(store.getSessionGeneration(second.id)?.cwd).toBe('/repo/a');
    expect(store.closeSessionGeneration('missing', 'cwd_switch')).toBeUndefined();
  });

  it('records the session id and profile snapshot on a generation after session/new (M10d)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-18T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const generation = store.createSessionGeneration({ conversationId: conversation.id, kind: 'new' });
    expect(generation.acpSessionId).toBeUndefined();
    expect(generation.profileSnapshotJson).toBeUndefined();

    const snapshot = JSON.stringify({ employeeId: 'emp-1', role: '文档助手', systemPrompt: '你是小豆。', skills: ['docs'], capturedAt: '2026-12-18T08:00:00.000Z' });
    const updated = store.updateSessionGeneration(generation.id, {
      runtime: 'doubao',
      cwd: '/ws/private',
      acpSessionId: 'sess-1',
      profileSnapshotJson: snapshot,
      systemPromptHash: 'hash-1',
    });
    expect(updated).toMatchObject({
      runtime: 'doubao',
      cwd: '/ws/private',
      acpSessionId: 'sess-1',
      profileSnapshotJson: snapshot,
      systemPromptHash: 'hash-1',
    });
    expect(store.getSessionGeneration(generation.id)).toMatchObject({
      acpSessionId: 'sess-1',
      profileSnapshotJson: snapshot,
      systemPromptHash: 'hash-1',
    });
    expect(store.updateSessionGeneration('missing', { acpSessionId: 'x' })).toBeUndefined();

    // New close reasons used by M10d round-trip through the TEXT column.
    expect(store.closeSessionGeneration(generation.id, 'fallback')?.closedReason).toBe('fallback');
  });
});

describe('SqliteChatStore message search (6.17)', () => {
  it('matches the memory contract: ASCII folding, newest-first ties, limit + hasMore, conversation scope', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-26T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const messages = [
      store.appendMessage({ conversationId: conversation.id, role: 'user', content: '部署 AUTH 失败' }),
      store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '与 auth 无关' }),
      store.appendMessage({ conversationId: conversation.id, role: 'user', content: '再看 Auth 日志' }),
      store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '无关消息' }),
    ];
    const other = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    store.appendMessage({ conversationId: other.id, role: 'user', content: 'auth 在别的会话' });

    const all = store.searchMessages(conversation.id, { query: 'auth', limit: 10 });
    expect(all.hits.map(m => m.id)).toEqual([messages[2]?.id, messages[1]?.id, messages[0]?.id]);
    expect(all.hasMore).toBe(false);
    const bounded = store.searchMessages(conversation.id, { query: 'AUTH', limit: 2 });
    expect(bounded.hits.map(m => m.id)).toEqual([messages[2]?.id, messages[1]?.id]);
    expect(bounded.hasMore).toBe(true);
    expect(store.searchMessages(conversation.id, { query: '', limit: 10 })).toEqual({ hits: [], hasMore: false });
    expect(store.searchMessages(conversation.id, { query: '缺失', limit: 10 }).hits).toEqual([]);
    expect(store.searchMessages(conversation.id, { query: '%', limit: 10 }).hits).toEqual([]);
    const umlaut = store.appendMessage({ conversationId: conversation.id, role: 'user', content: 'Ärger' });
    expect(store.searchMessages(conversation.id, { query: 'ärger', limit: 10 }).hits).toEqual([]);
    expect(store.searchMessages(conversation.id, { query: 'Ärger', limit: 10 }).hits.map(m => m.id)).toEqual([umlaut.id]);
    expect(store.listMessages(conversation.id)).toHaveLength(5);
    db.close();
  });

  it('matches the memory cross-conversation search contract', () => {
    let now = new Date('2026-12-26T08:00:00.000Z');
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => now);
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
    expect(store.searchAllMessages({ query: '%', limit: 10 }).hits).toEqual([]);
    db.close();
  });

  it('persists queued turns in FIFO order per conversation+agent', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => new Date('2026-12-29T08:00:00.000Z'));
    const conversation = store.createConversation({ employeeId: '', kind: 'task_group', runtimeId: '' });
    const first = store.createTurn({
      conversationId: conversation.id, employeeId: 'agent-1', status: 'queued', runtime: 'doubao',
      triggerMessageId: 'msg-1', triggerPolicy: 'mention',
    });
    const second = store.createTurn({
      conversationId: conversation.id, employeeId: 'agent-1', status: 'queued', runtime: 'doubao',
      triggerMessageId: 'msg-2', triggerPolicy: 'reply',
    });
    const other = store.createTurn({
      conversationId: conversation.id, employeeId: 'agent-2', status: 'queued', runtime: 'doubao',
      triggerMessageId: 'msg-3', triggerPolicy: 'manual',
    });
    store.createTurn({ conversationId: conversation.id, employeeId: 'agent-1', status: 'running', runtime: 'doubao' });

    expect(store.listQueuedTurns(conversation.id, 'agent-1').map(turn => turn.id)).toEqual([first.id, second.id]);
    expect(store.listAllQueuedTurns().map(turn => turn.id)).toEqual([first.id, second.id, other.id]);
    expect(store.getTurn(first.id)).toMatchObject({
      status: 'queued', triggerMessageId: 'msg-1', triggerPolicy: 'mention',
    });
    store.updateTurn(first.id, {
      status: 'running',
      projectionVersion: 'chat-context-projection-v1',
      projectionJson: '{"includedMessageIds":["msg-1"]}',
    });
    expect(store.getTurn(first.id)).toMatchObject({
      status: 'running',
      projectionVersion: 'chat-context-projection-v1',
      projectionJson: '{"includedMessageIds":["msg-1"]}',
    });
    expect(store.listQueuedTurns(conversation.id, 'agent-1').map(turn => turn.id)).toEqual([second.id]);
    db.close();
  });
});
