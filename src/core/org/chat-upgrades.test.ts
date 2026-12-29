import { describe, expect, it } from 'vitest';
import {
  MemoryChatStore,
  type ChatMessage,
  type ChatStore,
  type ChatUpgradeSourceSnapshot,
} from './chat-store.js';
import { buildChatUpgradeSourceSnapshot, meetingDraftsFromChatUpgrade, meetingIdForChatUpgrade, parseChatUpgradeRequest, sameChatUpgradeRequest } from './chat-upgrades.js';
import { openSqlite, migrate } from '../persistence/index.js';
import { SqliteChatStore } from '../persistence/sqlite-chat-store.js';

const NOW = new Date('2026-12-29T20:00:00.000Z');

function message(overrides: Partial<ChatMessage> & { id: string; seq: number }): ChatMessage {
  return {
    conversationId: 'cv-1',
    role: 'user',
    senderKind: 'human',
    senderPrincipalId: 'prn-owner',
    senderEmployeeId: 'human-a',
    content: `content ${overrides.id}`,
    createdAt: NOW.toISOString(),
    ...overrides,
  };
}

describe('CHAT-UP-01 chat upgrade request parsing', () => {
  it('normalizes a valid request, trims rationale and deduplicates message ids', () => {
    const body = {
      kind: 'meeting',
      messageIds: [' msg-2 ', 'msg-1', 'msg-2'],
      rationale: '  需要把讨论升级为结构化会议  ',
    };
    const fromBody = parseChatUpgradeRequest({ ...body, idempotencyKey: ' key-1 ' });
    expect(fromBody).toEqual({
      ok: true,
      value: {
        kind: 'meeting',
        messageIds: ['msg-2', 'msg-1'],
        rationale: '需要把讨论升级为结构化会议',
        idempotencyKey: 'key-1',
      },
    });
    const fromHeader = parseChatUpgradeRequest({ ...body, idempotencyKey: 'key-1' }, 'key-1');
    expect(fromHeader).toEqual(fromBody);
  });

  it('rejects invalid kind, idempotency, rationale and source ranges with explicit codes', () => {
    const base = { kind: 'meeting', messageIds: ['msg-1'], rationale: 'why', idempotencyKey: 'key-1' };
    const cases: Array<[Record<string, unknown>, string | undefined, string]> = [
      [{ ...base, kind: 'auto' }, undefined, 'CHAT_UPGRADE_KIND_INVALID'],
      [{ ...base, idempotencyKey: '' }, undefined, 'CHAT_UPGRADE_IDEMPOTENCY_INVALID'],
      [{ ...base }, 'other-key', 'CHAT_UPGRADE_IDEMPOTENCY_INVALID'],
      [{ ...base, rationale: '   ' }, undefined, 'CHAT_UPGRADE_RATIONALE_INVALID'],
      [{ ...base, messageIds: [] }, undefined, 'CHAT_UPGRADE_SOURCE_INVALID'],
      [{ ...base, messageIds: ['msg-1', 2] }, undefined, 'CHAT_UPGRADE_SOURCE_INVALID'],
      [{ ...base, messageIds: Array.from({ length: 101 }, (_, i) => `msg-${i}`) }, undefined, 'CHAT_UPGRADE_SOURCE_INVALID'],
    ];
    for (const [body, header, code] of cases) {
      const result = parseChatUpgradeRequest(body, header);
      expect(result.ok, JSON.stringify(body)).toBe(false);
      if (!result.ok) expect(result.code).toBe(code);
    }
  });
});

