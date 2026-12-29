import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ChatIdentityStore } from '../core/org/chat-identity-store.js';
import { hashChatSessionToken } from '../core/org/chat-identity-store.js';
import type { Employee } from '../core/org/roster.js';
import type { AuditSink } from '../dispatch/dispatcher.js';
import { constantTimeEqual, readCookie } from './route-support.js';
import { auditChat } from './chat-audit.js';
import {
  CHAT_CSRF_HEADER,
  CHAT_CSRF_COOKIE,
  CHAT_SESSION_COOKIE,
  clearChatSessionCookie,
  hashChatPassword,
  newChatSession,
  publicChatPrincipal,
  setChatCsrfCookie,
  verifyChatPassword,
  type ChatPrincipalSession,
} from './chat-auth.js';

export interface ChatAuthDeps {
  identity: ChatIdentityStore;
  employees: () => readonly Employee[];
  now?: () => number;
  audit?: AuditSink | undefined;
}

const attempts = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: FastifyRequest, username: string): string {
  return `${request.ip}:${username}`;
}

export function chatSessionFromRequest(deps: ChatAuthDeps, request: FastifyRequest): ChatPrincipalSession | null {
  const token = readCookie(request, CHAT_SESSION_COOKIE);
  if (!token) return null;
  const session = deps.identity.getSession(hashChatSessionToken(token));
  if (!session || session.revokedAt) return null;
  const now = deps.now?.() ?? Date.now();
  if (Date.parse(session.expiresAt) <= now) return null;
  const principal = deps.identity.getPrincipal(session.principalId);
  if (!principal || principal.status !== 'active') return null;
  return { principal, session, csrf: '' };
}

export function chatCsrfValid(_deps: ChatAuthDeps, request: FastifyRequest, session: ChatPrincipalSession): boolean {
  const raw = request.headers[CHAT_CSRF_HEADER];
  const presented = Array.isArray(raw) ? raw[0] : raw;
  return typeof presented === 'string' && constantTimeEqual(hashChatSessionToken(presented), session.session.csrfHash);
}

function bodyOf(request: FastifyRequest): Record<string, unknown> {
  return (request.body ?? {}) as Record<string, unknown>;
}

function credentialsFrom(body: Record<string, unknown>): { username: string; password: string } | null {
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[A-Za-z0-9_.-]{3,64}$/.test(username) || password.length < 10 || password.length > 256) return null;
  return { username, password };
}

function issueSession(deps: ChatAuthDeps, reply: FastifyReply, principalId: string) {
  const created = newChatSession(deps.now?.());
  deps.identity.createSession({ idHash: created.idHash, principalId, csrfHash: created.csrfHash, expiresAt: created.expiresAt });
  setChatCsrfCookie(reply, created.token, created.csrf, created.expiresAt, deps.now?.());
  return created;
}

