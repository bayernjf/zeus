import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryChatStore } from '../src/core/org/chat-store.js';
import { MemoryChatIdentityStore } from '../src/core/org/chat-identity-store.js';
import { hashChatPassword } from '../src/http/chat-auth.js';
import type { ChatDeps } from '../src/http/chat-v1.js';
import type { ChatTurnService } from '../src/core/org/chat-turn-service.js';
import type { Employee } from '../src/core/org/roster.js';

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const NOW = new Date('2026-12-29T08:00:00.000Z');

function employee(id: string, type: 'agent' | 'human', organizationId = 'org-1'): Employee {
  return {
    format: 'zeus-employee', version: 1, id, organizationId, staffId: id,
    name: id, nameNorm: id, type, status: 'active',
    profile: type === 'agent' ? { runtimeId: 'doubao', skills: [] } : { role: '同事', skills: [] },
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
}

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const values = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return values.map(value => value.split(';')[0]).join('; ');
}

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

async function harness() {
  const store = new MemoryChatStore(() => NOW);
  const identity = new MemoryChatIdentityStore(() => NOW, messageId => {
    const message = store.getMessage(messageId);
    return message ? { conversationId: message.conversationId, seq: message.seq ?? 0 } : undefined;
  });
  const employees = [employee('agent-1', 'agent'), employee('human-a', 'human'), employee('human-b', 'human')];
  const startTurn = vi.fn();
  const chat: ChatDeps = {
    store, identity, employees: () => employees, runtimes: () => ['doubao'],
    turnService: { startTurn } as unknown as ChatTurnService,
  };
  app = await createHttpServer({
    registry: new ExecutorRegistry(), signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN, chat, now: () => NOW,
  });
  const bootstrap = await app.inject({
    method: 'POST', url: '/api/v1/chat/auth/bootstrap',
    payload: { username: 'owner', password: 'password123' },
  });
  expect(bootstrap.statusCode).toBe(201);
  expect(String(bootstrap.headers['set-cookie'])).toContain('Max-Age=604800');
  const ownerCookie = cookieHeader(bootstrap);
  const ownerCsrf = (bootstrap.json() as { csrf: string }).csrf;
  const createdSecond = await app.inject({
    method: 'POST', url: '/api/v1/chat/principals',
    headers: { cookie: ownerCookie, 'x-zeus-csrf': ownerCsrf },
    payload: { username: 'second', password: 'password123' },
  });
  expect(createdSecond.statusCode).toBe(201);
  const second = (createdSecond.json() as { principal: { id: string } }).principal;
  const boundSecond = await app.inject({
    method: 'POST', url: '/api/v1/chat/principal-employees',
    headers: { cookie: ownerCookie, 'x-zeus-csrf': ownerCsrf },
    payload: { employeeId: 'human-b', principalId: second.id },
  });
  expect(boundSecond.statusCode).toBe(201);
  const login = await app.inject({
    method: 'POST', url: '/api/v1/chat/auth/login',
    payload: { username: 'second', password: 'password123' },
  });
  expect(login.statusCode).toBe(200);
  return {
    instance: app, store, identity, employees, startTurn,
    ownerCookie, ownerCsrf,
    secondCookie: cookieHeader(login),
    secondCsrf: (login.json() as { csrf: string }).csrf,
    secondId: second.id,
  };
}

