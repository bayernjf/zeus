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
import type { ChatAgentPolicy } from './chat-identity-store.js';

export type ChatRole = 'user' | 'agent' | 'system';
export type ChatConversationKind = 'agent_dm' | 'human_dm' | 'task_group';
export type ChatSenderKind = 'human' | 'agent' | 'system' | 'operator';

/** Turn lifecycle (the state machine lives on `chat_turns`). */
export const TURN_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type TurnStatus = (typeof TURN_STATUSES)[number];

/** Why an attempt ended (the execution record in `chat_turn_attempts`). */
export const TURN_CLOSE_REASONS = [
  'completed',
  'cancelled',
  'crashed',
  'timeout',
  'killed',
] as const;
export type TurnCloseReason = (typeof TURN_CLOSE_REASONS)[number];

/** How a session generation was opened (`chat_session_generations.kind`). */
export const SESSION_GENERATION_KINDS = ['new', 'load', 'reopen'] as const;
export type SessionGenerationKind = (typeof SESSION_GENERATION_KINDS)[number];

/** Known reasons a session generation was closed (may grow). */
export const SESSION_GENERATION_CLOSED_REASONS = [
  'cwd_switch',
  'fallback',
  'idle_reclaim',
  'session_lost',
  'runtime_switch',
  'projection_boundary',
] as const;
export type SessionGenerationClosedReason = (typeof SESSION_GENERATION_CLOSED_REASONS)[number];

/** ACP-facing event kind stored in `chat_events` (body deltas never land here). */
export const CHAT_EVENT_KINDS = ['thought', 'tool_call', 'tool_update', 'permission'] as const;
export type ChatEventKind = (typeof CHAT_EVENT_KINDS)[number];

/** `chat_events.status` — only meaningful for permission events. */
export const CHAT_EVENT_STATUSES = ['pending', 'answered', 'expired', 'cancelled'] as const;
export type ChatEventStatus = (typeof CHAT_EVENT_STATUSES)[number];

