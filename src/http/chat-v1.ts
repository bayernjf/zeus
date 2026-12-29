/**
 * HTTP face for the office's direct-message windows (T0-M9a).
 *
 * One conversation = one employee + one runtime. The store is injected so the
 * same routes run against SQLite in serve and the memory store in tests.
 * Authorization reuses the board scopes (`zeus:board:read|write`) because the
 * operator token and the agent-facing `ZEUS_INTERNAL_TOKEN` already carry them.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  DEFAULT_CONVERSATION_TITLE,
  type ChatStore,
  type ChatTurn,
  type Conversation,
  type ConversationSummary,
} from '../core/org/chat-store.js';
import type { ChatSkillInput } from '../core/org/chat-turn-exec.js';
import type { ChatTurnEventHub } from '../core/org/chat-stream.js';
import {
  ChatConcurrencyLimitError,
  ChatEmployeeUnavailableError,
  ChatTurnInProgressError,
  ChatWorkspaceNotAllowedError,
  type ChatTurnService,
} from '../core/org/chat-turn-service.js';
import {
  PRIVATE_WORKSPACE_LABEL,
  ensurePrivateChatWorkspace,
  removePrivateChatWorkspace,
  resolveAllowedRepo,
  workspaceLabelFor,
} from '../core/org/chat-workspace.js';
import type { SkillSourceSpec } from '../core/org/skill-catalog.js';
import { exportChatFilename, exportChatMarkdown } from '../core/org/chat-export.js';
import { contentDisposition } from '../core/org/scheduled-run-export.js';
import type { Employee, Team } from '../core/org/roster.js';
import type { ChatIdentityStore } from '../core/org/chat-identity-store.js';
import type { AuditSink } from '../dispatch/dispatcher.js';
import { chatCsrfValid, chatSessionFromRequest } from './chat-auth-routes.js';
import { auditChat } from './chat-audit.js';

export const CHAT_MESSAGE_MAX_CHARS = 8000;
/** 6.16: bounded message pages; legacy calls without query still get full history. */
export const CHAT_MESSAGE_PAGE_DEFAULT = 50;
export const CHAT_MESSAGE_PAGE_MAX = 100;
/** 6.17: in-conversation search bounds (hits are newest-first). */
export const CHAT_MESSAGE_SEARCH_DEFAULT = 20;
export const CHAT_MESSAGE_SEARCH_MAX = 100;
export const CHAT_MESSAGE_SEARCH_QUERY_MAX = 200;
/** Characters of context returned around the first match; the full body never leaves the store. */
const CHAT_SEARCH_SNIPPET_CHARS = 160;
/** T0-M10a a5: renamed conversation titles are single-line and bounded. */
export const CHAT_TITLE_MAX_CHARS = 120;

/** M10b b3: an idempotency key is a short opaque token, not a payload. */
export const CHAT_CLIENT_REQUEST_ID_MAX_CHARS = 128;

export interface ChatEmployeeView {
  id: string;
  name: string;
  type: 'agent' | 'human';
  runtimeId: string;
  runtimeAvailable: boolean;
  /**
   * Whether the employee's effective runtime is on the chat allow-list. `false`
   * means the employee stays visible but greyed out (design §2.5.3: "员工不隐藏").
   */
  chatEnabled: boolean;
  /** Human reason shown when `chatEnabled` is false. */
  chatDisabledReason?: string | undefined;
  /** Display role from the employee profile; never inferred from the runtime. */
  role?: string | undefined;
  /** Declared skill ids; an empty list means the employee has no skills. */
  skills?: string[] | undefined;
  teamId?: string | undefined;
  /** Resolved team name when the roster can supply teams. */
  teamName?: string | undefined;
  bindingPrincipalId?: string | undefined;
}

export interface ChatConversationView extends ConversationSummary {
  employee: ChatEmployeeView;
  unreadCount?: number;
}

const DEFAULT_RUNTIME = 'doubao';

function hasOperatorBearer(request: FastifyRequest): boolean {
  return String(request.headers?.authorization ?? '').startsWith('Bearer ');
}

function employeeRuntime(employee: Employee, defaultRuntime = DEFAULT_RUNTIME): string {
  const id = employee.profile?.runtimeId?.trim();
  return id || defaultRuntime;
}

function bodyOf(request: FastifyRequest): Record<string, unknown> {
  return (request.body ?? {}) as Record<string, unknown>;
}

function chatAuthDeps(deps: ChatDeps) {
  return {
    identity: deps.identity!,
    employees: deps.employees,
    now: () => (deps.now?.() ?? new Date()).getTime(),
  };
}

function requirePrincipal(deps: ChatDeps, request: FastifyRequest, reply: FastifyReply) {
  if (hasOperatorBearer(request)) {
    return { error: reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'human messages require a principal session' }) };
  }
  const session = deps.identity ? chatSessionFromRequest(chatAuthDeps(deps), request) : null;
  if (!session) return { error: reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' }) };
  if (!chatCsrfValid({ identity: deps.identity!, employees: deps.employees }, request, session)) {
    return { error: reply.code(403).send({ code: 'CHAT_CSRF_REQUIRED', message: 'write requests need x-zeus-csrf' }) };
  }
  return { session };
}

function conversationAccess(deps: ChatDeps, request: FastifyRequest, conversation: Conversation): boolean {
  if (hasOperatorBearer(request)) {
    return (conversation.kind ?? 'agent_dm') === 'agent_dm';
  }
  const session = deps.identity ? chatSessionFromRequest(chatAuthDeps(deps), request) : null;
  if (session) return !!deps.identity?.getMember(conversation.id, session.principal.id) || conversation.createdByPrincipalId === session.principal.id;
  return (conversation.kind ?? 'agent_dm') === 'agent_dm';
}

function readableConversationIds(deps: ChatDeps, request: FastifyRequest): string[] {
  const operator = hasOperatorBearer(request);
  const session = !operator && deps.identity
    ? chatSessionFromRequest(chatAuthDeps(deps), request)
    : null;
  return deps.store.listConversations()
    .filter(conversation => session
      ? !!deps.identity?.getMember(conversation.id, session.principal.id)
        || conversation.createdByPrincipalId === session.principal.id
      : (conversation.kind ?? 'agent_dm') === 'agent_dm')
    .map(conversation => conversation.id);
}

function notFound(reply: FastifyReply, id: string): unknown {
  return reply.code(404).send({ code: 'CONVERSATION_NOT_FOUND', message: `conversation not found: ${id}` });
}

/**
 * T0-M9a: only an active agent employee may answer in chat. The roster is the
 * source of truth; a missing, human or disabled employee is refused here — the
 * turn service trusts a resolved employee, so a missing one must never reach it.
 */
function resolveChatEmployee(deps: ChatDeps, employeeId: string): Employee | undefined {
  const employee = deps.employees().find(candidate => candidate.id === employeeId);
  if (!employee) return undefined;
  if (employee.type !== 'agent' || employee.status !== 'active') return undefined;
  return employee;
}

