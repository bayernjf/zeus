/**
 * Shared contracts of the chat turn service: tunables, dependency/input/result
 * shapes, error classes and the ACP fs/* helper. Split out of
 * `chat-turn-service.ts` so the runner class only carries behaviour; the
 * public symbols are re-exported from that module for existing importers.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, normalize, resolve } from 'node:path';
import type { spawn } from 'node:child_process';
import type { AcpPermissionOption } from './acp-client.js';
import type { ChatSkillInput, ChatTurnExecutor } from './chat-turn-exec.js';
import type { ChatProfileSnapshot } from './chat-identity.js';
import type { TurnRegistry } from './chat-turn-lifecycle.js';
import type { ChatPermissionDetail, ChatTurnEventHub } from './chat-stream.js';
import { canonicalizeForContainment, expandHomePath } from './chat-workspace.js';
import type {
  ChatEvent,
  ChatMessage,
  ChatSessionGeneration,
  ChatStore,
  ChatTurn,
  Conversation,
  TurnStatus,
} from './chat-store.js';
import type { Employee } from './roster.js';
import type {
  ChatProjectionAnchorInput,
  ChatProjectionParticipantInput,
  ChatProjectionWorkspaceInput,
} from './chat-context-projection.js';

/** Body text is flushed to the message row at least this often. */
export const FLUSH_INTERVAL_MS = 500;
/** …or as soon as this many characters have accumulated since the last flush. */
export const FLUSH_CHAR_THRESHOLD = 2000;
/** Wall-clock bound for a single attempt (matches the one-shot default). */
export const DEFAULT_TURN_TIMEOUT_MS = 10 * 60_000;
/**
 * M10b b1: how long a cancelled turn may keep running before the process group
 * is killed. `session/cancel` is cooperative, so a wedged agent must not be
 * able to ignore the stop request forever.
 */
export const DEFAULT_CANCEL_GRACE_MS = 5_000;
/**
 * M10c: a pending permission card that nobody answers expires after 5 minutes
 * and is answered as a rejection (design §2.5.2.4), so the conversation lock is
 * released instead of deadlocking forever.
 */
export const DEFAULT_PERMISSION_TTL_MS = 5 * 60_000;
/** CHAT-TG-04: bounded FIFO waiting list per conversation+agent. */
export const DEFAULT_AGENT_QUEUE_LIMIT = 5;

export interface ChatTurnServiceDeps {
  store: ChatStore;
  hub: ChatTurnEventHub;
  registry: TurnRegistry;
  /** Root of the per-turn scratch directories, e.g. `data/chat-runs`. */
  runsRoot: string;
  /**
   * Root of the private conversation workspaces, e.g. `<data>/chat-workspaces`.
   * Defaults to the sibling `chat-workspaces` of `runsRoot`.
   */
  workspacesRoot?: string | undefined;
  /** `ZEUS_WORKSPACE_ALLOWED_REPOS` reader; repo workspaces outside it are refused. */
  workspaceAllowedRepos?: (() => readonly string[]) | undefined;
  /** M10c: pending permission TTL in ms (default 5 minutes). */
  permissionTtlMs?: number | undefined;
  defaultRuntime: string;
  /** T0-M10d: ACP rate-limit fallback (new generation + rebuilt context). Empty disables. */
  fallbackRuntime?: string | undefined;
  /** One-shot executor for runtimes without an ACP command (auriga). */
  oneShotExecutor?: ChatTurnExecutor | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
  /** Extra env handed to the ACP process (board URL only; no operator token). */
  env?: (() => Record<string, string>) | undefined;
  /** ACP MCP servers attached to session/new and session/load|resume (board tools). */
  mcpServers?: (() => unknown[]) | undefined;
  /** Injection seam for tests; forwarded to the ACP client. */
  spawnImpl?: typeof spawn;
  /** M10b b1: grace period before a cancelled turn's process group is killed. */
  cancelGraceMs?: number | undefined;
  /** M10b b5: cap on turns running at once, all conversations (0/undefined = unlimited). */
  maxRunningTurns?: number | undefined;
  /** M10b b5: cap on turns running at once for one employee (0/undefined = unlimited). */
  maxRunningTurnsPerEmployee?: number | undefined;
  /** CHAT-TG-04: queued turns allowed per conversation+agent (default 5). */
  agentQueueLimit?: number | undefined;
  /** CHAT-TG-04: rehydrate a queued turn after restart. */
  resolveEmployee?: ((employeeId: string) => Employee | undefined) | undefined;
  /** CHAT-TG-04: rehydrate queued turn skills after restart. */
  resolveSkills?: ((skillIds: readonly string[]) => readonly ChatSkillInput[]) | undefined;
  /** CHAT-TG-05: task anchor + participant directory + scope snapshot for projection. */
  resolveProjectionContext?: ((conversation: Conversation, employeeId: string) => ChatProjectionContext | undefined) | undefined;
  /** CHAT-TG-05: optional task-group projection budget override (tests). */
  projectionMaxChars?: number | undefined;
  projectionWindowLimit?: number | undefined;
}

