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
  type ChatMessage,
  type ChatConversationLink,
  type ChatUpgrade,
  type ChatUpgradeExecutionForm,
  type ChatTaskAnchor,
  type ChatTaskAnchorKind,
  type Conversation,
  type ConversationSummary,
} from '../core/org/chat-store.js';
import type { ChatSkillInput } from '../core/org/chat-turn-exec.js';
import type { ChatTurnEventHub } from '../core/org/chat-stream.js';
import {
  ChatConcurrencyLimitError,
  ChatEmployeeUnavailableError,
  ChatQueueFullError,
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
import type { ChatAgentPolicy, ChatConversationMember, ChatIdentityStore } from '../core/org/chat-identity-store.js';
import type { AddChatMemberInput } from '../core/org/chat-identity-store.js';
import { resolveChatMentions } from '../core/org/chat-mentions.js';
import {
  buildChatDecisionProposal,
  buildChatExecutionTaskPayload,
  buildChatUpgradeSourceSnapshot,
  chatDecisionMemoryEvent,
  meetingDraftsFromChatUpgrade,
  meetingIdForChatUpgrade,
  parseChatExecutionConfirmation,
  parseChatUpgradeRequest,
  sameChatExecutionForm,
  sameChatUpgradeRequest,
  type ChatUpgradeDecisionActor,
  type ParsedChatUpgradeRequest,
} from '../core/org/chat-upgrades.js';
import type { OrgService } from '../core/org/org-service.js';
import type { OrgTask, OrgTaskPreflightResult } from '../core/org/types.js';
import type { DecisionService } from '../core/decision-service/service.js';
import type { DecisionRecord } from '../core/decision-service/types.js';
import type { MemoryStore } from '../memory/memory-store.js';
import type { MeetingStore } from '../meeting/store.js';
import type { Meeting } from '../meeting/types.js';
import { createMeeting } from '../meeting/protocol.js';
import { convene } from '../meeting/convene.js';
import { evaluateAgentTriggers, findReplyAgentEmployeeId } from '../core/org/chat-agent-triggers.js';
import type { AuditSink } from '../dispatch/dispatcher.js';
import { chatCsrfValid, chatSessionFromRequest } from './chat-auth-routes.js';
import type { ChatPrincipalSession } from './chat-auth.js';
import { auditChat } from './chat-audit.js';
import { sendOrgError, sendPreflightBlocked } from './org-v1.js';
import type { ChatLatencyRecorder } from '../core/org/chat-metrics.js';
import { computeChatMetrics } from '../core/org/chat-metrics.js';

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
  /** CHAT-TG-06: stable mention display id for task-group pickers. */
  staffId?: string | undefined;
  /** CHAT-TG-06: organization scope used by task-group creation dialogs. */
  organizationId?: string | undefined;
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
  members?: ChatConversationMember[];
  anchor?: ChatTaskAnchor;
  links?: ChatConversationLink[];
  upgrades?: ChatUpgrade[];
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
  if (session) {
    const member = deps.identity?.getMember(conversation.id, session.principal.id);
    return member ? member.state === 'active' : conversation.createdByPrincipalId === session.principal.id;
  }
  return (conversation.kind ?? 'agent_dm') === 'agent_dm';
}

/** CHAT-TG-07: shared object-level access check for turn-scoped routes and SSE. */
export function canAccessChatConversation(deps: ChatDeps, request: FastifyRequest, conversation: Conversation): boolean {
  return conversationAccess(deps, request, conversation);
}

function readableConversationIds(deps: ChatDeps, request: FastifyRequest): string[] {
  const operator = hasOperatorBearer(request);
  const session = !operator && deps.identity
    ? chatSessionFromRequest(chatAuthDeps(deps), request)
    : null;
  return deps.store.listConversations()
    .filter(conversation => session
      ? (() => {
          const member = deps.identity?.getMember(conversation.id, session.principal.id);
          return member ? member.state === 'active' : conversation.createdByPrincipalId === session.principal.id;
        })()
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
  /** Chat V2 M2: resolve a Board Card or Org Task task anchor for task groups. */
  resolveTaskAnchor?: ((kind: ChatTaskAnchorKind, objectId: string) => ChatTaskAnchor | undefined) | undefined;
  /** CHAT-UP-02: existing Meeting store used when a task group upgrades to a Meeting. */
  meetings?: MeetingStore | undefined;
  /** CHAT-UP-03: existing DecisionService used when a task group upgrades to a Decision. */
  decisions?: DecisionService | undefined;
  /** CHAT-UP-03: existing MemoryStore used to write back the Decision memory event. */
  memory?: MemoryStore | undefined;
  /** CHAT-UP-04: existing OrgService used when an execution upgrade is explicitly confirmed. */
  org?: OrgService | undefined;
  /** CHAT-TG-07: bounded in-memory search-latency window for the metrics face. */
  metrics?: ChatLatencyRecorder | undefined;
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
          staffId: employee.staffId,
          organizationId: employee.organizationId,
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
        staffId: employee.staffId,
        organizationId: employee.organizationId,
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

const CHAT_AGENT_POLICIES: readonly ChatAgentPolicy[] = ['manual', 'mention', 'reply'];

function parseChatAgentPolicy(value: unknown): ChatAgentPolicy | undefined {
  return typeof value === 'string' && (CHAT_AGENT_POLICIES as readonly string[]).includes(value)
    ? value as ChatAgentPolicy
    : undefined;
}

function parseTaskAnchorInput(raw: unknown): { ok: true; kind: ChatTaskAnchorKind; objectId: string } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'anchor must be an object with kind and objectId' };
  }
  const record = raw as Record<string, unknown>;
  const kind = record.kind;
  const objectId = typeof record.objectId === 'string' ? record.objectId.trim() : '';
  if ((kind !== 'board_card' && kind !== 'org_task') || !objectId) {
    return { ok: false, message: 'anchor.kind must be board_card or org_task and anchor.objectId is required' };
  }
  return { ok: true, kind, objectId };
}

function parseTaskGroupParticipants(body: Record<string, unknown>):
  | { ok: true; entries: Array<{ employeeId: string; policy?: ChatAgentPolicy | undefined }> }
  | { ok: false; message: string } {
  const collected = new Map<string, ChatAgentPolicy | undefined>();
  const add = (employeeIdRaw: unknown, policyRaw: unknown): string | null => {
    if (typeof employeeIdRaw !== 'string' || !employeeIdRaw.trim()) return 'participant employeeId must be a non-empty string';
    if (policyRaw !== undefined && policyRaw !== null && policyRaw !== '' && !parseChatAgentPolicy(policyRaw)) {
      return `invalid agent policy: ${String(policyRaw)}`;
    }
    const employeeId = employeeIdRaw.trim();
    const policy = parseChatAgentPolicy(policyRaw);
    if (!collected.has(employeeId) || policy !== undefined) collected.set(employeeId, policy);
    return null;
  };
  if (body.participantEmployeeIds !== undefined) {
    if (!Array.isArray(body.participantEmployeeIds)) return { ok: false, message: 'participantEmployeeIds must be an array' };
    for (const item of body.participantEmployeeIds) {
      const error = add(item, undefined);
      if (error) return { ok: false, message: error };
    }
  }
  if (body.participants !== undefined) {
    if (!Array.isArray(body.participants)) return { ok: false, message: 'participants must be an array' };
    for (const item of body.participants) {
      if (typeof item === 'string') {
        const error = add(item, undefined);
        if (error) return { ok: false, message: error };
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as Record<string, unknown>;
        const error = add(record.employeeId, record.policy);
        if (error) return { ok: false, message: error };
      } else {
        return { ok: false, message: 'participants entries must be employee ids or { employeeId, policy }' };
      }
    }
  }
  const policiesRaw = body.agentPolicies ?? body.participantPolicies;
  if (policiesRaw !== undefined) {
    if (!policiesRaw || typeof policiesRaw !== 'object' || Array.isArray(policiesRaw)) {
      return { ok: false, message: 'agentPolicies must be an object keyed by employeeId' };
    }
    for (const [employeeId, policyRaw] of Object.entries(policiesRaw as Record<string, unknown>)) {
      const error = add(employeeId, policyRaw);
      if (error) return { ok: false, message: error };
    }
  }
  return {
    ok: true,
    entries: [...collected.entries()].map(([employeeId, policy]) => ({
      employeeId,
      ...(policy !== undefined ? { policy } : {}),
    })),
  };
}

function taskGroupMembers(deps: ChatDeps, conversationId: string): ChatConversationMember[] {
  return deps.identity?.listMembers(conversationId) ?? [];
}

function taskGroupAnchor(deps: ChatDeps, conversationId: string): ChatTaskAnchor | undefined {
  const link = deps.store.listConversationLinks(conversationId)
    .find(item => item.role === 'primary' && (item.kind === 'board_card' || item.kind === 'org_task'));
  if (!link) return undefined;
  return deps.resolveTaskAnchor?.(link.kind as ChatTaskAnchorKind, link.objectId);
}