describe('CHAT-UP-01 source snapshot and idempotency comparison', () => {
  it('builds a deterministic chronological snapshot with sender, reply, mention and anchor metadata', () => {
    const messages = [
      message({
        id: 'msg-2', seq: 2, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-1',
        senderPrincipalId: undefined, replyToMessageId: 'msg-1', mentionEmployeeIds: ['human-a'], content: '回答',
      }),
      message({ id: 'msg-1', seq: 1, content: '问题' }),
    ];
    const input = {
      conversationId: 'cv-1',
      messages,
      capturedAt: NOW.toISOString(),
      anchor: { kind: 'board_card', objectId: 'b-001' },
    };
    const snapshot = buildChatUpgradeSourceSnapshot(input);
    expect(snapshot).toEqual({
      version: 1,
      conversationId: 'cv-1',
      capturedAt: NOW.toISOString(),
      messageIds: ['msg-1', 'msg-2'],
      anchor: { kind: 'board_card', objectId: 'b-001' },
      messages: [
        {
          id: 'msg-1', seq: 1, role: 'user', senderKind: 'human', senderPrincipalId: 'prn-owner',
          senderEmployeeId: 'human-a', content: '问题', createdAt: NOW.toISOString(),
        },
        {
          id: 'msg-2', seq: 2, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-1',
          replyToMessageId: 'msg-1', mentionEmployeeIds: ['human-a'], content: '回答', createdAt: NOW.toISOString(),
        },
      ],
    });
    expect(buildChatUpgradeSourceSnapshot({ ...input, messages: [...messages].reverse() })).toEqual(snapshot);
    expect(JSON.stringify(buildChatUpgradeSourceSnapshot({ ...input, messages: [...messages].reverse() })))
      .toBe(JSON.stringify(snapshot));
  });

  it('treats reordered message ids as the same request but rejects changed kind or rationale', () => {
    const snapshot: ChatUpgradeSourceSnapshot = {
      version: 1, conversationId: 'cv-1', capturedAt: NOW.toISOString(), messageIds: ['msg-1', 'msg-2'], messages: [],
    };
    const existing = {
      id: 'upg-1', conversationId: 'cv-1', kind: 'meeting' as const, actorPrincipalId: 'prn-owner',
      idempotencyKey: 'key-1', rationale: 'why', messageIds: ['msg-1', 'msg-2'], sourceSnapshot: snapshot,
      status: 'requested' as const, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    };
    expect(sameChatUpgradeRequest(existing, { kind: 'meeting', messageIds: ['msg-2', 'msg-1'], rationale: 'why' })).toBe(true);
    expect(sameChatUpgradeRequest(existing, { kind: 'decision', messageIds: ['msg-1', 'msg-2'], rationale: 'why' })).toBe(false);
    expect(sameChatUpgradeRequest(existing, { kind: 'meeting', messageIds: ['msg-1', 'msg-2'], rationale: 'other' })).toBe(false);
  });
});

describe('CHAT-UP-02 Meeting materialization helpers', () => {
  it('derives a deterministic protocol-safe Meeting id from the upgrade id', () => {
    expect(meetingIdForChatUpgrade('upg_ABC-123')).toBe('mtg-upg-abc-123');
    expect(meetingIdForChatUpgrade('upg_ABC-123')).toBe(meetingIdForChatUpgrade('upg_ABC-123'));
    expect(meetingIdForChatUpgrade('upg_ABC-123')).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    expect(meetingIdForChatUpgrade('***')).toBe('mtg-upgrade');
  });

  it('maps frozen source messages to proposals whose evidence points back to chat messages', () => {
    const upgrade = {
      id: 'upg-1', conversationId: 'cv-1', kind: 'meeting' as const, actorPrincipalId: 'prn-owner',
      idempotencyKey: 'key-1', rationale: 'why', messageIds: ['msg-1', 'msg-2'],
      sourceSnapshot: {
        version: 1 as const, conversationId: 'cv-1', capturedAt: NOW.toISOString(),
        messageIds: ['msg-1', 'msg-2'],
        messages: [
          {
            id: 'msg-1', seq: 1, role: 'user' as const, senderKind: 'human' as const,
            senderPrincipalId: 'prn-owner', senderEmployeeId: 'human-a', content: '问题', createdAt: NOW.toISOString(),
          },
          {
            id: 'msg-2', seq: 2, role: 'agent' as const, senderKind: 'agent' as const,
            senderEmployeeId: 'agent-1', content: '建议', createdAt: NOW.toISOString(),
          },
        ],
      },
      status: 'requested' as const, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    };
    expect(meetingDraftsFromChatUpgrade(upgrade)).toEqual([
      {
        speakerId: 'human-a', kind: 'human',
        claims: [{ text: '问题', evidence: [{ kind: 'reference', ref: 'chat:cv-1:message:msg-1', note: 'seq 1' }] }],
      },
      {
        speakerId: 'agent-1', kind: 'agent',
        claims: [{ text: '建议', evidence: [{ kind: 'reference', ref: 'chat:cv-1:message:msg-2', note: 'seq 2' }] }],
      },
    ]);
  });
});

