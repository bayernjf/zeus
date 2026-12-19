/**
 * T0-M10a a4: the streaming turn runner.
 *
 * `startTurn` creates the turn + user message, registers the turn as the
 * conversation's single-flight, and fires the attempt in the background. The
 * attempt publishes `status`/`delta`/`done`/`error` (and `thought`/`tool`/
 * `permission`) to the `ChatTurnEventHub` for the SSE face, and drives the
 * `ChatTurnLifecycle` so the durable rows stay consistent with what the client
 * saw. Body text is throttled to `messages.content`; non-body events land in
 * `chat_events` immediately (they are low-frequency).
 *
 * ACP-capable runtimes stream token-by-token; a runtime without an ACP command
 * (auriga) falls back to the one-shot executor, buffered into a single delta so
 * the non-streaming path still answers through the same turn service.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import type { spawn } from 'node:child_process';
import {
  AcpClient,
  AcpError,
  probeCapabilities,
  type AcpChatEvent,
  type AcpContentBlock,
  type AcpPermissionOption,
  type AcpResumeParams,
  type AcpServerRequestReply,
  type AcpSystemPrompt,
} from './acp-client.js';
import { isAcpRuntime, resolveAcpRuntimeCommand } from './acp-runtime.js';
import {
  ChatRateLimited,
  buildChatHistorySection,
  buildChatSkillsSection,
  type ChatSkillInput,
  type ChatTurnExecutor,
} from './chat-turn-exec.js';
import {
  buildChatIdentityText,
  buildIdentityContextBlock,
  createChatProfileSnapshot,
  hashChatIdentity,
  parseProfileSnapshot,
  serializeProfileSnapshot,
  type ChatProfileSnapshot,
} from './chat-identity.js';
import { describeRateLimit, detectRateLimit } from '../../execution/apollo/agent-runtime/rate-limit.js';
import { classifyRunFailure } from './run-failure.js';
import { CANCELLED_TURN_NOTE, ChatTurnLifecycle, type TurnRegistry } from './chat-turn-lifecycle.js';
import type { ChatPermissionDetail, ChatTurnEventHub } from './chat-stream.js';
import {
  PRIVATE_WORKSPACE_LABEL,
  buildChatChildEnv,
  canonicalizeForContainment,
  classifyWorkspacePath,
  ensurePrivateChatWorkspace,
  expandHomePath,
  resolveAllowedRepo,
  workspaceLabelFor,
  type ChatWorkspaceKind,
} from './chat-workspace.js';
import {
  chooseAllowOnceOption,
  chooseAllowSessionOption,
  chooseRejectOption,
  evaluatePermissionRequest,
  extractCommand,
  extractPaths,
  permissionGrantKey,
} from './chat-permission-policy.js';
import type {
  ChatEvent,
  ChatMessage,
  ChatSessionGeneration,
  ChatStore,
  ChatTurn,
  ChatTurnAttempt,
  Conversation,
  TurnStatus,
} from './chat-store.js';
import type { Employee } from './roster.js';

/** Body text is flushed to the message row at least this often. */
const FLUSH_INTERVAL_MS = 500;
/** …or as soon as this many characters have accumulated since the last flush. */
const FLUSH_CHAR_THRESHOLD = 2000;
/** Wall-clock bound for a single attempt (matches the one-shot default). */
const DEFAULT_TURN_TIMEOUT_MS = 10 * 60_000;
/**
 * M10b b1: how long a cancelled turn may keep running before the process group
 * is killed. `session/cancel` is cooperative, so a wedged agent must not be
 * able to ignore the stop request forever.
 */
const DEFAULT_CANCEL_GRACE_MS = 5_000;
/**
 * M10c: a pending permission card that nobody answers expires after 5 minutes
 * and is answered as a rejection (design §2.5.2.4), so the conversation lock is
 * released instead of deadlocking forever.
 */