/** Agent message-row lifecycle in `messages.status`. */
export const MESSAGE_STATUSES = ['streaming', 'complete', 'failed', 'cancelled'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** T0-M10c: where a conversation executes (`private` = temp dir, `repo` = allowed repo). */
export const CHAT_WORKSPACE_KINDS = ['private', 'repo'] as const;
export type ChatWorkspaceKindName = (typeof CHAT_WORKSPACE_KINDS)[number];

/** T0-M10c: permission mode; P1 ships only the default ask mode. */
export const CHAT_PERMISSION_MODES = ['ask'] as const;
export type ChatPermissionMode = (typeof CHAT_PERMISSION_MODES)[number];

export interface Conversation {
  id: string;
  employeeId: string;
  kind?: ChatConversationKind;
  organizationId?: string | undefined;
  runtimeId: string;
  createdByPrincipalId?: string | undefined;
  title: string;
  /** Reserved: written when a harness that supports resuming sessions answers. */
  harnessSessionId?: string | undefined;
  /** T0-M10c: workspace binding (private temp dir by default, or an allowed repo). */
  workspaceKind?: ChatWorkspaceKindName | undefined;
  workspaceDir?: string | undefined;
  workspaceLabel?: string | undefined;
  /** T0-M10c: default `ask` — commands and out-of-workspace paths need confirmation. */
  permissionMode?: ChatPermissionMode | undefined;
  createdAt: string;
  updatedAt: string;
}

/** Compact last-message projection used by the conversation-first sidebar. */
export interface ConversationMessagePreview {
  id: string;
  role: ChatRole;
  preview: string;
  createdAt: string;
}

/** Conversation list row with enough context to identify and resume it. */
export interface ConversationSummary extends Conversation {
  lastMessage: ConversationMessagePreview | null;
  activeTurn: boolean;
}

export type ChatTaskAnchorKind = 'board_card' | 'org_task';

export interface ChatTaskAnchor {
  kind: ChatTaskAnchorKind;
  objectId: string;
  title: string;
  status: string;
  organizationId: string;
  /** CHAT-TG-05: optional task fields included in the projected anchor summary. */
  description?: string | undefined;
  acceptance?: string | undefined;
  constraints?: string | undefined;
}

export interface ChatConversationLink {
  conversationId: string;
  kind: ChatTaskAnchorKind | 'meeting' | 'decision';
  objectId: string;
  role: 'primary' | 'context';
  createdAt: string;
}

/** CHAT-UP-01: structured upgrades a task group can request explicitly. */
export const CHAT_UPGRADE_KINDS = ['meeting', 'decision', 'execution'] as const;
export type ChatUpgradeKind = (typeof CHAT_UPGRADE_KINDS)[number];
export type ChatUpgradeStatus = 'requested' | 'completed' | 'failed' | 'cancelled';

export interface ChatUpgradeSourceMessage {
  id: string;
  seq: number;
  role: ChatRole;
  senderKind: ChatSenderKind;
  senderPrincipalId?: string | undefined;
  senderEmployeeId?: string | undefined;
  replyToMessageId?: string | undefined;
  mentionEmployeeIds?: string[] | undefined;
  content: string;
  createdAt: string;
}

export interface ChatUpgradeDecision {
  chosen: string[];
  rejected: string[];
}

/** CHAT-UP-04: explicit human confirmation form for an execution upgrade. */
export interface ChatUpgradeExecutionForm {
  title?: string;
  goal: string;
  constraints: string;
  acceptance: string;
  assigneeEmployeeId: string;
  /** Optional base repo binding; the task runs in an allow-listed git worktree of this repo. */
  workspaceRepo?: string | undefined;
  /** Optional per-task wall-clock deadline in ms (1000..86400000). */
  deadlineMs?: number | undefined;
}

export interface ChatUpgradeSourceSnapshot {
  version: 1;
  conversationId: string;
  capturedAt: string;
  messageIds: string[];
  messages: ChatUpgradeSourceMessage[];
  anchor?: { kind: string; objectId: string } | undefined;
}

export interface ChatUpgrade {
  id: string;
  conversationId: string;
  kind: ChatUpgradeKind;
  actorPrincipalId: string;
  idempotencyKey: string;
  rationale: string;
  messageIds: string[];
  sourceSnapshot: ChatUpgradeSourceSnapshot;
  /** CHAT-UP-03: explicit human choice payload for kind=decision. */
  decision?: ChatUpgradeDecision | undefined;
  /** CHAT-UP-04: explicit human confirmation form persisted on confirm. */
  execution?: ChatUpgradeExecutionForm | undefined;
  status: ChatUpgradeStatus;
  targetObjectId?: string | undefined;
  errorCode?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface CreateChatUpgradeInput {
  conversationId: string;
  kind: ChatUpgradeKind;
  actorPrincipalId: string;
  idempotencyKey: string;
  rationale: string;
  messageIds: string[];
  sourceSnapshot: ChatUpgradeSourceSnapshot;
  decision?: ChatUpgradeDecision | undefined;
  execution?: ChatUpgradeExecutionForm | undefined;
}

export interface UpdateChatUpgradePatch {
  status?: ChatUpgradeStatus | undefined;
  targetObjectId?: string | undefined;
  errorCode?: string | null | undefined;
  execution?: ChatUpgradeExecutionForm | undefined;
}

/** One-line, whitespace-normalized preview; never exposes the full message body. */
export function conversationMessagePreview(content: string, maxChars = 140): string {
  const normalized = String(content || '').replace(/\s+/g, ' ').trim();
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars - 1)}…` : normalized;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatRole;
  seq?: number;
  senderKind?: ChatSenderKind;
  senderPrincipalId?: string | undefined;
  senderEmployeeId?: string | undefined;
  clientMessageId?: string | undefined;
  replyToMessageId?: string | undefined;
  mentionEmployeeIds?: string[] | undefined;
  content: string;
  /** Which runtime actually answered this turn (after a fallback, the backup). */
  runtime?: string | undefined;
  /** Primary runtime selected for the turn before rate-limit fallback. */
  requestedRuntime?: string | undefined;
  durationMs?: number | undefined;
  /** Failure class for a `system` message; absent on a normal answer. */
  failureKind?: string | undefined;
  /** Owning turn, once the four-tier model lands. */
  turnId?: string | undefined;
  /** Which attempt within the turn produced this agent row. */
  attempt?: number | undefined;
  /** Agent-row lifecycle: streaming/complete/failed/cancelled. */
  status?: MessageStatus | undefined;
  createdAt: string;
}

/** One human↔agent exchange (the state machine's home, `chat_turns`). */
export interface ChatTurn {
  id: string;
  conversationId: string;
  employeeId: string;
  requestedRuntime?: string | undefined;
  runtime?: string | undefined;
  status: TurnStatus;
  attemptCount: number;
  currentAttemptId?: string | undefined;
  clientRequestId?: string | undefined;
  triggerMessageId?: string | undefined;
  triggerPolicy?: ChatAgentPolicy | undefined;
  /** CHAT-TG-05: context projection version + audit manifest persisted per turn. */
  projectionVersion?: string | undefined;
  projectionJson?: string | undefined;
  startedAt?: string | undefined;
  endedAt?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: string | undefined;
  cancelRequested: boolean;
  skillIdsJson?: string | undefined;
}

/** One execution attempt of a turn (`chat_turn_attempts`). */
export interface ChatTurnAttempt {
  id: string;
  turnId: string;
  attempt: number;
  agentMessageId?: string | undefined;
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  cwd?: string | undefined;
  generationId?: string | undefined;
  acpSessionId?: string | undefined;
  closeReason?: TurnCloseReason | undefined;
  startedAt?: string | undefined;
  endedAt?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: string | undefined;
}

/** One ACP session lifecycle window (`chat_session_generations`). */
export interface ChatSessionGeneration {
  id: string;
  conversationId: string;
  runtime?: string | undefined;
  cwd?: string | undefined;
  acpSessionId?: string | undefined;
  kind: SessionGenerationKind;
  closedReason?: SessionGenerationClosedReason | undefined;
  profileSnapshotJson?: string | undefined;
  systemPromptHash?: string | undefined;
  createdAt: string;
  closedAt?: string | undefined;
}

/** ACP thought/tool/permission event (`chat_events`); body deltas never land here. */
export interface ChatEvent {
  id: string;
  turnId?: string | undefined;
  attemptId?: string | undefined;
  conversationId: string;
  kind: ChatEventKind;
  status?: ChatEventStatus | undefined;
  payloadJson: string;
  createdAt: string;
  answeredAt?: string | undefined;
}

export interface CreateConversationInput {
  employeeId: string;
  kind?: ChatConversationKind;
  organizationId?: string | undefined;
  runtimeId: string;
  createdByPrincipalId?: string | undefined;
  title?: string | undefined;
  workspaceKind?: ChatWorkspaceKindName | undefined;
  workspaceDir?: string | undefined;
  workspaceLabel?: string | undefined;
}

export interface UpdateConversationPatch {
  title?: string | undefined;
  runtimeId?: string | undefined;
  /** `null` clears the current resumable session (a workspace switch starts a new generation). */
  harnessSessionId?: string | null | undefined;
  workspaceKind?: ChatWorkspaceKindName | undefined;
  workspaceDir?: string | undefined;
  workspaceLabel?: string | undefined;
  permissionMode?: ChatPermissionMode | undefined;
}

export interface CreateSessionGenerationInput {
  conversationId: string;
  runtime?: string | undefined;
  cwd?: string | undefined;
  acpSessionId?: string | undefined;
  kind: SessionGenerationKind;
  profileSnapshotJson?: string | undefined;
  systemPromptHash?: string | undefined;
}

/** T0-M10d: fields filled in after a generation's session actually opens. */
export interface UpdateSessionGenerationPatch {
  runtime?: string | undefined;
  cwd?: string | undefined;
  acpSessionId?: string | undefined;
  profileSnapshotJson?: string | undefined;
  systemPromptHash?: string | undefined;
}

export interface AppendMessageInput {
  conversationId: string;
  role: ChatRole;
  senderKind?: ChatSenderKind;
  senderPrincipalId?: string | undefined;
  senderEmployeeId?: string | undefined;
  clientMessageId?: string | undefined;
  replyToMessageId?: string | undefined;
  mentionEmployeeIds?: string[] | undefined;
  content: string;
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: string | undefined;
  turnId?: string | undefined;
  attempt?: number | undefined;
  status?: MessageStatus | undefined;
}

export interface CreateTurnInput {
  conversationId: string;
  employeeId: string;
  requestedRuntime?: string | undefined;
  runtime?: string | undefined;
  status?: TurnStatus | undefined;
  clientRequestId?: string | undefined;
  triggerMessageId?: string | undefined;
  triggerPolicy?: ChatAgentPolicy | undefined;
  projectionVersion?: string | undefined;
  projectionJson?: string | undefined;
  skillIdsJson?: string | undefined;
}

export interface UpdateTurnPatch {
  status?: TurnStatus | undefined;
  runtime?: string | undefined;
  attemptCount?: number | undefined;
  currentAttemptId?: string | undefined;
  startedAt?: string | undefined;
  /**
   * M10b b2: `null` clears the column (a retried turn must not keep the previous
   * attempt's outcome); `undefined` leaves it untouched.
   */
  endedAt?: string | null | undefined;
  durationMs?: number | null | undefined;
  failureKind?: string | null | undefined;
  projectionVersion?: string | undefined;
  projectionJson?: string | undefined;
  cancelRequested?: boolean | undefined;
}

export interface CreateTurnAttemptInput {
  turnId: string;
  attempt: number;
  agentMessageId?: string | undefined;
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  cwd?: string | undefined;
  generationId?: string | undefined;
  acpSessionId?: string | undefined;
}

export interface UpdateTurnAttemptPatch {
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  cwd?: string | undefined;
  generationId?: string | undefined;
  acpSessionId?: string | undefined;
  closeReason?: TurnCloseReason | undefined;
  startedAt?: string | undefined;
  endedAt?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: string | undefined;
}

export interface UpdateMessagePatch {
  content?: string | undefined;
  runtime?: string | undefined;
  requestedRuntime?: string | undefined;
  durationMs?: number | undefined;
  failureKind?: string | undefined;
  turnId?: string | undefined;
  attempt?: number | undefined;
  status?: MessageStatus | undefined;
}

export interface AppendChatEventInput {
  turnId?: string | undefined;
  attemptId?: string | undefined;
  conversationId: string;
  kind: ChatEventKind;
  status?: ChatEventStatus | undefined;
  payloadJson: string;
}

export interface UpdateChatEventPatch {
  status?: ChatEventStatus | undefined;
  answeredAt?: string | undefined;
}

/** Cursor page: messages stay chronological; nextBefore is the oldest id when older rows remain. */
export interface ChatMessagePage {
  messages: ChatMessage[];
  nextBefore: string | null;
  hasMore: boolean;
}

/**
 * 6.17 in-conversation search: hits are newest-first (`created_at DESC, rowid DESC`),
 * and `hasMore` means more matches exist beyond `limit` — never a silent truncation.
 */
export interface ChatMessageSearchResult {
  hits: ChatMessage[];
  hasMore: boolean;
}

/** M0 cross-conversation search. Dates are inclusive ISO bounds supplied by the route. */
export interface ChatMessageSearchFilters {
  query: string;
  limit: number;
  conversationId?: string | undefined;
  conversationIds?: readonly string[] | undefined;
  role?: ChatRole | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

/**
 * ASCII-only lowercase, matching SQLite's built-in `lower()` byte for byte.
 * Search folding must behave identically in the memory and SQLite stores, so
 * non-ASCII letters stay case-sensitive on both sides instead of drifting apart
 * (`'Ä'.toLowerCase()` folds in JS, SQLite's `lower()` leaves it alone).
 */
function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, char => String.fromCharCode(char.charCodeAt(0) + 32));
}

export interface ChatStore {
  listConversations(filter?: { employeeId?: string | undefined }): Conversation[];
  /** Recent conversations with last-message preview and active-turn state in one read. */
  listConversationSummaries(filter?: { employeeId?: string | undefined }): ConversationSummary[];
  getConversation(id: string): Conversation | undefined;
  createConversation(input: CreateConversationInput): Conversation;
  addConversationLink(input: Omit<ChatConversationLink, 'createdAt'>): ChatConversationLink;
  listConversationLinks(conversationId: string): ChatConversationLink[];
  getPrimaryConversationLink(kind: ChatTaskAnchorKind, objectId: string): ChatConversationLink | undefined;
  /** CHAT-UP-01: idempotent structured upgrade requests persisted per conversation. */
  getConversationUpgradeByKey(conversationId: string, idempotencyKey: string): ChatUpgrade | undefined;
  listConversationUpgrades(conversationId: string): ChatUpgrade[];
  createConversationUpgrade(input: CreateChatUpgradeInput): ChatUpgrade;
  updateConversationUpgrade(id: string, patch: UpdateChatUpgradePatch): ChatUpgrade | undefined;
  updateConversation(id: string, patch: UpdateConversationPatch): Conversation | undefined;
  listMessages(conversationId: string): ChatMessage[];
  listMessagesPage(conversationId: string, options: { before?: string | undefined; limit: number }): ChatMessagePage | null;
  /**
   * 6.17: substring search over the retained messages of one conversation.
   * An empty query matches nothing (the route rejects it before calling).
   */
  searchMessages(conversationId: string, options: { query: string; limit: number }): ChatMessageSearchResult;
  /** Search only the retained messages the caller may read; newest-first with explicit hasMore. */
  searchAllMessages(options: ChatMessageSearchFilters): ChatMessageSearchResult;
  getMessage(id: string): ChatMessage | undefined;
  getMessageByClientMessageId(conversationId: string, clientMessageId: string): ChatMessage | undefined;
  appendMessage(input: AppendMessageInput): ChatMessage;
  updateMessage(id: string, patch: UpdateMessagePatch): ChatMessage | undefined;
  createTurn(input: CreateTurnInput): ChatTurn;
  getTurn(id: string): ChatTurn | undefined;
  /**
   * M10b b3: the turn a client request id already created in this conversation.
   * The key is scoped per conversation, matching the unique index on
   * `(conversation_id, client_request_id)`.
   */
  getTurnByClientRequestId(conversationId: string, clientRequestId: string): ChatTurn | undefined;
  listTurns(conversationId: string): ChatTurn[];
  updateTurn(id: string, patch: UpdateTurnPatch): ChatTurn | undefined;
  createTurnAttempt(input: CreateTurnAttemptInput): ChatTurnAttempt;
  getTurnAttempt(id: string): ChatTurnAttempt | undefined;
  listTurnAttempts(turnId: string): ChatTurnAttempt[];
  updateTurnAttempt(id: string, patch: UpdateTurnAttemptPatch): ChatTurnAttempt | undefined;
  /** Turns still mid-flight (`status = 'running'`); the startup reconciliation consumes these. */
  listRunningTurns(): ChatTurn[];
  /** Queued turns for one conversation+agent in FIFO order. */
  listQueuedTurns(conversationId: string, employeeId: string): ChatTurn[];
  /** All queued turns (FIFO order) for boot-time recovery. */
  listAllQueuedTurns(): ChatTurn[];
  /** ACP thought/tool/permission events; body deltas never land here (they throttle to messages.content). */
  appendEvent(input: AppendChatEventInput): ChatEvent;
  /** Events of one turn in publish order (the reconnect replay source). */
  listEvents(turnId: string): ChatEvent[];
  getEvent(id: string): ChatEvent | undefined;
  /** Permission-event status transition (pending → answered/expired/cancelled). */
  updateEventStatus(id: string, patch: UpdateChatEventPatch): ChatEvent | undefined;
  /**
   * M10c: first-answer-wins transition. Only a row still `pending` is flipped;
   * returns false when another tab/route already resolved it (or it expired).
   */
  resolvePendingEvent(id: string, patch: UpdateChatEventPatch): boolean;
  /** T0-M10d: ACP session generations (one per cwd switch / reopen / fallback). */
  createSessionGeneration(input: CreateSessionGenerationInput): ChatSessionGeneration;
  getSessionGeneration(id: string): ChatSessionGeneration | undefined;
  listSessionGenerations(conversationId: string): ChatSessionGeneration[];
  /** T0-M10d: record the session id / profile snapshot once the session opens. */
  updateSessionGeneration(id: string, patch: UpdateSessionGenerationPatch): ChatSessionGeneration | undefined;
  closeSessionGeneration(
    id: string,
    reason: SessionGenerationClosedReason,
    closedAt?: string,
  ): ChatSessionGeneration | undefined;
  /** Delete a conversation and every row hanging off it (turns/attempts/messages/events/generations). */
  deleteConversation(id: string): boolean;
}

export const DEFAULT_CONVERSATION_TITLE = '新对话';

/**
 * Retention: chat is the only execution surface whose per-conversation rows grow
 * for the life of the conversation — `chat_events` takes a row for every
 * thought/tool call and `messages` one or two per turn. Both stores trim the
 * oldest rows on write to the newest N per conversation, mirroring the
 * scheduled-prompt `keepRuns` policy. The caps are leak stoppers, not a
 * capacity lever; trimmed events never include a pending permission or a
 * running turn's rows.
 */
export const DEFAULT_CHAT_EVENT_KEEP = 1000;
export const DEFAULT_CHAT_MESSAGE_KEEP = 2000;

export interface ChatRetentionOptions {
  /** Newest `chat_events` rows kept per conversation (older rows trimmed on append). */
  keepEvents?: number | undefined;
  /** Newest `messages` rows kept per conversation (older rows trimmed on append). */
  keepMessages?: number | undefined;
  /**
   * Called when a trim actually drops rows, so the operator can see the caps
   * being hit and tune `ZEUS_CHAT_EVENT_KEEP` / `ZEUS_CHAT_MESSAGE_KEEP`
   * before they matter. Never called for a no-op trim.
   */
  onTrim?: ((trim: ChatTrimEvent) => void) | undefined;
}

/** One retention trim that actually removed rows. */
export interface ChatTrimEvent {
  conversationId: string;
  kind: 'events' | 'messages';
  /** Rows removed by this trim. */
  dropped: number;
  /** The cap that was exceeded (the knob the operator would tune). */
  keep: number;
}

/** A positive finite number wins; anything else falls back to the default. */
export function resolveChatKeep(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/** Memory-backed store: used by tests and by pure in-memory serve mode. */
export class MemoryChatStore implements ChatStore {
  private readonly conversations = new Map<string, Conversation>();
  private readonly conversationOrder = new Map<string, number>();
  private nextConversationOrder = 0;
  private readonly messages = new Map<string, ChatMessage[]>();
  private readonly messageMentions = new Map<string, string[]>();
  private readonly messageOrder = new Map<string, number>();
  private readonly messageSeqByConversation = new Map<string, number>();
  private nextMessageOrder = 0;
  private readonly turns = new Map<string, ChatTurn>();
  private readonly attempts = new Map<string, ChatTurnAttempt>();
  private readonly events = new Map<string, ChatEvent>();
  private readonly generations = new Map<string, ChatSessionGeneration>();
  private readonly links = new Map<string, ChatConversationLink>();
  private readonly upgrades = new Map<string, ChatUpgrade>();
  private readonly keepEvents: number;
  private readonly keepMessages: number;
  private readonly onTrim: ((trim: ChatTrimEvent) => void) | undefined;

  constructor(
    private readonly now: () => Date = () => new Date(),
    options: ChatRetentionOptions = {},
  ) {
    this.keepEvents = resolveChatKeep(options.keepEvents, DEFAULT_CHAT_EVENT_KEEP);
    this.keepMessages = resolveChatKeep(options.keepMessages, DEFAULT_CHAT_MESSAGE_KEEP);
    this.onTrim = options.onTrim;
  }

  listConversations(filter: { employeeId?: string | undefined } = {}): Conversation[] {
    return [...this.conversations.values()]
      .filter(c => filter.employeeId === undefined || c.employeeId === filter.employeeId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)
        || (this.conversationOrder.get(b.id) ?? 0) - (this.conversationOrder.get(a.id) ?? 0));
  }

  listConversationSummaries(filter: { employeeId?: string | undefined } = {}): ConversationSummary[] {
    const activeConversations = new Set(
      [...this.turns.values()]
        .filter(turn => turn.status === 'queued' || turn.status === 'running')
        .map(turn => turn.conversationId),
    );
    return this.listConversations(filter).map(conversation => {
      const messages = this.messages.get(conversation.id) ?? [];
      const last = messages[messages.length - 1];
      return {
        ...conversation,
        lastMessage: last
          ? {
              id: last.id,
              role: last.role,
              preview: conversationMessagePreview(last.content),
              createdAt: last.createdAt,
            }
          : null,
        activeTurn: activeConversations.has(conversation.id),
      };
    });
  }

  getConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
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
    this.conversations.set(conversation.id, conversation);
    this.conversationOrder.set(conversation.id, ++this.nextConversationOrder);
    this.messages.set(conversation.id, []);
    this.messageSeqByConversation.set(conversation.id, 0);
    return conversation;
  }

  addConversationLink(input: Omit<ChatConversationLink, 'createdAt'>): ChatConversationLink {
    if (input.role === 'primary' && this.getPrimaryConversationLink(input.kind as ChatTaskAnchorKind, input.objectId)) {
      throw new Error(`a primary task group already exists for ${input.kind}:${input.objectId}`);
    }
    const link: ChatConversationLink = { ...input, createdAt: this.now().toISOString() };
    this.links.set(this.linkKey(link), link);
    return link;
  }

  listConversationLinks(conversationId: string): ChatConversationLink[] {
    return [...this.links.values()].filter(link => link.conversationId === conversationId);
  }

  getPrimaryConversationLink(kind: ChatTaskAnchorKind, objectId: string): ChatConversationLink | undefined {
    return [...this.links.values()].find(link => link.role === 'primary' && link.kind === kind && link.objectId === objectId);
  }

  getConversationUpgradeByKey(conversationId: string, idempotencyKey: string): ChatUpgrade | undefined {
    return this.upgrades.get(this.upgradeKey(conversationId, idempotencyKey));
  }

  listConversationUpgrades(conversationId: string): ChatUpgrade[] {
    return [...this.upgrades.values()].filter(upgrade => upgrade.conversationId === conversationId);
  }

  createConversationUpgrade(input: CreateChatUpgradeInput): ChatUpgrade {
    const key = this.upgradeKey(input.conversationId, input.idempotencyKey);
    if (this.upgrades.has(key)) {
      throw new Error(`chat upgrade already exists for idempotency key ${input.idempotencyKey} in ${input.conversationId}`);
    }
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
    this.upgrades.set(key, upgrade);
    return upgrade;
  }

  updateConversationUpgrade(id: string, patch: UpdateChatUpgradePatch): ChatUpgrade | undefined {
    for (const [key, existing] of this.upgrades) {
      if (existing.id !== id) continue;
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
      this.upgrades.set(key, next);
      return next;
    }
    return undefined;
  }

  updateConversation(id: string, patch: UpdateConversationPatch): Conversation | undefined {
    const existing = this.conversations.get(id);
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
    this.conversations.set(id, next);
    return next;
  }

  listMessages(conversationId: string): ChatMessage[] {
    return [...(this.messages.get(conversationId) ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  }

  listMessagesPage(conversationId: string, options: { before?: string | undefined; limit: number }): ChatMessagePage | null {
    const ordered = this.listMessages(conversationId);
    const cursor = options.before === undefined ? -1 : ordered.findIndex(message => message.id === options.before);
    if (options.before !== undefined && cursor === -1) return null;
    const end = cursor === -1 ? ordered.length : cursor;
    const start = Math.max(0, end - options.limit);
    const messages = ordered.slice(start, end);
    return { messages, nextBefore: start > 0 ? messages[0]?.id ?? null : null, hasMore: start > 0 };
  }

  searchMessages(conversationId: string, options: { query: string; limit: number }): ChatMessageSearchResult {
    const needle = asciiLower(options.query);
    if (needle === '') return { hits: [], hasMore: false };
    const ordered = this.listMessages(conversationId);
    // Reverse after the stable ascending sort: newest first, ties newest-inserted first (SQLite rowid DESC).
    const matched = ordered.filter(message => asciiLower(message.content).includes(needle)).reverse();
    return { hits: matched.slice(0, options.limit), hasMore: matched.length > options.limit };
  }

  searchAllMessages(options: ChatMessageSearchFilters): ChatMessageSearchResult {
    const needle = asciiLower(options.query);
    if (needle === '') return { hits: [], hasMore: false };
    const matched = [...this.messages.values()].flat().filter(message => {
      if (options.conversationId !== undefined && message.conversationId !== options.conversationId) return false;
      if (options.conversationIds !== undefined && !options.conversationIds.includes(message.conversationId)) return false;
      if (options.role !== undefined && message.role !== options.role) return false;
      if (options.from !== undefined && message.createdAt < options.from) return false;
      if (options.to !== undefined && message.createdAt > options.to) return false;
      return asciiLower(message.content).includes(needle);
    });
    matched.sort((a, b) => (this.messageOrder.get(b.id) ?? 0) - (this.messageOrder.get(a.id) ?? 0));
    return { hits: matched.slice(0, options.limit), hasMore: matched.length > options.limit };
  }

  getMessage(id: string): ChatMessage | undefined {
    for (const list of this.messages.values()) {
      const found = list.find(message => message.id === id);
      if (found) return found;
    }
    return undefined;
  }

  getMessageByClientMessageId(conversationId: string, clientMessageId: string): ChatMessage | undefined {
    return (this.messages.get(conversationId) ?? []).find(message => message.clientMessageId === clientMessageId);
  }

  updateMessage(id: string, patch: UpdateMessagePatch): ChatMessage | undefined {
    for (const list of this.messages.values()) {
      const index = list.findIndex(message => message.id === id);
      if (index === -1) continue;
      const existing = list[index];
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
      list[index] = next;
      return next;
    }
    return undefined;
  }

  appendMessage(input: AppendMessageInput): ChatMessage {
    const conversation = this.conversations.get(input.conversationId);
    if (!conversation) throw new Error(`conversation not found: ${input.conversationId}`);
    if (input.clientMessageId !== undefined) {
      const existing = this.getMessageByClientMessageId(input.conversationId, input.clientMessageId);
      if (existing) return existing;
    }
    const at = this.now().toISOString();
    const seq = (this.messageSeqByConversation.get(input.conversationId) ?? 0) + 1;
    this.messageSeqByConversation.set(input.conversationId, seq);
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
    const list = this.messages.get(input.conversationId) ?? [];
    list.push(message);
    if (message.mentionEmployeeIds) this.messageMentions.set(message.id, message.mentionEmployeeIds);
    this.messageOrder.set(message.id, ++this.nextMessageOrder);
    this.messages.set(input.conversationId, list);
    this.trimMessages(input.conversationId);
    const next = { ...conversation, updatedAt: at };
    this.conversations.set(input.conversationId, next);
    return message;
  }

  createTurn(input: CreateTurnInput): ChatTurn {
    // M10b b3: mirror the durable unique index on (conversation, client request
    // id) so a service that forgets to deduplicate fails here instead of only
    // against SQLite.
    if (input.clientRequestId !== undefined && this.getTurnByClientRequestId(input.conversationId, input.clientRequestId)) {
      throw new Error(`chat turn already exists for client request ${input.clientRequestId} in ${input.conversationId}`);
    }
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
    this.turns.set(turn.id, turn);
    return turn;
  }

  getTurn(id: string): ChatTurn | undefined {
    return this.turns.get(id);
  }

  getTurnByClientRequestId(conversationId: string, clientRequestId: string): ChatTurn | undefined {
    for (const turn of this.turns.values()) {
      if (turn.conversationId === conversationId && turn.clientRequestId === clientRequestId) return turn;
    }
    return undefined;
  }

  listQueuedTurns(conversationId: string, employeeId: string): ChatTurn[] {
    return [...this.turns.values()]
      .filter(turn => turn.conversationId === conversationId && turn.employeeId === employeeId && turn.status === 'queued');
  }

  listAllQueuedTurns(): ChatTurn[] {
    return [...this.turns.values()].filter(turn => turn.status === 'queued');
  }

  listTurns(conversationId: string): ChatTurn[] {
    return [...this.turns.values()]
      .filter(turn => turn.conversationId === conversationId)
      .sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  }

  updateTurn(id: string, patch: UpdateTurnPatch): ChatTurn | undefined {
    const existing = this.turns.get(id);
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
    this.turns.set(id, next);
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
    this.attempts.set(attempt.id, attempt);
    return attempt;
  }

  getTurnAttempt(id: string): ChatTurnAttempt | undefined {
    return this.attempts.get(id);
  }

  listTurnAttempts(turnId: string): ChatTurnAttempt[] {
    return [...this.attempts.values()]
      .filter(attempt => attempt.turnId === turnId)
      .sort((a, b) => a.attempt - b.attempt);
  }

  updateTurnAttempt(id: string, patch: UpdateTurnAttemptPatch): ChatTurnAttempt | undefined {
    const existing = this.attempts.get(id);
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
    this.attempts.set(id, next);
    return next;
  }

  listRunningTurns(): ChatTurn[] {
    return [...this.turns.values()].filter(turn => turn.status === 'running');
  }

  appendEvent(input: AppendChatEventInput): ChatEvent {
    const at = this.now().toISOString();
    const event: ChatEvent = {
      id: `evt_${randomUUID()}`,
      conversationId: input.conversationId,
      kind: input.kind,
      status: input.status,
      payloadJson: input.payloadJson,
      createdAt: at,
      ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
      ...(input.attemptId !== undefined ? { attemptId: input.attemptId } : {}),
    };
    this.events.set(event.id, event);
    this.trimEvents(input.conversationId);
    return event;
  }

  listEvents(turnId: string): ChatEvent[] {
    return [...this.events.values()]
      .filter(event => event.turnId === turnId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getEvent(id: string): ChatEvent | undefined {
    return this.events.get(id);
  }

  updateEventStatus(id: string, patch: UpdateChatEventPatch): ChatEvent | undefined {
    const existing = this.events.get(id);
    if (!existing) return undefined;
    const next: ChatEvent = {
      ...existing,
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.answeredAt !== undefined ? { answeredAt: patch.answeredAt } : {}),
    };
    this.events.set(id, next);
    return next;
  }

  resolvePendingEvent(id: string, patch: UpdateChatEventPatch): boolean {
    const existing = this.events.get(id);
    if (!existing || existing.status !== 'pending') return false;
    this.updateEventStatus(id, patch);
    return true;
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
    this.generations.set(generation.id, generation);
    return generation;
  }

  getSessionGeneration(id: string): ChatSessionGeneration | undefined {
    return this.generations.get(id);
  }

  listSessionGenerations(conversationId: string): ChatSessionGeneration[] {
    return [...this.generations.values()]
      .filter(generation => generation.conversationId === conversationId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  updateSessionGeneration(id: string, patch: UpdateSessionGenerationPatch): ChatSessionGeneration | undefined {
    const existing = this.generations.get(id);
    if (!existing) return undefined;
    const next: ChatSessionGeneration = {
      ...existing,
      ...(patch.runtime !== undefined ? { runtime: patch.runtime } : {}),
      ...(patch.cwd !== undefined ? { cwd: patch.cwd } : {}),
      ...(patch.acpSessionId !== undefined ? { acpSessionId: patch.acpSessionId } : {}),
      ...(patch.profileSnapshotJson !== undefined ? { profileSnapshotJson: patch.profileSnapshotJson } : {}),
      ...(patch.systemPromptHash !== undefined ? { systemPromptHash: patch.systemPromptHash } : {}),
    };
    this.generations.set(id, next);
    return next;
  }

  closeSessionGeneration(
    id: string,
    reason: SessionGenerationClosedReason,
    closedAt?: string,
  ): ChatSessionGeneration | undefined {
    const existing = this.generations.get(id);
    if (!existing) return undefined;
    const next: ChatSessionGeneration = {
      ...existing,
      closedReason: reason,
      closedAt: closedAt ?? this.now().toISOString(),
    };
    this.generations.set(id, next);
    return next;
  }

  deleteConversation(id: string): boolean {
    if (!this.conversations.has(id)) return false;
    this.conversations.delete(id);
    this.conversationOrder.delete(id);
    this.messageSeqByConversation.delete(id);
    for (const message of this.messages.get(id) ?? []) {
      this.messageOrder.delete(message.id);
      this.messageMentions.delete(message.id);
    }
    this.messages.delete(id);
    for (const [turnId, turn] of this.turns) {
      if (turn.conversationId === id) {
        this.turns.delete(turnId);
        for (const [attemptId, attempt] of this.attempts) {
          if (attempt.turnId === turnId) this.attempts.delete(attemptId);
        }
      }
    }
    for (const [eventId, event] of this.events) {
      if (event.conversationId === id) this.events.delete(eventId);
    }
    for (const [generationId, generation] of this.generations) {
      if (generation.conversationId === id) this.generations.delete(generationId);
    }
    for (const [key, link] of this.links) {
      if (link.conversationId === id) this.links.delete(key);
    }
    for (const [key, upgrade] of this.upgrades) {
      if (upgrade.conversationId === id) this.upgrades.delete(key);
    }
    return true;
  }

  private linkKey(link: ChatConversationLink): string {
    return `${link.conversationId}:${link.kind}:${link.objectId}:${link.role}`;
  }

  private upgradeKey(conversationId: string, idempotencyKey: string): string {
    return JSON.stringify([conversationId, idempotencyKey]);
  }

  /** Keep the newest `keepMessages` rows of one conversation; oldest are dropped. */
  private trimMessages(conversationId: string): void {
    const list = this.messages.get(conversationId);
    if (!list || list.length <= this.keepMessages) return;
    const dropped = list.length - this.keepMessages;
    for (const message of list.splice(0, dropped)) {
      this.messageOrder.delete(message.id);
      this.messageMentions.delete(message.id);
    }
    this.onTrim?.({ conversationId, kind: 'messages', dropped, keep: this.keepMessages });
  }

  /**
   * Keep the newest `keepEvents` rows of one conversation. Pending permission
   * events and a running turn's events are never dropped; the surplus is taken
   * from the oldest eligible rows instead.
   */
  private trimEvents(conversationId: string): void {
    const mine: ChatEvent[] = [];
    for (const event of this.events.values()) {
      if (event.conversationId === conversationId) mine.push(event);
    }
    let excess = mine.length - this.keepEvents;
    if (excess <= 0) return;
    let dropped = 0;
    for (const event of mine) {
      if (excess <= 0) break;
      if (event.kind === 'permission' && (event.status ?? 'pending') === 'pending') continue;
      if (event.turnId !== undefined) {
        const turn = this.turns.get(event.turnId);
        if (turn && turn.status === 'running') continue;
      }
      this.events.delete(event.id);
      excess -= 1;
      dropped += 1;
    }
    if (dropped > 0) this.onTrim?.({ conversationId, kind: 'events', dropped, keep: this.keepEvents });
  }
}