function withTaskGroupDetails<T extends { id: string; kind?: Conversation['kind'] }>(
  deps: ChatDeps,
  conversation: T,
): T & { members?: ChatConversationMember[]; anchor?: ChatTaskAnchor; links?: ChatConversationLink[] } {
  if ((conversation.kind ?? 'agent_dm') !== 'task_group') return conversation;
  const members = taskGroupMembers(deps, conversation.id);
  const anchor = taskGroupAnchor(deps, conversation.id);
  const links = deps.store.listConversationLinks(conversation.id);
  return { ...conversation, members, links, ...(anchor ? { anchor } : {}) };
}

function requireTaskGroupOwner(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  conversation: Conversation,
): { session: ChatPrincipalSession; member: ChatConversationMember } | { error: unknown } {
  if (hasOperatorBearer(request)) {
    return { error: reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'human task groups require a principal session' }) };
  }
  const auth = requirePrincipal(deps, request, reply);
  if (auth.error) return { error: auth.error };
  const identity = deps.identity!;
  const member = identity.getMember(conversation.id, auth.session.principal.id);
  if (!member || member.state !== 'active' || member.role !== 'owner') {
    return { error: reply.code(403).send({ code: 'CHAT_TASK_GROUP_OWNER_ONLY', message: 'only an active task group owner can manage members' }) };
  }
  const binding = identity.listBindings(auth.session.principal.id)
    .find(item => !item.revokedAt && item.employeeId === member.employeeId && item.organizationId === (conversation.organizationId ?? ''));
  const employee = deps.employees().find(candidate => candidate.id === member.employeeId);
  if (!binding || !employee || employee.type !== 'human' || employee.status !== 'active'
    || employee.organizationId !== conversation.organizationId) {
    return { error: reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'task group owner binding is no longer active' }) };
  }
  return { session: auth.session, member };
}

function startTaskGroupAgentTurn(
  deps: ChatDeps,
  params: {
    conversation: Conversation;
    employee: Employee;
    triggerMessage: ChatMessage;
    policy: ChatAgentPolicy;
    requestedSkillIds?: readonly string[];
    clientRequestId?: string | undefined;
  },
) {
  const turnService = deps.turnService;
  if (!turnService) throw new Error('chat turn service is not assembled');
  const skills = resolveChatSkills(deps, params.requestedSkillIds ?? [], params.employee);
  const runtimeId = params.employee.profile?.runtimeId;
  return turnService.startTurn({
    conversation: params.conversation,
    employee: params.employee,
    systemPrompt: params.employee.profile?.systemPrompt,
    skills,
    history: deps.store.listMessages(params.conversation.id)
      .filter(message => message.id !== params.triggerMessage.id),
    userText: params.triggerMessage.content,
    appendUserMessage: false,
    triggerMessageId: params.triggerMessage.id,
    triggerPolicy: params.policy,
    ...(runtimeId ? { runtimeId } : {}),
    ...(params.clientRequestId ? { clientRequestId: params.clientRequestId } : {}),
  });
}

/** CHAT-TG-07: idempotent human-delivery fan-out used on send and duplicate retry. */
function deliverHumanMessageToMembers(
  deps: ChatDeps,
  conversation: Conversation,
  message: ChatMessage,
  senderPrincipalId: string,
): void {
  const identity = deps.identity;
  if (!identity) return;
  for (const recipient of identity.listMembers(conversation.id)) {
    if (!recipient.principalId || recipient.principalId === senderPrincipalId || recipient.state !== 'active') continue;
    const binding = identity.getBindingForEmployee(recipient.employeeId);
    const employee = deps.employees().find(candidate => candidate.id === recipient.employeeId);
    if (!binding || binding.principalId !== recipient.principalId || binding.organizationId !== conversation.organizationId
      || !employee || employee.type !== 'human' || employee.status !== 'active'
      || identity.getPrincipal(recipient.principalId)?.status !== 'active') continue;
    identity.deliverMessage(message.id, recipient.principalId);
  }
}

function createTaskGroupConversation(deps: ChatDeps, request: FastifyRequest, reply: FastifyReply): unknown {
  const auth = requirePrincipal(deps, request, reply);
  if (auth.error) return auth.error;
  const identity = deps.identity!;
  const body = bodyOf(request);
  const organizationId = typeof body.organizationId === 'string' ? body.organizationId.trim() : '';
  if (!organizationId) return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'organizationId is required' });
  const anchorInput = parseTaskAnchorInput(body.anchor);
  if (!anchorInput.ok) return reply.code(400).send({ code: 'CHAT_TASK_ANCHOR_INVALID', message: anchorInput.message });
  const senderBinding = identity.listBindings(auth.session.principal.id)
    .find(binding => !binding.revokedAt && binding.organizationId === organizationId);
  const senderEmployee = senderBinding
    ? deps.employees().find(candidate => candidate.id === senderBinding.employeeId)
    : undefined;
  if (!senderBinding || !senderEmployee || senderEmployee.type !== 'human' || senderEmployee.status !== 'active'
    || senderEmployee.organizationId !== organizationId) {
    return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'bind an active human employee in this organization before creating a task group' });
  }
  const anchor = deps.resolveTaskAnchor?.(anchorInput.kind, anchorInput.objectId);
  if (!anchor) {
    return reply.code(404).send({ code: 'CHAT_TASK_ANCHOR_NOT_FOUND', message: `task anchor not found: ${anchorInput.kind}:${anchorInput.objectId}` });
  }
  if (anchor.organizationId !== organizationId) {
    return reply.code(409).send({ code: 'CHAT_TASK_ANCHOR_ORG_MISMATCH', message: 'task anchor belongs to another organization' });
  }
  if (deps.store.getPrimaryConversationLink(anchorInput.kind, anchorInput.objectId)) {
    return reply.code(409).send({ code: 'CHAT_TASK_ANCHOR_OCCUPIED', message: 'a primary task group already exists for this anchor' });
  }
  if (typeof body.title === 'string' && body.title.trim().length > CHAT_TITLE_MAX_CHARS) {
    return reply.code(400).send({ code: 'CHAT_TITLE_INVALID', message: `title must be at most ${CHAT_TITLE_MAX_CHARS} characters` });
  }
  const parsed = parseTaskGroupParticipants(body);
  if (!parsed.ok) return reply.code(400).send({ code: 'VALIDATION_FAILED', message: parsed.message });
  const plans: AddChatMemberInput[] = [];
  const seen = new Set<string>([senderBinding.employeeId]);
  for (const entry of parsed.entries) {
    if (seen.has(entry.employeeId)) continue;
    seen.add(entry.employeeId);
    const employee = deps.employees().find(candidate => candidate.id === entry.employeeId);
    if (!employee || employee.organizationId !== organizationId) {
      return reply.code(400).send({ code: 'CHAT_MEMBER_INVALID', message: `employee is not in this organization: ${entry.employeeId}` });
    }
    if (employee.status !== 'active') {
      return reply.code(409).send({ code: 'CHAT_MEMBER_INACTIVE', message: `employee is not active: ${entry.employeeId}` });
    }
    if (employee.type === 'human') {
      const binding = identity.getBindingForEmployee(employee.id);
      if (!binding || binding.organizationId !== organizationId
        || identity.getPrincipal(binding.principalId)?.status !== 'active') {
        return reply.code(409).send({ code: 'CHAT_TARGET_NOT_BOUND', message: `human participant is not bound to an active principal: ${employee.id}` });
      }
      plans.push({ conversationId: '', principalId: binding.principalId, employeeId: employee.id, role: 'participant' });
    } else {
      const policy = entry.policy ?? 'mention';
      if (!parseChatAgentPolicy(policy)) {
        return reply.code(400).send({ code: 'CHAT_AGENT_POLICY_INVALID', message: `invalid agent policy for ${employee.id}` });
      }
      plans.push({ conversationId: '', employeeId: employee.id, role: 'agent', policy });
    }
  }
  if (1 + plans.filter(plan => plan.role === 'participant').length < 1) {
    return reply.code(400).send({ code: 'CHAT_HUMAN_PARTICIPANT_REQUIRED', message: 'a task group needs at least one active human participant' });
  }
  const title = typeof body.title === 'string' && body.title.trim()
    ? body.title.trim().replace(/\s+/g, ' ')
    : anchor.title.trim().slice(0, CHAT_TITLE_MAX_CHARS);
  const created = deps.store.createConversation({
    employeeId: '',
    kind: 'task_group',
    organizationId,
    runtimeId: '',
    createdByPrincipalId: auth.session.principal.id,
    title: title || undefined,
  });
  try {
    identity.addMember({
      conversationId: created.id,
      principalId: auth.session.principal.id,
      employeeId: senderBinding.employeeId,
      role: 'owner',
    });
    for (const plan of plans) identity.addMember({ ...plan, conversationId: created.id });
    deps.store.addConversationLink({
      conversationId: created.id,
      kind: anchorInput.kind,
      objectId: anchorInput.objectId,
      role: 'primary',
    });
  } catch (error) {
    identity.deleteConversationData(created.id);
    deps.store.deleteConversation(created.id);
    if (error instanceof Error && /primary task group/i.test(error.message)) {
      return reply.code(409).send({ code: 'CHAT_TASK_ANCHOR_OCCUPIED', message: 'a primary task group already exists for this anchor' });
    }
    throw error;
  }
  auditChat(deps.audit, 'chat-task-group-created', {
    actorPrincipalId: auth.session.principal.id,
    conversationId: created.id,
    anchorKind: anchorInput.kind,
    objectId: anchorInput.objectId,
    employeeId: senderBinding.employeeId,
  });
  const members = identity.listMembers(created.id);
  return reply.code(201).send({
    conversation: { ...created, members, anchor },
  });
}

