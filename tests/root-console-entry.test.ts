import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { BoardService } from '../src/board/service.js';
import { MemoryBoardStore } from '../src/board/store.js';
import type { OrgService } from '../src/core/org/org-service.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { createHttpServer } from '../src/http/server.js';

const TOKEN = 'root-console-entry-token';

async function assemble(): Promise<FastifyInstance> {
  const org = {
    listOrganizations: () => [
      { id: 'org-1', name: 'Org One', code: 'o1', createdAt: '2026-12-27T00:00:00.000Z' },
    ],
  } as unknown as OrgService;
  const board = new BoardService({
    store: new MemoryBoardStore(),
    agents: () => [],
    employees: () => Promise.resolve([]),
  });
  return createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-root-entry'),
    internalToken: TOKEN,
    orgService: org,
    boardService: board,
  });
}

describe('root console entry', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('serves the chat-default supervisor page at / without redirecting', async () => {
    app = await assemble();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers.location).toBeUndefined();
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<title>Zeus 工作台</title>');
    expect(res.body).toContain('<body class="chat-mode">');
    expect(res.body).toContain('<section id="view-chat">');
    expect(res.body).toContain('<section id="view-monitor" hidden>');
    expect(res.body).toContain('window.__ZEUS_SUPERVISOR_CONN__');
    expect(res.body).toContain(TOKEN);
  });

  it('keeps /supervisor as the same-page compatible alias', async () => {
    app = await assemble();
    const root = await app.inject({ method: 'GET', url: '/' });
    const alias = await app.inject({ method: 'GET', url: '/supervisor' });
    expect(alias.statusCode).toBe(200);
    expect(alias.body).toBe(root.body);
  });
});