const DEFAULT_PERMISSION_TTL_MS = 5 * 60_000;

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
interface AcpSessionPlan {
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
interface PendingAsk {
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

type PersistChatEvent = (
  kind: 'thought' | 'tool_call' | 'tool_update' | 'permission',
  payload: unknown,
  status?: 'pending' | 'answered' | 'cancelled' | 'expired',
) => ChatEvent;

interface CreateAskSpec {
  permissionId: string;
  toolCallId: string;
  options: AcpPermissionOption[];
  grantKey?: string | undefined;
  detail?: ChatPermissionDetail | undefined;
  kind: 'agent' | 'client';
  reply?: ((allowed: boolean) => void) | undefined;
}

type CreateAsk = (spec: CreateAskSpec) => PendingAsk;

/** M10c: serve an ACP `fs/read_text_file` / `fs/write_text_file` inside the workspace. */
function performFsRequest(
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
  /** Per-turn runtime override; falls back to the conversation's runtime. */
  runtimeId?: string | undefined;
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

export class ChatTurnService {
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly cancelGraceMs: number;
  private readonly workspacesRoot: string;
  private readonly permissionTtlMs: number;
  private readonly lifecycle: ChatTurnLifecycle;
  /**
   * M10b b1: turns an operator stopped. The registry entry is torn down in the
   * attempt's `finally`, i.e. *before* the failure path runs, so the stop intent
   * has to outlive the registry - otherwise a killed cancelled turn settles as
   * a crash. Entries are dropped when the turn settles.
   */
  private readonly cancelledTurnIds = new Set<string>();
  /**
   * M10c: "allow for this session" grants, keyed by conversation. Bound to the
   * current execution context: cleared on a workspace switch, a retry/new ACP
   * session and (naturally) a new conversation.
   */
  private readonly sessionGrants = new Map<string, Set<string>>();
  /** M10c: pending permission cards (agent requests + fs client-service asks). */
  private readonly pendingAsks = new Map<string, PendingAsk>();

  constructor(private readonly deps: ChatTurnServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.cancelGraceMs = deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS;
    this.permissionTtlMs = deps.permissionTtlMs ?? DEFAULT_PERMISSION_TTL_MS;
    this.workspacesRoot = deps.workspacesRoot ?? join(dirname(deps.runsRoot), 'chat-workspaces');
    this.lifecycle = new ChatTurnLifecycle({ store: deps.store, now: this.now });
  }

  /** Single-flight: one un-settled turn per conversation. */
  hasRunningTurn(conversationId: string): boolean {
    return this.deps.registry.hasRunningTurn(conversationId);
  }

  /**
   * a5/M10c: answer a pending permission card on a running turn.
   *
   * First-answer-wins is enforced by the conditional `chat_events` update
   * (`WHERE status='pending'`): a second tab or a late click gets
   * `already_resolved` and never reaches the ACP client again. `scope='session'`
   * records a grant for the conversation's current execution context; the
   * grant is cleared by a workspace switch or a retry.
   */
  answerPermissionDetailed(
    turnId: string,
    permissionId: string,
    outcome: 'selected' | 'cancelled',
    optionId?: string,
    scope?: 'once' | 'session',
  ): AnswerPermissionResult {
    const ask = this.pendingAsks.get(permissionId);
    if (!ask || ask.turnId !== turnId) {
      // The ask was already resolved and dropped from the in-memory map. Look
      // it up in `chat_events` so a second tab gets `already_resolved` (409)
      // instead of a misleading 404.
      const resolved = this.findPermissionEvent(turnId, permissionId);
      if (resolved && resolved.status && resolved.status !== 'pending') {
        return { ok: false, reason: 'already_resolved', status: resolved.status };
      }
      return { ok: false, reason: 'not_found' };
    }
    const current = this.deps.store.getEvent(ask.eventId);
    if (current && current.status !== 'pending') {
      return { ok: false, reason: 'already_resolved', ...(current.status ? { status: current.status } : {}) };
    }
    let resolvedOptionId = optionId;
    if (outcome === 'selected') {
      if (scope === 'session') {
        resolvedOptionId = resolvedOptionId
          ?? chooseAllowSessionOption(ask.options)?.optionId
          ?? chooseAllowOnceOption(ask.options)?.optionId;
        if (ask.grantKey) this.rememberGrant(ask.conversationId, ask.grantKey);
      } else {
        resolvedOptionId = resolvedOptionId
          ?? chooseAllowOnceOption(ask.options)?.optionId
          ?? ask.options[0]?.optionId;
      }
    }
    const status = outcome === 'selected' ? 'answered' : 'cancelled';
    const changed = this.deps.store.resolvePendingEvent(ask.eventId, {
      status,
      answeredAt: this.now().toISOString(),
    });
    if (!changed) {
      const latest = this.deps.store.getEvent(ask.eventId);
      return { ok: false, reason: 'already_resolved', ...(latest?.status ? { status: latest.status } : {}) };
    }
    this.finishAsk(ask, outcome, resolvedOptionId, status);
    return { ok: true, outcome, ...(resolvedOptionId ? { optionId: resolvedOptionId } : {}) };
  }

  /** Backwards-compatible boolean wrapper (M10a a5 callers and tests). */
  answerPermission(turnId: string, permissionId: string, outcome: 'selected' | 'cancelled', optionId?: string): boolean {
    const result = this.answerPermissionDetailed(turnId, permissionId, outcome, optionId);
    return result.ok;
  }

  /** Complete one pending ask: clear timer, drop bookkeeping, reply, publish status. */
  private finishAsk(
    ask: PendingAsk,
    outcome: 'selected' | 'cancelled',
    optionId?: string,
    statusOverride?: string,
  ): void {
    if (ask.timer) clearTimeout(ask.timer);
    this.pendingAsks.delete(ask.permissionId);
    this.deps.registry.forgetPermission(ask.turnId, ask.permissionId);
    if (ask.kind === 'client') {
      ask.reply?.(outcome === 'selected');
    } else {
      this.deps.registry.answerPermission(ask.turnId, ask.permissionId, outcome, optionId);
    }
    const status = statusOverride ?? (outcome === 'selected' ? 'answered' : 'cancelled');
    this.deps.hub.publish(ask.turnId, {
      type: 'permission',
      turnId: ask.turnId,
      attempt: ask.attempt,
      permissionId: ask.permissionId,
      toolCallId: ask.toolCallId,
      options: ask.options,
      status,
      ...(ask.detail ? { detail: ask.detail } : {}),
    });
  }

  /** TTL reached with no answer: reject the request and record `expired`. */
  private expireAsk(ask: PendingAsk): void {
    if (!this.pendingAsks.has(ask.permissionId)) return;
    const changed = this.deps.store.resolvePendingEvent(ask.eventId, {
      status: 'expired',
      answeredAt: this.now().toISOString(),
    });
    if (!changed) return;
    this.finishAsk(ask, 'cancelled', undefined, 'expired');
  }

  /** Cancel every still-pending ask of one turn (stop, crash, teardown). */
  private cancelPendingAsksForTurn(turnId: string, status: 'cancelled' | 'expired' = 'cancelled'): void {
    for (const ask of [...this.pendingAsks.values()]) {
      if (ask.turnId !== turnId) continue;
      const changed = this.deps.store.resolvePendingEvent(ask.eventId, {
        status,
        answeredAt: this.now().toISOString(),
      });
      if (changed) this.finishAsk(ask, 'cancelled', undefined, status);
      else {
        if (ask.timer) clearTimeout(ask.timer);
        this.pendingAsks.delete(ask.permissionId);
      }
    }
  }

  private rememberGrant(conversationId: string, grantKey: string): void {
    let set = this.sessionGrants.get(conversationId);
    if (!set) {
      set = new Set();
      this.sessionGrants.set(conversationId, set);
    }
    set.add(grantKey);
  }

  private hasGrant(conversationId: string, grantKey: string | undefined): boolean {
    return grantKey !== undefined && (this.sessionGrants.get(conversationId)?.has(grantKey) ?? false);
  }

  /** Find the stored permission row for a permissionId (used for late answers). */
  private findPermissionEvent(turnId: string, permissionId: string): ChatEvent | undefined {
    for (const event of this.deps.store.listEvents(turnId)) {
      if (event.kind !== 'permission') continue;
      try {
        const payload = JSON.parse(event.payloadJson) as { permissionId?: unknown };
        if (payload.permissionId === permissionId) return event;
      } catch {
        // Malformed payload: keep scanning.
      }
    }
    return undefined;
  }

  /** Resolve the runtime for a turn (no fallback yet; that lands in a6). */
  resolveRuntime(input: StartChatTurnInput): string {
    return (input.runtimeId ?? input.conversation.runtimeId ?? '').trim() || this.deps.defaultRuntime;
  }

  /**
   * M10b b1: stop a running turn. Five steps, in order:
   *   ① persist `cancel_requested` so a crash mid-cancel still reads as "stopped";
   *   ② answer every pending permission with `cancelled` (stored row + client);
   *   ③ send ACP `session/cancel` (current turn only, the session stays open);
   *   ④ after a grace period, kill the process group if the turn still runs;
   *   ⑤ the runner settles the turn as `cancelled` once the agent acknowledges,
   *      the kill lands, or the attempt returns.
   *
   * The one-shot path cannot be interrupted (its child is owned by the
   * executor), so step ③ is a no-op there and step ⑤ happens when it returns.
   */
  cancelTurn(turnId: string): CancelTurnResult {
    const turn = this.deps.store.getTurn(turnId);
    if (!turn) return { ok: false, reason: 'not_found' };
    const entry = this.deps.registry.requestCancel(turnId);
    if (!entry) {
      // Durable `running` with nothing registered: no attempt will ever settle
      // it (an `abandonTurn` whose store write failed). The stop finishes that
      // job; until it succeeds the turn still reads as not running.
      if (turn.status === 'running') {
        try {
          this.lifecycle.settleTurn({ turnId, status: 'cancelled', reason: CANCELLED_TURN_NOTE });
        } catch {
          // Still unwritable; the startup reconciliation settles it.
        }
        if (this.deps.store.getTurn(turnId)?.status === 'cancelled') {
          this.deps.hub.publish(turnId, {
            type: 'cancelled',
            turnId,
            attempt: turn.attemptCount,
            durationMs: 0,
            runtime: turn.runtime ?? '',
            requestedRuntime: turn.requestedRuntime ?? turn.runtime ?? '',
          });
          return { ok: true, turn: this.deps.store.getTurn(turnId) ?? turn };
        }
      }
      return { ok: false, reason: 'not_running' };
    }

    this.cancelledTurnIds.add(turnId);
    this.deps.store.updateTurn(turnId, { cancelRequested: true });

    // M10c: every pending ask (agent permission card and fs client service) is
    // answered with cancelled and recorded as `cancelled`, timed-out or not.
    this.cancelPendingAsksForTurn(turnId, 'cancelled');

    entry.cancelSession?.();

    const timer = setTimeout(() => {
      // Still registered = still not settled; escalate to the kill.
      if (this.deps.registry.get(turnId)) this.deps.registry.get(turnId)?.hardStop?.();
    }, this.cancelGraceMs);
    timer.unref?.();

    return { ok: true, turn: this.deps.store.getTurn(turnId) ?? turn };
  }

  /**
   * Settle a turn an operator stopped. The partial body stays on its agent row
   * (status `cancelled`) and a reason-only system row records the stop.
   */
  private settleCancelled(
    turn: ChatTurn,
    attempt: { id: string; attempt: number },
    durationMs: number,
    runtime: string,
    requestedRuntime: string,
  ): void {
    this.cancelPendingAsksForTurn(turn.id, 'cancelled');
    this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'cancelled', durationMs });
    this.lifecycle.settleTurn({ turnId: turn.id, status: 'cancelled', reason: CANCELLED_TURN_NOTE });
    this.deps.hub.publish(turn.id, {
      type: 'cancelled',
      turnId: turn.id,
      attempt: attempt.attempt,
      durationMs,
      runtime,
      requestedRuntime,
    });
    this.deps.registry.unregister(turn.id);
    this.cancelledTurnIds.delete(turn.id);
  }