export function createChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const body = bodyOf(request);
  if (body.kind === 'task_group') return createTaskGroupConversation(deps, request, reply);
  if (body.kind !== undefined && body.kind !== 'agent_dm' && body.kind !== 'human_dm') {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'kind must be agent_dm, human_dm or task_group' });
  }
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
    .filter(summary => {
      if (!session) return (summary.kind ?? 'agent_dm') === 'agent_dm';
      const member = deps.identity?.getMember(summary.id, session.principal.id);
      return member ? member.state === 'active' : summary.createdByPrincipalId === session.principal.id;
    });
  const employees = new Map(chatEmployeeDirectory(deps, session?.principal.id).employees.map(employee => [employee.id, employee]));
  const unread = session && deps.identity ? deps.identity.inboxUnreadCounts(session.principal.id) : new Map<string, number>();
  const conversations: ChatConversationView[] = summaries.map(summary => {
    const isTaskGroup = (summary.kind ?? 'agent_dm') === 'task_group';
    const anchor = isTaskGroup ? taskGroupAnchor(deps, summary.id) : undefined;
    const employee = employees.get(summary.employeeId) ?? (isTaskGroup
      ? {
          id: '',
          name: summary.title,
          type: 'human' as const,
          runtimeId: '',
          runtimeAvailable: false,
          chatEnabled: false,
        }
      : {
          id: summary.employeeId,
          name: summary.employeeId,
          runtimeId: summary.runtimeId,
          runtimeAvailable: false,
          chatEnabled: false,
          type: (summary.kind ?? 'agent_dm') === 'human_dm' ? 'human' as const : 'agent' as const,
        });
    return {
      ...summary,
      unreadCount: unread.get(summary.id) ?? 0,
      employee,
      ...(isTaskGroup ? { members: taskGroupMembers(deps, summary.id) } : {}),
      ...(anchor ? { anchor } : {}),
    };
  });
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
  const conversationView = withTaskGroupDetails(deps, conversation);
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
  const upgradeMeta = (conversation.kind ?? 'agent_dm') === 'task_group'
    ? { upgrades: deps.store.listConversationUpgrades(id) }
    : {};
  const workspace = workspaceViewOf(conversation);
  // CHAT-TG-06: task-group UI renders per-agent running/queued state from the
  // durable turn rows instead of guessing from a single conversation flag.
  const activeTurns = (conversation.kind ?? 'agent_dm') === 'task_group'
    ? deps.store.listTurns(id)
      .filter(turn => turn.status === 'running' || turn.status === 'queued')
      .map(turn => ({
        id: turn.id,
        employeeId: turn.employeeId,
        status: turn.status,
        ...(turn.triggerPolicy ? { triggerPolicy: turn.triggerPolicy } : {}),
        attemptCount: turn.attemptCount,
      }))
    : undefined;
  const turnMeta = activeTurns ? { activeTurns } : {};
  // M10c: repo-bound conversations report branch/dirty + same-repo active runs.
  // The async status lookup only runs for repo workspaces, so the private path
  // stays synchronous for unit tests.
  if (workspace.kind === 'repo' && deps.workspaceRepoStatus && conversation.workspaceDir) {
    return deps.workspaceRepoStatus(conversation.workspaceDir)
      .then(repo => reply.send({ conversation: conversationView, messages, ...pageMeta, ...turnMeta, ...upgradeMeta, workspace: { ...workspace, repo } }))
      .catch(() => reply.send({ conversation: conversationView, messages, ...pageMeta, ...turnMeta, ...upgradeMeta, workspace }));
  }
  return reply.send({ conversation: conversationView, messages, ...pageMeta, ...turnMeta, ...upgradeMeta, workspace });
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
  const searchStartedAt = Date.now();
  const found = deps.store.searchMessages(id, { query: text, limit });
  deps.metrics?.recordSearch(Date.now() - searchStartedAt);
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
  const searchStartedAt = Date.now();
  const found = deps.store.searchAllMessages({
    query: text,
    limit,
    conversationId,
    conversationIds: allowedIds,
    role: roleRaw,
    from,
    to,
  });
  deps.metrics?.recordSearch(Date.now() - searchStartedAt);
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

  const conversationKind = conversation.kind ?? 'agent_dm';
  if (conversationKind === 'human_dm' || conversationKind === 'task_group') {
    const isTaskGroup = conversationKind === 'task_group';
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
    if (existing) {
      // CHAT-TG-07: a retry after a failed delivery heals missing deliveries;
      // deliverMessage is keyed by (messageId, principalId), so it never duplicates.
      deliverHumanMessageToMembers(deps, conversation, existing, auth.session.principal.id);
      return reply.send({ message: existing, duplicate: true });
    }
    const senderBinding = identity.listBindings(auth.session.principal.id)
      .find(binding => !binding.revokedAt && binding.employeeId === member.employeeId);
    if (!senderBinding) return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'sender employee is no longer bound' });
    const senderEmployee = deps.employees().find(candidate => candidate.id === member.employeeId);
    if (!senderEmployee || senderEmployee.type !== 'human' || senderEmployee.status !== 'active'
      || senderEmployee.organizationId !== conversation.organizationId) {
      return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'sender employee is no longer active in this organization' });
    }
    let replyToMessageId: string | undefined;
    if (body.replyToMessageId !== undefined && body.replyToMessageId !== null && body.replyToMessageId !== '') {
      if (typeof body.replyToMessageId !== 'string' || !body.replyToMessageId.trim()) {
        return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'replyToMessageId must be a non-empty string' });
      }
      const replyTarget = deps.store.getMessage(body.replyToMessageId.trim());
      if (!replyTarget || replyTarget.conversationId !== id) {
        return reply.code(400).send({ code: 'CHAT_REPLY_TARGET_NOT_FOUND', message: 'reply target message was not found in this conversation' });
      }
      replyToMessageId = replyTarget.id;
    }
    let mentionEmployeeIds: string[] | undefined;
    if (isTaskGroup) {
      const mentions = resolveChatMentions({
        content,
        members: identity.listMembers(id),
        employees: deps.employees(),
        organizationId: conversation.organizationId ?? '',
      });
      if (!mentions.ok) return reply.code(400).send({ code: mentions.code, message: mentions.message });
      if (mentions.employeeIds.length > 0) mentionEmployeeIds = mentions.employeeIds;
    }
    for (const recipient of identity.listMembers(id)) {
      if (recipient.state !== 'active' || !recipient.principalId || recipient.principalId === auth.session.principal.id) continue;
      const binding = identity.getBindingForEmployee(recipient.employeeId);
      const employee = deps.employees().find(candidate => candidate.id === recipient.employeeId);
      if (employee?.type === 'agent') continue;
      if (!isTaskGroup && (!binding || binding.principalId !== recipient.principalId || binding.organizationId !== conversation.organizationId
        || !employee || employee.type !== 'human' || employee.status !== 'active'
        || identity.getPrincipal(recipient.principalId)?.status !== 'active')) {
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
      ...(replyToMessageId ? { replyToMessageId } : {}),
      ...(mentionEmployeeIds ? { mentionEmployeeIds } : {}),
      content,
    });
    auditChat(deps.audit, 'chat-human-message-sent', {
      principalId: auth.session.principal.id,
      employeeId: member.employeeId,
      conversationId: id,
      messageId: message.id,
    });
    deliverHumanMessageToMembers(deps, conversation, message, auth.session.principal.id);
    if (conversation.title === DEFAULT_CONVERSATION_TITLE) {
      deps.store.updateConversation(id, { title: content.replace(/\s+/g, ' ').slice(0, 30) });
    }
    const triggeredTurns: ChatTurn[] = [];
    const triggerErrors: Array<{ employeeId: string; code: string }> = [];
    if (isTaskGroup && deps.turnService) {
      const replyAgentEmployeeId = message.replyToMessageId
        ? findReplyAgentEmployeeId(message, messageId => deps.store.getMessage(messageId))
        : undefined;
      const triggers = evaluateAgentTriggers(message, identity.listMembers(id), replyAgentEmployeeId);
      for (const trigger of triggers) {
        const agent = resolveChatEmployee(deps, trigger.employeeId);
        if (!agent) continue;
        try {
          const result = startTaskGroupAgentTurn(deps, {
            conversation,
            employee: agent,
            triggerMessage: message,
            policy: trigger.policy,
          });
          if (!result.duplicate) {
            triggeredTurns.push(result.turn);
            auditChat(deps.audit, 'chat-agent-turn-requested', {
              actorPrincipalId: auth.session.principal.id,
              conversationId: id,
              employeeId: trigger.employeeId,
              messageId: message.id,
              policy: trigger.policy,
              role: 'agent',
            });
          }
        } catch (error) {
          // Human messages stay accepted even when runtime/trigger is unavailable.
          if (error instanceof ChatQueueFullError) {
            triggerErrors.push({ employeeId: trigger.employeeId, code: error.code });
          } else {
            triggerErrors.push({ employeeId: trigger.employeeId, code: 'AGENT_TRIGGER_FAILED' });
          }
        }
      }
    }
    return reply.code(201).send({
      message,
      ...(triggeredTurns.length > 0 ? { triggeredTurns } : {}),
      ...(triggerErrors.length > 0 ? { triggerErrors } : {}),
    });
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
  const kind = conversation.kind ?? 'agent_dm';
  if (kind !== 'human_dm' && kind !== 'task_group') return notFound(reply, id);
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

