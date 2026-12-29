import type { AuditDecision, AuditSink } from '../dispatch/dispatcher.js';

export type ChatAuditAction = Extract<AuditDecision,
  | 'chat-principal-bootstrapped'
  | 'chat-principal-created'
  | 'chat-session-created'
  | 'chat-employee-bound'
  | 'chat-employee-unbound'
  | 'chat-human-message-sent'
  | 'chat-human-message-read'>;

export function auditChat(
  sink: AuditSink | undefined,
  action: ChatAuditAction,
  ids: { actorPrincipalId?: string; principalId?: string; employeeId?: string; conversationId?: string; messageId?: string },
): void {
  if (!sink) return;
  sink({
    ts: new Date().toISOString(),
    executor: 'chat',
    decision: action,
    detail: JSON.stringify(ids),
  });
}