function resolveActiveEmployee(deps: ChatDeps, employeeId: string): Employee | undefined {
  const employee = deps.employees().find(candidate => candidate.id === employeeId);
  return employee?.status === 'active' ? employee : undefined;
}

/** T0-M9a: the shared refusal for an employee that cannot answer in chat. */
function employeeInactiveReply(reply: FastifyReply, employeeId: string): unknown {
  return reply.code(409).send({
    code: 'EMPLOYEE_INACTIVE',
    message: `employee cannot answer in chat: ${employeeId}`,
  });
}

/**
 * T0-M10a a6: fail-closed allow-list check. The gate only applies when an
 * allow-list is assembled (serve always supplies one); `false` means the
 * runtime is registered but not on the chat allow-list.
 */
function runtimeNotAllowed(deps: ChatDeps, runtimeId: string): boolean {
  const allowed = deps.allowedRuntimes;
  return allowed !== undefined && !allowed().has(runtimeId);
}

function runtimeNotAllowedReply(reply: FastifyReply, runtimeId: string): unknown {
  return reply
    .code(400)
    .send({ code: 'CHAT_RUNTIME_NOT_ALLOWED', message: `runtime is not allowed in chat: ${runtimeId}` });
}

/**
 * M10b b5: a configured cap is full. 409 rather than 429 — nothing is queued and
 * no Retry-After is implied; the body carries the cap and the occupancy so the
 * caller can say when to try again.
 */
function concurrencyLimitReply(reply: FastifyReply, error: ChatConcurrencyLimitError): unknown {
  return reply.code(409).send({
    code: 'CHAT_CONCURRENCY_LIMIT',
    message: error.message,
    scope: error.scope,
    limit: error.limit,
    running: error.running,
    ...(error.employeeId ? { employeeId: error.employeeId } : {}),
  });
}

/** M10c: the bound repo left the allow-list — readable, actionable, never runs. */
function workspaceNotAllowedReply(reply: FastifyReply, error: ChatWorkspaceNotAllowedError): unknown {
  return reply.code(409).send({
    code: 'CHAT_WORKSPACE_NOT_ALLOWED',
    message: error.message,
    conversationId: error.conversationId,
    workspaceDir: error.workspaceDir,
  });
}

/**
 * T0-M9c / T0-M10d: resolve requested skill ids to their manuals. A skill only
 * travels when it is active AND declared in the employee's `profile.skills`
 * whitelist; an empty list means "no skills" (fail-closed, design §2.5.2.5).
 */
function resolveChatSkills(deps: ChatDeps, requested: readonly string[], employee: Employee | undefined): ChatSkillInput[] {
  if (!deps.skills) return [];
  const allowed = new Set(employee?.profile?.skills ?? []);
  const skills: ChatSkillInput[] = [];
  for (const skillId of requested) {
    if (!allowed.has(skillId)) continue;
    const spec = deps.skills(skillId);
    if (!spec || spec.status !== 'active') continue;
    skills.push({ id: spec.id, instructions: spec.instructions });
  }
  return skills;
}

/** The skill ids a turn was started with (`chat_turns.skill_ids_json`). */
function turnSkillIds(turn: ChatTurn): string[] {
  if (!turn.skillIdsJson) return [];
  try {
    const parsed: unknown = JSON.parse(turn.skillIdsJson);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
  } catch {
    // A hand-edited row must not turn a retry into a 500.
    return [];
  }
}

/**
 * M10b b3: read the optional idempotency key. Absent is fine; present but
 * malformed is a 400, because silently dropping the key is what lets a double
 * submit run twice.
 */
function readClientRequestId(body: Record<string, unknown>): { ok: true; value: string | undefined } | { ok: false } {
  const raw = body.clientRequestId;
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return { ok: false };
  const value = raw.trim();
  if (!value || value.length > CHAT_CLIENT_REQUEST_ID_MAX_CHARS) return { ok: false };
  return { ok: true, value };
}

/** M10c: repo binding status shown for a repo-mode conversation (warning only). */
export interface ChatRepoStatus {
  branch: string | null;
  head: string | null;
  dirty: boolean | null;
  detail: string;
  /** Board cards currently in progress against the same repo (warning only). */
  activeRuns: number;
}

export interface ChatWorkspaceView {
  kind: 'private' | 'repo';
  dir?: string | undefined;
  label: string;
  permissionMode: string;
  repo?: ChatRepoStatus | undefined;
}

export interface ChatDeps {
  store: ChatStore;
  identity?: ChatIdentityStore | undefined;
  audit?: AuditSink | undefined;
  /** Clock used for session expiry and other time-sensitive chat state. */
  now?: (() => Date) | undefined;
  /** Every roster employee; the route filters to active agents. */
  employees: () => readonly Employee[];
  /** Optional team lookup for human-readable employee metadata. */
  teams?: (() => readonly Team[]) | undefined;
  /** Runtime ids from the registry (source of truth for "can this answer"). */
  runtimes: () => string[];
  /**
   * T0-M10a a6: the chat allow-list (already intersected with the registry).
   * Absent means "no allow-list gate" — used by tests; serve always supplies it.
   */
  allowedRuntimes?: (() => ReadonlySet<string>) | undefined;
  /**
   * T0-M10a a6: runtime ids whose registry adapter carries `acp: true`. The
   * chat shell branches on this to pick the streaming path instead of the
   * one-shot path (never by hard-coding runtime ids).
   */
  acpRuntimes?: (() => string[]) | undefined;
  /** Configured default for employees without an explicit profile runtime. */
  defaultRuntime?: string | undefined;
  /** Configured one-shot fallback runtime; empty means fallback is disabled. */
  fallbackRuntime?: string | undefined;
  defaultOrganizationId?: (() => string | undefined) | undefined;
  /** M10a a4: the streaming turn runner; absent means POST messages answers 503. */
  turnService?: ChatTurnService | undefined;
  /** M10a a4: the in-memory event hub backing `GET /turns/:id/events`. */
  hub?: ChatTurnEventHub | undefined;
  /** M9b: resolve a selected skill id to its manual. */
  skills?: ((id: string) => SkillSourceSpec | undefined) | undefined;
  /** M9c: the employee skill catalogue backing the `/` picker. */
  listSkills?: (() => SkillSourceSpec[]) | undefined;
  /** M10c: root of private conversation workspaces (`<data>/chat-workspaces`). */
  workspacesRoot?: string | undefined;
  /** M10c: root of per-turn one-shot scratch dirs (`<data>/chat-runs`). */
  runsRoot?: string | undefined;
  /** M10c: `ZEUS_WORKSPACE_ALLOWED_REPOS` reader — the only repo authority. */
  workspaceAllowedRepos?: (() => readonly string[]) | undefined;
  /** M10c: branch/dirty + active-run warning for a repo-bound conversation. */
  workspaceRepoStatus?: ((repoPath: string) => Promise<ChatRepoStatus>) | undefined;
}