function taskGroupConversationForAccess(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Conversation | undefined {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation || (conversation.kind ?? 'agent_dm') !== 'task_group') {
    notFound(reply, id);
    return undefined;
  }
  if (!conversationAccess(deps, request, conversation)) {
    notFound(reply, id);
    return undefined;
  }
  return conversation;
}

/** CHAT-TG-01: list task group members and its primary task anchor. */
export function listChatTaskGroupMembersRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const session = deps.identity ? chatSessionFromRequest(chatAuthDeps(deps), request) : null;
  if (!deps.identity || !session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
  const member = deps.identity.getMember(conversation.id, session.principal.id);
  if (!member || member.state !== 'active') return notFound(reply, conversation.id);
  const anchor = taskGroupAnchor(deps, conversation.id);
  return reply.send({
    members: deps.identity.listMembers(conversation.id),
    ...(anchor ? { anchor } : {}),
  });
}

/** CHAT-TG-01: add a human participant or an agent member (owner only). */
export function addChatTaskGroupMemberRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const owner = requireTaskGroupOwner(deps, request, reply, conversation);
  if ('error' in owner) return owner.error;
  const identity = deps.identity!;
  const body = bodyOf(request);
  const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim() : '';
  if (!employeeId) return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'employeeId is required' });
  const employee = deps.employees().find(candidate => candidate.id === employeeId);
  if (!employee || employee.organizationId !== conversation.organizationId) {
    return reply.code(400).send({ code: 'CHAT_MEMBER_INVALID', message: `employee is not in this organization: ${employeeId}` });
  }
  if (employee.status !== 'active') {
    return reply.code(409).send({ code: 'CHAT_MEMBER_INACTIVE', message: `employee is not active: ${employeeId}` });
  }
  const existing = identity.getMemberByEmployee(conversation.id, employeeId);
  if (existing && existing.state === 'active') {
    return reply.code(409).send({ code: 'CHAT_MEMBER_EXISTS', message: `employee is already an active member: ${employeeId}` });
  }
  if (employee.type === 'human') {
    if (body.policy !== undefined) {
      return reply.code(400).send({ code: 'CHAT_AGENT_POLICY_INVALID', message: 'policy applies only to agent members' });
    }
    const binding = identity.getBindingForEmployee(employee.id);
    if (!binding || binding.organizationId !== conversation.organizationId
      || identity.getPrincipal(binding.principalId)?.status !== 'active') {
      return reply.code(409).send({ code: 'CHAT_TARGET_NOT_BOUND', message: `human participant is not bound to an active principal: ${employee.id}` });
    }
    const member = identity.addMember({
      conversationId: conversation.id,
      principalId: binding.principalId,
      employeeId: employee.id,
      role: 'participant',
    });
    auditChat(deps.audit, 'chat-task-group-member-added', {
      actorPrincipalId: owner.session.principal.id,
      conversationId: conversation.id,
      employeeId: employee.id,
      role: 'participant',
    });
    return reply.code(201).send({ member });
  }
  const policyRaw = body.policy ?? body.agentPolicy;
  const policy = policyRaw === undefined ? (existing?.policy ?? 'mention') : parseChatAgentPolicy(policyRaw);
  if (!policy) {
    return reply.code(400).send({ code: 'CHAT_AGENT_POLICY_INVALID', message: 'policy must be manual, mention or reply' });
  }
  const member = identity.addMember({
    conversationId: conversation.id,
    employeeId: employee.id,
    role: 'agent',
    policy,
  });
  auditChat(deps.audit, 'chat-task-group-member-added', {
    actorPrincipalId: owner.session.principal.id,
    conversationId: conversation.id,
    employeeId: employee.id,
    role: 'agent',
    policy,
  });
  return reply.code(201).send({ member });
}

/** CHAT-TG-01: update a member's role/state/policy (owner only). */
export function updateChatTaskGroupMemberRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const owner = requireTaskGroupOwner(deps, request, reply, conversation);
  if ('error' in owner) return owner.error;
  const identity = deps.identity!;
  const { employeeId } = request.params as { id: string; employeeId: string };
  const target = identity.getMemberByEmployee(conversation.id, employeeId);
  if (!target) return reply.code(404).send({ code: 'CHAT_MEMBER_NOT_FOUND', message: `member not found: ${employeeId}` });
  const body = bodyOf(request);
  const patch: { role?: ChatConversationMember['role']; state?: ChatConversationMember['state']; policy?: ChatAgentPolicy } = {};
  if (body.role !== undefined) {
    if (body.role !== 'owner' && body.role !== 'participant' && body.role !== 'agent') {
      return reply.code(400).send({ code: 'CHAT_MEMBER_ROLE_INVALID', message: 'role must be owner, participant or agent' });
    }
    patch.role = body.role;
  }
  if (body.state !== undefined) {
    if (body.state !== 'active' && body.state !== 'left') {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'state must be active or left' });
    }
    patch.state = body.state;
  }
  if (body.policy !== undefined) {
    const policy = parseChatAgentPolicy(body.policy);
    if (!policy) {
      return reply.code(400).send({ code: 'CHAT_AGENT_POLICY_INVALID', message: 'policy must be manual, mention or reply' });
    }
    patch.policy = policy;
  }
  if (patch.role === undefined && patch.state === undefined && patch.policy === undefined) {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'role, state or policy is required' });
  }
  const employee = deps.employees().find(candidate => candidate.id === employeeId);
  const targetIsAgent = employee ? employee.type === 'agent' : target.role === 'agent';
  const nextRole = patch.role ?? target.role;
  const nextState = patch.state ?? target.state;
  if (patch.role !== undefined) {
    if (targetIsAgent && patch.role !== 'agent') {
      return reply.code(400).send({ code: 'CHAT_MEMBER_ROLE_INVALID', message: 'agent members must keep the agent role' });
    }
    if (!targetIsAgent && patch.role === 'agent') {
      return reply.code(400).send({ code: 'CHAT_MEMBER_ROLE_INVALID', message: 'human members cannot take the agent role' });
    }
  }
  if (patch.policy !== undefined && !targetIsAgent) {
    return reply.code(400).send({ code: 'CHAT_AGENT_POLICY_INVALID', message: 'policy applies only to agent members' });
  }
  if (nextState === 'active') {
    if (!employee || employee.organizationId !== conversation.organizationId) {
      return reply.code(400).send({ code: 'CHAT_MEMBER_INVALID', message: `employee is not in this organization: ${employeeId}` });
    }
    if (employee.status !== 'active') {
      return reply.code(409).send({ code: 'CHAT_MEMBER_INACTIVE', message: `employee is not active: ${employeeId}` });
    }
    if (employee.type === 'human') {
      const binding = identity.getBindingForEmployee(employee.id);
      if (!binding || binding.organizationId !== conversation.organizationId
        || identity.getPrincipal(binding.principalId)?.status !== 'active') {
        return reply.code(409).send({ code: 'CHAT_TARGET_NOT_BOUND', message: `human participant is not bound to an active principal: ${employee.id}` });
      }
    }
  }
  const activeMembers = identity.listMembers(conversation.id).filter(member => member.state === 'active');
  const targetIsActiveHuman = target.state === 'active' && target.role !== 'agent';
  const nextIsActiveHuman = nextState === 'active' && nextRole !== 'agent';
  if (targetIsActiveHuman && !nextIsActiveHuman && activeMembers.filter(member => member.role !== 'agent').length <= 1) {
    return reply.code(409).send({ code: 'CHAT_LAST_HUMAN_REQUIRED', message: 'a task group must keep at least one active human member' });
  }
  const targetIsActiveOwner = target.state === 'active' && target.role === 'owner';
  const nextIsActiveOwner = nextState === 'active' && nextRole === 'owner';
  if (targetIsActiveOwner && !nextIsActiveOwner && activeMembers.filter(member => member.role === 'owner').length <= 1) {
    return reply.code(409).send({ code: 'CHAT_LAST_OWNER_REQUIRED', message: 'a task group must keep at least one active owner' });
  }
  const updated = identity.updateMember(conversation.id, employeeId, patch);
  if (!updated) return reply.code(404).send({ code: 'CHAT_MEMBER_NOT_FOUND', message: `member not found: ${employeeId}` });
  const memberChanged = (patch.role !== undefined && patch.role !== target.role)
    || (patch.state !== undefined && patch.state !== target.state);
  if (memberChanged) {
    auditChat(deps.audit, 'chat-task-group-member-updated', {
      actorPrincipalId: owner.session.principal.id,
      conversationId: conversation.id,
      employeeId,
      role: updated.role,
      state: updated.state,
    });
  }
  if (patch.policy !== undefined && patch.policy !== target.policy) {
    auditChat(deps.audit, 'chat-task-group-policy-updated', {
      actorPrincipalId: owner.session.principal.id,
      conversationId: conversation.id,
      employeeId,
      policy: patch.policy,
    });
  }
  return reply.send({ member: updated });
}