  /** Whether an operator asked this turn to stop (survives registry teardown). */
  private isCancelRequested(turnId: string): boolean {
    return this.cancelledTurnIds.has(turnId) || this.deps.registry.isCancelRequested(turnId);
  }

  /**
   * M10b b5: refuse a new running turn when a configured cap is already full.
   * Counting is durable (store rows with `status = 'running'`), so the cap holds
   * for every entry point — send and retry alike — and nothing is queued.
   */
  private assertConcurrency(employeeId: string): void {
    const globalCap = this.deps.maxRunningTurns ?? 0;
    const employeeCap = this.deps.maxRunningTurnsPerEmployee ?? 0;
    if (globalCap <= 0 && employeeCap <= 0) return;
    const running = this.deps.store.listRunningTurns();
    if (globalCap > 0 && running.length >= globalCap) {
      throw new ChatConcurrencyLimitError('global', globalCap, running.length);
    }
    if (employeeCap > 0) {
      const mine = running.filter(turn => turn.employeeId === employeeId).length;
      if (mine >= employeeCap) throw new ChatConcurrencyLimitError('employee', employeeCap, mine, employeeId);
    }
  }

  /**
   * M10c: a repo workspace is only usable while its path is still on the
   * allow-list. A conversation bound to a removed repo is refused before a new
   * turn starts (readable error; the repo's files are never touched).
   */
  assertWorkspaceAllowed(conversation: Conversation): void {
    if ((conversation.workspaceKind ?? 'private') !== 'repo') return;
    const dir = conversation.workspaceDir ?? '';
    const allowed = this.deps.workspaceAllowedRepos?.() ?? [];
    if (!dir || !resolveAllowedRepo(dir, allowed)) {
      throw new ChatWorkspaceNotAllowedError(conversation.id, dir);
    }
  }

  /**
   * Resolve (and lazily create for private workspaces) the conversation's cwd.
   * Updates the stored workspace_dir when a legacy row had none.
   */
  private resolveConversationWorkspace(conversation: Conversation): { dir: string; conversation: Conversation } {
    if ((conversation.workspaceKind ?? 'private') === 'repo') {
      this.assertWorkspaceAllowed(conversation);
      return { dir: conversation.workspaceDir ?? '', conversation };
    }
    const dir = ensurePrivateChatWorkspace(this.workspacesRoot, conversation.id);
    if (conversation.workspaceKind !== 'private' || conversation.workspaceDir !== dir) {
      const updated = this.deps.store.updateConversation(conversation.id, {
        workspaceKind: 'private',
        workspaceDir: dir,
        workspaceLabel: conversation.workspaceLabel || PRIVATE_WORKSPACE_LABEL,
      });
      return { dir, conversation: updated ?? conversation };
    }
    return { dir, conversation };
  }

  /**
   * M10c: switch the conversation workspace (idle only). Creates a new ACP
   * session generation, closes the open one with `cwd_switch`, clears every
   * "allow for this session" grant and appends a system note describing the
   * move. Only repos from `ZEUS_WORKSPACE_ALLOWED_REPOS` are accepted.
   */
  switchWorkspace(conversationId: string, target: SwitchChatWorkspaceTarget): SwitchChatWorkspaceResult {
    const conversation = this.deps.store.getConversation(conversationId);
    if (!conversation) return { ok: false, reason: 'not_found' };
    if (this.hasRunningTurn(conversationId)) return { ok: false, reason: 'running' };

    let kind: ChatWorkspaceKind;
    let dir: string;
    let label: string;
    if (target.kind === 'repo') {
      const allowed = resolveAllowedRepo(target.repoPath, this.deps.workspaceAllowedRepos?.() ?? []);
      if (!allowed) return { ok: false, reason: 'not_allowed' };
      kind = 'repo';
      dir = allowed;
      label = workspaceLabelFor('repo', allowed);
    } else {
      kind = 'private';
      dir = ensurePrivateChatWorkspace(this.workspacesRoot, conversationId);
      label = PRIVATE_WORKSPACE_LABEL;
    }

    const currentKind = conversation.workspaceKind ?? 'private';
    const currentLabel = conversation.workspaceLabel || workspaceLabelFor(currentKind, conversation.workspaceDir);
    this.sessionGrants.delete(conversationId);
    if (currentKind === kind && conversation.workspaceDir === dir) {
      const updated = this.deps.store.updateConversation(conversationId, {
        workspaceKind: kind,
        workspaceDir: dir,
        workspaceLabel: label,
      });
      return { ok: true, conversation: updated ?? conversation };
    }

    const at = this.now().toISOString();
    for (const generation of this.deps.store.listSessionGenerations(conversationId)) {
      if (!generation.closedAt) this.deps.store.closeSessionGeneration(generation.id, 'cwd_switch', at);
    }
    const generation = this.deps.store.createSessionGeneration({
      conversationId,
      runtime: conversation.runtimeId,
      cwd: dir,
      kind: 'new',
    });
    const updated = this.deps.store.updateConversation(conversationId, {
      workspaceKind: kind,
      workspaceDir: dir,
      workspaceLabel: label,
      harnessSessionId: null,
    }) ?? conversation;
    const message = this.deps.store.appendMessage({
      conversationId,
      role: 'system',
      content: `工作区已切换：${currentLabel} → ${label}；已开启新的执行上下文，之前的本会话授权已清空。`,
    });
    return { ok: true, conversation: updated, generation, message };
  }

  /**
   * M10b b2: run a settled turn again. Nothing new is asked — the turn keeps its
   * own user row, the next `beginAttempt` opens attempt n+1 with a fresh agent
   * row, and the previous attempt's body stays in the transcript as history.
   * Only `failed` / `cancelled` / `interrupted` reopen; a completed answer is
   * never rewritten and a running turn is not retried (it is stopped first).
   */
  retryTurn(turnId: string, input: RetryChatTurnInput): RetryTurnResult {
    const existing = this.deps.store.getTurn(turnId);
    if (!existing) return { ok: false, reason: 'not_found' };
    if (!(RETRYABLE_TURN_STATUSES as readonly string[]).includes(existing.status)) {
      return { ok: false, reason: 'not_retryable' };
    }
    const conversation = this.deps.store.getConversation(existing.conversationId);
    if (!conversation) return { ok: false, reason: 'not_found' };
    if (this.hasRunningTurn(conversation.id)) return { ok: false, reason: 'in_progress' };
    this.assertEmployeeRunnable(input.employee, existing.employeeId);
    // M10c: a repo workspace removed from the allow-list refuses to run again.
    this.assertWorkspaceAllowed(conversation);
    // A retry puts a turn back into `running`, so it answers to the same caps.
    this.assertConcurrency(existing.employeeId);

    const messages = this.deps.store.listMessages(conversation.id);
    const userText = [...messages].reverse().find(m => m.turnId === existing.id && m.role === 'user')?.content;
    if (userText === undefined || userText.trim() === '') return { ok: false, reason: 'prompt_missing' };

    const turn = this.lifecycle.reopenTurn(existing.id);
    // A retry must not inherit the previous attempt's stop intent, and a client
    // that subscribes to the retry must not replay the old terminal event.
    this.cancelledTurnIds.delete(turn.id);
    // A new attempt opens a new ACP session → session-scoped grants are cleared.
    this.sessionGrants.delete(conversation.id);
    this.deps.hub.release(turn.id);
    this.deps.registry.register({
      turnId: turn.id,
      conversationId: conversation.id,
      employeeId: turn.employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });

    void this.runTurn(
      {
        conversation,
        employee: input.employee,
        systemPrompt: input.systemPrompt,
        skills: input.skills,
        // The transcript keeps every earlier agent row (previous attempts
        // included); this turn's own question travels as `userText` instead of
        // being replayed as history.
        history: messages.filter(m => !(m.turnId === existing.id && m.role === 'user')),
        userText,
      },
      turn,
    ).catch((error: unknown) => {
      // Same defensive net as startTurn.
      this.abandonTurn(turn, error);
    });

    return { ok: true, turn: this.deps.store.getTurn(turn.id) ?? turn };
  }

