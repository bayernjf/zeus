/**
 * Chat V2 M2 CHAT-TG-05: deterministic task-group context projection.
 *
 * A task-group agent turn never receives the raw conversation history. This
 * module is the single pure boundary that selects task anchor, participant
 * directory, reply chain, explicit mentions and the human message window
 * since the target agent last spoke, applies a fixed character budget, redacts
 * sensitive surfaces, and returns an audit manifest that points every included
 * item back to a messageId or task field.
 *
 * Pure and byte-stable: same input -> same output. No store, clock or runtime
 * access happens here; callers persist `manifest` on the turn for audit.
 */
import { estimateTokens } from '../orchestrator/context-watermark.js';
import type { ChatConversationKind, ChatMessage } from './chat-store.js';

export const CHAT_CONTEXT_PROJECTION_VERSION = 'chat-context-projection-v1';
/** Default number of human messages since this agent last spoke. */
export const CHAT_PROJECTION_WINDOW_LIMIT = 30;
/** Task-group default is lower than the 32k DM history cap (design 8.3). */
export const CHAT_PROJECTION_MAX_CHARS = 12_000;

const ANCHOR_FIELD_MAX_CHARS = 1_000;
const PARTICIPANT_FIELD_MAX_CHARS = 120;
const MIN_CLIPPED_MESSAGE_CHARS = 80;

export interface ChatProjectionAnchorInput {
  kind: 'board_card' | 'org_task';
  objectId: string;
  title: string;
  status: string;
  organizationId?: string | undefined;
  description?: string | undefined;
  acceptance?: string | undefined;
  constraints?: string | undefined;
}

export interface ChatProjectionParticipantInput {
  employeeId: string;
  name: string;
  staffId: string;
  type: 'human' | 'agent' | string;
  role: string;
  policy?: string | undefined;
  state?: 'active' | 'left' | string | undefined;
}

export interface ChatProjectionWorkspaceInput {
  kind: string;
  label?: string | undefined;
  permissionMode?: string | undefined;
  allowedTools?: readonly string[] | undefined;
  blockedTools?: readonly string[] | undefined;
}

export interface ChatContextProjectionInput {
  conversation: {
    id: string;
    kind?: ChatConversationKind | undefined;
  };
  targetEmployeeId: string;
  triggerMessageId?: string | undefined;
  /** Current turn's rows (previous attempts) must not enter its own projection. */
  currentTurnId?: string | undefined;
  anchor?: ChatProjectionAnchorInput | undefined;
  participants: readonly ChatProjectionParticipantInput[];
  messages: readonly ChatMessage[];
  workspace?: ChatProjectionWorkspaceInput | undefined;
  maxWindowMessages?: number | undefined;
  maxChars?: number | undefined;
}

export type ChatProjectionMessageSource =
  | 'trigger'
  | 'reply_chain'
  | 'mention'
  | 'human_window';

export type ChatProjectionExclusionReason =
  | 'other_conversation'
  | 'conversation_not_task_group'
  | 'current_turn'
  | 'empty_message'
  | 'system_event'
  | 'non_human_sender'
  | 'agent_reasoning'
  | 'other_agent_message'
  | 'pre_watermark'
  | 'window_overflow'
  | 'budget_exceeded'
  | 'not_selected'
  | 'trigger_missing'
  | 'trigger_invalid'
  | 'reply_target_missing'
  | 'anchor_unavailable'
  | 'participant_inactive';

export interface ChatProjectionExclusion {
  reason: ChatProjectionExclusionReason;
  /** Present for message-based exclusions; never carries message content. */
  messageId?: string | undefined;
  /** Present for non-message references (anchor / participant). */
  ref?: string | undefined;
}

export type ChatProjectionIncludedItem =
  | { kind: 'message'; ref: string; messageId: string; source: ChatProjectionMessageSource; clipped?: boolean | undefined }
  | { kind: 'task_anchor'; ref: string }
  | { kind: 'participant'; ref: string }
  | { kind: 'summary'; ref: string };