/** M9c: active employee skills for the chat input's `/` popup. */
export function listChatSkillsRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const query = (request.query ?? {}) as { employeeId?: string };
  const employeeId = typeof query.employeeId === 'string' ? query.employeeId.trim() : '';
  // T0-M10d: with an employee in scope the catalogue narrows to its
  // `profile.skills` whitelist; an empty list means no skills (fail-closed).
  const employee = employeeId ? deps.employees().find(candidate => candidate.id === employeeId) : undefined;
  const allowlist = employeeId ? new Set(employee?.profile?.skills ?? []) : undefined;
  const skills = (deps.listSkills?.() ?? [])
    .filter(skill => skill.status === 'active')
    .filter(skill => allowlist === undefined || allowlist.has(skill.id))
    .map(skill => ({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      version: skill.version,
      tags: skill.tags,
      status: skill.status,
    }));
  return reply.send({ skills });
}

export function listChatEmployeesRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const session = !hasOperatorBearer(request) && deps.identity
    ? chatSessionFromRequest(chatAuthDeps(deps), request)
    : null;
  const view = chatEmployeeDirectory(deps, session?.principal.id);
  return reply.send({
    employees: view.employees,
    runtimes: view.runtimes,
    ...(view.acpRuntimes.length > 0 ? { acpRuntimes: view.acpRuntimes } : {}),
    defaultRuntime: view.defaultRuntime,
    ...(view.fallbackRuntime ? { fallbackRuntime: view.fallbackRuntime } : {}),
  });
}

function chatEmployeeDirectory(deps: ChatDeps, principalId?: string): {
  employees: ChatEmployeeView[];
  runtimes: string[];
  acpRuntimes: string[];
  defaultRuntime: string;
  fallbackRuntime: string;
} {
  const runtimes = new Set(deps.runtimes());
  const defaultRuntime = deps.defaultRuntime?.trim() || DEFAULT_RUNTIME;
  const fallbackRuntime = deps.fallbackRuntime?.trim() || '';
  const allowed = deps.allowedRuntimes?.() ?? runtimes;
  const acpRuntimes = deps.acpRuntimes?.() ?? [];
  const teams = new Map((deps.teams?.() ?? []).map(team => [team.id, team.name]));
  const employees: ChatEmployeeView[] = deps
    .employees()
    .filter(employee => employee.status === 'active')
    .map(employee => {
      if (employee.type === 'human') {
        const binding = deps.identity?.getBindingForEmployee(employee.id);
        const role = employee.profile?.role?.trim();
        const teamName = employee.teamId ? teams.get(employee.teamId) : undefined;
        const self = !!binding && binding.principalId === principalId;
        return {
          id: employee.id,
          name: employee.name,
          type: 'human' as const,
          runtimeId: '',
          runtimeAvailable: true,
          chatEnabled: !!binding && !self,
          ...(role ? { role } : {}),
          skills: [],
          ...(binding ? { bindingPrincipalId: binding.principalId } : {}),
          ...(!binding ? { chatDisabledReason: principalId ? '未绑定登录身份' : '请先登录本地账号' } : {}),
          ...(self ? { chatDisabledReason: '这是你绑定的员工' } : {}),
          ...(employee.teamId ? { teamId: employee.teamId } : {}),
          ...(teamName ? { teamName } : {}),
        };
      }
      const runtimeId = employeeRuntime(employee, defaultRuntime);
      const chatEnabled = allowed.has(runtimeId);
      const role = employee.profile?.role?.trim();
      const teamName = employee.teamId ? teams.get(employee.teamId) : undefined;
      return {
        id: employee.id,
        name: employee.name,
        type: 'agent' as const,
        runtimeId,
        runtimeAvailable: runtimes.has(runtimeId),
        chatEnabled,
        ...(role ? { role } : {}),
        skills: [...(employee.profile?.skills ?? [])],
        ...(!chatEnabled ? { chatDisabledReason: `本轮不接 ${runtimeId}` } : {}),
        ...(employee.teamId ? { teamId: employee.teamId } : {}),
        ...(teamName ? { teamName } : {}),
      };
    });
  return { employees, runtimes: [...runtimes], acpRuntimes, defaultRuntime, fallbackRuntime };
}