  /**
   * Create the turn + user row, register it, and fire the attempt. Returns once
   * the durable rows exist; the attempt continues in the background and reports
   * through the hub.
   */
  startTurn(input: StartChatTurnInput): StartChatTurnResult {
    const conversation = input.conversation;

    // M10b b3: idempotency before the single-flight gate — a double submit must
    // answer with the turn it already created, even while that turn is still
    // running (the gate below would otherwise turn the repeat into a 409).
    if (input.clientRequestId !== undefined) {
      const existing = this.deps.store.getTurnByClientRequestId(conversation.id, input.clientRequestId);
      const userMessage = existing
        ? this.deps.store.listMessages(conversation.id).find(m => m.turnId === existing.id && m.role === 'user')
        : undefined;
      if (existing && userMessage) return { turn: existing, userMessage, duplicate: true };
      if (existing) {
        // The turn row exists but its question row does not (a crash between the
        // two writes). Replaying is impossible and creating a second turn under
        // the same key would break the unique index — fail loudly instead.
        throw new Error(`chat turn ${existing.id} has no user row; cannot replay client request ${input.clientRequestId}`);
      }
    }

    const employeeId = input.employee?.id ?? conversation.employeeId;
    this.assertEmployeeRunnable(input.employee, employeeId);
    this.assertConcurrency(employeeId);
    if (this.hasRunningTurn(conversation.id)) throw new ChatTurnInProgressError(conversation.id);
    this.assertWorkspaceAllowed(conversation);
    // Ensure the private workspace directory exists and the row records it.
    this.resolveConversationWorkspace(conversation);

    const runtime = this.resolveRuntime(input);
    const turn = this.deps.store.createTurn({
      conversationId: conversation.id,
      employeeId,
      requestedRuntime: runtime,
      runtime,
      ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
      ...(input.skills.length > 0 ? { skillIdsJson: JSON.stringify(input.skills.map(skill => skill.id)) } : {}),
    });
    let userMessage: ChatMessage;
    try {
      userMessage = this.deps.store.appendMessage({
        conversationId: conversation.id,
        role: 'user',
        content: input.userText,
        turnId: turn.id,
      });
    } catch (error) {
      // The turn row is durable already. Left alone it stays `running` with no
      // attempt to settle it: the conversation refuses messages and deletion,
      // and the employee's concurrency slot stays taken for the life of the process.
      this.abandonTurn(turn, error);
      throw error;
    }

    this.deps.registry.register({
      turnId: turn.id,
      conversationId: conversation.id,
      employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });

    void this.runTurn(input, turn).catch((error: unknown) => {
      // Defensive: runTurn settles every terminal path itself; a stray throw must
      // not become an unhandled rejection — nor leave the turn unsettled.
      this.abandonTurn(turn, error);
    });

    return { turn, userMessage };
  }

  /**
   * A turn only ever runs for an active agent employee — the rule the board
   * enforces in `requireAgentEmployee`. The HTTP face resolves the employee and
   * refuses a missing one before it gets here; a caller that passes none (tests,
   * internal use) is trusted with the conversation's own `employeeId`.
   */
  private assertEmployeeRunnable(employee: Employee | undefined, employeeId: string): void {
    if (!employee) return;
    if (employee.type !== 'agent') throw new ChatEmployeeUnavailableError(employeeId, `not an agent (${employee.type})`);
    if (employee.status !== 'active') throw new ChatEmployeeUnavailableError(employeeId, `status is ${employee.status}`);
  }

  /**
   * Settle a turn whose attempt never got under way: a durable `running` row
   * exists but a later write threw, so no path will ever settle it. The store
   * write may fail again (the store is what broke); the in-memory teardown runs
   * regardless, and the startup reconciliation finishes the row on the next boot.
   */
  private abandonTurn(turn: ChatTurn, error: unknown): void {
    const kind = classifyRunFailure(error);
    const message = error instanceof Error ? error.message : String(error);
    this.cancelPendingAsksForTurn(turn.id, 'cancelled');
    try {
      this.lifecycle.settleTurn({
        turnId: turn.id,
        status: 'failed',
        failureKind: kind,
        reason: `这一轮没能启动：${message}`,
      });
    } catch {
      // The store itself is failing; `reconcileInterruptedTurns` settles it at boot.
    }
    this.deps.hub.publish(turn.id, {
      type: 'error',
      turnId: turn.id,
      attempt: turn.attemptCount,
      kind,
      message,
      retryable: true,
    });
    this.deps.registry.unregister(turn.id);
    this.cancelledTurnIds.delete(turn.id);
  }

  /** T0-M10d: snapshot the employee profile fields a generation keeps for its lifetime. */
  private makeProfileSnapshot(input: StartChatTurnInput, runtime: string): ChatProfileSnapshot {
    const employee = input.employee;
    return createChatProfileSnapshot({
      employeeId: employee?.id ?? input.conversation.employeeId,
      ...(employee?.name ? { employeeName: employee.name } : {}),
      ...(employee?.profile?.role ? { role: employee.profile.role } : {}),
      ...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
      skills: employee?.profile?.skills ?? [],
      runtimeId: runtime,
      capturedAt: this.now().toISOString(),
    });
  }

  private snapshotFields(snapshot: ChatProfileSnapshot): {
    profileSnapshotJson: string;
    systemPromptHash?: string;
  } {
    const hash = hashChatIdentity(buildChatIdentityText(snapshot));
    return {
      profileSnapshotJson: serializeProfileSnapshot(snapshot),
      ...(hash !== undefined ? { systemPromptHash: hash } : {}),
    };
  }