async function materializeMeetingUpgrade(
  deps: ChatDeps,
  conversation: Conversation,
  upgrade: ChatUpgrade,
): Promise<
  | { ok: true; upgrade: ChatUpgrade; meeting: Meeting }
  | { ok: false; status: number; code: string; message: string }
> {
  const meetings = deps.meetings;
  if (!meetings) {
    return { ok: false, status: 503, code: 'CHAT_UPGRADE_MEETING_UNAVAILABLE', message: 'meeting store is not assembled' };
  }
  try {
    const meetingId = meetingIdForChatUpgrade(upgrade.id);
    let meeting: Meeting | undefined;
    try {
      meeting = await meetings.load(meetingId);
    } catch (error) {
      if (!(error instanceof Error && /ENOENT/.test(error.message))) throw error;
    }
    if (!meeting) {
      const anchorLink = deps.store.listConversationLinks(conversation.id)
        .find(link => link.role === 'primary' && (link.kind === 'board_card' || link.kind === 'org_task'));
      const anchor = anchorLink ? deps.resolveTaskAnchor?.(anchorLink.kind as ChatTaskAnchorKind, anchorLink.objectId) : undefined;
      const title = conversation.title.trim();
      const topic = title && title !== DEFAULT_CONVERSATION_TITLE ? title : anchor?.title?.trim() || '群聊升级会议';
      const base = createMeeting({ id: meetingId, topic, createdAt: upgrade.createdAt });
      const convened = await convene(
        base,
        async () => ({ drafts: meetingDraftsFromChatUpgrade(upgrade) }),
        { kind: 'human' },
      );
      meeting = convened.meeting;
      await meetings.save(meeting);
    }
    const hasMeetingLink = () => deps.store.listConversationLinks(conversation.id)
      .some(link => link.kind === 'meeting' && link.objectId === meeting!.id && link.role === 'context');
    if (!hasMeetingLink()) {
      try {
        deps.store.addConversationLink({
          conversationId: conversation.id,
          kind: 'meeting',
          objectId: meeting.id,
          role: 'context',
        });
      } catch (error) {
        if (!hasMeetingLink()) throw error;
      }
    }
    const updated = deps.store.updateConversationUpgrade(upgrade.id, {
      status: 'completed',
      targetObjectId: meeting.id,
    });
    if (!updated) {
      return { ok: false, status: 500, code: 'CHAT_UPGRADE_FAILED', message: 'failed to record meeting link on upgrade' };
    }
    return { ok: true, upgrade: updated, meeting };
  } catch {
    deps.store.updateConversationUpgrade(upgrade.id, {
      status: 'failed',
      errorCode: 'CHAT_UPGRADE_MEETING_FAILED',
    });
    return { ok: false, status: 500, code: 'CHAT_UPGRADE_MEETING_FAILED', message: 'failed to create meeting from chat upgrade' };
  }
}

type ChatTaskGroupOwner = { session: ChatPrincipalSession; member: ChatConversationMember };

function resolveUpgradeActor(
  deps: ChatDeps,
  conversation: Conversation,
  upgrade: ChatUpgrade,
  owner: ChatTaskGroupOwner,
): ChatUpgradeDecisionActor {
  const principal = deps.identity?.getPrincipal(upgrade.actorPrincipalId);
  const binding = deps.identity?.listBindings(upgrade.actorPrincipalId)
    .find(item => !item.revokedAt && item.organizationId === (conversation.organizationId ?? ''));
  const samePrincipal = owner.session.principal.id === upgrade.actorPrincipalId;
  const employeeId = binding?.employeeId ?? (samePrincipal ? owner.member.employeeId : undefined);
  if (!employeeId) throw new Error('decision actor binding is no longer active');
  const username = principal?.username ?? (samePrincipal ? owner.session.principal.username : upgrade.actorPrincipalId);
  return { principalId: upgrade.actorPrincipalId, employeeId, username };
}

function decisionConversationTitle(conversation: Conversation): string {
  const title = conversation.title.trim();
  return title && title !== DEFAULT_CONVERSATION_TITLE ? title : '群聊决策';
}

async function materializeDecisionUpgrade(
  deps: ChatDeps,
  conversation: Conversation,
  upgrade: ChatUpgrade,
  owner: ChatTaskGroupOwner,
): Promise<
  | { ok: true; upgrade: ChatUpgrade; decision: DecisionRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const decisions = deps.decisions;
  const memory = deps.memory;
  if (!decisions || !memory) {
    return {
      ok: false,
      status: 503,
      code: 'CHAT_UPGRADE_DECISION_UNAVAILABLE',
      message: 'decision service or memory store is not assembled',
    };
  }
  let phase: 'decision' | 'memory' = 'decision';
  try {
    const actor = resolveUpgradeActor(deps, conversation, upgrade, owner);
    const conversationTitle = decisionConversationTitle(conversation);
    const proposal = buildChatDecisionProposal({ upgrade, conversationTitle, actor });
    let record = await decisions.createDecision({
      intent: 'chat-decision',
      domain: 'chat',
      impact: 'team',
      reversibility: 'reversible',
      proposal,
      idempotencyKey: `chat-upgrade:${upgrade.id}`,
      requester: actor.employeeId,
    });
    if (record.status === 'awaiting_approval' || record.status === 'blocked') {
      record = await decisions.approve(record.id, {
        decision: 'approve',
        approver: actor.employeeId,
        comment: upgrade.rationale,
      });
    }
    if (record.status !== 'decided') {
      throw new Error(`decision record is not decided: ${record.status}`);
    }

    phase = 'memory';
    memory.append(chatDecisionMemoryEvent({
      upgrade,
      decisionId: record.id,
      conversationTitle,
      actor,
    }));
    await memory.consolidateDataDomain('personal');

    const hasDecisionLink = () => deps.store.listConversationLinks(conversation.id)
      .some(link => link.kind === 'decision' && link.objectId === record.id && link.role === 'context');
    if (!hasDecisionLink()) {
      try {
        deps.store.addConversationLink({
          conversationId: conversation.id,
          kind: 'decision',
          objectId: record.id,
          role: 'context',
        });
      } catch (error) {
        if (!hasDecisionLink()) throw error;
      }
    }
    const updated = deps.store.updateConversationUpgrade(upgrade.id, {
      status: 'completed',
      targetObjectId: record.id,
    });
    if (!updated) throw new Error('failed to record decision link on upgrade');
    return { ok: true, upgrade: updated, decision: record };
  } catch {
    const code = phase === 'memory' ? 'CHAT_UPGRADE_DECISION_WRITEBACK_FAILED' : 'CHAT_UPGRADE_DECISION_FAILED';
    deps.store.updateConversationUpgrade(upgrade.id, {
      status: 'failed',
      errorCode: code,
    });
    return {
      ok: false,
      status: 500,
      code,
      message: phase === 'memory'
        ? 'failed to write decision back to memory'
        : 'failed to create decision from chat upgrade',
    };
  }
}

function executionConversationTitle(conversation: Conversation): string {
  const title = conversation.title.trim();
  return title && title !== DEFAULT_CONVERSATION_TITLE ? title : '群聊执行任务';
}

/**
 * Validate the optional Execution `workspaceRepo` binding against the server
 * allow-list before any Org Task is created. Returns the canonical repo path so
 * the stored form, idempotent replay comparison and worktree manager all agree
 * on one realpath. Fails closed when the process has no worktree manager wired.
 */
function validateExecutionWorkspace(
  deps: ChatDeps,
  form: ChatUpgradeExecutionForm,
): { form: ChatUpgradeExecutionForm; error?: undefined } | { form?: undefined; error: { status: number; code: string; message: string } } {
  if (!form.workspaceRepo) return { form };
  const allowed = deps.workspaceAllowedRepos?.() ?? [];
  if (allowed.length === 0) {
    return {
      error: {
        status: 503,
        code: 'CHAT_UPGRADE_EXECUTION_WORKSPACE_UNAVAILABLE',
        message: 'workspace repo binding is disabled: ZEUS_WORKSPACE_ALLOWED_REPOS is not configured',
      },
    };
  }
  const canonical = resolveAllowedRepo(form.workspaceRepo, allowed);
  if (!canonical) {
    return {
      error: {
        status: 400,
        code: 'CHAT_UPGRADE_EXECUTION_REPO_NOT_ALLOWED',
        message: 'workspaceRepo must be one of the server allow-listed repositories',
      },
    };
  }
  if (!deps.org || !deps.org.hasWorkspaceManager()) {
    return {
      error: {
        status: 503,
        code: 'CHAT_UPGRADE_EXECUTION_WORKSPACE_UNAVAILABLE',
        message: 'workspace repo binding is unavailable: no worktree manager is configured on this server',
      },
    };
  }
  return { form: { ...form, workspaceRepo: canonical } };
}

