import type { ChatConversationMember } from './chat-identity-store.js';
import type { Employee } from './roster.js';

export type ChatMentionErrorCode =
  | 'CHAT_MENTION_AMBIGUOUS'
  | 'CHAT_MENTION_UNKNOWN'
  | 'CHAT_MENTION_CROSS_ORG'
  | 'CHAT_MENTION_TARGET_INVALID';

export type ChatMentionResolution =
  | { ok: true; employeeIds: string[] }
  | { ok: false; code: ChatMentionErrorCode; message: string };

/**
 * CHAT-TG-02: extract deterministic `@name` / `@staffId` tokens from message
 * content. An `@` glued to an ASCII email local-part (foo@bar.com) is ignored;
 * tokens stop at whitespace or punctuation, and duplicates collapse in order.
 */
export function extractChatMentionTokens(content: string): string[] {
  const tokens: string[] = [];
  const pattern = /@([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)/gu;
  for (const match of content.matchAll(pattern)) {
    const index = match.index ?? 0;
    const previous = index > 0 ? content[index - 1] ?? '' : '';
    if (/^[A-Za-z0-9_]$/.test(previous) || previous === '@') continue;
    const token = match[1] ?? '';
    if (token && !tokens.includes(token)) tokens.push(token);
  }
  return tokens;
}

/**
 * Resolve mention tokens against active task-group members only. staffId wins
 * over display name; an ambiguous name is rejected instead of guessing.
 */
export function resolveChatMentions(input: {
  content: string;
  members: readonly ChatConversationMember[];
  employees: readonly Employee[];
  organizationId: string;
}): ChatMentionResolution {
  const tokens = extractChatMentionTokens(input.content);
  if (tokens.length === 0) return { ok: true, employeeIds: [] };

  const employeesById = new Map(input.employees.map(employee => [employee.id, employee]));
  const activeMembers = input.members
    .filter(member => member.state === 'active')
    .map(member => employeesById.get(member.employeeId))
    .filter((employee): employee is Employee => Boolean(
      employee && employee.status === 'active' && employee.organizationId === input.organizationId,
    ));

  const resolved: string[] = [];
  for (const token of tokens) {
    const staffIdMatches = activeMembers.filter(employee => employee.staffId === token);
    const folded = token.toLocaleLowerCase();
    const nameMatches = staffIdMatches.length === 0
      ? activeMembers.filter(employee => employee.name === token || employee.nameNorm === folded)
      : [];
    const matches = staffIdMatches.length > 0 ? staffIdMatches : nameMatches;
    if (matches.length > 1) {
      return {
        ok: false,
        code: 'CHAT_MENTION_AMBIGUOUS',
        message: `mention is ambiguous, use @staffId: @${token}`,
      };
    }
    if (matches.length === 1) {
      const employeeId = matches[0]!.id;
      if (!resolved.includes(employeeId)) resolved.push(employeeId);
      continue;
    }

    const allByStaff = input.employees.filter(employee => employee.staffId === token);
    const allByName = input.employees.filter(employee => employee.name === token || employee.nameNorm === folded);
    const allMatches = [...new Map([...allByStaff, ...allByName].map(employee => [employee.id, employee])).values()];
    if (allMatches.some(employee => employee.organizationId !== input.organizationId)) {
      return { ok: false, code: 'CHAT_MENTION_CROSS_ORG', message: `cannot mention employee from another organization: @${token}` };
    }
    if (allMatches.length > 0) {
      return { ok: false, code: 'CHAT_MENTION_TARGET_INVALID', message: `mentioned employee is not an active member of this task group: @${token}` };
    }
    return { ok: false, code: 'CHAT_MENTION_UNKNOWN', message: `unknown mention target: @${token}` };
  }
  return { ok: true, employeeIds: resolved };
}
