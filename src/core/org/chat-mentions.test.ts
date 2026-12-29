import { describe, expect, it } from 'vitest';
import { extractChatMentionTokens, resolveChatMentions } from './chat-mentions.js';
import type { ChatConversationMember } from './chat-identity-store.js';
import type { Employee } from './roster.js';

function employee(id: string, name: string, staffId: string, organizationId = 'org-1'): Employee {
  return {
    format: 'zeus-employee', version: 1, id, organizationId, staffId, name,
    nameNorm: name.toLocaleLowerCase(), type: 'agent', status: 'active',
    createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z',
  };
}

function member(employeeId: string): ChatConversationMember {
  return {
    conversationId: 'cv-1', employeeId, role: 'agent', state: 'active',
    policy: 'mention', lastReadSeq: 0, joinedAt: '2026-12-29T00:00:00.000Z',
  };
}

describe('chat mention parsing (CHAT-TG-02)', () => {
  it('extracts ordered unique tokens and ignores email local-parts', () => {
    expect(extractChatMentionTokens('请 @agent-1，再看 @张三! 邮件 foo@bar.com @agent-1 @dup.staff'))
      .toEqual(['agent-1', '张三', 'dup.staff']);
    expect(extractChatMentionTokens('plain text with @ and @@')).toEqual([]);
  });

  it('resolves staffId before display name and dedupes repeated targets', () => {
    const employees = [employee('emp-a', '张三', 'staff-001'), employee('emp-b', '李四', 'staff-002')];
    const result = resolveChatMentions({
      content: '@staff-002 请 @张三 和 @李四 再看 @staff-002',
      members: [member('emp-a'), member('emp-b')],
      employees,
      organizationId: 'org-1',
    });
    expect(result).toEqual({ ok: true, employeeIds: ['emp-b', 'emp-a'] });
  });

  it('rejects ambiguous display names and suggests staffId', () => {
    const employees = [employee('emp-a', '重名助手', 'staff-001'), employee('emp-b', '重名助手', 'staff-002')];
    const result = resolveChatMentions({
      content: '@重名助手 看一下',
      members: [member('emp-a'), member('emp-b')],
      employees,
      organizationId: 'org-1',
    });
    expect(result).toMatchObject({ ok: false, code: 'CHAT_MENTION_AMBIGUOUS' });
  });

  it('rejects unknown, non-member and cross-organization mentions', () => {
    const employees = [
      employee('emp-a', '张三', 'staff-001'),
      employee('emp-b', '王五', 'staff-002'),
      employee('emp-x', '外组织', 'staff-x', 'org-2'),
    ];
    const base = { members: [member('emp-a')], employees, organizationId: 'org-1' };
    expect(resolveChatMentions({ ...base, content: '@nobody' }))
      .toMatchObject({ ok: false, code: 'CHAT_MENTION_UNKNOWN' });
    expect(resolveChatMentions({ ...base, content: '@王五' }))
      .toMatchObject({ ok: false, code: 'CHAT_MENTION_TARGET_INVALID' });
    expect(resolveChatMentions({ ...base, content: '@外组织' }))
      .toMatchObject({ ok: false, code: 'CHAT_MENTION_CROSS_ORG' });
  });
});