export interface ChatProjectionSummaryRange {
  fromMessageId: string;
  toMessageId: string;
  count: number;
}

export interface ChatProjectionWatermark {
  version: string;
  maxChars: number;
  maxWindowMessages: number;
  /** Characters of the prompt context block (excludes the current trigger line). */
  usedChars: number;
  /** Characters of the full rendered projection (context + trigger line). */
  totalChars: number;
  chars: number;
  tokens: number;
  includedMessageCount: number;
  windowHumanCount: number;
  summaryCount: number;
  droppedMessages: number;
  budgetExceeded: boolean;
  truncated: boolean;
  excludedCount: number;
}

export interface ChatContextProjectionManifest {
  projectionVersion: string;
  conversationId: string;
  targetEmployeeId: string;
  triggerMessageId?: string | undefined;
  includedMessageIds: string[];
  included: ChatProjectionIncludedItem[];
  excluded: ChatProjectionExclusion[];
  summary?: ChatProjectionSummaryRange | undefined;
  watermark: ChatProjectionWatermark;
  sensitiveHits: number;
}

export interface ChatContextProjection {
  projectionVersion: string;
  /** Full projection block including the current trigger line (audit / display). */
  text: string;
  /** Prompt context block (anchor + participants + scope + projected history). */
  contextText: string;
  triggerText?: string | undefined;
  historyText: string;
  manifest: ChatContextProjectionManifest;
}

interface SensitiveRule {
  pattern: RegExp;
  replacement: string;
}

const SENSITIVE_RULES: readonly SensitiveRule[] = [
  { pattern: /\bsk-[A-Za-z0-9_-]{12,}\b/g, replacement: '[REDACTED_KEY]' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, replacement: '[REDACTED_KEY]' },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replacement: '[REDACTED_KEY]' },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/g, replacement: '[REDACTED_TOKEN]' },
  {
    pattern: /\b(?:password|passwd|secret|token|api[_-]?key|service[_-]?role)\s*[:=]\s*["']?[^\s"',;]{6,}/gi,
    replacement: '[REDACTED_SECRET]',
  },
];

interface RedactedText {
  text: string;
  hits: number;
}

function redactSensitiveText(input: string): RedactedText {
  let text = input;
  let hits = 0;
  for (const rule of SENSITIVE_RULES) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    text = text.replace(pattern, () => {
      hits += 1;
      return rule.replacement;
    });
  }
  return { text, hits };
}

function clipText(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}

interface PoolMessage {
  message: ChatMessage;
  index: number;
  kind: 'human' | 'agent';
}

interface SelectedMessage {
  pool: PoolMessage;
  source: ChatProjectionMessageSource;
}

interface BudgetedMessage extends SelectedMessage {
  line: string;
  clipped: boolean;
}

/**
 * Pure deterministic projection. Only same-conversation task-group rows can
 * enter; other conversations, Human DM, system events, non-final agent rows
 * (reasoning/streaming) and other agents' unrelated published messages are
 * excluded with an auditable reason.
 */
