import type { ChatConversationMember } from './chat-identity-store.js';
import type { ChatMessage } from './chat-store.js';

export interface ChatAgentTrigger {
  employeeId: string;
  policy: 'mention' | 'reply';
}

/**
 * CHAT-TG-03: decide which active agent members a human message should trigger.
 * Agent-authored messages never trigger another agent, and `manual` members are
 * only started through the explicit agent-turns API.
 */
export function evaluateAgentTriggers(
  message: Pick<ChatMessage, 'senderKind' | 'role' | 'mentionEmployeeIds'>,
  members: readonly ChatConversationMember[],
  replyAgentEmployeeId?: string | undefined,
): ChatAgentTrigger[] {
  if (message.senderKind === 'agent' || message.role === 'agent') return [];
  const mentioned = new Set(message.mentionEmployeeIds ?? []);
  const triggers: ChatAgentTrigger[] = [];
  for (const member of members) {
    if (member.state !== 'active' || member.role !== 'agent') continue;
    const policy = member.policy ?? 'mention';
    if (policy === 'mention' && mentioned.has(member.employeeId)) {
      triggers.push({ employeeId: member.employeeId, policy });
    } else if (policy === 'reply' && replyAgentEmployeeId === member.employeeId) {
      triggers.push({ employeeId: member.employeeId, policy });
    }
  }
  return triggers;
}

/**
 * Walk a human message's reply chain and return the nearest agent author.
 * Bounded and cycle-safe; cross-conversation ids are ignored.
 */
export function findReplyAgentEmployeeId(
  message: Pick<ChatMessage, 'conversationId' | 'replyToMessageId'>,
  getMessage: (id: string) => ChatMessage | undefined,
  maxDepth = 20,
): string | undefined {
  let current = message.replyToMessageId;
  const seen = new Set<string>();
  for (let depth = 0; current && depth < maxDepth && !seen.has(current); depth += 1) {
    seen.add(current);
    const target = getMessage(current);
    if (!target || target.conversationId !== message.conversationId) return undefined;
    if ((target.senderKind === 'agent' || target.role === 'agent') && target.senderEmployeeId) {
      return target.senderEmployeeId;
    }
    current = target.replyToMessageId;
  }
  return undefined;
}