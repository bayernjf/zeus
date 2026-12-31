/**
 * Durable implementation of `ChatStore` (migration 0031: conversations + messages).
 *
 * Mirrors the scheduled-prompt store's shape: prepared statements on the shared
 * zeus DatabaseSync, snake_case columns mapped to the camelCase domain types.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { unknownText } from '../../util/unknown-text.js';
import { withSavepoint } from './sqlite-db.js';
import {
  DEFAULT_CHAT_EVENT_KEEP,
  DEFAULT_CHAT_MESSAGE_KEEP,
  DEFAULT_CONVERSATION_TITLE,
  resolveChatKeep,
  type AppendChatEventInput,
  type AppendMessageInput,
  type ChatEvent,
  type ChatEventKind,
  type ChatEventStatus,
  type ChatMessage,
  type ChatMessagePage,
  type ChatMessageSearchFilters,
  type ChatMessageSearchResult,
  type ChatRetentionOptions,
  type ChatRole,
  type ChatSessionGeneration,
  type ChatStore,
  type ChatTrimEvent,
  type ChatTurn,
  type ChatTurnAttempt,
  type ChatConversationLink,
  type ChatTaskAnchorKind,
  type ChatUpgrade,
  type ChatUpgradeKind,
  type ChatUpgradeDecision,
  type ChatUpgradeExecutionForm,
  type ChatUpgradeSourceSnapshot,
  type ChatUpgradeStatus,
  type CreateChatUpgradeInput,
  type UpdateChatUpgradePatch,
  type Conversation,
  type ConversationSummary,
  type CreateConversationInput,
  type CreateSessionGenerationInput,
  type CreateTurnAttemptInput,
  type CreateTurnInput,
  type MessageStatus,
  type SessionGenerationClosedReason,
  type SessionGenerationKind,
  type TurnCloseReason,
  type TurnStatus,
  type UpdateChatEventPatch,
  type UpdateConversationPatch,
  type UpdateMessagePatch,
  type UpdateSessionGenerationPatch,
  type UpdateTurnAttemptPatch,
  type UpdateTurnPatch,
} from '../org/chat-store.js';
import { conversationMessagePreview } from '../org/chat-store.js';

type Row = Record<string, unknown>;

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function rowToConversation(row: Row): Conversation {
  const workspaceKind = row.workspace_kind === 'repo' ? 'repo' : 'private';
  return {
    id: unknownText(row.id),
    employeeId: unknownText(row.employee_id),
    kind: row.kind === 'human_dm' || row.kind === 'task_group' ? row.kind : 'agent_dm',
    ...(optionalText(row.organization_id) ? { organizationId: unknownText(row.organization_id) } : {}),
    runtimeId: unknownText(row.runtime_id ?? 'doubao'),
    ...(optionalText(row.created_by_principal_id) ? { createdByPrincipalId: unknownText(row.created_by_principal_id) } : {}),
    title: unknownText(row.title ?? DEFAULT_CONVERSATION_TITLE),
    ...(optionalText(row.harness_session_id) ? { harnessSessionId: unknownText(row.harness_session_id) } : {}),
    workspaceKind,
    ...(optionalText(row.workspace_dir) ? { workspaceDir: unknownText(row.workspace_dir) } : {}),
    ...(optionalText(row.workspace_label) ? { workspaceLabel: unknownText(row.workspace_label) } : {}),
    permissionMode: 'ask',
    createdAt: unknownText(row.created_at),
    updatedAt: unknownText(row.updated_at),
  };
}

function rowToTurn(row: Row): ChatTurn {
  return {
    id: unknownText(row.id),
    conversationId: unknownText(row.conversation_id),
    employeeId: unknownText(row.employee_id),
    ...(optionalText(row.requested_runtime) ? { requestedRuntime: unknownText(row.requested_runtime) } : {}),
    ...(optionalText(row.runtime) ? { runtime: unknownText(row.runtime) } : {}),
    status: unknownText(row.status) as TurnStatus,
    attemptCount: Number(row.attempt_count ?? 0),
    ...(optionalText(row.current_attempt_id) ? { currentAttemptId: unknownText(row.current_attempt_id) } : {}),
    ...(optionalText(row.client_request_id) ? { clientRequestId: unknownText(row.client_request_id) } : {}),
    ...(optionalText(row.trigger_message_id) ? { triggerMessageId: unknownText(row.trigger_message_id) } : {}),
    ...(optionalText(row.trigger_policy) ? { triggerPolicy: unknownText(row.trigger_policy) as ChatTurn['triggerPolicy'] } : {}),
    ...(optionalText(row.projection_version) ? { projectionVersion: unknownText(row.projection_version) } : {}),
    ...(optionalText(row.projection_json) ? { projectionJson: unknownText(row.projection_json) } : {}),
    ...(optionalText(row.started_at) ? { startedAt: unknownText(row.started_at) } : {}),
    ...(optionalText(row.ended_at) ? { endedAt: unknownText(row.ended_at) } : {}),
    ...(optionalNumber(row.duration_ms) !== undefined ? { durationMs: Number(row.duration_ms) } : {}),
    ...(optionalText(row.failure_kind) ? { failureKind: unknownText(row.failure_kind) } : {}),
    cancelRequested: Number(row.cancel_requested ?? 0) === 1,
    ...(optionalText(row.skill_ids_json) ? { skillIdsJson: unknownText(row.skill_ids_json) } : {}),
  };
}

function rowToTurnAttempt(row: Row): ChatTurnAttempt {
  return {
    id: unknownText(row.id),
    turnId: unknownText(row.turn_id),
    attempt: Number(row.attempt),
    ...(optionalText(row.agent_message_id) ? { agentMessageId: unknownText(row.agent_message_id) } : {}),
    ...(optionalText(row.runtime) ? { runtime: unknownText(row.runtime) } : {}),
    ...(optionalText(row.requested_runtime) ? { requestedRuntime: unknownText(row.requested_runtime) } : {}),
    ...(optionalText(row.cwd) ? { cwd: unknownText(row.cwd) } : {}),
    ...(optionalText(row.generation_id) ? { generationId: unknownText(row.generation_id) } : {}),
    ...(optionalText(row.acp_session_id) ? { acpSessionId: unknownText(row.acp_session_id) } : {}),
    ...(optionalText(row.close_reason) ? { closeReason: unknownText(row.close_reason) as TurnCloseReason } : {}),
    ...(optionalText(row.started_at) ? { startedAt: unknownText(row.started_at) } : {}),
    ...(optionalText(row.ended_at) ? { endedAt: unknownText(row.ended_at) } : {}),
    ...(optionalNumber(row.duration_ms) !== undefined ? { durationMs: Number(row.duration_ms) } : {}),
    ...(optionalText(row.failure_kind) ? { failureKind: unknownText(row.failure_kind) } : {}),
  };
}

function rowToChatEvent(row: Row): ChatEvent {
  return {
    id: unknownText(row.id),
    ...(optionalText(row.turn_id) ? { turnId: unknownText(row.turn_id) } : {}),
    ...(optionalText(row.attempt_id) ? { attemptId: unknownText(row.attempt_id) } : {}),
    conversationId: unknownText(row.conversation_id),
    kind: unknownText(row.kind) as ChatEventKind,
    ...(optionalText(row.status) ? { status: unknownText(row.status) as ChatEventStatus } : {}),
    payloadJson: unknownText(row.payload_json),
    createdAt: unknownText(row.created_at),
    ...(optionalText(row.answered_at) ? { answeredAt: unknownText(row.answered_at) } : {}),
  };
}

function rowToSessionGeneration(row: Row): ChatSessionGeneration {
  return {
    id: unknownText(row.id),
    conversationId: unknownText(row.conversation_id),
    ...(optionalText(row.runtime) ? { runtime: unknownText(row.runtime) } : {}),
    ...(optionalText(row.cwd) ? { cwd: unknownText(row.cwd) } : {}),
    ...(optionalText(row.acp_session_id) ? { acpSessionId: unknownText(row.acp_session_id) } : {}),
    kind: unknownText(row.kind) as SessionGenerationKind,
    ...(optionalText(row.closed_reason) ? { closedReason: unknownText(row.closed_reason) as SessionGenerationClosedReason } : {}),
    ...(optionalText(row.profile_snapshot_json) ? { profileSnapshotJson: unknownText(row.profile_snapshot_json) } : {}),
    ...(optionalText(row.system_prompt_hash) ? { systemPromptHash: unknownText(row.system_prompt_hash) } : {}),
    createdAt: unknownText(row.created_at),
    ...(optionalText(row.closed_at) ? { closedAt: unknownText(row.closed_at) } : {}),
  };
}

function rowToMessage(row: Row): ChatMessage {
  return {
    id: unknownText(row.id),
    conversationId: unknownText(row.conversation_id),
    role: unknownText(row.role) as ChatRole,
    seq: Number(row.seq ?? 0),
    senderKind: (row.sender_kind ?? (row.role === 'user' ? 'operator' : row.role)) as NonNullable<ChatMessage['senderKind']>,
    ...(optionalText(row.sender_principal_id) ? { senderPrincipalId: unknownText(row.sender_principal_id) } : {}),
    ...(optionalText(row.sender_employee_id) ? { senderEmployeeId: unknownText(row.sender_employee_id) } : {}),
    ...(optionalText(row.client_message_id) ? { clientMessageId: unknownText(row.client_message_id) } : {}),
    ...(optionalText(row.reply_to_message_id) ? { replyToMessageId: unknownText(row.reply_to_message_id) } : {}),
    content: unknownText(row.content),
    ...(optionalText(row.runtime) ? { runtime: unknownText(row.runtime) } : {}),
    ...(optionalText(row.requested_runtime) ? { requestedRuntime: unknownText(row.requested_runtime) } : {}),
    ...(optionalNumber(row.duration_ms) !== undefined ? { durationMs: Number(row.duration_ms) } : {}),
    ...(optionalText(row.failure_kind) ? { failureKind: unknownText(row.failure_kind) } : {}),
    ...(optionalText(row.turn_id) ? { turnId: unknownText(row.turn_id) } : {}),
    ...(optionalNumber(row.attempt) !== undefined ? { attempt: Number(row.attempt) } : {}),
    ...(optionalText(row.status) ? { status: unknownText(row.status) as MessageStatus } : {}),
    createdAt: unknownText(row.created_at),
  };
}

function rowToConversationLink(row: Row): ChatConversationLink {
  return {
    conversationId: unknownText(row.conversation_id),
    kind: unknownText(row.kind) as ChatConversationLink['kind'],
    objectId: unknownText(row.object_id),
    role: row.role === 'context' ? 'context' : 'primary',
    createdAt: unknownText(row.created_at),
  };
}

function rowToChatUpgrade(row: Row): ChatUpgrade {
  const conversationId = unknownText(row.conversation_id);
  const createdAt = unknownText(row.created_at);
  let messageIds: string[] = [];
  try {
    const parsed: unknown = JSON.parse(unknownText(row.message_ids_json));
    if (Array.isArray(parsed)) messageIds = parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    messageIds = [];
  }
  let sourceSnapshot: ChatUpgradeSourceSnapshot = {
    version: 1,
    conversationId,
    capturedAt: createdAt,
    messageIds,
    messages: [],
  };
  try {
    const parsed: unknown = JSON.parse(unknownText(row.source_snapshot_json));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      sourceSnapshot = parsed as ChatUpgradeSourceSnapshot;
    }
  } catch {
    // Keep the fallback snapshot shape for a hand-damaged row.
  }
  let decision: ChatUpgradeDecision | undefined;
  try {
    const raw = optionalText(row.decision_json);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        const chosen = Array.isArray(record.chosen) ? record.chosen.filter((v): v is string => typeof v === 'string') : [];
        const rejected = Array.isArray(record.rejected) ? record.rejected.filter((v): v is string => typeof v === 'string') : [];
        decision = { chosen, rejected };
      }
    }
  } catch {
    decision = undefined;
  }
  let execution: ChatUpgradeExecutionForm | undefined;
  try {
    const raw = optionalText(row.execution_json);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (typeof record.goal === 'string' && typeof record.constraints === 'string'
          && typeof record.acceptance === 'string' && typeof record.assigneeEmployeeId === 'string') {
          execution = {
            ...(typeof record.title === 'string' && record.title ? { title: record.title } : {}),
            goal: record.goal,
            constraints: record.constraints,
            acceptance: record.acceptance,
            assigneeEmployeeId: record.assigneeEmployeeId,
            ...(typeof record.workspaceRepo === 'string' && record.workspaceRepo
              ? { workspaceRepo: record.workspaceRepo }
              : {}),
            ...(typeof record.deadlineMs === 'number' && record.deadlineMs > 0
              ? { deadlineMs: record.deadlineMs }
              : {}),
          };
        }
      }
    }
  } catch {
    execution = undefined;
  }
  return {
    id: unknownText(row.id),
    conversationId,
    kind: unknownText(row.kind) as ChatUpgradeKind,
    actorPrincipalId: unknownText(row.actor_principal_id),
    idempotencyKey: unknownText(row.idempotency_key),
    rationale: unknownText(row.rationale),
    messageIds,
    sourceSnapshot,
    ...(decision ? { decision } : {}),
    ...(execution ? { execution } : {}),
    status: unknownText(row.status) as ChatUpgradeStatus,
    ...(optionalText(row.target_object_id) ? { targetObjectId: unknownText(row.target_object_id) } : {}),
    ...(optionalText(row.error_code) ? { errorCode: unknownText(row.error_code) } : {}),
    createdAt,
    updatedAt: unknownText(row.updated_at),
  };
}

export class SqliteChatStore implements ChatStore {
  private readonly keepEvents: number;
  private readonly keepMessages: number;
  private readonly onTrim: ((trim: ChatTrimEvent) => void) | undefined;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
    options: ChatRetentionOptions = {},
  ) {
    this.keepEvents = resolveChatKeep(options.keepEvents, DEFAULT_CHAT_EVENT_KEEP);
    this.keepMessages = resolveChatKeep(options.keepMessages, DEFAULT_CHAT_MESSAGE_KEEP);
    this.onTrim = options.onTrim;
  }

  listConversations(filter: { employeeId?: string | undefined } = {}): Conversation[] {
    const rows = filter.employeeId
      ? this.db
        .prepare('SELECT * FROM conversations WHERE employee_id = ? ORDER BY updated_at DESC, rowid DESC')
        .all(filter.employeeId)
      : this.db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC, rowid DESC').all();
    return (rows as Row[]).map(rowToConversation);
  }

  listConversationSummaries(filter: { employeeId?: string | undefined } = {}): ConversationSummary[] {
    const where = filter.employeeId ? 'WHERE c.employee_id = ?' : '';
    const params: (string | number)[] = filter.employeeId ? [filter.employeeId] : [];
    const rows = this.db.prepare(`
      WITH ranked_messages AS (
        SELECT m.*, ROW_NUMBER() OVER (
          PARTITION BY m.conversation_id ORDER BY m.created_at DESC, m.rowid DESC
        ) AS rn
        FROM messages m
      )
      SELECT c.*, lm.id AS last_message_id, lm.role AS last_message_role,
             lm.content AS last_message_content, lm.created_at AS last_message_created_at,
             EXISTS(
               SELECT 1 FROM chat_turns t
               WHERE t.conversation_id = c.id AND t.status IN ('queued', 'running')
             ) AS active_turn
      FROM conversations c
      LEFT JOIN ranked_messages lm ON lm.conversation_id = c.id AND lm.rn = 1
      ${where}
      ORDER BY c.updated_at DESC, c.rowid DESC
    `).all(...params) as Row[];
    return rows.map(row => {
      const conversation = rowToConversation(row);
      const lastMessageId = optionalText(row.last_message_id);
      return {
        ...conversation,
        lastMessage: lastMessageId
          ? {
              id: lastMessageId,
              role: unknownText(row.last_message_role) as ChatRole,
              preview: conversationMessagePreview(unknownText(row.last_message_content)),
              createdAt: unknownText(row.last_message_created_at),
            }
          : null,
        activeTurn: Number(row.active_turn ?? 0) === 1,
      };
    });
  }

  getConversation(id: string): Conversation | undefined {
    const row = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToConversation(row) : undefined;
  }

  createConversation(input: CreateConversationInput): Conversation {
    const at = this.now().toISOString();
    const conversation: Conversation = {
      id: `cv_${randomUUID()}`,
      employeeId: input.employeeId,
      kind: input.kind ?? 'agent_dm',
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      runtimeId: input.runtimeId,
      ...(input.createdByPrincipalId ? { createdByPrincipalId: input.createdByPrincipalId } : {}),
      title: input.title?.trim() || DEFAULT_CONVERSATION_TITLE,
      workspaceKind: input.workspaceKind ?? 'private',
      ...(input.workspaceDir !== undefined ? { workspaceDir: input.workspaceDir } : {}),
      ...(input.workspaceLabel !== undefined ? { workspaceLabel: input.workspaceLabel } : {}),
      permissionMode: 'ask',
      createdAt: at,
      updatedAt: at,
    };
    this.db
      .prepare(
        `INSERT INTO conversations (
          id, employee_id, kind, organization_id, runtime_id, created_by_principal_id, title, harness_session_id,
          workspace_kind, workspace_dir, workspace_label, permission_mode, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        conversation.id,
        conversation.employeeId,
        conversation.kind ?? 'agent_dm',
        conversation.organizationId ?? null,
        conversation.runtimeId,
        conversation.createdByPrincipalId ?? null,
        conversation.title,
        null,
        conversation.workspaceKind ?? 'private',
        conversation.workspaceDir ?? null,
        conversation.workspaceLabel ?? null,
        conversation.permissionMode ?? 'ask',
        conversation.createdAt,
        conversation.updatedAt,
      );
    return conversation;
  }

  addConversationLink(input: Omit<ChatConversationLink, 'createdAt'>): ChatConversationLink {
    const link: ChatConversationLink = { ...input, createdAt: this.now().toISOString() };
    this.db.prepare(`INSERT INTO chat_conversation_links
      (conversation_id, kind, object_id, role, created_at) VALUES (?, ?, ?, ?, ?)`).run(
      link.conversationId, link.kind, link.objectId, link.role, link.createdAt,
    );
    return link;
  }

  listConversationLinks(conversationId: string): ChatConversationLink[] {
    return (this.db.prepare('SELECT * FROM chat_conversation_links WHERE conversation_id = ? ORDER BY created_at, rowid')
      .all(conversationId) as Row[]).map(rowToConversationLink);
  }

  getPrimaryConversationLink(kind: ChatTaskAnchorKind, objectId: string): ChatConversationLink | undefined {
    const row = this.db.prepare(`SELECT * FROM chat_conversation_links
      WHERE kind = ? AND object_id = ? AND role = 'primary'`).get(kind, objectId) as Row | undefined;
    return row ? rowToConversationLink(row) : undefined;
  }

  getConversationUpgradeByKey(conversationId: string, idempotencyKey: string): ChatUpgrade | undefined {
    const row = this.db.prepare(`SELECT * FROM chat_upgrade_requests
      WHERE conversation_id = ? AND idempotency_key = ?`).get(conversationId, idempotencyKey) as Row | undefined;
    return row ? rowToChatUpgrade(row) : undefined;
  }

  listConversationUpgrades(conversationId: string): ChatUpgrade[] {
    const rows = this.db.prepare(`SELECT * FROM chat_upgrade_requests
      WHERE conversation_id = ? ORDER BY created_at, rowid`).all(conversationId) as Row[];
    return rows.map(rowToChatUpgrade);
  }

  createConversationUpgrade(input: CreateChatUpgradeInput): ChatUpgrade {
    const at = this.now().toISOString();
    const upgrade: ChatUpgrade = {
      id: `upg_${randomUUID()}`,
      conversationId: input.conversationId,
      kind: input.kind,
      actorPrincipalId: input.actorPrincipalId,
      idempotencyKey: input.idempotencyKey,
      rationale: input.rationale,
      messageIds: [...input.messageIds],
      sourceSnapshot: input.sourceSnapshot,
      ...(input.decision
        ? { decision: { chosen: [...input.decision.chosen], rejected: [...input.decision.rejected] } }
        : {}),
      ...(input.execution
        ? {
            execution: {
              ...(input.execution.title ? { title: input.execution.title } : {}),
              goal: input.execution.goal,
              constraints: input.execution.constraints,
              acceptance: input.execution.acceptance,
              assigneeEmployeeId: input.execution.assigneeEmployeeId,
            ...(input.execution.workspaceRepo ? { workspaceRepo: input.execution.workspaceRepo } : {}),
            ...(input.execution.deadlineMs ? { deadlineMs: input.execution.deadlineMs } : {}),
            },
          }
        : {}),
      status: 'requested',
      createdAt: at,
      updatedAt: at,
    };
    this.db.prepare(`INSERT INTO chat_upgrade_requests (
      id, conversation_id, kind, actor_principal_id, idempotency_key, rationale,
      message_ids_json, source_snapshot_json, decision_json, execution_json, status, target_object_id, error_code, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      upgrade.id,
      upgrade.conversationId,
      upgrade.kind,
      upgrade.actorPrincipalId,
      upgrade.idempotencyKey,
      upgrade.rationale,
      JSON.stringify(upgrade.messageIds),
      JSON.stringify(upgrade.sourceSnapshot),
      upgrade.decision ? JSON.stringify(upgrade.decision) : null,
      upgrade.execution ? JSON.stringify(upgrade.execution) : null,
      upgrade.status,
      null,
      null,
      upgrade.createdAt,
      upgrade.updatedAt,
    );
    return upgrade;
  }

  updateConversationUpgrade(id: string, patch: UpdateChatUpgradePatch): ChatUpgrade | undefined {
    const row = this.db.prepare('SELECT * FROM chat_upgrade_requests WHERE id = ?').get(id) as Row | undefined;
    if (!row) return undefined;
    const existing = rowToChatUpgrade(row);
    const next: ChatUpgrade = {
      ...existing,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.targetObjectId !== undefined ? { targetObjectId: patch.targetObjectId } : {}),
      ...(patch.errorCode !== undefined ? { errorCode: patch.errorCode ?? undefined } : {}),
      ...(patch.execution !== undefined
        ? {
            execution: {
              ...(patch.execution.title ? { title: patch.execution.title } : {}),
              goal: patch.execution.goal,
              constraints: patch.execution.constraints,
              acceptance: patch.execution.acceptance,
              assigneeEmployeeId: patch.execution.assigneeEmployeeId,
            ...(patch.execution.workspaceRepo ? { workspaceRepo: patch.execution.workspaceRepo } : {}),
            ...(patch.execution.deadlineMs ? { deadlineMs: patch.execution.deadlineMs } : {}),
            },
          }
        : {}),
      updatedAt: this.now().toISOString(),
    };
    this.db.prepare(`UPDATE chat_upgrade_requests
      SET status = ?, target_object_id = ?, error_code = ?, execution_json = ?, updated_at = ?
      WHERE id = ?`).run(
      next.status,
      next.targetObjectId ?? null,
      next.errorCode ?? null,
      next.execution ? JSON.stringify(next.execution) : null,
      next.updatedAt,
      id,
    );
    return next;
  }

  updateConversation(id: string, patch: UpdateConversationPatch): Conversation | undefined {
    const existing = this.getConversation(id);
    if (!existing) return undefined;
    const next: Conversation = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim() || DEFAULT_CONVERSATION_TITLE } : {}),
      ...(patch.runtimeId !== undefined ? { runtimeId: patch.runtimeId } : {}),
      ...(patch.harnessSessionId !== undefined
        ? { harnessSessionId: patch.harnessSessionId ?? undefined }
        : {}),
      ...(patch.workspaceKind !== undefined ? { workspaceKind: patch.workspaceKind } : {}),
      ...(patch.workspaceDir !== undefined ? { workspaceDir: patch.workspaceDir } : {}),
      ...(patch.workspaceLabel !== undefined ? { workspaceLabel: patch.workspaceLabel } : {}),
      ...(patch.permissionMode !== undefined ? { permissionMode: patch.permissionMode } : {}),
      updatedAt: this.now().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, runtime_id = ?, harness_session_id = ?, workspace_kind = ?, workspace_dir = ?,
             workspace_label = ?, permission_mode = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.title,
        next.runtimeId,
        next.harnessSessionId ?? null,
        next.workspaceKind ?? 'private',
        next.workspaceDir ?? null,
        next.workspaceLabel ?? null,
        next.permissionMode ?? 'ask',
        next.updatedAt,
        id,
      );
    return next;
  }

  private hydrateMessage(message: ChatMessage): ChatMessage {
    const rows = this.db
      .prepare('SELECT employee_id FROM chat_message_mentions WHERE message_id = ? ORDER BY rowid ASC')
      .all(message.id) as { employee_id: string }[];
    if (rows.length === 0) return message;
    return { ...message, mentionEmployeeIds: rows.map(row => row.employee_id) };
  }

  listMessages(conversationId: string): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId);
    return (rows as Row[]).map(row => this.hydrateMessage(rowToMessage(row)));
  }

  listMessagesPage(conversationId: string, options: { before?: string | undefined; limit: number }): ChatMessagePage | null {
    if (options.before !== undefined) {
      const cursor = this.db.prepare('SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?').get(options.before, conversationId);
      if (!cursor) return null;
    }
    const pageRows = options.before === undefined
      ? (this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
        .all(conversationId, options.limit + 1) as Row[])
      : (this.db.prepare(`
          SELECT * FROM messages
          WHERE conversation_id = ?
            AND (created_at, rowid) < (
              SELECT created_at, rowid FROM messages WHERE id = ? AND conversation_id = ?
            )
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?
        `).all(conversationId, options.before, conversationId, options.limit + 1) as Row[]);
    const hasMore = pageRows.length > options.limit;
    const messages = pageRows.slice(0, options.limit).reverse().map(row => this.hydrateMessage(rowToMessage(row)));
    return { messages, nextBefore: hasMore ? messages[0]?.id ?? null : null, hasMore };
  }

  searchMessages(conversationId: string, options: { query: string; limit: number }): ChatMessageSearchResult {
    if (options.query === '') return { hits: [], hasMore: false };
    // `instr` (not LIKE) keeps `%`/`_` in the query literal; SQLite's built-in
    // `lower()` folds ASCII only, which is exactly what the memory store does.
    const rows = this.db
      .prepare(`
        SELECT * FROM messages
        WHERE conversation_id = ? AND instr(lower(content), lower(?)) > 0
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?
      `)
      .all(conversationId, options.query, options.limit + 1) as Row[];
    return { hits: rows.slice(0, options.limit).map(row => this.hydrateMessage(rowToMessage(row))), hasMore: rows.length > options.limit };
  }

  searchAllMessages(options: ChatMessageSearchFilters): ChatMessageSearchResult {
    if (options.query === '') return { hits: [], hasMore: false };
    const where = ['instr(lower(content), lower(?)) > 0'];
    const params: (string | number)[] = [options.query];
    if (options.conversationId !== undefined) {
      where.push('conversation_id = ?');
      params.push(options.conversationId);
    }
    if (options.conversationIds !== undefined) {
      if (options.conversationIds.length === 0) return { hits: [], hasMore: false };
      where.push(`conversation_id IN (${options.conversationIds.map(() => '?').join(',')})`);
      params.push(...options.conversationIds);
    }
    if (options.role !== undefined) {
      where.push('role = ?');
      params.push(options.role);
    }
    if (options.from !== undefined) {
      where.push('created_at >= ?');
      params.push(options.from);
    }
    if (options.to !== undefined) {
      where.push('created_at <= ?');
      params.push(options.to);
    }
    params.push(options.limit + 1);
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(...params) as Row[];
    return { hits: rows.slice(0, options.limit).map(row => this.hydrateMessage(rowToMessage(row))), hasMore: rows.length > options.limit };
  }

  appendMessage(input: AppendMessageInput): ChatMessage {
    const conversation = this.getConversation(input.conversationId);
    if (!conversation) throw new Error(`conversation not found: ${input.conversationId}`);
    if (input.clientMessageId !== undefined) {
      const existing = this.getMessageByClientMessageId(input.conversationId, input.clientMessageId);
      if (existing) return existing;
    }
    const at = this.now().toISOString();
    const seq = Number((this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?')
      .get(input.conversationId) as { seq: number }).seq);
    const senderKind = input.senderKind ?? (input.role === 'user' ? 'operator' : input.role);
    const message: ChatMessage = {
      id: `msg_${randomUUID()}`,
      conversationId: input.conversationId,
      role: input.role,
      seq,
      senderKind,
      ...(input.senderPrincipalId !== undefined ? { senderPrincipalId: input.senderPrincipalId } : {}),
      ...(input.senderEmployeeId !== undefined
        ? { senderEmployeeId: input.senderEmployeeId }
        : (input.role === 'agent' ? { senderEmployeeId: conversation.employeeId } : {})),
      ...(input.clientMessageId !== undefined ? { clientMessageId: input.clientMessageId } : {}),
      ...(input.replyToMessageId !== undefined ? { replyToMessageId: input.replyToMessageId } : {}),
      ...(input.mentionEmployeeIds && input.mentionEmployeeIds.length > 0
        ? { mentionEmployeeIds: [...new Set(input.mentionEmployeeIds)] }
        : {}),
      content: input.content,
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.requestedRuntime !== undefined ? { requestedRuntime: input.requestedRuntime } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.failureKind !== undefined ? { failureKind: input.failureKind } : {}),
      ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
      ...(input.attempt !== undefined ? { attempt: input.attempt } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      createdAt: at,
    };
    const insertMention = this.db.prepare(
      'INSERT INTO chat_message_mentions (message_id, employee_id) VALUES (?, ?)',
    );
    withSavepoint(this.db, 'chat-message-append', () => {
      this.db
        .prepare(
          `INSERT INTO messages (
            id, conversation_id, role, seq, sender_kind, sender_principal_id, sender_employee_id, client_message_id,
            reply_to_message_id, content, runtime, requested_runtime, duration_ms, failure_kind, turn_id, attempt, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          message.id,
          message.conversationId,
          message.role,
          message.seq ?? 0,
          message.senderKind ?? (message.role === 'user' ? 'operator' : message.role),
          message.senderPrincipalId ?? null,
          message.senderEmployeeId ?? null,
          message.clientMessageId ?? null,
          message.replyToMessageId ?? null,
          message.content,
          message.runtime ?? null,
          message.requestedRuntime ?? null,
          message.durationMs ?? null,
          message.failureKind ?? null,
          message.turnId ?? null,
          message.attempt ?? null,
          message.status ?? null,
          message.createdAt,
        );
      for (const employeeId of message.mentionEmployeeIds ?? []) insertMention.run(message.id, employeeId);
    });
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(at, input.conversationId);
    this.trimMessages(input.conversationId);
    return message;
  }

  getMessage(id: string): ChatMessage | undefined {
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    return row ? this.hydrateMessage(rowToMessage(row)) : undefined;
  }

  getMessageByClientMessageId(conversationId: string, clientMessageId: string): ChatMessage | undefined {
    const row = this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND client_message_id = ?')
      .get(conversationId, clientMessageId) as Row | undefined;
    return row ? this.hydrateMessage(rowToMessage(row)) : undefined;
  }

  updateMessage(id: string, patch: UpdateMessagePatch): ChatMessage | undefined {
    const existing = this.getMessage(id);
    if (!existing) return undefined;
    const next: ChatMessage = {
      ...existing,
      ...(patch.content !== undefined ? { content: patch.content } : {}),
      ...(patch.runtime !== undefined ? { runtime: patch.runtime } : {}),
      ...(patch.requestedRuntime !== undefined ? { requestedRuntime: patch.requestedRuntime } : {}),
      ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs } : {}),
      ...(patch.failureKind !== undefined ? { failureKind: patch.failureKind } : {}),
      ...(patch.turnId !== undefined ? { turnId: patch.turnId } : {}),
      ...(patch.attempt !== undefined ? { attempt: patch.attempt } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    };
    this.db
      .prepare(
        `UPDATE messages
         SET content = ?, runtime = ?, requested_runtime = ?, duration_ms = ?, failure_kind = ?, turn_id = ?, attempt = ?, status = ?
         WHERE id = ?`,
      )
      .run(
        next.content,
        next.runtime ?? null,
        next.requestedRuntime ?? null,
        next.durationMs ?? null,
        next.failureKind ?? null,
        next.turnId ?? null,
        next.attempt ?? null,
        next.status ?? null,
        id,
      );
    return next;
  }

  createTurn(input: CreateTurnInput): ChatTurn {
    const at = this.now().toISOString();
    const turn: ChatTurn = {
      id: `turn_${randomUUID()}`,
      conversationId: input.conversationId,
      employeeId: input.employeeId,
      status: input.status ?? 'running',
      attemptCount: 0,
      cancelRequested: false,
      startedAt: at,
      ...(input.requestedRuntime !== undefined ? { requestedRuntime: input.requestedRuntime } : {}),
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
      ...(input.triggerMessageId !== undefined ? { triggerMessageId: input.triggerMessageId } : {}),
      ...(input.triggerPolicy !== undefined ? { triggerPolicy: input.triggerPolicy } : {}),
      ...(input.projectionVersion !== undefined ? { projectionVersion: input.projectionVersion } : {}),
      ...(input.projectionJson !== undefined ? { projectionJson: input.projectionJson } : {}),
      ...(input.skillIdsJson !== undefined ? { skillIdsJson: input.skillIdsJson } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO chat_turns (
          id, conversation_id, employee_id, requested_runtime, runtime, status, attempt_count,
          current_attempt_id, client_request_id, trigger_message_id, trigger_policy, projection_version,
          projection_json, started_at, ended_at, duration_ms, failure_kind, cancel_requested, skill_ids_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        turn.id,
        turn.conversationId,
        turn.employeeId,
        turn.requestedRuntime ?? null,
        turn.runtime ?? null,
        turn.status,
        turn.attemptCount,
        turn.currentAttemptId ?? null,
        turn.clientRequestId ?? null,
        turn.triggerMessageId ?? null,
        turn.triggerPolicy ?? null,
        turn.projectionVersion ?? null,
        turn.projectionJson ?? null,
        turn.startedAt ?? null,
        turn.endedAt ?? null,
        turn.durationMs ?? null,
        turn.failureKind ?? null,
        turn.cancelRequested ? 1 : 0,
        turn.skillIdsJson ?? null,
      );
    return turn;
  }

  getTurn(id: string): ChatTurn | undefined {
    const row = this.db.prepare('SELECT * FROM chat_turns WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToTurn(row) : undefined;
  }

  getTurnByClientRequestId(conversationId: string, clientRequestId: string): ChatTurn | undefined {
    const row = this.db
      .prepare('SELECT * FROM chat_turns WHERE conversation_id = ? AND client_request_id = ?')
      .get(conversationId, clientRequestId) as Row | undefined;
    return row ? rowToTurn(row) : undefined;
  }

  listTurns(conversationId: string): ChatTurn[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_turns WHERE conversation_id = ? ORDER BY started_at ASC, rowid ASC')
      .all(conversationId);
    return (rows as Row[]).map(rowToTurn);
  }

  updateTurn(id: string, patch: UpdateTurnPatch): ChatTurn | undefined {
    const existing = this.getTurn(id);
    if (!existing) return undefined;
    const next: ChatTurn = {
      ...existing,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.runtime !== undefined ? { runtime: patch.runtime } : {}),
      ...(patch.attemptCount !== undefined ? { attemptCount: patch.attemptCount } : {}),
      ...(patch.currentAttemptId !== undefined ? { currentAttemptId: patch.currentAttemptId } : {}),
      ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
      ...(patch.endedAt !== undefined ? { endedAt: patch.endedAt ?? undefined } : {}),
      ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs ?? undefined } : {}),
      ...(patch.failureKind !== undefined ? { failureKind: patch.failureKind ?? undefined } : {}),
      ...(patch.projectionVersion !== undefined ? { projectionVersion: patch.projectionVersion } : {}),
      ...(patch.projectionJson !== undefined ? { projectionJson: patch.projectionJson } : {}),
      ...(patch.cancelRequested !== undefined ? { cancelRequested: patch.cancelRequested } : {}),
    };
    this.db
      .prepare(
        `UPDATE chat_turns
         SET status = ?, runtime = ?, attempt_count = ?, current_attempt_id = ?, started_at = ?,
             ended_at = ?, duration_ms = ?, failure_kind = ?, projection_version = ?, projection_json = ?,
             cancel_requested = ?
         WHERE id = ?`,
      )
      .run(
        next.status,
        next.runtime ?? null,
        next.attemptCount,
        next.currentAttemptId ?? null,
        next.startedAt ?? null,
        next.endedAt ?? null,
        next.durationMs ?? null,
        next.failureKind ?? null,
        next.projectionVersion ?? null,
        next.projectionJson ?? null,
        next.cancelRequested ? 1 : 0,
        id,
      );
    return next;
  }

  createTurnAttempt(input: CreateTurnAttemptInput): ChatTurnAttempt {
    const at = this.now().toISOString();
    const attempt: ChatTurnAttempt = {
      id: `att_${randomUUID()}`,
      turnId: input.turnId,
      attempt: input.attempt,
      startedAt: at,
      ...(input.agentMessageId !== undefined ? { agentMessageId: input.agentMessageId } : {}),
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.requestedRuntime !== undefined ? { requestedRuntime: input.requestedRuntime } : {}),
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
      ...(input.generationId !== undefined ? { generationId: input.generationId } : {}),
      ...(input.acpSessionId !== undefined ? { acpSessionId: input.acpSessionId } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO chat_turn_attempts (
          id, turn_id, attempt, agent_message_id, runtime, requested_runtime, cwd, generation_id,
          acp_session_id, close_reason, started_at, ended_at, duration_ms, failure_kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attempt.id,
        attempt.turnId,
        attempt.attempt,
        attempt.agentMessageId ?? null,
        attempt.runtime ?? null,
        attempt.requestedRuntime ?? null,
        attempt.cwd ?? null,
        attempt.generationId ?? null,
        attempt.acpSessionId ?? null,
        attempt.closeReason ?? null,
        attempt.startedAt ?? null,
        attempt.endedAt ?? null,
        attempt.durationMs ?? null,
        attempt.failureKind ?? null,
      );
    return attempt;
  }

  getTurnAttempt(id: string): ChatTurnAttempt | undefined {
    const row = this.db.prepare('SELECT * FROM chat_turn_attempts WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToTurnAttempt(row) : undefined;
  }

  listTurnAttempts(turnId: string): ChatTurnAttempt[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_turn_attempts WHERE turn_id = ? ORDER BY attempt ASC, rowid ASC')
      .all(turnId);
    return (rows as Row[]).map(rowToTurnAttempt);
  }

  updateTurnAttempt(id: string, patch: UpdateTurnAttemptPatch): ChatTurnAttempt | undefined {
    const existing = this.getTurnAttempt(id);
    if (!existing) return undefined;
    const next: ChatTurnAttempt = {
      ...existing,
      ...(patch.runtime !== undefined ? { runtime: patch.runtime } : {}),
      ...(patch.requestedRuntime !== undefined ? { requestedRuntime: patch.requestedRuntime } : {}),
      ...(patch.cwd !== undefined ? { cwd: patch.cwd } : {}),
      ...(patch.generationId !== undefined ? { generationId: patch.generationId } : {}),
      ...(patch.acpSessionId !== undefined ? { acpSessionId: patch.acpSessionId } : {}),
      ...(patch.closeReason !== undefined ? { closeReason: patch.closeReason } : {}),
      ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
      ...(patch.endedAt !== undefined ? { endedAt: patch.endedAt } : {}),
      ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs } : {}),
      ...(patch.failureKind !== undefined ? { failureKind: patch.failureKind } : {}),
    };
    this.db
      .prepare(
        `UPDATE chat_turn_attempts
         SET runtime = ?, requested_runtime = ?, cwd = ?, generation_id = ?, acp_session_id = ?,
             close_reason = ?, started_at = ?, ended_at = ?, duration_ms = ?, failure_kind = ?
         WHERE id = ?`,
      )
      .run(
        next.runtime ?? null,
        next.requestedRuntime ?? null,
        next.cwd ?? null,
        next.generationId ?? null,
        next.acpSessionId ?? null,
        next.closeReason ?? null,
        next.startedAt ?? null,
        next.endedAt ?? null,
        next.durationMs ?? null,
        next.failureKind ?? null,
        id,
      );
    return next;
  }

  listRunningTurns(): ChatTurn[] {
    const rows = this.db.prepare("SELECT * FROM chat_turns WHERE status = 'running' ORDER BY started_at ASC").all();
    return (rows as Row[]).map(rowToTurn);
  }

  listQueuedTurns(conversationId: string, employeeId: string): ChatTurn[] {
    const rows = this.db
      .prepare("SELECT * FROM chat_turns WHERE conversation_id = ? AND employee_id = ? AND status = 'queued' ORDER BY rowid ASC")
      .all(conversationId, employeeId);
    return (rows as Row[]).map(rowToTurn);
  }

  listAllQueuedTurns(): ChatTurn[] {
    const rows = this.db.prepare("SELECT * FROM chat_turns WHERE status = 'queued' ORDER BY rowid ASC").all();
    return (rows as Row[]).map(rowToTurn);
  }

  appendEvent(input: AppendChatEventInput): ChatEvent {
    const at = this.now().toISOString();
    const event: ChatEvent = {
      id: `evt_${randomUUID()}`,
      conversationId: input.conversationId,
      kind: input.kind,
      payloadJson: input.payloadJson,
      createdAt: at,
      ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
      ...(input.attemptId !== undefined ? { attemptId: input.attemptId } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO chat_events (
          id, turn_id, attempt_id, conversation_id, kind, status, payload_json, created_at, answered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.id,
        event.turnId ?? null,
        event.attemptId ?? null,
        event.conversationId,
        event.kind,
        event.status ?? null,
        event.payloadJson,
        event.createdAt,
        null,
      );
    this.trimEvents(input.conversationId);
    return event;
  }

  listEvents(turnId: string): ChatEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_events WHERE turn_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(turnId);
    return (rows as Row[]).map(rowToChatEvent);
  }

  getEvent(id: string): ChatEvent | undefined {
    const row = this.db.prepare('SELECT * FROM chat_events WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToChatEvent(row) : undefined;
  }

  updateEventStatus(id: string, patch: UpdateChatEventPatch): ChatEvent | undefined {
    const existing = this.db.prepare('SELECT * FROM chat_events WHERE id = ?').get(id) as Row | undefined;
    if (!existing) return undefined;
    const next = rowToChatEvent(existing);
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.answeredAt !== undefined) next.answeredAt = patch.answeredAt;
    this.db
      .prepare('UPDATE chat_events SET status = ?, answered_at = ? WHERE id = ?')
      .run(next.status ?? null, next.answeredAt ?? null, id);
    return next;
  }

  resolvePendingEvent(id: string, patch: UpdateChatEventPatch): boolean {
    // First-answer-wins: the conditional WHERE is the concurrency guard across
    // tabs and routes, not an application-level read-then-write.
    const result = this.db
      .prepare("UPDATE chat_events SET status = ?, answered_at = ? WHERE id = ? AND status = 'pending'")
      .run(patch.status ?? 'cancelled', patch.answeredAt ?? null, id);
    return Number(result.changes) === 1;
  }

  createSessionGeneration(input: CreateSessionGenerationInput): ChatSessionGeneration {
    const at = this.now().toISOString();
    const generation: ChatSessionGeneration = {
      id: `gen_${randomUUID()}`,
      conversationId: input.conversationId,
      kind: input.kind,
      createdAt: at,
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
      ...(input.acpSessionId !== undefined ? { acpSessionId: input.acpSessionId } : {}),
      ...(input.profileSnapshotJson !== undefined ? { profileSnapshotJson: input.profileSnapshotJson } : {}),
      ...(input.systemPromptHash !== undefined ? { systemPromptHash: input.systemPromptHash } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO chat_session_generations (
          id, conversation_id, runtime, cwd, acp_session_id, kind, closed_reason,
          profile_snapshot_json, system_prompt_hash, created_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        generation.id,
        generation.conversationId,
        generation.runtime ?? null,
        generation.cwd ?? null,
        generation.acpSessionId ?? null,
        generation.kind,
        null,
        generation.profileSnapshotJson ?? null,
        generation.systemPromptHash ?? null,
        generation.createdAt,
        null,
      );
    return generation;
  }

  getSessionGeneration(id: string): ChatSessionGeneration | undefined {
    const row = this.db.prepare('SELECT * FROM chat_session_generations WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToSessionGeneration(row) : undefined;
  }

  listSessionGenerations(conversationId: string): ChatSessionGeneration[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_session_generations WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId);
    return (rows as Row[]).map(rowToSessionGeneration);
  }

  updateSessionGeneration(id: string, patch: UpdateSessionGenerationPatch): ChatSessionGeneration | undefined {
    const existing = this.getSessionGeneration(id);
    if (!existing) return undefined;
    const next: ChatSessionGeneration = {
      ...existing,
      ...(patch.runtime !== undefined ? { runtime: patch.runtime } : {}),
      ...(patch.cwd !== undefined ? { cwd: patch.cwd } : {}),
      ...(patch.acpSessionId !== undefined ? { acpSessionId: patch.acpSessionId } : {}),
      ...(patch.profileSnapshotJson !== undefined ? { profileSnapshotJson: patch.profileSnapshotJson } : {}),
      ...(patch.systemPromptHash !== undefined ? { systemPromptHash: patch.systemPromptHash } : {}),
    };
    this.db
      .prepare(
        `UPDATE chat_session_generations
         SET runtime = ?, cwd = ?, acp_session_id = ?, profile_snapshot_json = ?, system_prompt_hash = ?
         WHERE id = ?`,
      )
      .run(
        next.runtime ?? null,
        next.cwd ?? null,
        next.acpSessionId ?? null,
        next.profileSnapshotJson ?? null,
        next.systemPromptHash ?? null,
        id,
      );
    return next;
  }

  closeSessionGeneration(
    id: string,
    reason: SessionGenerationClosedReason,
    closedAt?: string,
  ): ChatSessionGeneration | undefined {
    const existing = this.getSessionGeneration(id);
    if (!existing) return undefined;
    const at = closedAt ?? this.now().toISOString();
    this.db
      .prepare('UPDATE chat_session_generations SET closed_reason = ?, closed_at = ? WHERE id = ?')
      .run(reason, at, id);
    return { ...existing, closedReason: reason, closedAt: at };
  }

  /**
   * Keep the newest `keepEvents` rows of one conversation. Pending permission
   * events and a running turn's events are never dropped; the surplus is taken
   * from the oldest eligible rows instead.
   */
  private trimEvents(conversationId: string): void {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM chat_events WHERE conversation_id = ?')
      .get(conversationId) as { n: number };
    const excess = Number(row.n) - this.keepEvents;
    if (excess <= 0) return;
    const result = this.db
      .prepare(
        `DELETE FROM chat_events
         WHERE id IN (
           SELECT id FROM chat_events
           WHERE conversation_id = ?
             AND NOT (kind = 'permission' AND COALESCE(status, 'pending') = 'pending')
             AND (turn_id IS NULL OR turn_id NOT IN (
               SELECT id FROM chat_turns WHERE conversation_id = ? AND status = 'running'
             ))
           ORDER BY created_at ASC, rowid ASC
           LIMIT ?
         )`,
      )
      .run(conversationId, conversationId, excess);
    if (result.changes > 0) {
      this.onTrim?.({ conversationId, kind: 'events', dropped: Number(result.changes), keep: this.keepEvents });
    }
  }

  /** Keep the newest `keepMessages` rows of one conversation; oldest are dropped. */
  private trimMessages(conversationId: string): void {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?')
      .get(conversationId) as { n: number };
    const excess = Number(row.n) - this.keepMessages;
    if (excess <= 0) return;
    withSavepoint(this.db, 'chat-message-trim', () => {
      this.db
        .prepare(
          `DELETE FROM chat_message_mentions WHERE message_id IN (
             SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?
           )`,
        )
        .run(conversationId, excess);
      const result = this.db
        .prepare(
          `DELETE FROM messages
           WHERE id IN (
             SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?
           )`,
        )
        .run(conversationId, excess);
      if (result.changes > 0) {
        this.onTrim?.({ conversationId, kind: 'messages', dropped: Number(result.changes), keep: this.keepMessages });
      }
    });
  }

  deleteConversation(id: string): boolean {
    if (!this.getConversation(id)) return false;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Application-level cascade, child-first so the new-table FKs stay happy:
      // events → attempts → messages → turns → generations → the conversation.
      this.db.prepare('DELETE FROM chat_events WHERE conversation_id = ?').run(id);
      this.db
        .prepare(
          'DELETE FROM chat_turn_attempts WHERE turn_id IN (SELECT id FROM chat_turns WHERE conversation_id = ?)',
        )
        .run(id);
      this.db
        .prepare(
          'DELETE FROM chat_message_mentions WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)',
        )
        .run(id);
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM chat_turns WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM chat_session_generations WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM chat_conversation_links WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM chat_upgrade_requests WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return true;
  }
}