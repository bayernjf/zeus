import { describe, expect, it } from 'vitest';
import { MemoryChatIdentityStore, SqliteChatIdentityStore, hashChatSessionToken } from './chat-identity-store.js';
import { MemoryChatStore } from './chat-store.js';
import { openSqlite, migrate } from '../persistence/index.js';
import { SqliteChatStore } from '../persistence/sqlite-chat-store.js';

const NOW = new Date('2026-12-29T08:00:00.000Z');

function exercise(identity: MemoryChatIdentityStore | SqliteChatIdentityStore, store: MemoryChatStore | SqliteChatStore) {
  const owner = identity.createPrincipal({ kind: 'local_owner', username: 'owner', passwordHash: 'hash-owner' });
  const guest = identity.createPrincipal({ username: 'guest', passwordHash: 'hash-guest' });
  expect(identity.getPrincipalByUsername('owner')?.id).toBe(owner.id);
  expect(identity.listPrincipals().map(principal => principal.id)).toEqual([owner.id, guest.id]);
  expect(() => identity.createPrincipal({ username: 'owner', passwordHash: 'duplicate' })).toThrow();
  expect(identity.countPrincipals()).toBe(2);

  const session = identity.createSession({
    idHash: hashChatSessionToken('token'), principalId: owner.id,
    csrfHash: hashChatSessionToken('csrf'), expiresAt: '2027-01-05T08:00:00.000Z',
  });
  expect(identity.getSession(session.idHash)?.principalId).toBe(owner.id);
  expect(identity.revokeSession(session.idHash)).toBe(true);
  expect(identity.getSession(session.idHash)?.revokedAt).toBe(NOW.toISOString());

  identity.bindEmployee({ principalId: owner.id, employeeId: 'human-a', organizationId: 'org-1' });
  expect(() => identity.bindEmployee({ principalId: guest.id, employeeId: 'human-a', organizationId: 'org-1' })).toThrow();
  identity.bindEmployee({ principalId: guest.id, employeeId: 'human-b', organizationId: 'org-1' });
  expect(identity.getBindingForEmployee('human-a')?.principalId).toBe(owner.id);
  expect(identity.unbindEmployee(owner.id, 'human-a')).toBe(true);
  expect(identity.getBindingForEmployee('human-a')).toBeUndefined();
  identity.bindEmployee({ principalId: owner.id, employeeId: 'human-a', organizationId: 'org-1' });

  const conversation = store.createConversation({ employeeId: 'human-b', kind: 'human_dm', runtimeId: '' });
  identity.addMember({ conversationId: conversation.id, principalId: owner.id, employeeId: 'human-a', role: 'owner' });
  identity.addMember({ conversationId: conversation.id, principalId: guest.id, employeeId: 'human-b' });
  const first = store.appendMessage({ conversationId: conversation.id, role: 'user', senderKind: 'human', senderPrincipalId: owner.id, content: 'one' });
  store.appendMessage({ conversationId: conversation.id, role: 'user', senderKind: 'human', senderPrincipalId: owner.id, content: 'two' });
  identity.deliverMessage(first.id, guest.id);
  identity.deliverMessage(store.listMessages(conversation.id)[1]!.id, guest.id);
  expect(identity.unreadCount(conversation.id, guest.id)).toBe(2);
  expect(identity.markRead(conversation.id, guest.id, 1)?.lastReadSeq).toBe(1);
  expect(identity.unreadCount(conversation.id, guest.id)).toBe(1);
  expect(identity.markRead(conversation.id, guest.id, 1)?.lastReadSeq).toBe(1);
  expect(identity.markRead(conversation.id, guest.id, 2)?.lastReadSeq).toBe(2);
  expect(identity.unreadCount(conversation.id, guest.id)).toBe(0);
  expect(identity.inboxUnreadCounts(guest.id).size).toBe(0);
  const agentMember = identity.addMember({ conversationId: conversation.id, employeeId: 'agent-a', role: 'agent', policy: 'mention' });
  expect(agentMember.principalId).toBeUndefined();
  expect(identity.getMemberByEmployee(conversation.id, 'agent-a')).toMatchObject({ role: 'agent', policy: 'mention' });
  expect(identity.updateMember(conversation.id, 'agent-a', { policy: 'manual' })?.policy).toBe('manual');
  expect(identity.getMember(conversation.id, guest.id)?.employeeId).toBe('human-b');
  const link = store.addConversationLink({ conversationId: conversation.id, kind: 'board_card', objectId: 'b-1', role: 'primary' });
  expect(link).toMatchObject({ conversationId: conversation.id, kind: 'board_card', objectId: 'b-1', role: 'primary' });
  expect(store.listConversationLinks(conversation.id)).toHaveLength(1);
  expect(store.getPrimaryConversationLink('board_card', 'b-1')?.conversationId).toBe(conversation.id);
  expect(() => store.addConversationLink({ conversationId: conversation.id, kind: 'board_card', objectId: 'b-1', role: 'primary' })).toThrow();
  identity.deleteConversationData(conversation.id);
  expect(identity.listMembers(conversation.id)).toEqual([]);
}

describe('chat identity stores', () => {
  it('keeps Memory identity, membership, delivery and read state consistent', () => {
    const store = new MemoryChatStore(() => NOW);
    const identity = new MemoryChatIdentityStore(() => NOW, id => {
      const message = store.getMessage(id);
      return message ? { conversationId: message.conversationId, seq: message.seq ?? 0 } : undefined;
    });
    exercise(identity, store);
  });

  it('matches the Memory contract on SQLite', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteChatStore(db, () => NOW);
    exercise(new SqliteChatIdentityStore(db, () => NOW), store);
    db.close();
  });
});
