/**
 * CHAT-UP-01: structured upgrade request contracts.
 *
 * An upgrade is always an explicit human action with a bounded source range,
 * a rationale and an idempotency key. The source snapshot freezes the selected
 * messages at request time so later target objects can trace back to the exact
 * evidence even if chat retention later trims rows.
 */
import { validateTaskDeadlineMs } from './execution/backoff.js';
import {
  CHAT_UPGRADE_KINDS,
  type ChatMessage,
  type ChatUpgrade,
  type ChatUpgradeDecision,
  type ChatUpgradeExecutionForm,
  type ChatUpgradeKind,
  type ChatUpgradeSourceSnapshot,
} from './chat-store.js';
import type { MemoryEvent } from '../../memory/types.js';
import type { Json } from './types.js';

export const CHAT_UPGRADE_IDEMPOTENCY_MAX_CHARS = 200;
export const CHAT_UPGRADE_RATIONALE_MAX_CHARS = 2_000;
export const CHAT_UPGRADE_SOURCE_MAX_MESSAGES = 100;
export const CHAT_UPGRADE_DECISION_MAX_ITEMS = 20;
export const CHAT_UPGRADE_DECISION_ITEM_MAX_CHARS = 500;
export const CHAT_UPGRADE_EXECUTION_TEXT_MAX_CHARS = 2000;
export const CHAT_UPGRADE_EXECUTION_TITLE_MAX_CHARS = 200;
export const CHAT_UPGRADE_EXECUTION_REPO_MAX_CHARS = 500;

export interface ChatUpgradeDecisionActor {
  principalId: string;
  employeeId: string;
  username: string;
}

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
  decision?: ChatUpgradeDecision | undefined;
}

export type ChatUpgradeParseErrorCode =
  | 'CHAT_UPGRADE_KIND_INVALID'
  | 'CHAT_UPGRADE_IDEMPOTENCY_INVALID'
  | 'CHAT_UPGRADE_RATIONALE_INVALID'
  | 'CHAT_UPGRADE_SOURCE_INVALID'
  | 'CHAT_UPGRADE_DECISION_INVALID';

export type ParseChatUpgradeRequestResult =
  | { ok: true; value: ParsedChatUpgradeRequest }
  | { ok: false; code: ChatUpgradeParseErrorCode; message: string };

function isUpgradeKind(value: unknown): value is ChatUpgradeKind {
  return typeof value === 'string' && (CHAT_UPGRADE_KINDS as readonly string[]).includes(value);
}

function parseDecisionChoiceList(
  raw: unknown,
  field: 'chosen' | 'rejected',
): { ok: true; values: string[] } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, values: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, message: `${field} must be an array of strings` };
  }
  if (raw.length > CHAT_UPGRADE_DECISION_MAX_ITEMS) {
    return { ok: false, message: `${field} must contain at most ${CHAT_UPGRADE_DECISION_MAX_ITEMS} items` };
  }
  const values: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      return { ok: false, message: `${field} must contain non-empty strings` };
    }
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > CHAT_UPGRADE_DECISION_ITEM_MAX_CHARS) {
      return { ok: false, message: `${field} items must be 1-${CHAT_UPGRADE_DECISION_ITEM_MAX_CHARS} characters` };
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      values.push(trimmed);
    }
  }
  return { ok: true, values };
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

  let decision: ChatUpgradeDecision | undefined;
  if (kind === 'decision') {
    const chosen = parseDecisionChoiceList(body.chosen, 'chosen');
    if (!chosen.ok) {
      return { ok: false, code: 'CHAT_UPGRADE_DECISION_INVALID', message: chosen.message };
    }
    const rejected = parseDecisionChoiceList(body.rejected, 'rejected');
    if (!rejected.ok) {
      return { ok: false, code: 'CHAT_UPGRADE_DECISION_INVALID', message: rejected.message };
    }
    if (chosen.values.length === 0 && rejected.values.length === 0) {
      return {
        ok: false,
        code: 'CHAT_UPGRADE_DECISION_INVALID',
        message: 'chosen or rejected must contain at least one statement',
      };
    }
    const rejectedSet = new Set(rejected.values);
    const overlap = chosen.values.filter(item => rejectedSet.has(item));
    if (overlap.length > 0) {
      return {
        ok: false,
        code: 'CHAT_UPGRADE_DECISION_INVALID',
        message: `chosen and rejected cannot overlap: ${overlap.join(', ')}`,
      };
    }
    decision = { chosen: chosen.values, rejected: rejected.values };
  }

  return {
    ok: true,
    value: {
      kind,
      messageIds,
      rationale,
      idempotencyKey,
      ...(decision ? { decision } : {}),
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
  request: Pick<ParsedChatUpgradeRequest, 'kind' | 'messageIds' | 'rationale'> & {
    decision?: ChatUpgradeDecision | undefined;
  },
): boolean {
  if (existing.kind !== request.kind || existing.rationale !== request.rationale) return false;
  if (existing.messageIds.length !== request.messageIds.length) return false;
  const existingIds = [...existing.messageIds].sort();
  const requestIds = [...request.messageIds].sort();
  if (!existingIds.every((id, index) => id === requestIds[index])) return false;
  if (existing.kind === 'decision') {
    const existingDecision = existing.decision ?? { chosen: [], rejected: [] };
    const requestDecision = request.decision ?? { chosen: [], rejected: [] };
    const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index]);
    if (!sameList(existingDecision.chosen, requestDecision.chosen)
      || !sameList(existingDecision.rejected, requestDecision.rejected)) return false;
  }
  return true;
}