describe('Chat V2 M1 Human DM', () => {
  it('bootstraps once, stores only session hashes, and rejects a second bootstrap', async () => {
    const { instance, identity } = await harness();
    expect(identity.countPrincipals()).toBe(2);
    const session = identity.listBindings();
    expect(session).toHaveLength(1);
    const again = await instance.inject({
      method: 'POST', url: '/api/v1/chat/auth/bootstrap',
      payload: { username: 'other', password: 'password123' },
    });
    expect(again.statusCode).toBe(409);
    const rows = identity.listDeliveries('missing');
    expect(rows).toEqual([]);
  });

  it('lets only the local owner create principals and bind another account', async () => {
    const h = await harness();
    const listed = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/principals', headers: { cookie: h.secondCookie },
    });
    expect(listed.statusCode).toBe(403);
    const forbiddenCreate = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/principals',
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { username: 'third', password: 'password123' },
    });
    expect(forbiddenCreate.statusCode).toBe(403);
    const forbiddenBind = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/principal-employees',
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { employeeId: 'human-a', principalId: h.secondId },
    });
    expect(forbiddenBind.statusCode).toBe(403);
    const ownerList = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/principals', headers: { cookie: h.ownerCookie },
    });
    expect(ownerList.statusCode).toBe(200);
    expect((ownerList.json() as { principals: Array<{ username: string }> }).principals.map(principal => principal.username))
      .toEqual(['owner', 'second']);
  });

  it('sends, deduplicates, delivers and marks read without touching the runtime', async () => {
    const h = await harness();
    const bind = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/principal-employees',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-a' },
    });
    expect(bind.statusCode).toBe(201);

    const created = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/conversations',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-b' },
    });
    expect(created.statusCode).toBe(201);
    const conversation = (created.json() as { conversation: { id: string; kind: string } }).conversation;
    expect(conversation.kind).toBe('human_dm');

    const noCsrf = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${conversation.id}/messages`,
      headers: { cookie: h.ownerCookie }, payload: { content: 'hello' },
    });
    expect(noCsrf.statusCode).toBe(403);

    const send = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${conversation.id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'hello', clientMessageId: 'client-1' },
    });
    expect(send.statusCode).toBe(201);
    const message = (send.json() as { message: { id: string; senderKind: string; senderPrincipalId: string } }).message;
    expect(message).toMatchObject({ senderKind: 'human', senderPrincipalId: expect.any(String) });

    const duplicate = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${conversation.id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'hello', clientMessageId: 'client-1' },
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toMatchObject({ duplicate: true, message: { id: message.id } });
    expect(h.store.listMessages(conversation.id)).toHaveLength(1);
    expect(h.startTurn).not.toHaveBeenCalled();

    const inbox = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/conversations', headers: { cookie: h.secondCookie },
    });
    expect(inbox.statusCode).toBe(200);
    expect((inbox.json() as { conversations: { id: string; unreadCount: number }[] }).conversations)
      .toContainEqual(expect.objectContaining({ id: conversation.id, unreadCount: 1 }));

    const read = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${conversation.id}/read`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf }, payload: {},
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ unreadCount: 0 });
    const reread = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${conversation.id}/read`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf }, payload: {},
    });
    expect(reread.json()).toMatchObject({ unreadCount: 0 });
  });

  it('keeps operator tokens and non-members out of human conversations', async () => {
    const h = await harness();
    await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/principal-employees',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-a' },
    });
    const created = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/conversations',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-b' },
    });
    const id = (created.json() as { conversation: { id: string } }).conversation.id;

    const operatorSend = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { ...AUTH, cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'forged' },
    });
    expect(operatorSend.statusCode).toBe(404);
    const operatorRead = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: AUTH,
    });
    expect(operatorRead.statusCode).toBe(404);

    const outsider = h.identity.createPrincipal({ username: 'outsider', passwordHash: hashChatPassword('password123') });
    const login = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/auth/login',
      payload: { username: 'outsider', password: 'password123' },
    });
    const outsiderCookie = cookieHeader(login);
    const denied = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}/export`, headers: { cookie: outsiderCookie },
    });
    expect(denied.statusCode).toBe(404);
    expect(h.identity.getPrincipal(outsider.id)?.username).toBe('outsider');
  });

  it('rejects new human messages after the sender is unbound', async () => {
    const h = await harness();
    await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/principal-employees',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-a' },
    });
    const created = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/conversations',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-b' },
    });
    const id = (created.json() as { conversation: { id: string } }).conversation.id;
    const unbound = await h.instance.inject({
      method: 'DELETE', url: '/api/v1/chat/principal-employees/human-a',
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
    });
    expect(unbound.statusCode).toBe(200);
    const send = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'late' },
    });
    expect(send.statusCode).toBe(409);
    expect(send.json()).toMatchObject({ code: 'CHAT_SENDER_NOT_BOUND' });
  });
});
