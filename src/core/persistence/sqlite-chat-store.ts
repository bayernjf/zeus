/**
 * Durable implementation of `ChatStore` (migration 0031: conversations + messages).
 *
 * Mirrors the scheduled-prompt store's shape: prepared statements on the shared
 * zeus DatabaseSync, snake_case columns mapped to the camelCase domain types.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_CONVERSATION_TITLE,
  type AppendMessageInput,
  type ChatMessage,
  type ChatRole,
  type ChatStore,
  type Conversation,
  type CreateConversationInput,
  type MessageStatus,
  type UpdateConversationPatch,
} from '../org/chat-store.js';

type Row = Record<string, unknown>;

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function rowToConversation(row: Row): Conversation {
  return {
    id: String(row.id),
    employeeId: String(row.employee_id),
    ...(optionalText(row.organization_id) ? { organizationId: String(row.organization_id) } : {}),
    runtimeId: String(row.runtime_id ?? 'doubao'),
    title: String(row.title ?? DEFAULT_CONVERSATION_TITLE),
    ...(optionalText(row.harness_session_id) ? { harnessSessionId: String(row.harness_session_id) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToMessage(row: Row): ChatMessage {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    role: String(row.role) as ChatRole,
    content: String(row.content),
    ...(optionalText(row.runtime) ? { runtime: String(row.runtime) } : {}),
    ...(optionalText(row.requested_runtime) ? { requestedRuntime: String(row.requested_runtime) } : {}),
    ...(optionalNumber(row.duration_ms) !== undefined ? { durationMs: Number(row.duration_ms) } : {}),
    ...(optionalText(row.failure_kind) ? { failureKind: String(row.failure_kind) } : {}),
    ...(optionalText(row.turn_id) ? { turnId: String(row.turn_id) } : {}),
    ...(optionalNumber(row.attempt) !== undefined ? { attempt: Number(row.attempt) } : {}),
    ...(optionalText(row.status) ? { status: String(row.status) as MessageStatus } : {}),
    createdAt: String(row.created_at),
  };
}

export class SqliteChatStore implements ChatStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  listConversations(filter: { employeeId?: string | undefined } = {}): Conversation[] {
    const rows = filter.employeeId
      ? this.db
        .prepare('SELECT * FROM conversations WHERE employee_id = ? ORDER BY updated_at DESC, rowid DESC')
        .all(filter.employeeId)
      : this.db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC, rowid DESC').all();
    return (rows as Row[]).map(rowToConversation);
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
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
      runtimeId: input.runtimeId,
      title: input.title?.trim() || DEFAULT_CONVERSATION_TITLE,
      createdAt: at,
      updatedAt: at,
    };
    this.db
      .prepare(
        `INSERT INTO conversations (
          id, employee_id, organization_id, runtime_id, title, harness_session_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        conversation.id,
        conversation.employeeId,
        conversation.organizationId ?? null,
        conversation.runtimeId,
        conversation.title,
        null,
        conversation.createdAt,
        conversation.updatedAt,
      );
    return conversation;
  }

  updateConversation(id: string, patch: UpdateConversationPatch): Conversation | undefined {
    const existing = this.getConversation(id);
    if (!existing) return undefined;
    const next: Conversation = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim() || DEFAULT_CONVERSATION_TITLE } : {}),
      ...(patch.runtimeId !== undefined ? { runtimeId: patch.runtimeId } : {}),
      ...(patch.harnessSessionId !== undefined ? { harnessSessionId: patch.harnessSessionId } : {}),
      updatedAt: this.now().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, runtime_id = ?, harness_session_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.title,
        next.runtimeId,
        next.harnessSessionId ?? null,
        next.updatedAt,
        id,
      );
    return next;
  }

  listMessages(conversationId: string): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId);
    return (rows as Row[]).map(rowToMessage);
  }

  appendMessage(input: AppendMessageInput): ChatMessage {
    const conversation = this.getConversation(input.conversationId);
    if (!conversation) throw new Error(`conversation not found: ${input.conversationId}`);
    const at = this.now().toISOString();
    const message: ChatMessage = {
      id: `msg_${randomUUID()}`,
      conversationId: input.conversationId,
      role: input.role,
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
    this.db
      .prepare(
        `INSERT INTO messages (
          id, conversation_id, role, content, runtime, requested_runtime, duration_ms, failure_kind, turn_id, attempt, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        message.id,
        message.conversationId,
        message.role,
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
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(at, input.conversationId);
    return message;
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
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM chat_turns WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM chat_session_generations WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return true;
  }
}