export interface ChatUpgradeDecisionProposal {
  version: 1;
  source: 'chat_task_group';
  conversationId: string;
  upgradeId: string;
  title: string;
  chosen: string[];
  rejected: string[];
  rationale: string;
  actor: ChatUpgradeDecisionActor;
  sourceMessageIds: string[];
  sourceSnapshot: ChatUpgradeSourceSnapshot;
  decidedAt: string;
}

/** Build the structured DecisionRecord proposal; it is never an auto-summary of chat text. */
export function buildChatDecisionProposal(input: {
  upgrade: ChatUpgrade;
  conversationTitle: string;
  actor: ChatUpgradeDecisionActor;
}): ChatUpgradeDecisionProposal {
  const decision = input.upgrade.decision;
  if (!decision) throw new Error('decision upgrade is missing chosen/rejected payload');
  return {
    version: 1,
    source: 'chat_task_group',
    conversationId: input.upgrade.conversationId,
    upgradeId: input.upgrade.id,
    title: input.conversationTitle,
    chosen: [...decision.chosen],
    rejected: [...decision.rejected],
    rationale: input.upgrade.rationale,
    actor: { ...input.actor },
    sourceMessageIds: [...input.upgrade.messageIds],
    sourceSnapshot: input.upgrade.sourceSnapshot,
    decidedAt: input.upgrade.createdAt,
  };
}

/** Build a deterministic decision-memory event mirroring the Meeting settle path. */
export function chatDecisionMemoryEvent(input: {
  upgrade: ChatUpgrade;
  decisionId: string;
  conversationTitle: string;
  actor: ChatUpgradeDecisionActor;
  dataDomainId?: string | undefined;
}): MemoryEvent {
  const decision = input.upgrade.decision;
  if (!decision) throw new Error('decision upgrade is missing chosen/rejected payload');
  const dataDomainId = input.dataDomainId ?? 'personal';
  return {
    eventId: `chat-decision:${input.upgrade.conversationId}:${input.upgrade.id}:${input.decisionId}`,
    dataDomainId,
    runId: `chat-upgrade-${input.upgrade.id}`,
    source: { agentId: 'chat', taskId: input.upgrade.conversationId },
    kind: 'claim',
    content: {
      subject: input.conversationTitle,
      predicate: 'chat-decision',
      object: {
        conversationId: input.upgrade.conversationId,
        upgradeId: input.upgrade.id,
        decisionId: input.decisionId,
        chosen: [...decision.chosen],
        rejected: [...decision.rejected],
        rationale: input.upgrade.rationale,
        decidedBy: input.actor.employeeId,
        actor: { ...input.actor },
        decidedAt: input.upgrade.createdAt,
        sourceMessageIds: [...input.upgrade.messageIds],
      },
      category: 'decision',
    },
    refs: [
      `chat:${input.upgrade.conversationId}`,
      `chat-upgrade:${input.upgrade.id}`,
      `decision:${input.decisionId}`,
      ...input.upgrade.messageIds.map(id => `chat-message:${id}`),
    ],
    confidence: 1,
    occurredAt: input.upgrade.createdAt,
  };
}

function parseExecutionTextField(
  record: Record<string, unknown>,
  fields: string[],
  label: string,
  maxChars: number,
  required: boolean,
): { ok: true; value: string | undefined } | { ok: false; message: string } {
  let present: unknown;
  let usedField: string | undefined;
  for (const field of fields) {
    if (record[field] !== undefined && record[field] !== null) {
      if (present !== undefined && record[field] !== present) {
        return { ok: false, message: `${fields.join(' / ')} conflict for ${label}` };
      }
      present = record[field];
      usedField = field;
    }
  }
  if (present === undefined) {
    if (!required) return { ok: true, value: undefined };
    return { ok: false, message: `${usedField ?? fields[0]} is required for execution confirmation (${label})` };
  }
  if (typeof present !== 'string') {
    return { ok: false, message: `${fields[0]} must be a non-empty string` };
  }
  const trimmed = present.trim();
  if (!trimmed) {
    if (!required) return { ok: true, value: undefined };
    return { ok: false, message: `${fields[0]} must be a non-empty string` };
  }
  if (trimmed.length > maxChars) {
    return { ok: false, message: `${fields[0]} must be at most ${maxChars} characters` };
  }
  return { ok: true, value: trimmed };
}