export function createChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const body = bodyOf(request);
  const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim() : '';
  if (!employeeId) {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'employeeId is required' });
  }
  const employee = resolveActiveEmployee(deps, employeeId);
  if (employee?.type === 'agent' && !hasOperatorBearer(request)
    && deps.identity && chatSessionFromRequest(chatAuthDeps(deps), request)) {
    return reply.code(403).send({ code: 'CHAT_AGENT_DM_OPERATOR_ONLY', message: 'agent conversations require the operator credential' });
  }
  if (employee?.type === 'human') {
    const auth = requirePrincipal(deps, request, reply);
    if (auth.error) return auth.error;
    const identity = deps.identity!;
    const senderBinding = identity.listBindings(auth.session.principal.id)
      .find(binding => !binding.revokedAt && binding.organizationId === employee.organizationId);
    if (!senderBinding) return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'bind a human employee before sending human messages' });
    const targetBinding = identity.getBindingForEmployee(employee.id);
    if (!targetBinding) return reply.code(409).send({ code: 'CHAT_TARGET_NOT_BOUND', message: 'target employee is not bound to a principal' });
    if (targetBinding.organizationId !== employee.organizationId
      || identity.getPrincipal(targetBinding.principalId)?.status !== 'active') {
      return reply.code(409).send({ code: 'CHAT_TARGET_NOT_BOUND', message: 'target employee binding is not active in this organization' });
    }
    if (targetBinding.principalId === auth.session.principal.id) return reply.code(400).send({ code: 'CHAT_DM_SELF', message: 'cannot create a DM with your own employee' });
    if (typeof body.title === 'string' && body.title.trim().length > CHAT_TITLE_MAX_CHARS) {
      return reply.code(400).send({ code: 'CHAT_TITLE_INVALID', message: `title must be at most ${CHAT_TITLE_MAX_CHARS} characters` });
    }
    const created = deps.store.createConversation({
      employeeId,
      kind: 'human_dm',
      organizationId: employee.organizationId,
      runtimeId: '',
      createdByPrincipalId: auth.session.principal.id,
      ...(typeof body.title === 'string' ? { title: body.title } : {}),
    });
    identity.addMember({ conversationId: created.id, principalId: auth.session.principal.id, employeeId: senderBinding.employeeId, role: 'owner' });
    identity.addMember({ conversationId: created.id, principalId: targetBinding.principalId, employeeId: employee.id });
    const view = chatEmployeeDirectory(deps, auth.session.principal.id).employees.find(item => item.id === employee.id)!;
    return reply.code(201).send({ conversation: { ...created, employee: view, unreadCount: 0 } });
  }
  if (!employee) {
    return employeeInactiveReply(reply, employeeId);
  }
  const defaultRuntime = deps.defaultRuntime?.trim() || DEFAULT_RUNTIME;
  const requestedRuntime = typeof body.runtimeId === 'string' && body.runtimeId.trim() ? body.runtimeId.trim() : undefined;
  const runtimeId = requestedRuntime ?? employeeRuntime(employee, defaultRuntime);
  if (!deps.runtimes().includes(runtimeId)) {
    return reply.code(400).send({ code: 'RUNTIME_UNKNOWN', message: `runtime is not registered: ${runtimeId}` });
  }
  if (runtimeNotAllowed(deps, runtimeId)) {
    return runtimeNotAllowedReply(reply, runtimeId);
  }
  // M10c: a new conversation defaults to its private temporary workspace; the
  // "新开会话" branch of the switch dialog may ask for a repo-bound one.
  let workspaceKind: 'private' | 'repo' = 'private';
  let workspaceDir: string | undefined;
  let workspaceLabel: string | undefined;
  if (body.workspaceKind === 'repo' || body.repoPath !== undefined) {
    const repoPath = typeof body.repoPath === 'string' ? body.repoPath.trim() : '';
    const canonical = repoPath ? resolveAllowedRepo(repoPath, deps.workspaceAllowedRepos?.() ?? []) : undefined;
    if (!canonical) {
      return reply.code(400).send({
        code: 'CHAT_WORKSPACE_NOT_ALLOWED',
        message: `repo is not in ZEUS_WORKSPACE_ALLOWED_REPOS: ${repoPath || '(missing repoPath)'}`,
      });
    }
    workspaceKind = 'repo';
    workspaceDir = canonical;
    workspaceLabel = workspaceLabelFor('repo', canonical);
  }
  // T0-M10a a5: a create-time title obeys the same size bound as a rename.
  if (typeof body.title === 'string' && body.title.trim().length > CHAT_TITLE_MAX_CHARS) {
    return reply
      .code(400)
      .send({ code: 'CHAT_TITLE_INVALID', message: `title must be at most ${CHAT_TITLE_MAX_CHARS} characters` });
  }
  const created = deps.store.createConversation({
    employeeId,
    organizationId: employee.organizationId || deps.defaultOrganizationId?.(),
    runtimeId,
    workspaceKind,
    ...(workspaceDir !== undefined ? { workspaceDir } : {}),
    ...(workspaceLabel !== undefined ? { workspaceLabel } : {}),
    ...(typeof body.title === 'string' ? { title: body.title } : {}),
  });
  if (workspaceKind === 'private' && deps.workspacesRoot) {
    try {
      const dir = ensurePrivateChatWorkspace(deps.workspacesRoot, created.id);
      const updated = deps.store.updateConversation(created.id, {
        workspaceKind: 'private',
        workspaceDir: dir,
        workspaceLabel: PRIVATE_WORKSPACE_LABEL,
      });
      return reply.code(201).send({ conversation: updated ?? created });
    } catch {
      // Fall through with the base row; the turn service retries the mkdir.
    }
  }
  return reply.code(201).send({ conversation: created });
}

export function listChatConversationsRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  // A repeated `employeeId` query param arrives as an array; only a single string
  // is a meaningful filter (an array would silently match nothing in the store).
  const employeeId = ((request.query ?? {}) as { employeeId?: unknown }).employeeId;
  const session = !hasOperatorBearer(request) && deps.identity
    ? chatSessionFromRequest(chatAuthDeps(deps), request)
    : null;
  const summaries = deps.store.listConversationSummaries(typeof employeeId === 'string' ? { employeeId } : {})
    .filter(summary => session
      ? !!deps.identity?.getMember(summary.id, session.principal.id) || summary.createdByPrincipalId === session.principal.id
      : (summary.kind ?? 'agent_dm') === 'agent_dm');
  const employees = new Map(chatEmployeeDirectory(deps, session?.principal.id).employees.map(employee => [employee.id, employee]));
  const unread = session && deps.identity ? deps.identity.inboxUnreadCounts(session.principal.id) : new Map<string, number>();
  const conversations: ChatConversationView[] = summaries.map(summary => ({
    ...summary,
    unreadCount: unread.get(summary.id) ?? 0,
    employee: employees.get(summary.employeeId) ?? {
      id: summary.employeeId,
      name: summary.employeeId,
      runtimeId: summary.runtimeId,
      runtimeAvailable: false,
      chatEnabled: false,
      type: (summary.kind ?? 'agent_dm') === 'human_dm' ? 'human' : 'agent',
    },
  }));
  return reply.send({ conversations });
}

function workspaceViewOf(conversation: Conversation): ChatWorkspaceView {
  const kind = conversation.workspaceKind ?? 'private';
  return {
    kind,
    ...(conversation.workspaceDir ? { dir: conversation.workspaceDir } : {}),
    label: conversation.workspaceLabel || workspaceLabelFor(kind, conversation.workspaceDir),
    permissionMode: conversation.permissionMode ?? 'ask',
  };
}

function chatMessagePageQuery(request: FastifyRequest): { paged: boolean; limit: number; before?: string | undefined } | null {
  const query = (request.query ?? {}) as Record<string, unknown>;
  if (query.limit === undefined && query.before === undefined) return { paged: false, limit: CHAT_MESSAGE_PAGE_DEFAULT };
  const rawLimit = query.limit ?? String(CHAT_MESSAGE_PAGE_DEFAULT);
  const limit = typeof rawLimit === 'string' && /^[1-9]\d*$/.test(rawLimit) ? Number(rawLimit) : NaN;
  if (!Number.isSafeInteger(limit) || limit > CHAT_MESSAGE_PAGE_MAX || (query.before !== undefined && (typeof query.before !== 'string' || query.before.trim() === ''))) return null;
  return { paged: true, limit, before: query.before as string | undefined };
}

function invalidChatPage(reply: FastifyReply): unknown {
  return reply.code(400).send({ code: 'CHAT_MESSAGE_PAGE_INVALID', message: 'limit must be an integer between 1 and 100; before must be a non-empty message id' });
}

export function getChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  if (!conversationAccess(deps, request, conversation)) return notFound(reply, id);
  const pageQuery = chatMessagePageQuery(request);
  if (pageQuery === null) return invalidChatPage(reply);
  const page = pageQuery.paged
    ? deps.store.listMessagesPage(id, { limit: pageQuery.limit, before: pageQuery.before })
    : { messages: deps.store.listMessages(id), nextBefore: null, hasMore: false };
  if (page === null) {
    return reply.code(400).send({ code: 'CHAT_MESSAGE_CURSOR_INVALID', message: 'before message does not exist in this conversation' });
  }
  const messages = page.messages;
  const pageMeta = pageQuery.paged ? { nextBefore: page.nextBefore, hasMore: page.hasMore } : {};
  const workspace = workspaceViewOf(conversation);
  // M10c: repo-bound conversations report branch/dirty + same-repo active runs.
  // The async status lookup only runs for repo workspaces, so the private path
  // stays synchronous for unit tests.
  if (workspace.kind === 'repo' && deps.workspaceRepoStatus && conversation.workspaceDir) {
    return deps.workspaceRepoStatus(conversation.workspaceDir)
      .then(repo => reply.send({ conversation, messages, ...pageMeta, workspace: { ...workspace, repo } }))
      .catch(() => reply.send({ conversation, messages, ...pageMeta, workspace }));
  }
  return reply.send({ conversation, messages, ...pageMeta, workspace });
}