  private shortError(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  /** System note for a fresh generation that must rebuild context from `messages`. */
  private appendReopenSystemMessage(conversationId: string, reason: string, history: readonly ChatMessage[]): void {
    const section = buildChatHistorySection(history);
    const carried =
      section.messageCount > 0
        ? `已从本会话最近 ${section.messageCount} 条消息重建上下文${section.truncated ? '（较早部分超出预算，已截断）' : ''}`
        : '此前没有可携带的对话消息';
    this.deps.store.appendMessage({
      conversationId,
      role: 'system',
      content: `已重新开启执行会话（${reason}）；${carried}。`,
    });
  }

  /**
   * T0-M10d: decide how the ACP attempt relates to a session generation —
   * reuse a planned generation (workspace switch), resume the open generation
   * (`session/load` / `session/resume`), adopt a legacy `harnessSessionId`,
   * or open a fresh generation (rebuilding recent context on a reopen).
   */
  private prepareAcpGeneration(
    input: StartChatTurnInput,
    turn: ChatTurn,
    runtime: string,
    cwd: string,
  ): AcpSessionPlan {
    const conversation = this.deps.store.getConversation(turn.conversationId) ?? input.conversation;
    const generations = this.deps.store.listSessionGenerations(turn.conversationId);
    const open = [...generations].reverse().find(generation => !generation.closedAt);
    const currentSnapshot = this.makeProfileSnapshot(input, runtime);

    // 1) Planned generation without a session yet (workspace switch or a
    //    previous attempt that died before session/new): open its session now.
    if (open && !open.acpSessionId) {
      const snapshot = parseProfileSnapshot(open.profileSnapshotJson) ?? currentSnapshot;
      if (!open.profileSnapshotJson) {
        this.deps.store.updateSessionGeneration(open.id, this.snapshotFields(snapshot));
      }
      if (conversation.harnessSessionId) {
        this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
      }
      return {
        generation: open,
        resume: false,
        fresh: true,
        rebuildContext: open.kind === 'reopen',
        profileSnapshot: snapshot,
      };
    }

    // 2) Open generation with a session: resumable only on the same runtime + cwd
    //    (and while the conversation still points at that session).
    if (open && open.acpSessionId) {
      if (open.runtime === runtime && open.cwd === cwd && conversation.harnessSessionId === open.acpSessionId) {
        const snapshot = parseProfileSnapshot(open.profileSnapshotJson) ?? currentSnapshot;
        if (!open.profileSnapshotJson) {
          this.deps.store.updateSessionGeneration(open.id, this.snapshotFields(snapshot));
        }
        return {
          generation: open,
          resume: true,
          fresh: false,
          rebuildContext: false,
          profileSnapshot: snapshot,
        };
      }
      const at = this.now().toISOString();
      this.deps.store.closeSessionGeneration(open.id, open.cwd !== cwd ? 'cwd_switch' : 'runtime_switch', at);
      this.sessionGrants.delete(turn.conversationId);
      this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
    }

    // 3) Legacy row: a harnessSessionId with no generation recorded for it.
    const legacySessionId = conversation.harnessSessionId;
    const knownSession =
      legacySessionId !== undefined && generations.some(generation => generation.acpSessionId === legacySessionId);
    if (legacySessionId && !knownSession) {
      const generation = this.deps.store.createSessionGeneration({
        conversationId: turn.conversationId,
        runtime,
        cwd,
        acpSessionId: legacySessionId,
        kind: 'load',
        ...this.snapshotFields(currentSnapshot),
      });
      return {
        generation,
        resume: true,
        fresh: false,
        rebuildContext: false,
        profileSnapshot: currentSnapshot,
      };
    }

    // 4) No resumable session: fresh generation. Any earlier context means this
    //    is a reopen — rebuild recent history and say so in a system note.
    const hasPrior = generations.length > 0 || Boolean(legacySessionId);
    const reason = open ? '运行时或工作区已变更，原执行会话无法续接' : '原执行会话无法续接';
    const generation = this.deps.store.createSessionGeneration({
      conversationId: turn.conversationId,
      runtime,
      cwd,
      kind: hasPrior ? 'reopen' : 'new',
      ...this.snapshotFields(currentSnapshot),
    });
    if (hasPrior) {
      this.sessionGrants.delete(turn.conversationId);
      this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
      this.appendReopenSystemMessage(turn.conversationId, reason, input.history);
      return {
        generation,
        resume: false,
        fresh: true,
        rebuildContext: true,
        profileSnapshot: currentSnapshot,
      };
    }
    return {
      generation,
      resume: false,
      fresh: true,
      rebuildContext: false,
      profileSnapshot: currentSnapshot,
    };
  }

  /** T0-M10d: the allowed fallback runtime for an ACP primary (never a silent third runtime). */
  private fallbackRuntimeFor(runtime: string): string | undefined {
    const fallback = (this.deps.fallbackRuntime ?? '').trim();
    if (!fallback || fallback === runtime) return undefined;
    if (!isAcpRuntime(fallback)) return undefined;
    return fallback;
  }

  /**
   * Automatic fallback is allowed only when the provider throttled us before any
   * body text or tool side effect: a new generation + new attempt on the backup
   * runtime, with recent context rebuilt from `messages` and a system note.
   */
  private canAutoFallback(error: unknown, runtime: string): boolean {
    return (
      error instanceof ChatRateLimited &&
      !error.producedOutput &&
      this.fallbackRuntimeFor(runtime) !== undefined
    );
  }

  private async runFallbackAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    primaryAttempt: ChatTurnAttempt,
    primaryAgentMessage: ChatMessage,
    primaryRuntime: string,
    requestedRuntime: string,
    cwd: string,
    startedAt: Date,
    error: unknown,
  ): Promise<void> {
    const fallback = this.fallbackRuntimeFor(primaryRuntime);
    if (!fallback) {
      await this.settleFailure(turn, primaryAttempt, primaryAgentMessage, primaryRuntime, requestedRuntime, startedAt, error);
      return;
    }
    const at = this.now().toISOString();
    const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
    this.cancelPendingAsksForTurn(turn.id, 'cancelled');
    this.lifecycle.finishAttempt({
      attemptId: primaryAttempt.id,
      closeReason: 'crashed',
      failureKind: 'rate_limit',
      durationMs,
    });
    this.deps.store.updateMessage(primaryAgentMessage.id, {
      runtime: primaryRuntime,
      requestedRuntime,
      failureKind: 'rate_limit',
      durationMs,
    });

    for (const generation of this.deps.store.listSessionGenerations(turn.conversationId)) {
      if (!generation.closedAt) this.deps.store.closeSessionGeneration(generation.id, 'fallback', at);
    }
    this.sessionGrants.delete(turn.conversationId);

    const messages = this.deps.store.listMessages(turn.conversationId);
    const history = messages.filter(message => !(message.turnId === turn.id && message.role === 'user'));
    const section = buildChatHistorySection(history);
    const snapshot = this.makeProfileSnapshot(input, fallback);
    const generation = this.deps.store.createSessionGeneration({
      conversationId: turn.conversationId,
      runtime: fallback,
      cwd,
      kind: 'reopen',
      ...this.snapshotFields(snapshot),
    });
    this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
    const carried =
      section.messageCount > 0
        ? `已从本会话最近 ${section.messageCount} 条消息重建上下文${section.truncated ? '（较早部分超出预算，已截断）' : ''}`
        : '此前没有可携带的对话消息';
    this.deps.store.appendMessage({
      conversationId: turn.conversationId,
      role: 'system',
      content: `运行时 ${primaryRuntime} 被限流，已自动切换到 ${fallback} 执行（新一轮执行上下文，不会续写上一段输出）；${carried}。`,
    });

    const { attempt, agentMessage } = this.lifecycle.beginAttempt({
      turnId: turn.id,
      runtime: fallback,
      requestedRuntime,
      cwd,
      generationId: generation.id,
    });
    this.deps.registry.register({
      turnId: turn.id,
      conversationId: turn.conversationId,
      employeeId: turn.employeeId,
      controller: new AbortController(),
      pendingPermissionIds: new Set(),
    });
    this.deps.hub.publish(turn.id, {
      type: 'status',
      turnId: turn.id,
      attempt: attempt.attempt,
      status: 'running',
      requestedRuntime,
      runtime: fallback,
    });
    const fallbackInput: StartChatTurnInput = {
      ...input,
      conversation: this.deps.store.getConversation(turn.conversationId) ?? input.conversation,
      history,
      runtimeId: fallback,
    };
    const plan: AcpSessionPlan = {
      generation,
      resume: false,
      fresh: true,
      rebuildContext: true,
      profileSnapshot: snapshot,
    };
    try {
      await this.runAcpAttempt(fallbackInput, turn, attempt, agentMessage, fallback, requestedRuntime, plan);
    } catch (second) {
      await this.settleFailure(turn, attempt, agentMessage, fallback, requestedRuntime, startedAt, second);
    }
  }