function validateExecutionAssignee(
  deps: ChatDeps,
  conversation: Conversation,
  form: ChatUpgradeExecutionForm,
): { ok: true } | { ok: false; status: number; code: string; message: string } {
  if (!conversation.organizationId) {
    return { ok: false, status: 400, code: 'CHAT_UPGRADE_ORGANIZATION_REQUIRED', message: 'task group has no organization for execution' };
  }
  const assignee = deps.employees().find(employee => employee.id === form.assigneeEmployeeId);
  if (!assignee || assignee.organizationId !== conversation.organizationId) {
    return {
      ok: false,
      status: 400,
      code: 'CHAT_UPGRADE_EXECUTION_ASSIGNEE_INVALID',
      message: 'assigneeEmployeeId must reference an employee in the task group organization',
    };
  }
  if (assignee.status !== 'active') {
    return {
      ok: false,
      status: 409,
      code: 'CHAT_UPGRADE_EXECUTION_ASSIGNEE_INACTIVE',
      message: 'execution assignee is not active',
    };
  }
  return { ok: true };
}

type ChatExecutionTaskInput = Parameters<OrgService['createTask']>[0];

function validateChatExecutionForm(
  deps: ChatDeps,
  conversation: Conversation,
  raw: Record<string, unknown>,
):
  | { ok: true; form: ChatUpgradeExecutionForm }
  | { ok: false; status: number; code: string; message: string } {
  const parsedForm = parseChatExecutionConfirmation(raw);
  if (!parsedForm.ok) {
    return { ok: false, status: 400, code: 'CHAT_UPGRADE_EXECUTION_INVALID', message: parsedForm.message };
  }
  const wsCheck = validateExecutionWorkspace(deps, parsedForm.value);
  if (wsCheck.error) return { ok: false, ...wsCheck.error };
  const assignee = validateExecutionAssignee(deps, conversation, wsCheck.form);
  if (!assignee.ok) return assignee;
  return { ok: true, form: wsCheck.form };
}

function executionTaskTitle(
  conversation: Conversation,
  form: ChatUpgradeExecutionForm,
): string {
  const conversationTitle = executionConversationTitle(conversation);
  return form.title ?? (conversationTitle === '群聊执行任务' ? form.goal.slice(0, 120) : conversationTitle);
}

function executionUpgradeTaskInput(
  deps: ChatDeps,
  conversation: Conversation,
  upgrade: ChatUpgrade,
  form: ChatUpgradeExecutionForm,
  owner: ChatTaskGroupOwner,
): ChatExecutionTaskInput {
  if (!conversation.organizationId) throw new Error('task group has no organization for execution');
  const actor = resolveUpgradeActor(deps, conversation, upgrade, owner);
  const conversationTitle = executionConversationTitle(conversation);
  return {
    organizationId: conversation.organizationId,
    title: executionTaskTitle(conversation, form),
    payload: buildChatExecutionTaskPayload({ upgrade, form, conversationTitle, actor }),
    employeeId: form.assigneeEmployeeId,
    idempotencyKey: `chat-upgrade:${upgrade.id}`,
    ...(form.workspaceRepo
      ? { workspace: { baseRepo: form.workspaceRepo }, reviewRequired: true }
      : {}),
    ...(form.deadlineMs !== undefined ? { deadlineMs: form.deadlineMs } : {}),
  };
}

/**
 * Build the same Org Task input an Execution confirmation would create, but
 * for a standalone preflight preview before any upgrade or task row exists.
 */
function draftExecutionTaskInput(
  conversation: Conversation,
  form: ChatUpgradeExecutionForm,
  owner: ChatTaskGroupOwner,
): ChatExecutionTaskInput {
  if (!conversation.organizationId) throw new Error('task group has no organization for execution');
  const conversationTitle = executionConversationTitle(conversation);
  const actor: ChatUpgradeDecisionActor = {
    principalId: owner.session.principal.id,
    employeeId: owner.member.employeeId,
    username: owner.session.principal.username,
  };
  return {
    organizationId: conversation.organizationId,
    title: executionTaskTitle(conversation, form),
    payload: buildChatExecutionTaskPayload({
      upgrade: { id: 'draft', conversationId: conversation.id, rationale: '', messageIds: [] },
      form,
      conversationTitle,
      actor,
    }),
    employeeId: form.assigneeEmployeeId,
    ...(form.workspaceRepo
      ? { workspace: { baseRepo: form.workspaceRepo }, reviewRequired: true }
      : {}),
    ...(form.deadlineMs !== undefined ? { deadlineMs: form.deadlineMs } : {}),
  };
}

async function materializeExecutionUpgrade(
  deps: ChatDeps,
  conversation: Conversation,
  upgrade: ChatUpgrade,
  form: ChatUpgradeExecutionForm,
  owner: ChatTaskGroupOwner,
): Promise<
  | { ok: true; upgrade: ChatUpgrade; task: OrgTask }
  | { ok: false; status: number; code: string; message: string }
> {
  const org = deps.org;
  if (!org || !conversation.organizationId) {
    return {
      ok: false,
      status: 503,
      code: 'CHAT_UPGRADE_EXECUTION_UNAVAILABLE',
      message: 'org service is not assembled',
    };
  }
  let task: OrgTask;
  try {
    task = org.createTask(executionUpgradeTaskInput(deps, conversation, upgrade, form, owner));
  } catch {
    try {
      deps.store.updateConversationUpgrade(upgrade.id, {
        status: 'failed',
        errorCode: 'CHAT_UPGRADE_EXECUTION_FAILED',
        execution: form,
      });
    } catch { /* best-effort failure marker */ }
    return {
      ok: false,
      status: 500,
      code: 'CHAT_UPGRADE_EXECUTION_FAILED',
      message: 'failed to create org task from chat upgrade',
    };
  }
  try {
    const hasTaskLink = () => deps.store.listConversationLinks(conversation.id)
      .some(link => link.kind === 'org_task' && link.objectId === task.id && link.role === 'context');
    if (!hasTaskLink()) {
      try {
        deps.store.addConversationLink({
          conversationId: conversation.id,
          kind: 'org_task',
          objectId: task.id,
          role: 'context',
        });
      } catch (error) {
        if (!hasTaskLink()) throw error;
      }
    }
    const updated = deps.store.updateConversationUpgrade(upgrade.id, {
      status: 'completed',
      targetObjectId: task.id,
      errorCode: null,
      execution: form,
    });
    if (!updated) throw new Error('failed to record org task link on upgrade');
    return { ok: true, upgrade: updated, task };
  } catch {
    try {
      deps.store.updateConversationUpgrade(upgrade.id, {
        status: 'failed',
        errorCode: 'CHAT_UPGRADE_EXECUTION_FAILED',
        execution: form,
      });
    } catch { /* best-effort failure marker */ }
    return {
      ok: false,
      status: 500,
      code: 'CHAT_UPGRADE_EXECUTION_FAILED',
      message: 'failed to create org task from chat upgrade',
    };
  }
}

async function replyExistingUpgrade(
  deps: ChatDeps,
  conversation: Conversation,
  existing: ChatUpgrade | undefined,
  request: ParsedChatUpgradeRequest,
  reply: FastifyReply,
  owner: ChatTaskGroupOwner,
): Promise<unknown> {
  if (!existing) return reply.code(500).send({ code: 'CHAT_UPGRADE_FAILED', message: 'failed to record upgrade request' });
  if (!sameChatUpgradeRequest(existing, request)) {
    return reply.code(409).send({
      code: 'CHAT_UPGRADE_IDEMPOTENCY_CONFLICT',
      message: 'idempotencyKey was already used for a different upgrade request',
    });
  }
  if (existing.kind === 'meeting' && existing.status !== 'completed') {
    const result = await materializeMeetingUpgrade(deps, conversation, existing);
    if (!result.ok) return reply.code(result.status).send({ code: result.code, message: result.message });
    return reply.code(200).send({ upgrade: result.upgrade, duplicate: true, meeting: result.meeting });
  }
  if (existing.kind === 'meeting' && existing.status === 'completed' && deps.meetings && existing.targetObjectId) {
    let meeting: Meeting | undefined;
    try {
      meeting = await deps.meetings.load(existing.targetObjectId);
    } catch {
      meeting = undefined;
    }
    return reply.code(200).send({ upgrade: existing, duplicate: true, ...(meeting ? { meeting } : {}) });
  }
  if (existing.kind === 'decision' && existing.status !== 'completed') {
    const result = await materializeDecisionUpgrade(deps, conversation, existing, owner);
    if (!result.ok) return reply.code(result.status).send({ code: result.code, message: result.message });
    return reply.code(200).send({ upgrade: result.upgrade, duplicate: true, decision: result.decision });
  }
  if (existing.kind === 'decision' && existing.status === 'completed' && deps.decisions && existing.targetObjectId) {
    let decision: DecisionRecord | undefined;
    try {
      decision = await deps.decisions.get(existing.targetObjectId);
    } catch {
      decision = undefined;
    }
    return reply.code(200).send({ upgrade: existing, duplicate: true, ...(decision ? { decision } : {}) });
  }
  if (existing.kind === 'execution' && existing.status === 'completed' && deps.org && existing.targetObjectId) {
    let task: OrgTask | undefined;
    try {
      task = deps.org.getTask(existing.targetObjectId);
    } catch {
      task = undefined;
    }
    return reply.code(200).send({ upgrade: existing, duplicate: true, ...(task ? { task } : {}) });
  }
  return reply.code(200).send({ upgrade: existing, duplicate: true });
}

