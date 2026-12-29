/**
 * CHAT-UP-01: structured upgrade request contracts.
 *
 * An upgrade is always an explicit human action with a bounded source range,
 * a rationale and an idempotency key. The source snapshot freezes the selected
 * messages at request time so later target objects can trace back to the exact
 * evidence even if chat retention later trims rows.
 */
import {
  CHAT_UPGRADE_KINDS,
  type ChatMessage,
  type ChatUpgrade,
  type ChatUpgradeKind,
  type ChatUpgradeSourceSnapshot,
} from './chat-store.js';

export const CHAT_UPGRADE_IDEMPOTENCY_MAX_CHARS = 200;
export const CHAT_UPGRADE_RATIONALE_MAX_CHARS = 2_000;
export const CHAT_UPGRADE_SOURCE_MAX_MESSAGES = 100;

export interface ChatUpgradeMeetingDraft {
  speakerId: string;
  kind: 'human' | 'agent';
  claims: Array<{
    text: string;
    evidence: Array<{ kind: 'reference'; ref: string; note: string }>;
  }>;
}

/** Deterministic Meeting id derived from the upgrade id so retries reuse it. */
export function meetingIdForChatUpgrade(upgradeId: string): string {
  const normalized = upgradeId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `mtg-${normalized || 'upgrade'}`.slice(0, 64);
}

/**
 * Map frozen chat source messages to Meeting round-1 proposal drafts. The
 * Meeting protocol remains the only writer of utterances/claims; each claim's
 * evidence ref points back to the originating chat conversation and message.
 */
export function meetingDraftsFromChatUpgrade(upgrade: ChatUpgrade): ChatUpgradeMeetingDraft[] {
  return upgrade.sourceSnapshot.messages.map(message => ({
    speakerId: message.senderEmployeeId ?? message.senderPrincipalId ?? `chat-${message.id}`,
    kind: message.senderKind === 'agent' ? 'agent' : 'human',
    claims: [{
      text: message.content,
      evidence: [{
        kind: 'reference',
        ref: `chat:${upgrade.conversationId}:message:${message.id}`,
        note: `seq ${message.seq}`,
      }],
    }],
  }));
}

export interface ParsedChatUpgradeRequest {
  kind: ChatUpgradeKind;
  messageIds: string[];
  rationale: string;
  idempotencyKey: string;
}

export type ChatUpgradeParseErrorCode =
  | 'CHAT_UPGRADE_KIND_INVALID'
  | 'CHAT_UPGRADE_IDEMPOTENCY_INVALID'
  | 'CHAT_UPGRADE_RATIONALE_INVALID'
  | 'CHAT_UPGRADE_SOURCE_INVALID';

export type ParseChatUpgradeRequestResult =
  | { ok: true; value: ParsedChatUpgradeRequest }
  | { ok: false; code: ChatUpgradeParseErrorCode; message: string };

function isUpgradeKind(value: unknown): value is ChatUpgradeKind {
  return typeof value === 'string' && (CHAT_UPGRADE_KINDS as readonly string[]).includes(value);
}

/**
 * Parse and normalize a structured upgrade request. `headerKey` is the
 * optional `Idempotency-Key` header; when both body and header are present
 * they must agree so a retrying client cannot silently switch keys.
 */