  private async runTurn(input: StartChatTurnInput, turn: ChatTurn): Promise<void> {
    const runtime = turn.runtime ?? this.resolveRuntime(input);
    const startedAt = this.now();
    const requestedRuntime = input.runtimeId ?? turn.requestedRuntime ?? runtime;
    let cwd: string;
    try {
      cwd = this.resolveConversationWorkspace(input.conversation).dir;
    } catch (error) {
      // Workspace resolution failed between startTurn and the attempt start
      // (e.g. the repo vanished). Settle through the normal failure path.
      const { attempt, agentMessage } = this.lifecycle.beginAttempt({
        turnId: turn.id,
        runtime,
        requestedRuntime,
      });
      await this.settleFailure(turn, attempt, agentMessage, runtime, requestedRuntime, startedAt, error);
      return;
    }

    let plan: AcpSessionPlan | undefined;
    if (isAcpRuntime(runtime)) {
      try {
        plan = this.prepareAcpGeneration(input, turn, runtime, cwd);
      } catch (error) {
        const { attempt, agentMessage } = this.lifecycle.beginAttempt({
          turnId: turn.id,
          runtime,
          requestedRuntime,
          cwd,
        });
        await this.settleFailure(turn, attempt, agentMessage, runtime, requestedRuntime, startedAt, error);
        return;
      }
    }

    // Re-read the fresh attempt number and agent row from the lifecycle.
    const { attempt, agentMessage } = this.lifecycle.beginAttempt({
      turnId: turn.id,
      runtime,
      requestedRuntime,
      cwd,
      ...(plan ? { generationId: plan.generation.id } : {}),
    });
    this.deps.hub.publish(turn.id, {
      type: 'status',
      turnId: turn.id,
      attempt: attempt.attempt,
      status: 'running',
      requestedRuntime,
      runtime,
    });

    try {
      if (isAcpRuntime(runtime) && plan) {
        await this.runAcpAttempt(input, turn, attempt, agentMessage, runtime, requestedRuntime, plan);
      } else {
        await this.runOneShotAttempt(input, turn, attempt, agentMessage, runtime);
      }
    } catch (error) {
      if (this.canAutoFallback(error, runtime)) {
        await this.runFallbackAttempt(input, turn, attempt, agentMessage, runtime, requestedRuntime, cwd, startedAt, error);
        return;
      }
      await this.settleFailure(turn, attempt, agentMessage, runtime, requestedRuntime, startedAt, error);
      return;
    }
    // The success path settles inside runAcpAttempt/runOneShotAttempt.
  }

  /**
   * Stream one attempt through the ACP client, throttling body writes.
   *
   * T0-M10d: the attempt first establishes the generation's ACP session —
   * resuming it with `session/load` / `session/resume` when possible, else
   * opening a fresh `session/new` (identity via the protocol `systemPrompt`
   * field when advertised, else a first-prompt context block; reopened
   * generations also carry the rebuilt recent transcript).
   */
  private async runAcpAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    attempt: ChatTurnAttempt,
    agentMessage: ChatMessage,
    runtime: string,
    requestedRuntime: string,
    plan: AcpSessionPlan,
  ): Promise<void> {
    const startedAt = this.now();
    const command = resolveAcpRuntimeCommand(runtime)!;
    const workspaceRoot = attempt.cwd ?? '';

    let accumulated = '';
    let flushedLength = 0;
    // History replay during `session/load` also arrives as session/update
    // notifications; drop them until the prompt actually starts.
    let acceptingEvents = false;
    let sawToolEvent = false;
    const flush = (): void => {
      if (flushedLength === accumulated.length) return;
      this.deps.store.updateMessage(agentMessage.id, { content: accumulated });
      flushedLength = accumulated.length;
    };
    const flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);
    flushTimer.unref();

    const persistEvent: PersistChatEvent = (kind, payload, status) => {
      return this.deps.store.appendEvent({
        turnId: turn.id,
        attemptId: attempt.id,
        conversationId: turn.conversationId,
        kind,
        ...(status !== undefined ? { status } : {}),
        payloadJson: JSON.stringify(payload),
      });
    };

    const createAsk: CreateAsk = (spec) => {
      const payload = {
        permissionId: spec.permissionId,
        toolCallId: spec.toolCallId,
        options: spec.options,
        ...(spec.detail ? { detail: spec.detail } : {}),
      };
      const persisted = persistEvent('permission', payload, 'pending');
      const ask: PendingAsk = {
        permissionId: spec.permissionId,
        turnId: turn.id,
        conversationId: turn.conversationId,
        attempt: attempt.attempt,
        eventId: persisted.id,
        toolCallId: spec.toolCallId,
        options: spec.options,
        kind: spec.kind,
        ...(spec.grantKey !== undefined ? { grantKey: spec.grantKey } : {}),
        ...(spec.detail !== undefined ? { detail: spec.detail } : {}),
        ...(spec.reply ? { reply: spec.reply } : {}),
      };
      this.pendingAsks.set(ask.permissionId, ask);
      const entry = this.deps.registry.get(turn.id);
      entry?.pendingPermissionIds.add(ask.permissionId);
      if (entry) {
        const ids = entry.permissionEventIds ?? (entry.permissionEventIds = new Map());
        ids.set(ask.permissionId, persisted.id);
      }
      ask.timer = setTimeout(() => this.expireAsk(ask), this.permissionTtlMs);
      ask.timer.unref?.();
      this.deps.hub.publish(turn.id, {
        type: 'permission',
        turnId: turn.id,
        attempt: attempt.attempt,
        permissionId: ask.permissionId,
        toolCallId: ask.toolCallId,
        options: ask.options,
        status: 'pending',
        ...(ask.detail ? { detail: ask.detail } : {}),
      });
      return ask;
    };

    // M10c: explicit child-process environment. The ACP runtime gets base keys
    // plus its registered keys only — never the inherited process.env that
    // carries ZEUS_*TOKEN*, DB paths or cloud credentials.
    const childEnv = buildChatChildEnv({ runtimeId: runtime, extraEnv: this.deps.env?.() });

    const client = new AcpClient({
      command: command.command,
      args: command.args,
      maxWallSeconds: Math.max(1, Math.ceil(this.timeoutMs / 1000)),
      envAllowList: Object.keys(childEnv),
      env: childEnv,
      onServerRequest: ctx => this.handleClientServiceRequest(ctx, workspaceRoot, turn, createAsk),
      ...(this.deps.spawnImpl ? { spawnImpl: this.deps.spawnImpl } : {}),
    });

    // a5: expose answerPermission so an HTTP route can answer a pending
    // permission card while this attempt is streaming. hardStop is bound now so
    // a stop during initialize/load can still tear the child down.
    const registered = this.deps.registry.get(turn.id);
    if (registered) {
      registered.answerPermission = (permissionId, outcome, optionId) => {
        client.answerPermission(permissionId, outcome === 'cancelled' ? 'cancelled' : 'selected', optionId);
      };
      registered.hardStop = () => client.close();
    }