/** CHAT-UP-01/02/03: record an explicit structured upgrade; Meeting/Decision upgrades materialize. */
export async function createChatUpgradeRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const owner = requireTaskGroupOwner(deps, request, reply, conversation);
  if ('error' in owner) return owner.error;

  const headerRaw = request.headers['idempotency-key'];
  const headerKey = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
  const parsed = parseChatUpgradeRequest(bodyOf(request), headerKey);
  if (!parsed.ok) return reply.code(400).send({ code: parsed.code, message: parsed.message });

  const existing = deps.store.getConversationUpgradeByKey(conversation.id, parsed.value.idempotencyKey);
  if (existing) return replyExistingUpgrade(deps, conversation, existing, parsed.value, reply, owner);

  if (parsed.value.kind === 'meeting' && !deps.meetings) {
    return reply.code(503).send({
      code: 'CHAT_UPGRADE_MEETING_UNAVAILABLE',
      message: 'meeting store is not assembled',
    });
  }
  if (parsed.value.kind === 'decision' && (!deps.decisions || !deps.memory)) {
    return reply.code(503).send({
      code: 'CHAT_UPGRADE_DECISION_UNAVAILABLE',
      message: 'decision service or memory store is not assembled',
    });
  }
  if (parsed.value.kind === 'execution' && !deps.org) {
    return reply.code(503).send({
      code: 'CHAT_UPGRADE_EXECUTION_UNAVAILABLE',
      message: 'org service is not assembled',
    });
  }

  const selectedMessages: ChatMessage[] = [];
  for (const messageId of parsed.value.messageIds) {
    const message = deps.store.getMessage(messageId);
    if (!message || message.conversationId !== conversation.id) {
      return reply.code(400).send({
        code: 'CHAT_UPGRADE_SOURCE_INVALID',
        message: 'messageIds must all reference existing messages in this conversation',
      });
    }
    selectedMessages.push(message);
  }

  const at = deps.now?.() ?? new Date();
  const primaryLink = deps.store.listConversationLinks(conversation.id)
    .find(link => link.role === 'primary' && (link.kind === 'board_card' || link.kind === 'org_task'));
  const sourceSnapshot = buildChatUpgradeSourceSnapshot({
    conversationId: conversation.id,
    messages: selectedMessages,
    capturedAt: at.toISOString(),
    ...(primaryLink ? { anchor: { kind: primaryLink.kind, objectId: primaryLink.objectId } } : {}),
  });
  let upgrade: ChatUpgrade;
  try {
    upgrade = deps.store.createConversationUpgrade({
      conversationId: conversation.id,
      kind: parsed.value.kind,
      actorPrincipalId: owner.session.principal.id,
      idempotencyKey: parsed.value.idempotencyKey,
      rationale: parsed.value.rationale,
      messageIds: sourceSnapshot.messageIds,
      sourceSnapshot,
      ...(parsed.value.decision ? { decision: parsed.value.decision } : {}),
    });
  } catch {
    const raced = deps.store.getConversationUpgradeByKey(conversation.id, parsed.value.idempotencyKey);
    if (raced) return replyExistingUpgrade(deps, conversation, raced, parsed.value, reply, owner);
    return reply.code(500).send({
      code: 'CHAT_UPGRADE_FAILED',
      message: 'failed to record upgrade request',
    });
  }
  auditChat(deps.audit, 'chat-upgrade-created', {
    actorPrincipalId: owner.session.principal.id,
    conversationId: conversation.id,
    upgradeId: upgrade.id,
    upgradeKind: upgrade.kind,
    sourceMessageIds: upgrade.messageIds,
  });
  if (upgrade.kind === 'meeting') {
    const result = await materializeMeetingUpgrade(deps, conversation, upgrade);
    if (!result.ok) return reply.code(result.status).send({ code: result.code, message: result.message });
    return reply.code(201).send({ upgrade: result.upgrade, duplicate: false, meeting: result.meeting });
  }
  if (upgrade.kind === 'decision') {
    const result = await materializeDecisionUpgrade(deps, conversation, upgrade, owner);
    if (!result.ok) return reply.code(result.status).send({ code: result.code, message: result.message });
    return reply.code(201).send({ upgrade: result.upgrade, duplicate: false, decision: result.decision });
  }
  return reply.code(201).send({ upgrade, duplicate: false });
}

/** CHAT-UP-04: fetch an execution upgrade owned by the current task group. */
function findTaskGroupUpgrade(
  deps: ChatDeps,
  conversation: Conversation,
  upgradeId: string,
): ChatUpgrade | undefined {
  return deps.store.listConversationUpgrades(conversation.id).find(upgrade => upgrade.id === upgradeId);
}

/**
 * CHAT-UP-04: side-effect-free preflight for an Execution upgrade confirmation
 * form. Validates the same form the confirm route accepts and runs the same
 * Org Task dispatch preflight without creating an upgrade or task row.
 */
export function preflightChatExecutionRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const owner = requireTaskGroupOwner(deps, request, reply, conversation);
  if ('error' in owner) return owner.error;
  const checked = validateChatExecutionForm(deps, conversation, bodyOf(request));
  if (!checked.ok) return reply.code(checked.status).send({ code: checked.code, message: checked.message });
  if (!deps.org) {
    return reply.code(503).send({ code: 'CHAT_UPGRADE_EXECUTION_UNAVAILABLE', message: 'org service is not assembled' });
  }
  try {
    const preflight = deps.org.preflightDraftTask(draftExecutionTaskInput(conversation, checked.form, owner));
    return reply.send({ preflight, form: checked.form });
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
}

/** CHAT-UP-04: explicit human confirmation creates one Org Task; no auto-dispatch. */
export async function confirmChatExecutionUpgradeRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const owner = requireTaskGroupOwner(deps, request, reply, conversation);
  if ('error' in owner) return owner.error;
  const upgradeId = (request.params as { upgradeId?: string } | undefined)?.upgradeId ?? '';
  const upgrade = findTaskGroupUpgrade(deps, conversation, upgradeId);
  if (!upgrade) {
    return reply.code(404).send({ code: 'CHAT_UPGRADE_NOT_FOUND', message: `upgrade not found: ${upgradeId}` });
  }
  if (upgrade.kind !== 'execution') {
    return reply.code(409).send({ code: 'CHAT_UPGRADE_NOT_EXECUTION', message: 'upgrade is not an execution upgrade' });
  }
  const checked = validateChatExecutionForm(deps, conversation, bodyOf(request));
  if (!checked.ok) return reply.code(checked.status).send({ code: checked.code, message: checked.message });
  const form = checked.form;
  if (!deps.org) {
    return reply.code(503).send({ code: 'CHAT_UPGRADE_EXECUTION_UNAVAILABLE', message: 'org service is not assembled' });
  }
  if (upgrade.execution && !sameChatExecutionForm(upgrade.execution, form)) {
    return reply.code(409).send({
      code: 'CHAT_UPGRADE_EXECUTION_CONFLICT',
      message: 'execution confirmation differs from the already recorded form',
    });
  }
  if (upgrade.status === 'completed') {
    let task: OrgTask | undefined;
    try {
      task = upgrade.targetObjectId ? deps.org.getTask(upgrade.targetObjectId) : undefined;
    } catch {
      task = undefined;
    }
    return reply.code(200).send({ upgrade, duplicate: true, ...(task ? { task } : {}) });
  }
  if (upgrade.status === 'cancelled') {
    return reply.code(409).send({ code: 'CHAT_UPGRADE_NOT_CONFIRMABLE', message: 'cancelled execution upgrade cannot be confirmed' });
  }
  let preflight: OrgTaskPreflightResult;
  try {
    preflight = deps.org.preflightDraftTask(executionUpgradeTaskInput(deps, conversation, upgrade, form, owner));
  } catch (thrown) {
    return sendOrgError(reply, thrown);
  }
  if (!preflight.ready) return sendPreflightBlocked(reply, preflight);
  const result = await materializeExecutionUpgrade(deps, conversation, upgrade, form, owner);
  if (!result.ok) return reply.code(result.status).send({ code: result.code, message: result.message });
  auditChat(deps.audit, 'chat-upgrade-execution-confirmed', {
    actorPrincipalId: owner.session.principal.id,
    conversationId: conversation.id,
    upgradeId: upgrade.id,
    taskId: result.task.id,
    sourceMessageIds: upgrade.messageIds,
  });
  return reply.code(201).send({ upgrade: result.upgrade, duplicate: false, task: result.task });
}