/** CHAT-UP-04: parse the explicit human confirmation form for an execution upgrade. */
export function parseChatExecutionConfirmation(
  raw: unknown,
): { ok: true; value: ChatUpgradeExecutionForm } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'execution confirmation must be a JSON object' };
  }
  const record = raw as Record<string, unknown>;
  const title = parseExecutionTextField(record, ['title'], 'title', CHAT_UPGRADE_EXECUTION_TITLE_MAX_CHARS, false);
  if (!title.ok) return title;
  const goal = parseExecutionTextField(record, ['goal'], 'goal', CHAT_UPGRADE_EXECUTION_TEXT_MAX_CHARS, true);
  if (!goal.ok) return goal;
  const constraints = parseExecutionTextField(record, ['constraints'], 'constraints', CHAT_UPGRADE_EXECUTION_TEXT_MAX_CHARS, true);
  if (!constraints.ok) return constraints;
  const acceptance = parseExecutionTextField(
    record, ['acceptance', 'acceptanceCriteria'], 'acceptance', CHAT_UPGRADE_EXECUTION_TEXT_MAX_CHARS, true,
  );
  if (!acceptance.ok) return acceptance;
  const assignee = parseExecutionTextField(
    record, ['assigneeEmployeeId', 'employeeId'], 'assigneeEmployeeId', 200, true,
  );
  if (!assignee.ok) return assignee;
  const workspaceRepo = parseExecutionTextField(
    record, ['workspaceRepo', 'baseRepo'], 'workspaceRepo', CHAT_UPGRADE_EXECUTION_REPO_MAX_CHARS, false,
  );
  if (!workspaceRepo.ok) return workspaceRepo;
  const rawDeadline = record.deadlineMs;
  let deadlineMs: number | undefined;
  if (rawDeadline !== undefined && rawDeadline !== null && rawDeadline !== '') {
    const num = typeof rawDeadline === 'number' ? rawDeadline : (typeof rawDeadline === 'string' && rawDeadline.trim() ? Number(rawDeadline) : NaN);
    const problem = validateTaskDeadlineMs(num);
    if (problem) return { ok: false, message: problem };
    deadlineMs = num;
  }
  return {
    ok: true,
    value: {
      ...(title.value ? { title: title.value } : {}),
      goal: goal.value!,
      constraints: constraints.value!,
      acceptance: acceptance.value!,
      assigneeEmployeeId: assignee.value!,
      ...(workspaceRepo.value ? { workspaceRepo: workspaceRepo.value } : {}),
      ...(deadlineMs !== undefined ? { deadlineMs } : {}),
    },
  };
}

export function sameChatExecutionForm(a: ChatUpgradeExecutionForm, b: ChatUpgradeExecutionForm): boolean {
  return (a.title ?? '') === (b.title ?? '')
    && a.goal === b.goal
    && a.constraints === b.constraints
    && a.acceptance === b.acceptance
    && a.assigneeEmployeeId === b.assigneeEmployeeId
    && (a.workspaceRepo ?? '') === (b.workspaceRepo ?? '')
    && (a.deadlineMs ?? 0) === (b.deadlineMs ?? 0);
}

/**
 * CHAT-UP-04: build the OrgTask payload. The chat upgrade only records the
 * human-confirmed form and provenance; task state stays owned by OrgService.
 */
export function buildChatExecutionTaskPayload(input: {
  upgrade: Pick<ChatUpgrade, 'id' | 'conversationId' | 'rationale' | 'messageIds'>;
  form: ChatUpgradeExecutionForm;
  conversationTitle: string;
  actor: ChatUpgradeDecisionActor;
}): Json {
  return {
    source: 'chat_task_group',
    conversationId: input.upgrade.conversationId,
    upgradeId: input.upgrade.id,
    conversationTitle: input.conversationTitle,
    goal: input.form.goal,
    constraints: input.form.constraints,
    acceptance: input.form.acceptance,
    assigneeEmployeeId: input.form.assigneeEmployeeId,
    ...(input.form.workspaceRepo ? { workspaceRepo: input.form.workspaceRepo } : {}),
    ...(input.form.deadlineMs ? { deadlineMs: input.form.deadlineMs } : {}),
    rationale: input.upgrade.rationale,
    actor: {
      principalId: input.actor.principalId,
      employeeId: input.actor.employeeId,
      username: input.actor.username,
    },
    sourceMessageIds: [...input.upgrade.messageIds],
  };
}
