import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryChatStore } from '../src/core/org/chat-store.js';
import type { ChatDeps } from '../src/http/chat-v1.js';

/**
 * 6.18 wired-server checks: the conversation export route is mounted behind
 * the chat read scope, answers a real markdown attachment for the whole
 * history, and leaves the 6.16/6.17 read faces beside it intact.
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

async function mount(): Promise<{ instance: FastifyInstance; conversationId: string }> {
  const store = new MemoryChatStore(() => new Date('2026-12-26T08:00:00.000Z'));
  const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao', title: '部署窗口复盘' });
  store.appendMessage({ conversationId: conversation.id, role: 'user', content: '部署窗口定在周三晚上' });
  store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '收到，周三晚上的窗口已登记。' });
  store.appendMessage({ conversationId: conversation.id, role: 'user', content: '回滚步骤是什么' });
  const chat: ChatDeps = { store, employees: () => [], runtimes: () => [] };
  app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    boardAgentToken: AGENT_TOKEN,
    chat,
  });
  return { instance: app, conversationId: conversation.id };
}

describe('chat conversation export over the wired HTTP server (6.18)', () => {
  it('serves a markdown attachment with the complete chronological history', async () => {
    const { instance, conversationId } = await mount();
    const res = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/export?format=markdown`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/markdown');
    expect(String(res.headers['content-type'])).toContain('charset=utf-8');
    const disposition = String(res.headers['content-disposition']);
    expect(disposition.startsWith('attachment;')).toBe(true);
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('部署窗口复盘-')}`);
    expect(disposition).toContain('.md');
    const body = res.body;
    expect(body).toContain('# 部署窗口复盘');
    expect(body).toContain('- 消息数：3');
    expect(body).toContain('## 用户');
    expect(body).toContain('## 助手');
    expect(body.indexOf('部署窗口定在周三晚上')).toBeLessThan(body.indexOf('回滚步骤是什么'));

    // Default format is markdown too.
    const plain = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/export`,
      headers: AUTH,
    });
    expect(plain.statusCode).toBe(200);
    expect(plain.body).toContain('# 部署窗口复盘');

    // 6.16/6.17 reads stay intact beside the export face.
    const page = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/messages?limit=2`,
      headers: AUTH,
    });
    expect(page.statusCode).toBe(200);
    expect((page.json() as { messages: unknown[] }).messages).toHaveLength(2);
    const search = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/messages/search?q=${encodeURIComponent('部署')}`,
      headers: AUTH,
    });
    expect(search.statusCode).toBe(200);
  });

  it('rejects anonymous callers with 401 and board-only agents with 403', async () => {
    const { instance, conversationId } = await mount();
    const url = `/api/v1/chat/conversations/${conversationId}/export`;

    const anonymous = await instance.inject({ method: 'GET', url });
    expect(anonymous.statusCode).toBe(401);

    const agent = await instance.inject({ method: 'GET', url, headers: AGENT_AUTH });
    expect(agent.statusCode).toBe(403);
  });

  it('maps unknown formats to 400 and unknown conversations to 404', async () => {
    const { instance, conversationId } = await mount();
    const invalid = await instance.inject({
      method: 'GET',
      url: `/api/v1/chat/conversations/${conversationId}/export?format=pdf`,
      headers: AUTH,
    });
    expect(invalid.statusCode).toBe(400);
    expect((invalid.json() as { code: string }).code).toBe('CHAT_EXPORT_FORMAT_INVALID');

    const missing = await instance.inject({
      method: 'GET',
      url: '/api/v1/chat/conversations/cv_missing/export',
      headers: AUTH,
    });
    expect(missing.statusCode).toBe(404);
    expect((missing.json() as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
  });
});