/** CHAT-UP-04: owner cancels a pending execution request without creating a task. */
export function cancelChatExecutionUpgradeRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const owner = requireTaskGroupOwner(deps, request, reply, conversation);
  if ('error' in owner) return owner.error;
  const upgradeId = (request.params as { upgradeId?: string }).upgradeId ?? '';
  const upgrade = findTaskGroupUpgrade(deps, conversation, upgradeId);
  if (!upgrade) {
    return reply.code(404).send({ code: 'CHAT_UPGRADE_NOT_FOUND', message: `upgrade not found: ${upgradeId}` });
  }
  if (upgrade.kind !== 'execution') {
    return reply.code(409).send({ code: 'CHAT_UPGRADE_NOT_EXECUTION', message: 'upgrade is not an execution upgrade' });
  }
  if (upgrade.status === 'cancelled') {
    return reply.code(200).send({ upgrade, duplicate: true });
  }
  if (upgrade.status === 'completed') {
    return reply.code(409).send({ code: 'CHAT_UPGRADE_ALREADY_COMPLETED', message: 'completed execution upgrade cannot be cancelled' });
  }
  if (upgrade.status !== 'requested') {
    return reply.code(409).send({
      code: 'CHAT_UPGRADE_NOT_CANCELLABLE',
      message: 'only a requested execution upgrade can be cancelled',
    });
  }
  const updated = deps.store.updateConversationUpgrade(upgrade.id, { status: 'cancelled' });
  if (!updated) return reply.code(500).send({ code: 'CHAT_UPGRADE_FAILED', message: 'failed to cancel upgrade request' });
  auditChat(deps.audit, 'chat-upgrade-cancelled', {
    actorPrincipalId: owner.session.principal.id,
    conversationId: conversation.id,
    upgradeId: upgrade.id,
    upgradeKind: upgrade.kind,
  });
  return reply.code(200).send({ upgrade: updated, duplicate: false });
}

/** CHAT-TG-03: explicitly trigger one agent member without sending another message. */
export function createChatAgentTurnRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const conversation = taskGroupConversationForAccess(deps, request, reply);
  if (!conversation) return reply;
  const auth = requirePrincipal(deps, request, reply);
  if (auth.error) return auth.error;
  const identity = deps.identity!;
  const senderMember = identity.getMember(conversation.id, auth.session.principal.id);
  if (!senderMember || senderMember.state !== 'active') return notFound(reply, conversation.id);
  const senderBinding = identity.listBindings(auth.session.principal.id)
    .find(binding => !binding.revokedAt && binding.employeeId === senderMember.employeeId
      && binding.organizationId === conversation.organizationId);
  const senderEmployee = deps.employees().find(employee => employee.id === senderMember.employeeId);
  if (!senderBinding || !senderEmployee || senderEmployee.type !== 'human' || senderEmployee.status !== 'active'
    || senderEmployee.organizationId !== conversation.organizationId) {
    return reply.code(409).send({ code: 'CHAT_SENDER_NOT_BOUND', message: 'task group sender binding is no longer active' });
  }
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  const body = bodyOf(request);
  const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim() : '';
  if (!employeeId) return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'employeeId is required' });
  const member = identity.getMemberByEmployee(conversation.id, employeeId);
  if (!member) return reply.code(404).send({ code: 'CHAT_MEMBER_NOT_FOUND', message: `member not found: ${employeeId}` });
  if (member.state !== 'active') return reply.code(409).send({ code: 'CHAT_MEMBER_INACTIVE', message: `member is not active: ${employeeId}` });
  const employee = deps.employees().find(candidate => candidate.id === employeeId);
  if (member.role !== 'agent' || !employee || employee.type !== 'agent') {
    return reply.code(400).send({ code: 'CHAT_MEMBER_INVALID', message: `member is not an agent: ${employeeId}` });
  }
  if (employee.status !== 'active') return reply.code(409).send({ code: 'CHAT_MEMBER_INACTIVE', message: `employee is not active: ${employeeId}` });

  let triggerMessage: ChatMessage | undefined;
  if (body.triggerMessageId !== undefined && body.triggerMessageId !== null && body.triggerMessageId !== '') {
    if (typeof body.triggerMessageId !== 'string' || !body.triggerMessageId.trim()) {
      return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'triggerMessageId must be a non-empty string' });
    }
    const candidate = deps.store.getMessage(body.triggerMessageId.trim());
    if (!candidate || candidate.conversationId !== conversation.id) {
      return reply.code(400).send({ code: 'CHAT_TRIGGER_MESSAGE_NOT_FOUND', message: 'trigger message was not found in this conversation' });
    }
    if (candidate.senderKind !== 'human') {
      return reply.code(400).send({ code: 'CHAT_AGENT_TRIGGER_SOURCE_INVALID', message: 'only a human message can trigger an agent turn' });
    }
    triggerMessage = candidate;
  } else {
    triggerMessage = [...deps.store.listMessages(conversation.id)].reverse().find(message => message.senderKind === 'human');
    if (!triggerMessage) {
      return reply.code(400).send({ code: 'CHAT_TRIGGER_MESSAGE_REQUIRED', message: 'a human message is required before triggering an agent turn' });
    }
  }
  const clientRequestId = readClientRequestId(body);
  if (!clientRequestId.ok) {
    return reply.code(400).send({
      code: 'VALIDATION_FAILED',
      message: `clientRequestId must be a non-empty string of at most ${CHAT_CLIENT_REQUEST_ID_MAX_CHARS} characters`,
    });
  }
  const requested = Array.isArray(body.skillIds)
    ? body.skillIds.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    : [];
  try {
    const result = startTaskGroupAgentTurn(deps, {
      conversation,
      employee,
      triggerMessage,
      policy: 'manual',
      requestedSkillIds: requested,
      ...(clientRequestId.value ? { clientRequestId: clientRequestId.value } : {}),
    });
    if (!result.duplicate) {
      auditChat(deps.audit, 'chat-agent-turn-requested', {
        actorPrincipalId: auth.session.principal.id,
        conversationId: conversation.id,
        employeeId,
        messageId: triggerMessage.id,
        policy: 'manual',
        role: 'agent',
      });
    }
    return reply.code(202).send({
      turn: result.turn,
      triggerMessage: result.userMessage,
      ...(result.queued ? { queued: true } : {}),
      ...(result.duplicate ? { duplicate: true } : {}),
    });
  } catch (error) {
    if (error instanceof ChatQueueFullError) {
      return reply.code(409).send({ code: 'AGENT_QUEUE_FULL', message: `agent queue is full (limit ${error.limit})` });
    }
    if (error instanceof ChatTurnInProgressError) {
      return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'this conversation already has a turn running' });
    }
    if (error instanceof ChatConcurrencyLimitError) return concurrencyLimitReply(reply, error);
    if (error instanceof ChatWorkspaceNotAllowedError) return workspaceNotAllowedReply(reply, error);
    if (error instanceof ChatEmployeeUnavailableError) return employeeInactiveReply(reply, employeeId);
    throw error;
  }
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
  const turn = deps.store.getTurn(turnId);
  if (!turn) return reply.code(404).send({ code: 'CHAT_TURN_NOT_FOUND', message: `unknown turn: ${turnId}` });
  const conversation = deps.store.getConversation(turn.conversationId);
  if (!conversation || !conversationAccess(deps, request, conversation)) return notFound(reply, turn.conversationId);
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
  const existing = deps.store.getTurn(turnId);
  if (!existing) return reply.code(404).send({ code: 'CHAT_TURN_NOT_FOUND', message: `unknown turn: ${turnId}` });
  const conversation = deps.store.getConversation(existing.conversationId);
  if (!conversation || !conversationAccess(deps, request, conversation)) return notFound(reply, existing.conversationId);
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
  if (!conversationAccess(deps, request, conversation)) return notFound(reply, turn.conversationId);

  const conversationRuntime = (conversation.runtimeId ?? '').trim();
  if (conversationRuntime && runtimeNotAllowed(deps, conversationRuntime)) {
    return runtimeNotAllowedReply(reply, conversationRuntime);
  }

  // CHAT-TG-07: task-group conversations are not bound to one agent employee;
  // the retried turn names its agent, so resolve that instead of the empty
  // conversation-level employeeId.
  const retryEmployeeId = conversation.kind === 'task_group' ? turn.employeeId : conversation.employeeId;
  const employee = resolveChatEmployee(deps, retryEmployeeId);
  if (!employee) {
    return employeeInactiveReply(reply, retryEmployeeId);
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
  if (!conversationAccess(deps, request, existing)) return notFound(reply, id);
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

/** CHAT-TG-07: operator-facing chat V2 observability snapshot. */
export function getChatMetricsRoute(
  deps: ChatDeps,
  _request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  return reply.send(computeChatMetrics({
    store: deps.store,
    ...(deps.identity ? { identity: deps.identity } : {}),
    ...(deps.metrics ? { metrics: deps.metrics } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  }));
}