export function buildTaskGroupContextProjection(input: ChatContextProjectionInput): ChatContextProjection {
  const version = CHAT_CONTEXT_PROJECTION_VERSION;
  const conversationId = input.conversation.id;
  const conversationKind = input.conversation.kind ?? 'agent_dm';
  const maxWindowMessages = Math.max(0, Math.trunc(input.maxWindowMessages ?? CHAT_PROJECTION_WINDOW_LIMIT));
  const maxChars = Math.max(0, Math.trunc(input.maxChars ?? CHAT_PROJECTION_MAX_CHARS));
  const targetEmployeeId = input.targetEmployeeId;

  const exclusionLog: ChatProjectionExclusion[] = [];
  const exclusionIndex = new Map<string, number>();
  const exclusionKey = (entry: ChatProjectionExclusion): string =>
    entry.messageId ? `msg:${entry.messageId}` : `ref:${entry.ref ?? entry.reason}`;
  const setExclusion = (entry: ChatProjectionExclusion): void => {
    const key = exclusionKey(entry);
    const at = exclusionIndex.get(key);
    if (at === undefined) {
      exclusionIndex.set(key, exclusionLog.length);
      exclusionLog.push(entry);
    } else if (entry.messageId) {
      exclusionLog[at] = entry;
    }
  };

  const sameConversation = new Map<string, { message: ChatMessage; index: number }>();
  const pool: PoolMessage[] = [];
  const rawMessages = input.messages ?? [];
  for (let index = 0; index < rawMessages.length; index += 1) {
    const message = rawMessages[index];
    if (!message) continue;
    if (message.conversationId !== conversationId) {
      setExclusion({ reason: 'other_conversation', messageId: message.id });
      continue;
    }
    sameConversation.set(message.id, { message, index });
    if (conversationKind !== 'task_group') {
      setExclusion({ reason: 'conversation_not_task_group', messageId: message.id });
      continue;
    }
    if (input.currentTurnId && message.turnId === input.currentTurnId) {
      setExclusion({ reason: 'current_turn', messageId: message.id });
      continue;
    }
    if (typeof message.content !== 'string' || message.content.trim() === '') {
      setExclusion({ reason: 'empty_message', messageId: message.id });
      continue;
    }
    if (message.role === 'system' || message.senderKind === 'system') {
      setExclusion({ reason: 'system_event', messageId: message.id });
      continue;
    }
    if (message.senderKind === 'operator') {
      setExclusion({ reason: 'non_human_sender', messageId: message.id });
      continue;
    }
    if (message.role === 'agent') {
      // Thought/tool events live in chat_events, not messages; a non-final
      // agent row is an in-flight partial and never enters another turn.
      if (message.status !== undefined && message.status !== 'complete') {
        setExclusion({ reason: 'agent_reasoning', messageId: message.id });
        continue;
      }
      pool.push({ message, index, kind: 'agent' });
      continue;
    }
    if (message.role === 'user') {
      if (message.senderKind === 'agent') {
        setExclusion({ reason: 'non_human_sender', messageId: message.id });
        continue;
      }
      pool.push({ message, index, kind: 'human' });
      continue;
    }
    setExclusion({ reason: 'system_event', messageId: message.id });
  }

  let sensitiveHits = 0;
  const redactionCache = new Map<string, RedactedText>();
  const redactMessage = (message: ChatMessage): RedactedText => {
    const cached = redactionCache.get(message.id);
    if (cached) return cached;
    const redacted = redactSensitiveText(message.content);
    redactionCache.set(message.id, redacted);
    sensitiveHits += redacted.hits;
    return redacted;
  };
  const activeParticipants = input.participants
    .filter(participant => {
      if (participant.state === undefined || participant.state === 'active') return true;
      setExclusion({ reason: 'participant_inactive', ref: `employee:${participant.employeeId}` });
      return false;
    })
    .slice()
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'human' ? -1 : 1;
      return `${a.staffId}\u0000${a.employeeId}\u0000${a.name}`.localeCompare(`${b.staffId}\u0000${b.employeeId}\u0000${b.name}`);
    });

  // Fixed prompt sections: task anchor, participant directory, execution scope.
  const fixedSections: string[] = [`[任务群上下文投影 ${version}]`];
  const included: ChatProjectionIncludedItem[] = [];

  if (input.anchor) {
    const anchor = input.anchor;
    const fields: string[] = [
      `kind: ${anchor.kind}`,
      `objectId: ${anchor.objectId}`,
      `title: ${anchor.title}`,
      `status: ${anchor.status}`,
    ];
    if (anchor.organizationId) fields.push(`organizationId: ${anchor.organizationId}`);
    if (anchor.description) fields.push(`description: ${anchor.description}`);
    if (anchor.acceptance) fields.push(`acceptance: ${anchor.acceptance}`);
    if (anchor.constraints) fields.push(`constraints: ${anchor.constraints}`);
    const redacted = redactSensitiveText(fields.join('\n'));
    sensitiveHits += redacted.hits;
    fixedSections.push(`[任务锚点]\n${clipText(redacted.text, ANCHOR_FIELD_MAX_CHARS)}`);
    included.push({ kind: 'task_anchor', ref: `task:${anchor.kind}:${anchor.objectId}` });
  } else {
    setExclusion({ reason: 'anchor_unavailable', ref: 'task_anchor' });
  }

  if (activeParticipants.length > 0) {
    const lines = activeParticipants.map(participant => {
      const raw = `- ${participant.type}: ${participant.name} (${participant.staffId}, id=${participant.employeeId}) role=${participant.role}${participant.policy ? ` policy=${participant.policy}` : ''}`;
      const redacted = redactSensitiveText(raw);
      sensitiveHits += redacted.hits;
      return clipText(redacted.text, PARTICIPANT_FIELD_MAX_CHARS);
    });
    fixedSections.push(`[参与者]\n${lines.join('\n')}`);
    for (const participant of activeParticipants) {
      included.push({ kind: 'participant', ref: `employee:${participant.employeeId}` });
    }
  } else {
    fixedSections.push('[参与者]\n（无活跃参与者信息）');
  }

  const workspace = input.workspace;
  const scopeLines = [
    `workspace: ${workspace?.kind ?? 'private'}${workspace?.label ? ` (${workspace.label})` : ''}`,
    `permissionMode: ${workspace?.permissionMode ?? 'ask'}`,
    `allowedTools: ${(workspace?.allowedTools ?? []).join(', ') || '(none declared)'}`,
    `blockedTools: ${(workspace?.blockedTools ?? []).join(', ') || '(none declared)'}`,
  ];
  const redactedScope = redactSensitiveText(scopeLines.join('\n'));
  sensitiveHits += redactedScope.hits;
  fixedSections.push(`[执行范围]\n${clipText(redactedScope.text, 1_000)}`);

  const poolById = new Map<string, PoolMessage>();
  for (const entry of pool) poolById.set(entry.message.id, entry);

  // Trigger: must be a published human message in this conversation.
  let trigger: PoolMessage | undefined;
  if (input.triggerMessageId) {
    const candidate = poolById.get(input.triggerMessageId);
    if (candidate && candidate.kind === 'human') trigger = candidate;
    else setExclusion({ reason: candidate ? 'trigger_invalid' : 'trigger_missing', messageId: input.triggerMessageId });
  } else {
    setExclusion({ reason: 'trigger_missing', ref: 'trigger' });
  }

  // Reply chain: follow replyTo pointers backwards from the trigger.
  const replyChain: PoolMessage[] = [];
  const visited = new Set<string>();
  let cursor = trigger?.message.replyToMessageId;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const candidate = poolById.get(cursor);
    if (candidate) {
      replyChain.push(candidate);
      cursor = candidate.message.replyToMessageId;
      continue;
    }
    const raw = sameConversation.get(cursor);
    if (raw) {
      cursor = raw.message.replyToMessageId;
      continue;
    }
    setExclusion({ reason: 'reply_target_missing', messageId: cursor });
    break;
  }

  const mentionMessages = pool
    .filter(entry => entry.kind === 'human'
      && entry.message.id !== trigger?.message.id
      && (entry.message.mentionEmployeeIds ?? []).includes(targetEmployeeId))
    .sort((a, b) => b.index - a.index);

  // Watermark: human window starts after this agent's last published answer.
  let lastSelfIndex = -1;
  for (const entry of pool) {
    if (entry.kind === 'agent' && entry.message.senderEmployeeId === targetEmployeeId) {
      lastSelfIndex = Math.max(lastSelfIndex, entry.index);
    }
  }
  const windowHuman = pool.filter(entry => entry.kind === 'human' && entry.index > lastSelfIndex);
  const windowKept = windowHuman.slice(Math.max(0, windowHuman.length - maxWindowMessages));
  const windowOverflow = windowHuman.slice(0, Math.max(0, windowHuman.length - maxWindowMessages));

  const selectedIds = new Set<string>();
  const selection: SelectedMessage[] = [];
  const select = (entry: PoolMessage | undefined, source: ChatProjectionMessageSource): void => {
    if (!entry || selectedIds.has(entry.message.id)) return;
    selectedIds.add(entry.message.id);
    selection.push({ pool: entry, source });
  };
  select(trigger, 'trigger');
  for (const entry of replyChain) select(entry, 'reply_chain');
  for (const entry of mentionMessages) select(entry, 'mention');
  for (const entry of [...windowKept].reverse()) select(entry, 'human_window');

  const summaryCovered = windowOverflow.filter(entry => !selectedIds.has(entry.message.id));
  let summary: ChatProjectionSummaryRange | undefined;
  let summaryLine = '';
  if (summaryCovered.length > 0) {
    const ordered = summaryCovered.slice().sort((a, b) => a.index - b.index);
    const first = ordered[0]!;
    const last = ordered[ordered.length - 1]!;
    summary = { fromMessageId: first.message.id, toMessageId: last.message.id, count: ordered.length };
    summaryLine = `[消息摘要] 较早的 ${ordered.length} 条 human 消息（${first.message.id}..${last.message.id}）未逐条投递；来源范围保留以便回查。`;
  }

  // Render and budget candidates in priority order. The trigger travels in the
  // existing current-user block, so it stays out of the context-char budget.
  const prepared: BudgetedMessage[] = selection.map(item => {
    const redacted = redactMessage(item.pool.message);
    const sender = item.pool.kind === 'human'
      ? 'human'
      : `agent:${item.pool.message.senderEmployeeId ?? 'agent'}`;
    return {
      ...item,
      line: `[${sender} ${item.pool.message.id}] ${redacted.text}`,
      clipped: false,
    };
  });

  const fixedText = fixedSections.join('\n\n');
  const historyHeader = '[投影消息（按时间顺序）]';
  let usedChars = fixedText.length + 2 + historyHeader.length + 1;
  const summaryReserve = summaryLine ? summaryLine.length + 1 : 0;
  usedChars += summaryReserve;
  let budgetExceeded = usedChars > maxChars;
  let truncated = false;
  const budgetIncluded: BudgetedMessage[] = [];
  const droppedIds = new Set<string>();

  for (const item of prepared) {
    if (item.source === 'trigger') continue;
    const separator = budgetIncluded.length > 0 ? 1 : 0;
    const cost = separator + item.line.length;
    if (usedChars + cost <= maxChars) {
      usedChars += cost;
      budgetIncluded.push(item);
      continue;
    }
    const remaining = Math.max(0, maxChars - usedChars - separator);
    const prefix = `[${item.pool.kind === 'human' ? 'human' : `agent:${item.pool.message.senderEmployeeId ?? 'agent'}`} ${item.pool.message.id}] `;
    if (remaining > prefix.length + MIN_CLIPPED_MESSAGE_CHARS) {
      const redacted = redactMessage(item.pool.message);
      const clippedContent = clipText(redacted.text, Math.max(1, remaining - prefix.length));
      const line = `${prefix}${clippedContent}`;
      usedChars += separator + line.length;
      budgetIncluded.push({ ...item, line, clipped: true });
      truncated = true;
      budgetExceeded = true;
      continue;
    }
    droppedIds.add(item.pool.message.id);
    setExclusion({ reason: 'budget_exceeded', messageId: item.pool.message.id });
    truncated = true;
    budgetExceeded = true;
  }

  let summaryIncluded = false;
  if (summary) {
    if (fixedText.length + 2 + historyHeader.length + 1 + summaryLine.length + (budgetIncluded.length > 0 ? 1 : 0) <= maxChars) {
      summaryIncluded = true;
    } else {
      truncated = true;
      budgetExceeded = true;
    }
  }

  const includedMessageIds: string[] = [];
  const includedSourceById = new Map<string, { source: ChatProjectionMessageSource; clipped: boolean }>();
  if (trigger) {
    includedSourceById.set(trigger.message.id, { source: 'trigger', clipped: false });
  }
  for (const item of budgetIncluded) {
    includedSourceById.set(item.pool.message.id, { source: item.source, clipped: item.clipped });
  }
  for (const entry of pool) {
    if (includedSourceById.has(entry.message.id)) includedMessageIds.push(entry.message.id);
  }
  for (const entry of pool) {
    const meta = includedSourceById.get(entry.message.id);
    if (!meta) continue;
    included.push({
      kind: 'message',
      ref: entry.message.id,
      messageId: entry.message.id,
      source: meta.source,
      ...(meta.clipped ? { clipped: true } : {}),
    });
  }

  // Every remaining pool row gets an auditable exclusion reason.
  for (const entry of pool) {
    const id = entry.message.id;
    if (includedSourceById.has(id)) continue;
    if (droppedIds.has(id)) {
      setExclusion({ reason: 'budget_exceeded', messageId: id });
      continue;
    }
    if (entry.kind === 'agent' && entry.message.senderEmployeeId !== targetEmployeeId) {
      setExclusion({ reason: 'other_agent_message', messageId: id });
      continue;
    }
    if (summaryCovered.some(item => item.message.id === id)) {
      setExclusion({ reason: 'window_overflow', messageId: id });
      continue;
    }
    if (entry.index <= lastSelfIndex) {
      setExclusion({ reason: 'pre_watermark', messageId: id });
    } else {
      setExclusion({ reason: 'not_selected', messageId: id });
    }
  }
  // Deterministic display order: input order for message exclusions, then refs.
  const messageOrder = new Map<string, number>();
  for (let index = 0; index < rawMessages.length; index += 1) {
    const message = rawMessages[index];
    if (message) messageOrder.set(message.id, index);
  }
  const excluded = exclusionLog.slice().sort((a, b) => {
    const ao = a.messageId !== undefined ? (messageOrder.get(a.messageId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
    const bo = b.messageId !== undefined ? (messageOrder.get(b.messageId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return exclusionKey(a).localeCompare(exclusionKey(b));
  });

  if (summaryIncluded && summary) {
    included.push({ kind: 'summary', ref: `summary:${summary.fromMessageId}..${summary.toMessageId}` });
  }

  const historyLines = budgetIncluded.map(item => item.line);
  const historyParts: string[] = [];
  if (historyLines.length > 0) historyParts.push(historyLines.join('\n'));
  if (summaryIncluded && summaryLine) historyParts.push(summaryLine);
  const historyText = historyParts.join('\n');
  const contextParts = [...fixedSections];
  if (historyText) contextParts.push(`${historyHeader}\n${historyText}`);
  const contextText = contextParts.join('\n\n');

  let triggerText: string | undefined;
  if (trigger) {
    const redacted = redactMessage(trigger.message);
    triggerText = `[human ${trigger.message.id}] ${redacted.text}`;
  }
  const textParts = [contextText];
  if (triggerText) textParts.push(`[当前触发消息]\n${triggerText}`);
  const text = textParts.join('\n\n');

  const watermark: ChatProjectionWatermark = {
    version,
    maxChars,
    maxWindowMessages,
    usedChars: contextText.length,
    totalChars: text.length,
    chars: text.length,
    tokens: estimateTokens(text.length),
    includedMessageCount: includedMessageIds.length,
    windowHumanCount: windowHuman.length,
    summaryCount: summaryCovered.length,
    droppedMessages: droppedIds.size,
    budgetExceeded,
    truncated,
    excludedCount: excluded.length,
  };

  const manifest: ChatContextProjectionManifest = {
    projectionVersion: version,
    conversationId,
    targetEmployeeId,
    ...(trigger ? { triggerMessageId: trigger.message.id } : {}),
    includedMessageIds,
    included,
    excluded,
    ...(summary ? { summary } : {}),
    watermark,
    sensitiveHits,
  };

  return {
    projectionVersion: version,
    text,
    contextText,
    ...(triggerText ? { triggerText } : {}),
    historyText,
    manifest,
  };
}