    client.onEvent(event => {
      if (!acceptingEvents) return;
      if (event.kind === 'message_chunk') {
        accumulated += event.text;
        this.deps.hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: attempt.attempt, text: event.text });
        if (accumulated.length - flushedLength >= FLUSH_CHAR_THRESHOLD) flush();
        return;
      }
      if (event.kind === 'permission_request') {
        this.handleAgentPermissionRequest(turn, attempt, event, client, workspaceRoot, createAsk, persistEvent);
        return;
      }
      if (event.kind === 'tool_call' || event.kind === 'tool_call_update') sawToolEvent = true;
      this.mapNonBodyEvent(turn.id, attempt, event, persistEvent);
    });

    try {
      const init = await client.initialize({ name: 'zeus', version: '0.1.0' });
      const capabilities = probeCapabilities(init);
      let generation = plan.generation;
      let snapshot = plan.profileSnapshot;
      let rebuildContext = plan.rebuildContext;
      let freshSession = false;
      let sessionId: string | undefined;

      const protocolSystemPrompt = (): AcpSystemPrompt | undefined => {
        if (!capabilities.systemPrompt.supported) return undefined;
        const identity = buildChatIdentityText(snapshot);
        if (!identity) return undefined;
        return { mode: 'append', content: [{ type: 'text', text: identity }] };
      };

      const mcpServers = this.deps.mcpServers?.() ?? [];
      if (plan.resume && generation.acpSessionId) {
        const existingId = generation.acpSessionId;
        const systemPrompt = protocolSystemPrompt();
        const resumeParams: AcpResumeParams = {
          sessionId: existingId,
          cwd: workspaceRoot,
          mcpServers,
          ...(systemPrompt ? { systemPrompt } : {}),
        };
        try {
          if (capabilities.loadSession) await client.load(resumeParams);
          else if (capabilities.resume) await client.resume(resumeParams);
          else throw new Error('agent advertises neither loadSession nor resume');
          sessionId = existingId;
          freshSession = false;
        } catch (error) {
          // The old session cannot be resumed: close that generation and open a
          // fresh one with a new profile snapshot + rebuilt context.
          const at = this.now().toISOString();
          this.deps.store.closeSessionGeneration(generation.id, 'session_lost', at);
          this.sessionGrants.delete(turn.conversationId);
          snapshot = this.makeProfileSnapshot(input, runtime);
          generation = this.deps.store.createSessionGeneration({
            conversationId: turn.conversationId,
            runtime,
            cwd: workspaceRoot,
            kind: 'reopen',
            ...this.snapshotFields(snapshot),
          });
          rebuildContext = true;
          this.appendReopenSystemMessage(turn.conversationId, `原执行会话无法恢复：${this.shortError(error)}`, input.history);
          this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
        }
      }

      if (!sessionId) {
        const systemPrompt = protocolSystemPrompt();
        const session = await client.newSession({
          cwd: workspaceRoot,
          mcpServers,
          ...(systemPrompt ? { systemPrompt } : {}),
        });
        sessionId = session.sessionId;
        freshSession = true;
        this.deps.store.updateSessionGeneration(generation.id, {
          runtime,
          cwd: workspaceRoot,
          acpSessionId: sessionId,
          ...this.snapshotFields(snapshot),
        });
        this.deps.store.updateConversation(turn.conversationId, { harnessSessionId: sessionId });
      }

      this.deps.store.updateTurnAttempt(attempt.id, {
        ...(attempt.generationId !== generation.id ? { generationId: generation.id } : {}),
        acpSessionId: sessionId,
      });

      // b1: the session id only exists now, so the cancel/kill hooks are bound
      // here rather than at registration time.
      const entry = this.deps.registry.get(turn.id);
      if (entry) {
        entry.cancelSession = () => client.cancel(sessionId);
        entry.hardStop = () => client.close();
      }

      // T0-M10d prompt blocks: identity (degraded path only, first turn of a
      // fresh session) → rebuilt history (reopen/fallback) → this turn's skills
      // → the user message. A resumed session keeps its own ACP-side history.
      const blocks: AcpContentBlock[] = [];
      const identityText = buildChatIdentityText(snapshot);
      if (freshSession && !capabilities.systemPrompt.supported && identityText) {
        blocks.push({ type: 'text', text: buildIdentityContextBlock(identityText) });
      }
      if (rebuildContext) {
        const historySection = buildChatHistorySection(input.history);
        if (historySection.text) {
          blocks.push({
            type: 'text',
            text: `[对话历史（重建）]\n${historySection.text}${historySection.truncated ? '\n（较早的历史超出预算，已截断）' : ''}`,
          });
        }
      }
      const skillsText = buildChatSkillsSection(input.skills);
      if (skillsText) blocks.push({ type: 'text', text: skillsText });
      blocks.push({ type: 'text', text: input.userText.trim() });

      // A stop requested while initialize/load/new was in flight settles before
      // any prompt goes out to the agent.
      if (this.isCancelRequested(turn.id)) {
        const elapsed = Math.max(0, this.now().getTime() - startedAt.getTime());
        this.settleCancelled(turn, attempt, elapsed, runtime, requestedRuntime);
        return;
      }

      acceptingEvents = true;
      let result: { stopReason: string };
      try {
        result = await client.prompt(sessionId, blocks);
      } catch (error) {
        if (this.isCancelRequested(turn.id)) throw error;
        const detail = `${error instanceof Error ? error.message : String(error)}${error instanceof AcpError && error.stderrTail ? `\n${error.stderrTail}` : ''}`;
        const throttle = detectRateLimit(detail);
        if (throttle.limited) {
          throw new ChatRateLimited(describeRateLimit(throttle, runtime), runtime, {
            producedOutput: accumulated.length > 0 || sawToolEvent,
          });
        }
        throw error;
      }

      flush();
      const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
      // A cancelled prompt answers with stopReason 'cancelled'; the in-process
      // flag also covers a turn stopped between the last chunk and the answer.
      if (result.stopReason === 'cancelled' || this.isCancelRequested(turn.id)) {
        this.settleCancelled(turn, attempt, durationMs, runtime, requestedRuntime);
        return;
      }
      // A throttled runtime may print the 429 notice as its answer and still
      // end the turn cleanly; treat that as a rate-limit failure, not an answer.
      const answerThrottle = detectRateLimit(accumulated);
      if (answerThrottle.limited && !sawToolEvent) {
        throw new ChatRateLimited(describeRateLimit(answerThrottle, runtime), runtime, { producedOutput: true });
      }
      this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'completed', durationMs });
      this.lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });
      this.deps.hub.publish(turn.id, {
        type: 'done',
        turnId: turn.id,
        attempt: attempt.attempt,
        durationMs,
        runtime,
        requestedRuntime,
      });
    } finally {
      flush();
      clearInterval(flushTimer);
      this.cancelPendingAsksForTurn(turn.id, 'cancelled');
      client.close();
      this.deps.registry.unregister(turn.id);
    }
  }

  /**
   * M10c: apply the permission policy to an agent-raised
   * `session/request_permission`. Inside-workspace read/edit is auto-allowed,
   * sensitive/destructive requests are denied outright, session grants skip the
   * card, and anything else persists a pending card and waits for an answer.
   */
  private handleAgentPermissionRequest(
    turn: ChatTurn,
    attempt: ChatTurnAttempt,
    event: Extract<AcpChatEvent, { kind: 'permission_request' }>,
    client: AcpClient,
    workspaceRoot: string,
    createAsk: CreateAsk,
    persistEvent: PersistChatEvent,
  ): void {
    const subject = {
      sessionId: event.sessionId,
      toolCallId: event.toolCallId,
      ...(event.toolName !== undefined ? { toolName: event.toolName } : {}),
      ...(event.toolKind !== undefined ? { toolKind: event.toolKind } : {}),
      ...(event.title !== undefined ? { title: event.title } : {}),
      ...(event.rawInput !== undefined ? { rawInput: event.rawInput } : {}),
    };
    const evaluation = evaluatePermissionRequest({ workspaceRoot, subject });
    const grantKey = evaluation.grantKey || permissionGrantKey(subject);
    const command = extractCommand(event.rawInput);
    const [firstPath] = extractPaths(event.rawInput);
    const detail: ChatPermissionDetail = {
      ...(event.toolName ? { toolName: event.toolName } : {}),
      ...(event.toolKind ? { toolKind: event.toolKind } : {}),
      ...(event.title ? { title: event.title } : {}),
      ...(command ? { command: command.slice(0, 1000) } : {}),
      ...(firstPath ? { path: firstPath } : {}),
      reason: evaluation.reason,
      grantKey,
    };
    const recordAuto = (status: 'answered' | 'cancelled', auto: NonNullable<ChatPermissionDetail['auto']>): void => {
      persistEvent(
        'permission',
        {
          permissionId: event.permissionId,
          toolCallId: event.toolCallId,
          options: event.options,
          detail: { ...detail, auto },
        },
        status,
      );
    };
    const allowOnce = chooseAllowOnceOption(event.options);

    if (evaluation.action === 'deny') {
      recordAuto('cancelled', 'denied');
      const reject = chooseRejectOption(event.options);
      if (reject) client.answerPermission(event.permissionId, 'selected', reject.optionId);
      else client.answerPermission(event.permissionId, 'cancelled');
      return;
    }
    // Auto-allow and session grants mean "allow once" and nothing else. An
    // option list without a once option used to fall through to any `allow*`
    // option — `allow_always` lets the agent stop asking for the rest of the
    // session — or even to the first option, which may be the reject one.
    // Those lists go to the operator instead.
    if (allowOnce && (evaluation.action === 'allow' || this.hasGrant(turn.conversationId, grantKey))) {
      recordAuto('answered', evaluation.action === 'allow' ? 'allowed' : 'session-grant');
      client.answerPermission(event.permissionId, 'selected', allowOnce.optionId);
      return;
    }
    void attempt;
    createAsk({
      permissionId: event.permissionId,
      toolCallId: event.toolCallId,
      options: event.options,
      grantKey,
      detail,
      kind: 'agent',
    });
  }

  /**
   * M10c: ACP client-service requests (`fs/read_text_file`, `fs/write_text_file`,
   * `terminal/*`). Workspace-inside reads/writes are served directly (after the
   * realpath guard), outside-workspace paths raise a confirmation card, and
   * terminal requests fail closed (the agent's own terminal tool asks for
   * permission through `session/request_permission`).
   */
  private handleClientServiceRequest(
    ctx: { id: string | number; method: string; sessionId?: string; params: Record<string, unknown> },
    workspaceRoot: string,
    turn: ChatTurn,
    createAsk: CreateAsk,
  ): AcpServerRequestReply | Promise<AcpServerRequestReply> {
    const method = ctx.method;
    if (method === 'fs/read_text_file' || method === 'fs/write_text_file') {
      const rawPath = typeof ctx.params.path === 'string' ? ctx.params.path : '';
      const verdict = classifyWorkspacePath(workspaceRoot, rawPath);
      if (verdict === 'sensitive' || verdict === 'invalid') {
        return { error: { code: -32000, message: `path denied by workspace policy (${verdict})` } };
      }
      if (verdict === 'inside') {
        const outcome = performFsRequest(method, workspaceRoot, ctx.params);
        return outcome.ok ? { result: outcome.result } : { error: { code: -32000, message: outcome.message } };
      }
      const grantKey = `fs:${rawPath}`;
      if (this.hasGrant(turn.conversationId, grantKey)) {
        const outcome = performFsRequest(method, workspaceRoot, ctx.params);
        return outcome.ok ? { result: outcome.result } : { error: { code: -32000, message: outcome.message } };
      }
      return new Promise<AcpServerRequestReply>(resolve => {
        const options: AcpPermissionOption[] = [
          { optionId: 'allow-once', name: '允许一次', kind: 'allow_once' },
          { optionId: 'reject', name: '拒绝', kind: 'reject_once' },
        ];
        const detail: ChatPermissionDetail = {
          toolName: method,
          title: method === 'fs/read_text_file' ? '读取工作区外文件' : '写入工作区外文件',
          path: rawPath,
          reason: 'path is outside the conversation workspace',
          grantKey,
        };
        createAsk({
          permissionId: `fs-${turn.id}-${String(ctx.id)}`,
          toolCallId: String(ctx.id),
          options,
          grantKey,
          detail,
          kind: 'client',
          reply: (allowed: boolean) => {
            if (!allowed) {
              resolve({ error: { code: -32000, message: 'outside-workspace path denied by the operator' } });
              return;
            }
            const outcome = performFsRequest(method, workspaceRoot, ctx.params);
            resolve(outcome.ok ? { result: outcome.result } : { error: { code: -32000, message: outcome.message } });
          },
        });
      });
    }
    if (method.startsWith('terminal/')) {
      return {
        error: {
          code: -32000,
          message: 'terminal client service is not available; use the agent terminal tool which asks for permission',
        },
      };
    }
    return { error: { code: -32601, message: `client does not implement ${method}` } };
  }

  /** Non-ACP runtime: buffer the one-shot output into a single delta. */
  private async runOneShotAttempt(
    input: StartChatTurnInput,
    turn: ChatTurn,
    attempt: { id: string; attempt: number },
    agentMessage: ChatMessage,
    runtime: string,
  ): Promise<void> {
    try {
      if (!this.deps.oneShotExecutor) {
        throw new Error(`runtime "${runtime}" does not stream and no one-shot executor is assembled`);
      }
      const result = await this.deps.oneShotExecutor.run({
        conversation: input.conversation,
        systemPrompt: input.systemPrompt,
        skills: input.skills,
        history: input.history,
        userText: input.userText,
        runtimeId: runtime,
      });
      // b1: this path owns its child process, so a stop request cannot interrupt
      // it. The answer is dropped and the turn settles as cancelled instead.
      if (this.isCancelRequested(turn.id)) {
        this.settleCancelled(turn, attempt, result.durationMs, result.runtime, result.requestedRuntime);
        return;
      }
      this.deps.store.updateMessage(agentMessage.id, {
        content: result.output,
        runtime: result.runtime,
        requestedRuntime: result.requestedRuntime,
        durationMs: result.durationMs,
      });
      if (result.output) {
        this.deps.hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: attempt.attempt, text: result.output });
      }
      this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason: 'completed', durationMs: result.durationMs });
      this.lifecycle.settleTurn({ turnId: turn.id, status: 'completed' });
      this.deps.hub.publish(turn.id, {
        type: 'done',
        turnId: turn.id,
        attempt: attempt.attempt,
        durationMs: result.durationMs,
        runtime: result.runtime,
        requestedRuntime: result.requestedRuntime,
      });
    } finally {
      this.deps.registry.unregister(turn.id);
    }
  }

  private mapNonBodyEvent(
    turnId: string,
    attempt: { id: string; attempt: number },
    event: AcpChatEvent,
    persist: PersistChatEvent,
  ): void {
    switch (event.kind) {
      case 'thought_chunk':
        persist('thought', { text: event.text });
        this.deps.hub.publish(turnId, { type: 'thought', turnId, attempt: attempt.attempt, text: event.text });
        return;
      case 'tool_call':
        persist('tool_call', { toolCallId: event.toolCallId, title: event.title, kind: event.toolKind, status: event.status });
        this.deps.hub.publish(turnId, {
          type: 'tool_call',
          turnId,
          attempt: attempt.attempt,
          toolCallId: event.toolCallId,
          ...(event.title !== undefined ? { title: event.title } : {}),
          ...(event.toolKind !== undefined ? { kind: event.toolKind } : {}),
          ...(event.status !== undefined ? { status: event.status } : {}),
        });
        return;
      case 'tool_call_update':
        persist('tool_update', { toolCallId: event.toolCallId, status: event.status });
        this.deps.hub.publish(turnId, {
          type: 'tool_update',
          turnId,
          attempt: attempt.attempt,
          toolCallId: event.toolCallId,
          ...(event.status !== undefined ? { status: event.status } : {}),
        });
        return;
      default:
        // permission_request goes through handleAgentPermissionRequest; plan and
        // server_request are not chat events.
        return;
    }
  }

  private async settleFailure(
    turn: ChatTurn,
    attempt: { id: string; attempt: number },
    agentMessage: ChatMessage,
    runtime: string,
    requestedRuntime: string,
    startedAt: Date,
    error: unknown,
  ): Promise<void> {
    const durationMs = Math.max(0, this.now().getTime() - startedAt.getTime());
    // b1: a turn that was stopped and then died (killed by the grace-period
    // teardown, or the agent rejected the cancel) is a cancellation, not a
    // failure - never show an error card for a stop the operator asked for.
    if (this.isCancelRequested(turn.id)) {
      this.settleCancelled(turn, attempt, durationMs, runtime, requestedRuntime);
      return;
    }
    const kind = classifyRunFailure(error);
    const message = error instanceof Error ? error.message : String(error);
    const closeReason = kind === 'timeout' ? 'timeout' : 'crashed';
    this.cancelPendingAsksForTurn(turn.id, 'cancelled');

    this.deps.store.updateMessage(agentMessage.id, {
      runtime,
      requestedRuntime,
      durationMs,
      failureKind: kind,
    });
    this.lifecycle.finishAttempt({ attemptId: attempt.id, closeReason, failureKind: kind, durationMs });
    this.lifecycle.settleTurn({
      turnId: turn.id,
      status: 'failed',
      failureKind: kind,
      reason: `运行时 "${runtime}" 没答上来：${message}`,
    });
    this.deps.hub.publish(turn.id, {
      type: 'error',
      turnId: turn.id,
      attempt: attempt.attempt,
      kind,
      message,
      retryable: kind !== 'auth',
    });
    this.deps.registry.unregister(turn.id);
  }
}