/** CHAT-TG-05: non-message inputs to the deterministic task-group projection. */
export interface ChatProjectionContext {
  anchor?: ChatProjectionAnchorInput | undefined;
  participants?: readonly ChatProjectionParticipantInput[] | undefined;
  workspace?: ChatProjectionWorkspaceInput | undefined;
}

/**
 * M10c: the conversation is bound to a repo that is no longer on the workspace
 * allow-list. Continuing would execute against a repo the operator removed;
 * the route answers a readable 409 asking to switch workspace.
 */
export class ChatWorkspaceNotAllowedError extends Error {
  constructor(
    readonly conversationId: string,
    readonly workspaceDir: string,
  ) {
    super(
      `conversation workspace is not in ZEUS_WORKSPACE_ALLOWED_REPOS: ${workspaceDir || '(unset)'}; choose another workspace before continuing`,
    );
    this.name = 'ChatWorkspaceNotAllowedError';
  }
}

/** M10c: result of switching a conversation's workspace (design §2.5.2.4). */
export type SwitchChatWorkspaceTarget =
  | { kind: 'private' }
  | { kind: 'repo'; repoPath: string };

export type SwitchChatWorkspaceResult =
  | {
      ok: true;
      conversation: Conversation;
      /** Present when the switch created a new ACP session generation. */
      generation?: ChatSessionGeneration | undefined;
      /** Present when the switch appended the audit/system message. */
      message?: ChatMessage | undefined;
    }
  | { ok: false; reason: 'not_found' | 'running' | 'not_allowed' };

/** T0-M10d: how one ACP attempt relates to a session generation. */
export interface AcpSessionPlan {
  generation: ChatSessionGeneration;
  /** Try `session/load` / `session/resume` on `generation.acpSessionId`. */
  resume: boolean;
  /** This attempt opens a new ACP session. */
  fresh: boolean;
  /** Fresh session that must carry the rebuilt recent transcript (reopen/fallback). */
  rebuildContext: boolean;
  profileSnapshot: ChatProfileSnapshot;
}

/** M10c: a permission card waiting for an answer (agent request or fs client service). */
export interface PendingAsk {
  permissionId: string;
  turnId: string;
  conversationId: string;
  attempt: number;
  eventId: string;
  toolCallId: string;
  options: AcpPermissionOption[];
  grantKey?: string | undefined;
  detail?: ChatPermissionDetail | undefined;
  kind: 'agent' | 'client';
  /** Client-service asks: replies to the ACP fs/* request with allowed/denied. */
  reply?: ((allowed: boolean) => void) | undefined;
  timer?: NodeJS.Timeout | undefined;
}

/** M10c: detailed outcome of answering a permission card. */
export type AnswerPermissionResult =
  | { ok: true; outcome: 'selected' | 'cancelled'; optionId?: string | undefined }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'already_resolved'; status?: string | undefined };

export type PersistChatEvent = (
  kind: 'thought' | 'tool_call' | 'tool_update' | 'permission',
  payload: unknown,
  status?: 'pending' | 'answered' | 'cancelled' | 'expired',
) => ChatEvent;

export interface CreateAskSpec {
  permissionId: string;
  toolCallId: string;
  options: AcpPermissionOption[];
  grantKey?: string | undefined;
  detail?: ChatPermissionDetail | undefined;
  kind: 'agent' | 'client';
  reply?: ((allowed: boolean) => void) | undefined;
}

export type CreateAsk = (spec: CreateAskSpec) => PendingAsk;