export function parseChatUpgradeRequest(
  body: Record<string, unknown>,
  headerKey?: string | undefined,
): ParseChatUpgradeRequestResult {
  const kind = body.kind;
  if (!isUpgradeKind(kind)) {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_KIND_INVALID',
      message: `kind must be one of: ${CHAT_UPGRADE_KINDS.join(', ')}`,
    };
  }

  const rawBodyKey = body.idempotencyKey;
  if (rawBodyKey !== undefined && rawBodyKey !== null && typeof rawBodyKey !== 'string') {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_IDEMPOTENCY_INVALID',
      message: `idempotencyKey must be 1-${CHAT_UPGRADE_IDEMPOTENCY_MAX_CHARS} characters`,
    };
  }
  const bodyKey = typeof rawBodyKey === 'string' ? rawBodyKey.trim() : undefined;
  const rawHeaderKey = headerKey?.trim();
  const normalizedHeaderKey = rawHeaderKey ? rawHeaderKey : undefined;
  if (typeof rawBodyKey === 'string' && bodyKey === '') {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_IDEMPOTENCY_INVALID',
      message: `idempotencyKey must be 1-${CHAT_UPGRADE_IDEMPOTENCY_MAX_CHARS} characters`,
    };
  }
  if (bodyKey && normalizedHeaderKey && bodyKey !== normalizedHeaderKey) {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_IDEMPOTENCY_INVALID',
      message: 'idempotencyKey body and Idempotency-Key header must match',
    };
  }
  const idempotencyKey = bodyKey ?? normalizedHeaderKey;
  if (!idempotencyKey || idempotencyKey.length > CHAT_UPGRADE_IDEMPOTENCY_MAX_CHARS) {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_IDEMPOTENCY_INVALID',
      message: `idempotencyKey must be 1-${CHAT_UPGRADE_IDEMPOTENCY_MAX_CHARS} characters`,
    };
  }

  const rationaleRaw = body.rationale;
  const rationale = typeof rationaleRaw === 'string' ? rationaleRaw.trim() : '';
  if (!rationale || rationale.length > CHAT_UPGRADE_RATIONALE_MAX_CHARS) {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_RATIONALE_INVALID',
      message: `rationale must be 1-${CHAT_UPGRADE_RATIONALE_MAX_CHARS} characters`,
    };
  }

  const messageIdsRaw = body.messageIds;
  if (!Array.isArray(messageIdsRaw) || messageIdsRaw.length === 0
    || messageIdsRaw.length > CHAT_UPGRADE_SOURCE_MAX_MESSAGES) {
    return {
      ok: false,
      code: 'CHAT_UPGRADE_SOURCE_INVALID',
      message: `messageIds must contain 1-${CHAT_UPGRADE_SOURCE_MAX_MESSAGES} message ids`,
    };
  }
  const messageIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of messageIdsRaw) {
    if (typeof raw !== 'string' || raw.trim() === '') {
      return {
        ok: false,
        code: 'CHAT_UPGRADE_SOURCE_INVALID',
        message: 'messageIds must contain non-empty strings',
      };
    }
    const id = raw.trim();
    if (!seen.has(id)) {
      seen.add(id);
      messageIds.push(id);
    }
  }

  return {
    ok: true,
    value: {
      kind,
      messageIds,
      rationale,
      idempotencyKey,
    },
  };
}

/** Freeze the selected messages into a deterministic, traceable source snapshot. */
export function buildChatUpgradeSourceSnapshot(input: {
  conversationId: string;
  messages: readonly ChatMessage[];
  capturedAt: string;
  anchor?: { kind: string; objectId: string } | undefined;
}): ChatUpgradeSourceSnapshot {
  const ordered = [...input.messages].sort((a, b) =>
    (a.seq ?? 0) - (b.seq ?? 0)
    || a.createdAt.localeCompare(b.createdAt)
    || a.id.localeCompare(b.id));
  const messages = ordered.map(message => ({
    id: message.id,
    seq: message.seq ?? 0,
    role: message.role,
    senderKind: message.senderKind ?? (message.role === 'user' ? 'operator' : message.role),
    ...(message.senderPrincipalId !== undefined ? { senderPrincipalId: message.senderPrincipalId } : {}),
    ...(message.senderEmployeeId !== undefined ? { senderEmployeeId: message.senderEmployeeId } : {}),
    ...(message.replyToMessageId !== undefined ? { replyToMessageId: message.replyToMessageId } : {}),
    ...(message.mentionEmployeeIds && message.mentionEmployeeIds.length > 0
      ? { mentionEmployeeIds: [...message.mentionEmployeeIds] }
      : {}),
    content: message.content,
    createdAt: message.createdAt,
  }));
  return {
    version: 1,
    conversationId: input.conversationId,
    capturedAt: input.capturedAt,
    messageIds: messages.map(message => message.id),
    messages,
    ...(input.anchor ? { anchor: { ...input.anchor } } : {}),
  };
}

/** Idempotent replay is the same request only when kind, rationale and source set agree. */
export function sameChatUpgradeRequest(
  existing: ChatUpgrade,
  request: Pick<ParsedChatUpgradeRequest, 'kind' | 'messageIds' | 'rationale'>,
): boolean {
  if (existing.kind !== request.kind || existing.rationale !== request.rationale) return false;
  if (existing.messageIds.length !== request.messageIds.length) return false;
  const existingIds = [...existing.messageIds].sort();
  const requestIds = [...request.messageIds].sort();
  return existingIds.every((id, index) => id === requestIds[index]);
}
