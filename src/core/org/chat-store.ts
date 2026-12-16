/**
 * T0-M9a: the office's direct-message storage.
 *
 * A conversation is one window between one human and one agent employee
 * (employee + runtime). A message is one turn: the human's line, the agent's
 * answer, or a system note explaining that the harness did not answer.
 *
 * The tables live in `0031_chat`; this module owns the types and the in-memory
 * implementation the HTTP tests use, while `SqliteChatStore` is the durable one.
 */
import { randomUUID } from 'node:crypto';

export type ChatRole = 'user' | 'agent' | 'system';

export interface Conversation {
  id: string;
  employeeId: string;
  organizationId?: string | undefined;
  runtimeId: string;
  title: string;
  /** Reserved: written when a harness that supports resuming sessions answers. */
  harnessSessionId?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  /** Which runtime actually answered this turn (after a fallback, the backup). */
  runtime?: string | undefined;
  /** Primary runtime selected for the turn before rate-limit fallback. */
  requestedRuntime?: string | undefined;
  durationMs?: number | undefined;
  /** Failure class for a `system` message; absent on a normal answer. */
  failureKind?: string | undefined;
  createdAt: string;
}

export interface CreateConversationInput {
  employeeId: string;
  organizationId?: string | undefined;
  runtimeId: string;
  title?: string | undefined;
}

export interface UpdateConversationPatch {
  title?: string | undefined;
  runtimeId?: string | undefined;
  harnessSessionId?: string | undefined;
}

export interface AppendMessageInput {
  conversationId: string;
  role: ChatRole;
  content: string;
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: string | undefined;
}

export interface ChatStore {
  listConversations(filter?: { employeeId?: string | undefined }): Conversation[];
  getConversation(id: string): Conversation | undefined;
  createConversation(input: CreateConversationInput): Conversation;
  updateConversation(id: string, patch: UpdateConversationPatch): Conversation | undefined;
  listMessages(conversationId: string): ChatMessage[];
  appendMessage(input: AppendMessageInput): ChatMessage;
}

export const DEFAULT_CONVERSATION_TITLE = '新对话';

/** Memory-backed store: used by tests and by pure in-memory serve mode. */
export class MemoryChatStore implements ChatStore {
  private readonly conversations = new Map<string, Conversation>();
  private readonly messages = new Map<string, ChatMessage[]>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  listConversations(filter: { employeeId?: string | undefined } = {}): Conversation[] {
    return [...this.conversations.values()]
      .filter(c => filter.employeeId === undefined || c.employeeId === filter.employeeId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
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
    this.conversations.set(conversation.id, conversation);
    this.messages.set(conversation.id, []);
    return conversation;
  }

  updateConversation(id: string, patch: UpdateConversationPatch): Conversation | undefined {
    const existing = this.conversations.get(id);
    if (!existing) return undefined;
    const next: Conversation = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim() || DEFAULT_CONVERSATION_TITLE } : {}),
      ...(patch.runtimeId !== undefined ? { runtimeId: patch.runtimeId } : {}),
      ...(patch.harnessSessionId !== undefined ? { harnessSessionId: patch.harnessSessionId } : {}),
      updatedAt: this.now().toISOString(),
    };
    this.conversations.set(id, next);
    return next;
  }

  listMessages(conversationId: string): ChatMessage[] {
    return [...(this.messages.get(conversationId) ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  appendMessage(input: AppendMessageInput): ChatMessage {
    const conversation = this.conversations.get(input.conversationId);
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
      createdAt: at,
    };
    const list = this.messages.get(input.conversationId) ?? [];
    list.push(message);
    this.messages.set(input.conversationId, list);
    const next = { ...conversation, updatedAt: at };
    this.conversations.set(input.conversationId, next);
    return message;
  }
}