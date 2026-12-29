import { describe, expect, it } from 'vitest';
import { evaluateAgentTriggers, findReplyAgentEmployeeId } from './chat-agent-triggers.js';
import type { ChatConversationMember } from './chat-identity-store.js';
import type { ChatMessage } from './chat-store.js';

function member(employeeId: string, policy: NonNullable<ChatConversationMember['policy']>, state: ChatConversationMember['state'] = 'active'): ChatConversationMember {
  return {
    conversationId: 'cv-1', employeeId, role: 'agent', state, policy,
    lastReadSeq: 0, joinedAt: '2026-12-29T00:00:00.000Z',
  };
}

function message(id: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id, conversationId: 'cv-1', role: 'user', senderKind: 'human', content: id,
    createdAt: '2026-12-29T00:00:00.000Z', ...extra,
  };
}

describe('chat agent trigger policies (CHAT-TG-03)', () => {
  it('routes mention/reply/manual policies and ignores inactive or agent-sent messages', () => {
    const members = [
      member('agent-mention', 'mention'),
      member('agent-reply', 'reply'),
      member('agent-manual', 'manual'),
      member('agent-left', 'mention', 'left'),
    ];
    const human = message('msg-1', { mentionEmployeeIds: ['agent-mention', 'agent-manual'] });
    expect(evaluateAgentTriggers(human, members)).toEqual([{ employeeId: 'agent-mention', policy: 'mention' }]);
    expect(evaluateAgentTriggers(human, members, 'agent-reply'))
      .toEqual([{ employeeId: 'agent-mention', policy: 'mention' }, { employeeId: 'agent-reply', policy: 'reply' }]);
    expect(evaluateAgentTriggers(message('msg-2', { senderKind: 'agent', mentionEmployeeIds: ['agent-mention'] }), members))
      .toEqual([]);
  });

  it('walks human replies to the nearest agent author in the reply chain', () => {
    const messages = new Map<string, ChatMessage>([
      ['agent-root', message('agent-root', { role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-reply' })],
      ['human-1', message('human-1', { replyToMessageId: 'agent-root' })],
      ['human-2', message('human-2', { replyToMessageId: 'human-1' })],
    ]);
    expect(findReplyAgentEmployeeId(messages.get('human-1')!, id => messages.get(id))).toBe('agent-reply');
    expect(findReplyAgentEmployeeId(messages.get('human-2')!, id => messages.get(id))).toBe('agent-reply');
    expect(findReplyAgentEmployeeId(message('plain'), id => messages.get(id))).toBeUndefined();
  });
});