export function createChatAuthRoutes(deps: ChatAuthDeps) {
  return {
    bootstrap: async (request: FastifyRequest, reply: FastifyReply) => {
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip)) {
        return reply.code(403).send({ code: 'CHAT_BOOTSTRAP_LOCAL_ONLY', message: 'bootstrap is only available from loopback' });
      }
      if (deps.identity.countPrincipals() > 0) {
        return reply.code(409).send({ code: 'CHAT_BOOTSTRAP_CLOSED', message: 'a local principal already exists' });
      }
      const credentials = credentialsFrom(bodyOf(request));
      if (!credentials) {
        return reply.code(400).send({ code: 'CHAT_AUTH_INVALID', message: 'username must be 3-64 safe characters; password must be 10-256 characters' });
      }
      const { username, password } = credentials;
      let principal;
      try {
        principal = deps.identity.createPrincipal({ kind: 'local_owner', username, passwordHash: hashChatPassword(password) });
      } catch {
        return reply.code(409).send({ code: 'CHAT_BOOTSTRAP_CLOSED', message: 'a local principal already exists' });
      }
      auditChat(deps.audit, 'chat-principal-bootstrapped', { principalId: principal.id });
      const session = issueSession(deps, reply, principal.id);
      auditChat(deps.audit, 'chat-session-created', { principalId: principal.id });
      return reply.code(201).send({ principal: publicChatPrincipal(principal), csrf: session.csrf, expiresAt: session.expiresAt });
    },
    login: async (request: FastifyRequest, reply: FastifyReply) => {
      const body = bodyOf(request);
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const key = clientKey(request, username);
      const now = deps.now?.() ?? Date.now();
      const attempt = attempts.get(key);
      if (attempt && attempt.resetAt > now && attempt.count >= 5) {
        return reply.code(429).send({ code: 'CHAT_AUTH_RATE_LIMITED', message: 'too many failed login attempts' });
      }
      const principal = username ? deps.identity.getPrincipalByUsername(username) : undefined;
      if (!principal || principal.status !== 'active' || !verifyChatPassword(password, principal.passwordHash)) {
        attempts.set(key, { count: attempt && attempt.resetAt > now ? attempt.count + 1 : 1, resetAt: attempt && attempt.resetAt > now ? attempt.resetAt : now + 15 * 60 * 1000 });
        return reply.code(401).send({ code: 'CHAT_AUTH_INVALID', message: 'invalid username or password' });
      }
      attempts.delete(key);
      const session = issueSession(deps, reply, principal.id);
      auditChat(deps.audit, 'chat-session-created', { principalId: principal.id });
      return reply.send({ principal: publicChatPrincipal(principal), csrf: session.csrf, expiresAt: session.expiresAt });
    },
    logout: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (session && !chatCsrfValid(deps, request, session)) {
        return reply.code(403).send({ code: 'CHAT_CSRF_REQUIRED', message: 'write requests need x-zeus-csrf' });
      }
      if (session) deps.identity.revokeSession(session.session.idHash);
      clearChatSessionCookie(reply);
      return reply.code(204).send();
    },
    me: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (!session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
      return reply.send({
        principal: publicChatPrincipal(session.principal),
        expiresAt: session.session.expiresAt,
        csrf: readCookie(request, CHAT_CSRF_COOKIE),
      });
    },
    principals: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (!session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
      if (session.principal.kind !== 'local_owner') {
        return reply.code(403).send({ code: 'CHAT_PRINCIPAL_LIST_FORBIDDEN', message: 'local owner is required' });
      }
      const principals = deps.identity.listPrincipals().map(publicChatPrincipal);
      return reply.send({ principals });
    },
    createPrincipal: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (!session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
      if (session.principal.kind !== 'local_owner') {
        return reply.code(403).send({ code: 'CHAT_PRINCIPAL_CREATE_FORBIDDEN', message: 'local owner is required' });
      }
      if (!chatCsrfValid(deps, request, session)) return reply.code(403).send({ code: 'CHAT_CSRF_REQUIRED', message: 'write requests need x-zeus-csrf' });
      const credentials = credentialsFrom(bodyOf(request));
      if (!credentials) {
        return reply.code(400).send({ code: 'CHAT_AUTH_INVALID', message: 'username must be 3-64 safe characters; password must be 10-256 characters' });
      }
      if (deps.identity.getPrincipalByUsername(credentials.username)) {
        return reply.code(409).send({ code: 'CHAT_PRINCIPAL_EXISTS', message: 'username already exists' });
      }
      let principal;
      try {
        principal = deps.identity.createPrincipal({ username: credentials.username, passwordHash: hashChatPassword(credentials.password) });
      } catch {
        return reply.code(409).send({ code: 'CHAT_PRINCIPAL_EXISTS', message: 'username already exists' });
      }
      auditChat(deps.audit, 'chat-principal-created', { actorPrincipalId: session.principal.id, principalId: principal.id });
      return reply.code(201).send({ principal: publicChatPrincipal(principal) });
    },
    bindings: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (!session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
      const requestedPrincipalId = typeof request.query === 'object' && request.query
        && typeof (request.query as { principalId?: unknown }).principalId === 'string'
        ? String((request.query as { principalId: string }).principalId).trim()
        : '';
      if (requestedPrincipalId && requestedPrincipalId !== session.principal.id && session.principal.kind !== 'local_owner') {
        return reply.code(403).send({ code: 'CHAT_BINDING_READ_FORBIDDEN', message: 'only the local owner can read another principal bindings' });
      }
      const principalId = requestedPrincipalId || session.principal.id;
      if (!deps.identity.getPrincipal(principalId)) return reply.code(404).send({ code: 'CHAT_PRINCIPAL_NOT_FOUND', message: 'principal not found' });
      return reply.send({ bindings: deps.identity.listBindings(principalId) });
    },
    bind: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (!session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
      if (!chatCsrfValid(deps, request, session)) return reply.code(403).send({ code: 'CHAT_CSRF_REQUIRED', message: 'write requests need x-zeus-csrf' });
      const body = bodyOf(request);
      const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim() : '';
      const requestedPrincipalId = typeof body.principalId === 'string' ? body.principalId.trim() : '';
      if (requestedPrincipalId && requestedPrincipalId !== session.principal.id && session.principal.kind !== 'local_owner') {
        return reply.code(403).send({ code: 'CHAT_BIND_FORBIDDEN', message: 'only the local owner can bind another principal' });
      }
      const targetPrincipal = requestedPrincipalId ? deps.identity.getPrincipal(requestedPrincipalId) : session.principal;
      if (!targetPrincipal || targetPrincipal.status !== 'active') {
        return reply.code(400).send({ code: 'CHAT_PRINCIPAL_NOT_FOUND', message: 'target principal must be active' });
      }
      const employee = deps.employees().find(candidate => candidate.id === employeeId);
      if (!employee || employee.type !== 'human' || employee.status !== 'active') {
        return reply.code(400).send({ code: 'CHAT_EMPLOYEE_NOT_BINDABLE', message: 'employee must be an active human employee' });
      }
      const own = deps.identity.listBindings(session.principal.id).find(binding => !binding.revokedAt && binding.organizationId === employee.organizationId);
      const ownEmployee = own ? deps.employees().find(candidate => candidate.id === own.employeeId) : undefined;
      if (session.principal.kind !== 'local_owner' && (!ownEmployee || !['owner', 'admin'].includes(ownEmployee.authority?.org ?? ''))) {
        return reply.code(403).send({ code: 'CHAT_BIND_FORBIDDEN', message: 'owner/admin authority is required' });
      }
      try {
        const binding = deps.identity.bindEmployee({ principalId: targetPrincipal.id, employeeId, organizationId: employee.organizationId });
        auditChat(deps.audit, 'chat-employee-bound', { actorPrincipalId: session.principal.id, principalId: targetPrincipal.id, employeeId });
        return reply.code(201).send({ binding });
      } catch {
        return reply.code(409).send({ code: 'CHAT_EMPLOYEE_ALREADY_BOUND', message: 'employee is already bound to another principal' });
      }
    },
    unbind: async (request: FastifyRequest, reply: FastifyReply) => {
      const session = chatSessionFromRequest(deps, request);
      if (!session) return reply.code(401).send({ code: 'CHAT_AUTH_REQUIRED', message: 'login is required' });
      if (!chatCsrfValid(deps, request, session)) return reply.code(403).send({ code: 'CHAT_CSRF_REQUIRED', message: 'write requests need x-zeus-csrf' });
      const employeeId = (request.params as { employeeId: string }).employeeId;
      const requestedPrincipalId = typeof request.query === 'object' && request.query
        && typeof (request.query as { principalId?: unknown }).principalId === 'string'
        ? String((request.query as { principalId: string }).principalId).trim()
        : '';
      if (requestedPrincipalId && requestedPrincipalId !== session.principal.id && session.principal.kind !== 'local_owner') {
        return reply.code(403).send({ code: 'CHAT_BIND_FORBIDDEN', message: 'only the local owner can unbind another principal' });
      }
      const principalId = requestedPrincipalId || session.principal.id;
      const binding = deps.identity.listBindings(principalId).find(item => item.employeeId === employeeId && !item.revokedAt);
      if (!binding) return reply.code(404).send({ code: 'CHAT_BINDING_NOT_FOUND', message: 'binding not found' });
      const own = deps.identity.listBindings(session.principal.id).find(item => !item.revokedAt && item.organizationId === binding.organizationId && item.employeeId !== employeeId);
      const ownEmployee = own ? deps.employees().find(candidate => candidate.id === own.employeeId) : undefined;
      if (session.principal.kind !== 'local_owner' && (!ownEmployee || !['owner', 'admin'].includes(ownEmployee.authority?.org ?? ''))) {
        return reply.code(403).send({ code: 'CHAT_BIND_FORBIDDEN', message: 'owner/admin authority is required' });
      }
      deps.identity.unbindEmployee(principalId, employeeId);
      auditChat(deps.audit, 'chat-employee-unbound', { actorPrincipalId: session.principal.id, principalId, employeeId });
      return reply.send({ unbound: true, employeeId });
    },
  };
}