export function listChatMessagesRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  if (!conversationAccess(deps, request, conversation)) return notFound(reply, id);
  const pageQuery = chatMessagePageQuery(request);
  if (pageQuery === null) return invalidChatPage(reply);
  if (!pageQuery.paged) return reply.send({ messages: deps.store.listMessages(id) });
  const page = deps.store.listMessagesPage(id, { limit: pageQuery.limit, before: pageQuery.before });
  if (page === null) {
    return reply.code(400).send({ code: 'CHAT_MESSAGE_CURSOR_INVALID', message: 'before message does not exist' });
  }
  return reply.send({ messages: page.messages, nextBefore: page.nextBefore, hasMore: page.hasMore });
}

/** ASCII-only lowercase, matching the stores' folding (and SQLite's built-in `lower()`). */
function asciiLowerText(text: string): string {
  return text.replace(/[A-Z]/g, char => String.fromCharCode(char.charCodeAt(0) + 32));
}

/**
 * 6.17: a bounded window around the first match plus the non-overlapping match
 * count. Whitespace is collapsed for one-line display, so a query that spans a
 * line break still matches server-side while the snippet shows it as a space.
 */
function chatSearchSnippet(content: string, query: string): { snippet: string; matchCount: number } {
  const haystack = asciiLowerText(content);
  const needle = asciiLowerText(query);
  const first = needle === '' ? -1 : haystack.indexOf(needle);
  if (first === -1) return { snippet: '', matchCount: 0 };
  let matchCount = 0;
  for (let at = first; at !== -1; at = haystack.indexOf(needle, at + needle.length)) matchCount += 1;
  const start = Math.max(0, first - Math.floor(CHAT_SEARCH_SNIPPET_CHARS / 2));
  const end = Math.min(content.length, start + CHAT_SEARCH_SNIPPET_CHARS);
  const body = content.slice(start, end).replace(/\s+/g, ' ').trim();
  return { snippet: `${start > 0 ? '…' : ''}${body}${end < content.length ? '…' : ''}`, matchCount };
}

/**
 * 6.17: `GET /api/v1/chat/conversations/:id/messages/search?q=&limit=`.
 * Results are newest-first and carry only a snippet, never the whole message
 * body; `hasMore` reports matches beyond `limit` instead of truncating silently.
 */
export function searchChatMessagesRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  if (!conversationAccess(deps, request, conversation)) return notFound(reply, id);
  const query = (request.query ?? {}) as Record<string, unknown>;
  const text = typeof query.q === 'string' ? query.q.trim() : '';
  const rawLimit = query.limit ?? String(CHAT_MESSAGE_SEARCH_DEFAULT);
  const limit = typeof rawLimit === 'string' && /^[1-9]\d*$/.test(rawLimit) ? Number(rawLimit) : NaN;
  if (text === '' || text.length > CHAT_MESSAGE_SEARCH_QUERY_MAX || !Number.isSafeInteger(limit) || limit > CHAT_MESSAGE_SEARCH_MAX) {
    return reply.code(400).send({
      code: 'CHAT_MESSAGE_SEARCH_INVALID',
      message: `q must be a non-empty string of at most ${CHAT_MESSAGE_SEARCH_QUERY_MAX} characters; limit must be an integer between 1 and ${CHAT_MESSAGE_SEARCH_MAX}`,
    });
  }
  const found = deps.store.searchMessages(id, { query: text, limit });
  return reply.send({
    query: text,
    results: found.hits.map(message => {
      const { snippet, matchCount } = chatSearchSnippet(message.content, text);
      return { id: message.id, role: message.role, createdAt: message.createdAt, snippet, matchCount };
    }),
    hasMore: found.hasMore,
  });
}

