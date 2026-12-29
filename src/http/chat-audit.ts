import type { AuditDecision, AuditSink } from '../dispatch/dispatcher.js';

export type ChatAuditAction = Extract<AuditDecision,
  | 'chat-principal-bootstrapped'
  | 'chat-principal-created'
  | 'chat-session-created'
  | 'chat-employee-bound'
  | 'chat-employee-unbound'
  | 'chat-human-message-sent'
  | 'chat-human-message-read'
  | 'chat-task-group-created'
  | 'chat-task-group-member-added'
  | 'chat-task-group-member-updated'
  | 'chat-task-group-policy-updated'
  | 'chat-agent-turn-requested'
  | 'chat-upgrade-created'
  | 'chat-upgrade-execution-confirmed'
  | 'chat-upgrade-cancelled'>;

export function auditChat(
  sink: AuditSink | undefined,
  action: ChatAuditAction,
  ids: {
    actorPrincipalId?: string;
    principalId?: string;
    employeeId?: string;
    conversationId?: string;
    messageId?: string;
    anchorKind?: string;
    objectId?: string;
    role?: string;
    state?: string;
    policy?: string;
    upgradeId?: string;
    taskId?: string;
    upgradeKind?: string;
    sourceMessageIds?: string[];
  },
): void {
  if (!sink) return;
  sink({
    ts: new Date().toISOString(),
    executor: 'chat',
    decision: action,
    detail: JSON.stringify(ids),
  });
}