/** M10c: serve an ACP `fs/read_text_file` / `fs/write_text_file` inside the workspace. */
export function performFsRequest(
  method: 'fs/read_text_file' | 'fs/write_text_file',
  workspaceRoot: string,
  params: Record<string, unknown>,
): { ok: true; result: unknown } | { ok: false; message: string } {
  const rawPath = typeof params.path === 'string' ? params.path : '';
  const expanded = expandHomePath(rawPath.trim());
  const absolute = isAbsolute(expanded) ? normalize(expanded) : resolve(workspaceRoot, expanded);
  const target = canonicalizeForContainment(absolute);
  if (!target) return { ok: false, message: 'failed to resolve path' };
  try {
    if (method === 'fs/read_text_file') {
      let text = readFileSync(target, 'utf8');
      const line = typeof params.line === 'number' && Number.isFinite(params.line)
        ? Math.max(1, Math.trunc(params.line))
        : undefined;
      const limit = typeof params.limit === 'number' && Number.isFinite(params.limit)
        ? Math.max(0, Math.trunc(params.limit))
        : undefined;
      if (line !== undefined) {
        const rows = text.split('\n');
        const start = line - 1;
        text = rows.slice(start, limit !== undefined ? start + limit : undefined).join('\n');
      } else if (limit !== undefined) {
        text = text.split('\n').slice(0, limit).join('\n');
      }
      return { ok: true, result: { content: text } };
    }
    mkdirSync(dirname(target), { recursive: true });
    const content = typeof params.content === 'string' ? params.content : '';
    writeFileSync(target, content, 'utf8');
    return { ok: true, result: {} };
  } catch (error) {
    return { ok: false, message: `${method} failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * M10b b5: a new turn would exceed a configured concurrency cap. Nothing is
 * queued — the caller is told the cap and the current occupancy and can decide.
 */
export class ChatConcurrencyLimitError extends Error {
  constructor(
    readonly scope: 'global' | 'employee',
    readonly limit: number,
    readonly running: number,
    readonly employeeId?: string | undefined,
  ) {
    super(`chat concurrency limit reached (${scope}): ${running}/${limit}`);
    this.name = 'ChatConcurrencyLimitError';
  }
}

export type CancelTurnResult =
  | { ok: true; turn: ChatTurn }
  | { ok: false; reason: 'not_found' | 'not_running' };

/**
 * M10b b2: the settled statuses a turn may be retried from. `completed` stays
 * out — an answer that landed is never rewritten — and an un-settled turn is
 * still running, so there is nothing to retry yet.
 */
export const RETRYABLE_TURN_STATUSES: readonly TurnStatus[] = ['failed', 'cancelled', 'interrupted'];

export interface RetryChatTurnInput {
  employee?: Employee | undefined;
  systemPrompt?: string | undefined;
  /** Re-resolved from the turn's own `skillIdsJson` by the HTTP face. */
  skills: readonly ChatSkillInput[];
}

export type RetryTurnResult =
  | { ok: true; turn: ChatTurn }
  | { ok: false; reason: 'not_found' | 'not_retryable' | 'in_progress' | 'prompt_missing' };

export interface StartChatTurnInput {
  conversation: Conversation;
  employee?: Employee | undefined;
  systemPrompt?: string | undefined;
  skills: readonly ChatSkillInput[];
  history: readonly ChatMessage[];
  userText: string;
  senderPrincipalId?: string | undefined;
  senderEmployeeId?: string | undefined;
  /**
   * CHAT-TG-03: task-group turns reference an existing human message instead of
   * appending a second user row. Defaults to true for legacy Agent DM flows.
   */
  appendUserMessage?: boolean | undefined;
  triggerMessageId?: string | undefined;
  triggerPolicy?: 'manual' | 'mention' | 'reply' | undefined;
  /** Per-turn runtime override; falls back to the conversation's runtime. */
  runtimeId?: string | undefined;
  /** CHAT-TG-05: prompt-ready projected context block (task groups only). */
  projectionText?: string | undefined;
  /**
   * M10b b3: idempotency key, scoped to the conversation. A repeat with the
   * same key answers with the turn the first call created and starts nothing.
   */
  clientRequestId?: string | undefined;
}

export interface StartChatTurnResult {
  turn: ChatTurn;
  userMessage: ChatMessage;
  /** M10b b3: true when this call matched an existing turn and ran nothing. */
  duplicate?: boolean;
  /** CHAT-TG-04: true when the turn was appended to the bounded FIFO wait list. */
  queued?: boolean;
}

export class ChatQueueFullError extends Error {
  readonly code = 'AGENT_QUEUE_FULL';
  constructor(
    readonly conversationId: string,
    readonly employeeId: string,
    readonly limit: number,
  ) {
    super(`agent queue is full (${limit}) for ${conversationId}/${employeeId}`);
    this.name = 'ChatQueueFullError';
  }
}

/** A conversation already has one un-settled turn; the route maps this to 409. */
export class ChatTurnInProgressError extends Error {
  constructor(conversationId: string) {
    super(`conversation already has a running turn: ${conversationId}`);
    this.name = 'ChatTurnInProgressError';
  }
}

/**
 * The employee a turn would run for is not an active agent employee. The board
 * refuses the same case (`requireAgentEmployee`); a disabled employee used to
 * keep answering in chat because only the employee *list* looked at `status`.
 */
export class ChatEmployeeUnavailableError extends Error {
  constructor(employeeId: string, detail: string) {
    super(`employee cannot answer: ${detail} (${employeeId})`);
    this.name = 'ChatEmployeeUnavailableError';
  }
}