describe.each(['memory', 'sqlite'] as const)('CHAT-UP-01 upgrade ledger (%s)', (storeKind) => {
  it('persists idempotent upgrade requests per conversation and cascades on delete', () => {
    const db = storeKind === 'sqlite' ? openSqlite(':memory:') : undefined;
    if (db) migrate(db);
    const store: ChatStore = db ? new SqliteChatStore(db, () => NOW) : new MemoryChatStore(() => NOW);
    const conversation = store.createConversation({ employeeId: '', kind: 'task_group', runtimeId: '', title: '群' });
    const snapshot = buildChatUpgradeSourceSnapshot({ conversationId: conversation.id, messages: [], capturedAt: NOW.toISOString() });
    const upgrade = store.createConversationUpgrade({
      conversationId: conversation.id,
      kind: 'decision',
      actorPrincipalId: 'prn-owner',
      idempotencyKey: 'key-1',
      rationale: '决定',
      messageIds: ['msg-1'],
      sourceSnapshot: snapshot,
    });
    expect(upgrade).toMatchObject({
      conversationId: conversation.id,
      kind: 'decision',
      actorPrincipalId: 'prn-owner',
      idempotencyKey: 'key-1',
      rationale: '决定',
      messageIds: ['msg-1'],
      status: 'requested',
    });
    expect(store.getConversationUpgradeByKey(conversation.id, 'key-1')).toEqual(upgrade);
    expect(store.listConversationUpgrades(conversation.id)).toEqual([upgrade]);
    const updated = store.updateConversationUpgrade(upgrade.id, { status: 'completed', targetObjectId: 'mtg-1' });
    expect(updated).toMatchObject({ id: upgrade.id, status: 'completed', targetObjectId: 'mtg-1' });
    expect(store.getConversationUpgradeByKey(conversation.id, 'key-1')).toMatchObject({
      status: 'completed', targetObjectId: 'mtg-1',
    });
    expect(() => store.createConversationUpgrade({
      conversationId: conversation.id,
      kind: 'meeting',
      actorPrincipalId: 'prn-owner',
      idempotencyKey: 'key-1',
      rationale: 'duplicate',
      messageIds: ['msg-1'],
      sourceSnapshot: snapshot,
    })).toThrow(/already exists|UNIQUE/);

    const other = store.createConversation({ employeeId: '', kind: 'task_group', runtimeId: '', title: '另一个群' });
    const second = store.createConversationUpgrade({
      conversationId: other.id,
      kind: 'meeting',
      actorPrincipalId: 'prn-owner',
      idempotencyKey: 'key-1',
      rationale: '另一个群允许同 key',
      messageIds: ['msg-2'],
      sourceSnapshot: { ...snapshot, conversationId: other.id },
    });
    expect(store.listConversationUpgrades(other.id)).toEqual([second]);

    expect(store.deleteConversation(conversation.id)).toBe(true);
    expect(store.getConversationUpgradeByKey(conversation.id, 'key-1')).toBeUndefined();
    expect(store.listConversationUpgrades(conversation.id)).toEqual([]);
    expect(store.listConversationUpgrades(other.id)).toEqual([second]);
    db?.close();
  });
});