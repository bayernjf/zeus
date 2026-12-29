import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryChatStore } from '../src/core/org/chat-store.js';
import type { ChatDeps } from '../src/http/chat-v1.js';
import type { Employee } from '../src/core/org/roster.js';

/**
 * 6.17 wired-server checks: the search route must really be mounted on the
 * Fastify face (not shadowed by `GET .../messages`), sit behind the chat read
 * scope, and keep the 6.16 full/page reads intact beside it.
 */
const TOKEN = 'operator-secret';
const AGENT_TOKEN = 'board-agent-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const AGENT_AUTH = { authorization: `Bearer ${AGENT_TOKEN}` };

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function mount(): Promise<{ instance: FastifyInstance; store: MemoryChatStore; conversationId: string }> {
  const store = new MemoryChatStore(() => new Date('2026-12-26T08:00:00.000Z'));
  const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
  store.appendMessage({ conversationId: conversation.id, role: 'user', content: '部署窗口定在周三晚上' });
  store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '收到，周三晚上部署窗口已登记，部署前会先同步。' });
  store.appendMessage({ conversationId: conversation.id, role: 'user', content: '部署失败了怎么办' });
  const employees: Employee[] = ['doubao', 'codebuddy'].map((id, index) => ({
    format: 'zeus-employee',
    version: 1,
    id,
    organizationId: 'org-1',
    staffId: `tst${index + 1}`,
    name: id,
    nameNorm: id,
    type: 'agent',
    status: 'active',
    profile: { role: index === 0 ? '文档助手' : '开发助手', runtimeId: id, skills: [] },
    createdAt: '2026-12-26T08:00:00.000Z',
    updatedAt: '2026-12-26T08:00:00.000Z',
  }));
  const chat: ChatDeps = { store, employees: () => employees, runtimes: () => ['doubao', 'codebuddy'] };
  app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    boardAgentToken: AGENT_TOKEN,
    chat,
  });
  return { instance: app, store, conversationId: conversation.id };
}

