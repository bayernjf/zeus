import { describe, expect, it } from 'vitest';
import { openSqlite, migrate } from './index.js';
import { SqliteChatStore } from './sqlite-chat-store.js';

describe('SqliteChatStore', () => {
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
})