/** M0: `GET /api/v1/chat/messages/search?q=&scope=all&conversationId=&role=&from=&to=&limit=`. */
export function searchAllChatMessagesRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const query = (request.query ?? {}) as Record<string, unknown>;
  const text = typeof query.q === 'string' ? query.q.trim() : '';
  const rawLimit = query.limit ?? String(CHAT_MESSAGE_SEARCH_DEFAULT);
  const limit = typeof rawLimit === 'string' && /^[1-9]\d*$/.test(rawLimit) ? Number(rawLimit) : NaN;
  if (text === '' || text.length > CHAT_MESSAGE_SEARCH_QUERY_MAX || !Number.isSafeInteger(limit) || limit > CHAT_MESSAGE_SEARCH_MAX) {
    return reply.code(400).send({
      code: 'CHAT_MESSAGE_SEARCH_INVALID',
      message: `q must be a non-empty string of at most ${CHAT_MESSAGE_SEARCH_QUERY_MAX} characters; limit must be an integer between 1 and ${CHAT_MESSAGE_SEARCH_MAX}`,
    });
  }
  const conversationId = typeof query.conversationId === 'string' && query.conversationId !== '' ? query.conversationId : undefined;
  const allowedIds = readableConversationIds(deps, request);
  if (conversationId !== undefined && !allowedIds.includes(conversationId)) return notFound(reply, conversationId);
  const roleRaw = typeof query.role === 'string' && query.role !== '' ? query.role : undefined;
  if (roleRaw !== undefined && roleRaw !== 'user' && roleRaw !== 'agent' && roleRaw !== 'system') {
    return reply.code(400).send({ code: 'CHAT_MESSAGE_SEARCH_INVALID', message: 'role must be user, agent or system' });
  }
  const dateBound = (raw: unknown, endOfDay: boolean): string | undefined => {
    if (raw === undefined || raw === '') return undefined;
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw new Error('invalid date');
    }
    const parsed = new Date(`${raw}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) throw new Error('invalid date');
    if (endOfDay) parsed.setUTCHours(23, 59, 59, 999);
    return parsed.toISOString();
  };
  let from: string | undefined;
  let to: string | undefined;
  try {
    from = dateBound(query.from, false);
    to = dateBound(query.to, true);
  } catch {
    return reply.code(400).send({ code: 'CHAT_MESSAGE_SEARCH_INVALID', message: 'from and to must be YYYY-MM-DD dates' });
  }
  if (from !== undefined && to !== undefined && from > to) {
    return reply.code(400).send({ code: 'CHAT_MESSAGE_SEARCH_INVALID', message: 'from must not be after to' });
  }
  const found = deps.store.searchAllMessages({
    query: text,
    limit,
    conversationId,
    conversationIds: allowedIds,
    role: roleRaw,
    from,
    to,
  });
  const conversations = new Map(deps.store.listConversations().map(conversation => [conversation.id, conversation]));
  const employees = new Map(deps.employees().map(employee => [employee.id, employee]));
  return reply.send({
    query: text,
    results: found.hits.map(message => {
      const conversation = conversations.get(message.conversationId);
      const employee = conversation ? employees.get(conversation.employeeId) : undefined;
      const { snippet, matchCount } = chatSearchSnippet(message.content, text);
      return {
        id: message.id,
        conversationId: message.conversationId,
        conversationTitle: conversation?.title ?? '',
        employeeId: conversation?.employeeId ?? '',
        employeeName: employee?.name ?? '',
        role: message.role,
        createdAt: message.createdAt,
        snippet,
        matchCount,
      };
    }),
    hasMore: found.hasMore,
  });
}

/**
 * 6.18: one conversation as a downloadable markdown file.
 *
 * The whole retained history is exported in chronological order through
 * `listMessages` (the same full read the turn service relies on), so the file
 * never silently stops at the first page. `format` is optional and only
 * `markdown` is accepted today; the file shape lives in `chat-export` so tests
 * can pin it without the HTTP layer.
 */
export function exportChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  if (!conversationAccess(deps, request, conversation)) return notFound(reply, id);
  const query = (request.query ?? {}) as Record<string, unknown>;
  const format = query.format === undefined ? 'markdown' : query.format;
  if (format !== 'markdown' && format !== 'md') {
    return reply.code(400).send({ code: 'CHAT_EXPORT_FORMAT_INVALID', message: 'format must be markdown' });
  }
  const employee = deps.employees().find(candidate => candidate.id === conversation.employeeId);
  const messages = deps.store.listMessages(id);
  const filename = exportChatFilename(conversation, { employeeName: employee?.name });
  reply.header('content-type', 'text/markdown; charset=utf-8');
  reply.header('content-disposition', contentDisposition(filename, 'chat-export.md'));
  return reply.send(exportChatMarkdown(conversation, messages, { employeeName: employee?.name }));
}

export function patchChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const existing = deps.store.getConversation(id);
  if (!existing) return notFound(reply, id);
  if (!conversationAccess(deps, request, existing)) return notFound(reply, id);
  const body = bodyOf(request);
  const patch: { title?: string; runtimeId?: string } = {};
  if (typeof body.title === 'string') {
    // T0-M10a a5: a rename is a non-empty single line within the size bound.
    const title = body.title.trim().replace(/\s+/g, ' ');
    if (!title) {
      return reply.code(400).send({ code: 'CHAT_TITLE_INVALID', message: 'title must not be empty' });
    }
    if (title.length > CHAT_TITLE_MAX_CHARS) {
      return reply
        .code(400)
        .send({ code: 'CHAT_TITLE_INVALID', message: `title must be at most ${CHAT_TITLE_MAX_CHARS} characters` });
    }
    patch.title = title;
  }
  if (typeof body.runtimeId === 'string') {
    if ((existing.kind ?? 'agent_dm') !== 'agent_dm') {
      return reply.code(400).send({ code: 'CHAT_RUNTIME_NOT_APPLICABLE', message: 'human conversations do not have a runtime' });
    }
    const runtimeId = body.runtimeId.trim();
    if (!deps.runtimes().includes(runtimeId)) {
      return reply.code(400).send({ code: 'RUNTIME_UNKNOWN', message: `runtime is not registered: ${runtimeId}` });
    }
    if (runtimeNotAllowed(deps, runtimeId)) {
      return runtimeNotAllowedReply(reply, runtimeId);
    }
    patch.runtimeId = runtimeId;
  }
  const conversation: Conversation | undefined = deps.store.updateConversation(id, patch);
  return reply.send({ conversation });
}

/**
 * T0-M10a a5: delete a conversation and its four-tier rows (application-level
 * cascade in the store). A queued/running turn blocks deletion with 409
 * `CHAT_CONVERSATION_RUNNING` — never cascade-delete under a live process. The
 * private workspace directory is removed after a successful delete; a
 * repo-bound directory is never touched.
 */
export function deleteChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const existing = deps.store.getConversation(id);
  if (!existing) return notFound(reply, id);
  if (!conversationAccess(deps, request, existing)) return notFound(reply, id);
  const activeInStore = deps.store.listTurns(id).some(turn => turn.status === 'running' || turn.status === 'queued');
  const activeInMemory = typeof deps.turnService?.hasRunningTurn === 'function' && deps.turnService.hasRunningTurn(id);
  if (activeInStore || activeInMemory) {
    return reply.code(409).send({
      code: 'CHAT_CONVERSATION_RUNNING',
      message: 'conversation has a running turn; stop it before deleting',
    });
  }
  if (deps.identity && (existing.kind ?? 'agent_dm') !== 'agent_dm') {
    const session = chatSessionFromRequest(chatAuthDeps(deps), request);
    if (session) return reply.code(403).send({ code: 'CHAT_HISTORY_RETAINED', message: 'principal conversations are retained; use an operator cleanup flow' });
  }
  if (deps.identity) deps.identity.deleteConversationData(id);
  const deleted = deps.store.deleteConversation(id);
  if (!deleted) return notFound(reply, id);
  const workspaceKind = existing.workspaceKind ?? 'private';
  if (workspaceKind === 'private' && deps.workspacesRoot) {
    removePrivateChatWorkspace(deps.workspacesRoot, id);
  }
  // One-shot turns write into `<runsRoot>/<conversationId>`; drop it with the
  // same id guard, regardless of the conversation's workspace kind.
  if (deps.runsRoot) {
    removePrivateChatWorkspace(deps.runsRoot, id);
  }
  return reply.send({ deleted: true, id });
}
/**
 * One turn, accepted asynchronously: record the human line, create the turn and
 * fire the attempt, then answer 202 with the turn id. The caller subscribes to
 * `GET /api/v1/chat/turns/:turnId/events` for the streamed answer; there is no
 * longer a blocking reply here (both the ACP streaming path and the one-shot
 * fallback run through the same turn service).
 */
export async function postChatMessageRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  if (!conversationAccess(deps, request, conversation)) return notFound(reply, id);

  if ((conversation.kind ?? 'agent_dm') === 'human_dm') {
    const auth = requirePrincipal(deps, request, reply);
    if (auth.error) return auth.error;
    const identity = deps.identity!;
    const member = identity.getMember(id, auth.session.principal.id);
    if (!member || member.state !== 'active') return notFound(reply, id);
    const body = bodyOf(request);
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'content is required' });
    if (content.length > CHAT_MESSAGE_MAX_CHARS) return reply.code(400).send({ code: 'VALIDATION_FAILED', message: `content exceeds ${CHAT_MESSAGE_MAX_CHARS} characters` });
    const clientMessageId = typeof body.clientMessageId === 'string' && body.clientMessageId.trim() ? body.clientMessageId.trim() : undefined;
    if (clientMessageId && clientMessageId.length > CHAT_CLIENT_REQUEST_ID_MAX_CHARS) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: `clientMessageId must be at most ${CHAT_CLIENT_REQUEST_ID_MAX_CHARS} characters` });
    }
    const existing = clientMessageId ? deps.store.getMessageByClientMessageId(id, clientMessageId) : undefined;
    if (existing) return reply.send({ message: existing, duplicate: true });
    const senderBinding = identity.listBindings(auth.session.principal.id)
      .find(binding => !binding.revokedAt && binding.employeeId === member.employeeId);
    if (!senderBinding) return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'sender employee is no longer bound' });
    const senderEmployee = deps.employees().find(candidate => candidate.id === member.employeeId);
    if (!senderEmployee || senderEmployee.type !== 'human' || senderEmployee.status !== 'active'
      || senderEmployee.organizationId !== conversation.organizationId) {
      return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'sender employee is no longer active in this organization' });
    }
    for (const recipient of identity.listMembers(id)) {
      if (recipient.principalId === auth.session.principal.id || recipient.state !== 'active') continue;
      const binding = identity.getBindingForEmployee(recipient.employeeId);
      const employee = deps.employees().find(candidate => candidate.id === recipient.employeeId);
      if (!binding || binding.principalId !== recipient.principalId || binding.organizationId !== conversation.organizationId
        || !employee || employee.type !== 'human' || employee.status !== 'active'
        || identity.getPrincipal(recipient.principalId)?.status !== 'active') {
        return reply.code(409).send({ code: 'CHAT_TARGET_NOT_BOUND', message: 'recipient is no longer bound to an active human employee' });
      }
    }
    const message = deps.store.appendMessage({
      conversationId: id,
      role: 'user',
      senderKind: 'human',
      senderPrincipalId: auth.session.principal.id,
      senderEmployeeId: member.employeeId,
      ...(clientMessageId ? { clientMessageId } : {}),
      content,
    });
    auditChat(deps.audit, 'chat-human-message-sent', {
      principalId: auth.session.principal.id,
      employeeId: member.employeeId,
      conversationId: id,
      messageId: message.id,
    });
    for (const recipient of identity.listMembers(id)) {
      if (recipient.principalId !== auth.session.principal.id && recipient.state === 'active') {
        identity.deliverMessage(message.id, recipient.principalId);
      }
    }
    if (conversation.title === DEFAULT_CONVERSATION_TITLE) {
      deps.store.updateConversation(id, { title: content.replace(/\s+/g, ' ').slice(0, 30) });
    }
    return reply.code(201).send({ message });
  }

  // T0-M10a a6: re-check the conversation's runtime against the allow-list on
  // every write. A conversation created while the list was wider (e.g. `*`) must
  // stop executing once the list narrows, not keep running a now-banned runtime.
  const conversationRuntime = (conversation.runtimeId ?? '').trim();
  if (conversationRuntime && runtimeNotAllowed(deps, conversationRuntime)) {
    return runtimeNotAllowedReply(reply, conversationRuntime);
  }

  const body = bodyOf(request);
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'content is required' });
  }
  if (content.length > CHAT_MESSAGE_MAX_CHARS) {
    return reply
      .code(400)
      .send({ code: 'VALIDATION_FAILED', message: `content exceeds ${CHAT_MESSAGE_MAX_CHARS} characters` });
  }
  // M10b b3: the idempotency key is optional, but a malformed one is refused
  // rather than silently dropped — a dropped key turns a double submit into two
  // runs, which is exactly what the key exists to prevent.
  const clientRequestId = readClientRequestId(body);
  if (!clientRequestId.ok) {
    return reply.code(400).send({
      code: 'VALIDATION_FAILED',
      message: `clientRequestId must be a non-empty string of at most ${CHAT_CLIENT_REQUEST_ID_MAX_CHARS} characters`,
    });
  }
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  // A repeat of a key that already created a turn answers with that turn even
  // while it is still running, so the single-flight guard must not fire for it.
  const replay = clientRequestId.value ? deps.store.getTurnByClientRequestId(id, clientRequestId.value) : undefined;
  if (!replay && turnService.hasRunningTurn(id)) {
    return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'this conversation already has a turn running' });
  }

  const employee = resolveChatEmployee(deps, conversation.employeeId);
  if (!employee) {
    return employeeInactiveReply(reply, conversation.employeeId);
  }
  const requested = Array.isArray(body.skillIds)
    ? body.skillIds.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    : [];
  const skills = resolveChatSkills(deps, requested, employee);

  try {
    const { turn, userMessage, duplicate } = turnService.startTurn({
      conversation,
      employee,
      systemPrompt: employee?.profile?.systemPrompt,
      skills,
      history: deps.store.listMessages(id),
      userText: content,
      ...(clientRequestId.value ? { clientRequestId: clientRequestId.value } : {}),
    });
    if (!duplicate && conversation.title === DEFAULT_CONVERSATION_TITLE) {
      const title = content.replace(/\s+/g, ' ').trim().slice(0, 30);
      if (title) deps.store.updateConversation(id, { title });
    }
    return reply.code(202).send({ turn, userMessage, ...(duplicate ? { duplicate: true } : {}) });
  } catch (error) {
    if (error instanceof ChatTurnInProgressError) {
      return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'this conversation already has a turn running' });
    }
    if (error instanceof ChatConcurrencyLimitError) return concurrencyLimitReply(reply, error);
    if (error instanceof ChatWorkspaceNotAllowedError) return workspaceNotAllowedReply(reply, error);
    if (error instanceof ChatEmployeeUnavailableError) return employeeInactiveReply(reply, conversation.employeeId);
    throw error;
  }
}

export function markChatReadRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  if ((conversation.kind ?? 'agent_dm') !== 'human_dm') return notFound(reply, id);
  const auth = requirePrincipal(deps, request, reply);
  if (auth.error) return auth.error;
  const identity = deps.identity!;
  const currentMember = identity.getMember(id, auth.session.principal.id);
  if (!currentMember || currentMember.state !== 'active') return notFound(reply, id);
  const messages = deps.store.listMessages(id);
  const member = identity.markRead(id, auth.session.principal.id, messages[messages.length - 1]?.seq ?? 0);
  if (member) auditChat(deps.audit, 'chat-human-message-read', { principalId: auth.session.principal.id, conversationId: id });
  return reply.send({ member, unreadCount: identity.unreadCount(id, auth.session.principal.id) });
}

/**
 * T0-M10c: answer a pending permission card on a running turn.
 *
 * `scope: 'session'` is the "allow for this session" button: the grant is
 * remembered for the conversation's current execution context (cleared on a
 * workspace switch or retry). First-answer-wins: a second answer gets 409
 * `PERMISSION_ALREADY_RESOLVED` with the status that won.
 */
export function answerChatPermissionRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { turnId, permissionId } = request.params as { turnId: string; permissionId: string };
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  const body = bodyOf(request);
  const rawOutcome = typeof body.outcome === 'string' ? body.outcome : '';
  const outcome = rawOutcome === 'cancelled' ? 'cancelled' : rawOutcome === 'selected' ? 'selected' : '';
  if (!outcome) {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'outcome must be "selected" or "cancelled"' });
  }
  const rawScope = typeof body.scope === 'string' ? body.scope : '';
  if (rawScope && rawScope !== 'once' && rawScope !== 'session') {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'scope must be "once" or "session"' });
  }
  const scope = rawScope === 'session' ? 'session' : rawScope === 'once' ? 'once' : undefined;
  const optionId = typeof body.optionId === 'string' && body.optionId.trim() ? body.optionId.trim() : undefined;

  if (typeof turnService.answerPermissionDetailed === 'function') {
    const result = turnService.answerPermissionDetailed(turnId, permissionId, outcome, optionId, scope);
    if (result.ok) {
      return reply.send({
        answered: true,
        permissionId,
        outcome,
        ...(result.optionId ? { optionId: result.optionId } : {}),
        ...(scope ? { scope } : {}),
      });
    }
    if (result.reason === 'already_resolved') {
      return reply.code(409).send({
        code: 'PERMISSION_ALREADY_RESOLVED',
        message: `permission ${permissionId} was already resolved${result.status ? ` (${result.status})` : ''}`,
        permissionId,
        status: result.status ?? 'resolved',
      });
    }
    return reply.code(404).send({
      code: 'PERMISSION_NOT_FOUND',
      message: `no pending permission ${permissionId} on turn ${turnId}`,
    });
  }

  // Legacy/mocked service shape: plain boolean answerPermission.
  const answered = turnService.answerPermission(turnId, permissionId, outcome, optionId);
  if (!answered) {
    return reply.code(404).send({
      code: 'PERMISSION_NOT_FOUND',
      message: `no pending permission ${permissionId} on turn ${turnId}`,
    });
  }
  return reply.send({ answered: true, permissionId, outcome, ...(scope ? { scope } : {}) });
}

/**
 * M10b b1: stop a running turn. The five steps live in
 * `ChatTurnService.cancelTurn`; the route only maps its result onto HTTP:
 * unknown turn 404, turn that is no longer running 409.
 */
export function cancelChatTurnRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { turnId } = request.params as { turnId: string };
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  const result = turnService.cancelTurn(turnId);
  if (!result.ok) {
    if (result.reason === 'not_found') {
      return reply.code(404).send({ code: 'CHAT_TURN_NOT_FOUND', message: `unknown turn: ${turnId}` });
    }
    return reply.code(409).send({ code: 'CHAT_TURN_NOT_RUNNING', message: `turn is not running: ${turnId}` });
  }
  return reply.code(202).send({ turn: result.turn, cancelRequested: true });
}

/**
 * M10b b2: run a settled turn again. The turn keeps its own question — no user
 * row is appended — and the new attempt answers on a fresh agent row. The
 * allow-list is re-checked here for the same reason `POST messages` re-checks
 * it: a conversation created while the list was wider must not execute again.
 */
export function retryChatTurnRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { turnId } = request.params as { turnId: string };
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  const turn = deps.store.getTurn(turnId);
  if (!turn) {
    return reply.code(404).send({ code: 'CHAT_TURN_NOT_FOUND', message: `unknown turn: ${turnId}` });
  }
  const conversation = deps.store.getConversation(turn.conversationId);
  if (!conversation) return notFound(reply, turn.conversationId);

  const conversationRuntime = (conversation.runtimeId ?? '').trim();
  if (conversationRuntime && runtimeNotAllowed(deps, conversationRuntime)) {
    return runtimeNotAllowedReply(reply, conversationRuntime);
  }

  const employee = resolveChatEmployee(deps, conversation.employeeId);
  if (!employee) {
    return employeeInactiveReply(reply, conversation.employeeId);
  }
  let result;
  try {
    result = turnService.retryTurn(turnId, {
      employee,
      systemPrompt: employee?.profile?.systemPrompt,
      skills: resolveChatSkills(deps, turnSkillIds(turn), employee),
    });
  } catch (error) {
    // A retry puts a turn back into `running`, so it answers to the same caps.
    if (error instanceof ChatConcurrencyLimitError) return concurrencyLimitReply(reply, error);
    if (error instanceof ChatWorkspaceNotAllowedError) return workspaceNotAllowedReply(reply, error);
    if (error instanceof ChatEmployeeUnavailableError) return employeeInactiveReply(reply, conversation.employeeId);
    throw error;
  }
  if (!result.ok) {
    if (result.reason === 'not_found') {
      return reply.code(404).send({ code: 'CHAT_TURN_NOT_FOUND', message: `unknown turn: ${turnId}` });
    }
    if (result.reason === 'in_progress') {
      return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'this conversation already has a turn running' });
    }
    if (result.reason === 'prompt_missing') {
      return reply.code(409).send({ code: 'CHAT_TURN_NOT_RETRYABLE', message: `turn has no question to re-ask: ${turnId}` });
    }
    return reply.code(409).send({ code: 'CHAT_TURN_NOT_RETRYABLE', message: `turn cannot be retried: ${turnId}` });
  }
  return reply.code(202).send({ turn: result.turn });
}

/**
 * T0-M10c: switch a conversation's workspace (design §2.5.2.4).
 *
 * Only idle conversations may switch (409 `CHAT_TURN_IN_PROGRESS` while a turn
 * runs). `kind: 'repo'` accepts only paths from `ZEUS_WORKSPACE_ALLOWED_REPOS`
 * (400 `CHAT_WORKSPACE_NOT_ALLOWED`); `kind: 'private'` returns to the
 * conversation's private temporary directory. A successful switch closes the
 * open ACP session generation, opens a new one, clears session-scoped
 * permission grants and appends a system message describing the move.
 */
export function switchChatWorkspaceRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const existing = deps.store.getConversation(id);
  if (!existing) return notFound(reply, id);
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  const body = bodyOf(request);
  const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
  if (kind !== 'private' && kind !== 'repo') {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'kind must be "private" or "repo"' });
  }
  let repoPath = '';
  if (kind === 'repo') {
    repoPath = typeof body.repoPath === 'string' ? body.repoPath.trim() : '';
    if (!repoPath) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'repoPath is required for a repo workspace' });
    }
  }
  const result = turnService.switchWorkspace(id, kind === 'repo' ? { kind: 'repo', repoPath } : { kind: 'private' });
  if (!result.ok) {
    if (result.reason === 'not_found') return notFound(reply, id);
    if (result.reason === 'running') {
      return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'stop the running turn before switching workspace' });
    }
    return reply.code(400).send({
      code: 'CHAT_WORKSPACE_NOT_ALLOWED',
      message: `repo is not in ZEUS_WORKSPACE_ALLOWED_REPOS: ${repoPath}`,
    });
  }
  return reply.send({
    conversation: result.conversation,
    workspace: workspaceViewOf(result.conversation),
    ...(result.generation ? { generation: result.generation } : {}),
    ...(result.message ? { message: result.message } : {}),
  });
}