describe('chat message search over the wired HTTP server (6.17)', () => {
  it('lists conversation-first summaries with employee metadata and last-message previews', async () => {
    const { instance, store, conversationId } = await mount();
    const other = store.createConversation({ employeeId: 'codebuddy', runtimeId: 'codebuddy', title: 'Other chat' });
    store.appendMessage({ conversationId: other.id, role: 'agent', content: '最后的回答\n第二行' });

    const res = await instance.inject({ method: 'GET', url: '/api/v1/chat/conversations', headers: AUTH });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { conversations: {
      id: string;
      title: string;
      activeTurn: boolean;
      lastMessage: { role: string; preview: string } | null;
      employee: { id: string; name: string; role?: string };
    }[] };
    expect(body.conversations.map(item => item.id)).toEqual([other, conversationId].map(item => typeof item === 'string' ? item : item.id));
    expect(body.conversations[0]).toMatchObject({
      title: 'Other chat',
      activeTurn: false,
      lastMessage: { role: 'agent', preview: '最后的回答 第二行' },
      employee: { id: 'codebuddy', name: 'codebuddy', role: '开发助手' },
    });

    const scoped = await instance.inject({
      method: 'GET',
      url: '/api/v1/chat/conversations?employeeId=doubao',
      headers: AUTH,
    });
    expect((scoped.json() as { conversations: { id: string }[] }).conversations.map(item => item.id)).toEqual([conversationId]);
  });

  it('serves newest-first snippet hits on /messages/search without shadowing /messages', async () => {
    const { instance, conversationId } = await mount();

    const res = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/messages/search?q=${encodeURIComponent('部署')}&limit=2`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { query: string; results: { id: string; role: string; snippet: string; matchCount: number }[]; hasMore: boolean };
    expect(body.query).toBe('部署');
    expect(body.results).toHaveLength(2);
    expect(body.hasMore).toBe(true);
    expect(body.results[0]!.snippet).toContain('部署失败');
    expect(body.results[1]!.snippet).toContain('部署窗口');
    expect(body.results[0]!.matchCount).toBeGreaterThanOrEqual(1);

    // The sibling page route still answers, and a message id is never treated as a search query.
    const page = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/messages?limit=2`,
      headers: AUTH,
    });
    expect(page.statusCode).toBe(200);
    const pageBody = page.json() as { messages: unknown[]; hasMore: boolean; nextBefore: string | null };
    expect(pageBody.messages).toHaveLength(2);
    expect(pageBody.hasMore).toBe(true);
    expect(pageBody.nextBefore).toBeTruthy();

    const full = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/messages`,
      headers: AUTH,
    });
    expect(full.statusCode).toBe(200);
    expect((full.json() as { messages: unknown[] }).messages).toHaveLength(3);
  });

  it('rejects anonymous callers with 401 and board-only agents with 403', async () => {
    const { instance, conversationId } = await mount();
    const url = `/api/v1/chat/conversations/${conversationId}/messages/search?q=部署`;

    const anonymous = await instance.inject({ method: 'GET', url });
    expect(anonymous.statusCode).toBe(401);

    const agent = await instance.inject({ method: 'GET', url, headers: AGENT_AUTH });
    expect(agent.statusCode).toBe(403);
  });

  it('maps invalid queries to 400 CHAT_MESSAGE_SEARCH_INVALID and unknown conversations to 404', async () => {
    const { instance, conversationId } = await mount();

    const invalid = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/messages/search?q=%20%20&limit=0`,
      headers: AUTH,
    });
    expect(invalid.statusCode).toBe(400);
    expect((invalid.json() as { code: string }).code).toBe('CHAT_MESSAGE_SEARCH_INVALID');

    const missing = await instance.inject({
      method: 'GET',
      url: '/api/v1/chat/conversations/cv_missing/messages/search?q=部署',
      headers: AUTH,
    });
    expect(missing.statusCode).toBe(404);
    expect((missing.json() as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
  });

  it('searches across conversations with role/date filters and returns conversation metadata', async () => {
    const { instance, store, conversationId } = await mount();
    const other = store.createConversation({ employeeId: 'codebuddy', runtimeId: 'codebuddy', title: 'Other chat' });
    store.appendMessage({ conversationId: other.id, role: 'user', content: '另一个会话讨论部署窗口' });

    const res = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/messages/search?q=${encodeURIComponent('部署')}&role=user&limit=20`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: { conversationId: string; conversationTitle: string; role: string }[]; hasMore: boolean };
    expect(body.results.some(hit => hit.conversationId === conversationId && hit.role === 'user')).toBe(true);
    expect(body.results.some(hit => hit.conversationId === other.id && hit.conversationTitle === 'Other chat')).toBe(true);
    expect(body.results.every(hit => hit.role === 'user')).toBe(true);

    const scoped = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/messages/search?q=${encodeURIComponent('部署')}&conversationId=${conversationId}&limit=20`,
      headers: AUTH,
    });
    expect(scoped.statusCode).toBe(200);
    expect((scoped.json() as { results: { conversationId: string }[] }).results.every(hit => hit.conversationId === conversationId)).toBe(true);
  });

  it('rejects invalid cross-conversation filters and protects the route with chat read scope', async () => {
    const { instance } = await mount();
    const anonymous = await instance.inject({ method: 'GET', url: '/api/v1/chat/messages/search?q=auth' });
    expect(anonymous.statusCode).toBe(401);
    const agent = await instance.inject({ method: 'GET', url: '/api/v1/chat/messages/search?q=auth', headers: AGENT_AUTH });
    expect(agent.statusCode).toBe(403);

    for (const query of ['q=auth&role=owner', 'q=auth&from=2026-02-31', 'q=auth&from=2026-12-02&to=2026-12-01', 'q=auth&conversationId=cv_missing']) {
      const res = await instance.inject({ method: 'GET', url: `/api/v1/chat/messages/search?${query}`, headers: AUTH });
      expect(res.statusCode).toBe(query.includes('cv_missing') ? 404 : 400);
    }
  });
});