/**
 * HTTP face for the office's direct-message windows (T0-M9a).
 *
 * One conversation = one employee + one runtime. The store is injected so the
 * same routes run against SQLite in serve and the memory store in tests.
 * Authorization reuses the board scopes (`zeus:board:read|write`) because the
 * operator token and the agent-facing `ZEUS_INTERNAL_TOKEN` already carry them.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DEFAULT_CONVERSATION_TITLE, type ChatStore, type Conversation } from '../core/org/chat-store.js';
import type { ChatSkillInput } from '../core/org/chat-turn-exec.js';
import type { ChatTurnEventHub } from '../core/org/chat-stream.js';
import { ChatTurnInProgressError, type ChatTurnService } from '../core/org/chat-turn-service.js';
import type { SkillSourceSpec } from '../core/org/skill-catalog.js';
import type { Employee } from '../core/org/roster.js';

export const CHAT_MESSAGE_MAX_CHARS = 8000;

export interface ChatEmployeeView {
  id: string;
  name: string;
  runtimeId: string;
  runtimeAvailable: boolean;
  teamId?: string | undefined;
}

export interface ChatDeps {
  store: ChatStore;
  /** Every roster employee; the route filters to active agents. */
  employees: () => readonly Employee[];
  /** Runtime ids from the registry (source of truth for "can this answer"). */
  runtimes: () => string[];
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
}

const DEFAULT_RUNTIME = 'doubao';

function employeeRuntime(employee: Employee, defaultRuntime = DEFAULT_RUNTIME): string {
  const id = employee.profile?.runtimeId?.trim();
  return id || defaultRuntime;
}

function bodyOf(request: FastifyRequest): Record<string, unknown> {
  return (request.body ?? {}) as Record<string, unknown>;
}

function notFound(reply: FastifyReply, id: string): unknown {
  return reply.code(404).send({ code: 'CONVERSATION_NOT_FOUND', message: `conversation not found: ${id}` });
}

/** M9c: active employee skills for the chat input's `/` popup. */
export function listChatSkillsRoute(
  deps: ChatDeps,
  _request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const skills = (deps.listSkills?.() ?? [])
    .filter(skill => skill.status === 'active')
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
  _request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const runtimes = new Set(deps.runtimes());
  const defaultRuntime = deps.defaultRuntime?.trim() || DEFAULT_RUNTIME;
  const fallbackRuntime = deps.fallbackRuntime?.trim() || '';
  const employees: ChatEmployeeView[] = deps
    .employees()
    .filter(employee => employee.type === 'agent' && employee.status === 'active')
    .map(employee => {
      const runtimeId = employeeRuntime(employee, defaultRuntime);
      return {
        id: employee.id,
        name: employee.name,
        runtimeId,
        runtimeAvailable: runtimes.has(runtimeId),
        ...(employee.teamId ? { teamId: employee.teamId } : {}),
      };
    });
  return reply.send({
    employees,
    runtimes: [...runtimes],
    defaultRuntime,
    ...(fallbackRuntime ? { fallbackRuntime } : {}),
  });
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
  const employee = deps.employees().find(candidate => candidate.id === employeeId);
  if (!employee || employee.type !== 'agent') {
    return reply.code(404).send({ code: 'EMPLOYEE_NOT_FOUND', message: `agent employee not found: ${employeeId}` });
  }
  const defaultRuntime = deps.defaultRuntime?.trim() || DEFAULT_RUNTIME;
  const requestedRuntime = typeof body.runtimeId === 'string' && body.runtimeId.trim() ? body.runtimeId.trim() : undefined;
  const runtimeId = requestedRuntime ?? employeeRuntime(employee, defaultRuntime);
  if (!deps.runtimes().includes(runtimeId)) {
    return reply.code(400).send({ code: 'RUNTIME_UNKNOWN', message: `runtime is not registered: ${runtimeId}` });
  }
  const conversation = deps.store.createConversation({
    employeeId,
    organizationId: employee.organizationId || deps.defaultOrganizationId?.(),
    runtimeId,
    ...(typeof body.title === 'string' ? { title: body.title } : {}),
  });
  return reply.code(201).send({ conversation });
}

export function listChatConversationsRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const { employeeId } = (request.query ?? {}) as { employeeId?: string };
  const conversations = deps.store.listConversations(employeeId ? { employeeId } : {});
  return reply.send({ conversations });
}

export function getChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const conversation = deps.store.getConversation(id);
  if (!conversation) return notFound(reply, id);
  return reply.send({ conversation, messages: deps.store.listMessages(id) });
}

export function listChatMessagesRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  if (!deps.store.getConversation(id)) return notFound(reply, id);
  return reply.send({ messages: deps.store.listMessages(id) });
}

export function patchChatConversationRoute(
  deps: ChatDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  const id = (request.params as { id: string }).id;
  const existing = deps.store.getConversation(id);
  if (!existing) return notFound(reply, id);
  const body = bodyOf(request);
  const patch: { title?: string; runtimeId?: string } = {};
  if (typeof body.title === 'string') patch.title = body.title;
  if (typeof body.runtimeId === 'string') {
    const runtimeId = body.runtimeId.trim();
    if (!deps.runtimes().includes(runtimeId)) {
      return reply.code(400).send({ code: 'RUNTIME_UNKNOWN', message: `runtime is not registered: ${runtimeId}` });
    }
    patch.runtimeId = runtimeId;
  }
  const conversation: Conversation | undefined = deps.store.updateConversation(id, patch);
  return reply.send({ conversation });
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
  const turnService = deps.turnService;
  if (!turnService) {
    return reply.code(503).send({ code: 'CHAT_TURN_UNAVAILABLE', message: 'chat turn service is not assembled' });
  }
  if (turnService.hasRunningTurn(id)) {
    return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'this conversation already has a turn running' });
  }

  const employee = deps.employees().find(candidate => candidate.id === conversation.employeeId);
  const requested = Array.isArray(body.skillIds)
    ? body.skillIds.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    : [];
  const declared = employee?.profile?.skills ?? [];
  const allowed = declared.length > 0 ? new Set(declared) : null;
  const skills: ChatSkillInput[] = [];
  if (deps.skills) {
    for (const skillId of requested) {
      const spec = deps.skills(skillId);
      if (!spec || spec.status !== 'active') continue;
      if (allowed && !allowed.has(skillId)) continue;
      skills.push({ id: spec.id, instructions: spec.instructions });
    }
  }

  try {
    const { turn, userMessage } = turnService.startTurn({
      conversation,
      employee,
      systemPrompt: employee?.profile?.systemPrompt,
      skills,
      history: deps.store.listMessages(id),
      userText: content,
    });
    if (conversation.title === DEFAULT_CONVERSATION_TITLE) {
      const title = content.replace(/\s+/g, ' ').trim().slice(0, 30);
      if (title) deps.store.updateConversation(id, { title });
    }
    return reply.code(202).send({ turn, userMessage });
  } catch (error) {
    if (error instanceof ChatTurnInProgressError) {
      return reply.code(409).send({ code: 'CHAT_TURN_IN_PROGRESS', message: 'this conversation already has a turn running' });
    }
    throw error;
  }
}
