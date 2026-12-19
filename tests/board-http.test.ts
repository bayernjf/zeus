import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { BoardService } from '../src/board/service.js';
import { MemoryBoardStore } from '../src/board/store.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import type { OrgService } from '../src/core/org/org-service.js';
import { OrgServiceError } from '../src/core/org/types.js';
import type { Employee } from '../src/core/org/roster.js';

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };

const employee: Employee = {
  format: 'zeus-employee',
  version: 1,
  id: 'emp-ui',
  organizationId: 'org-1',
  teamId: 'team-1',
  staffId: 'tst001',
  name: 'Coder',
  nameNorm: 'coder',
  type: 'agent',
  status: 'active',
  profile: { role: 'UI Engineer', runtimeId: 'codex' },
  createdAt: '2026-12-05T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
};

const employeeOther: Employee = {
  format: 'zeus-employee',
  version: 1,
  id: 'emp-bay',
  organizationId: 'org-2',
  teamId: 'team-2',
  staffId: 'bay1',
  name: 'Owner',
  nameNorm: 'owner',
  type: 'agent',
  status: 'active',
  profile: { role: 'Owner', runtimeId: 'codex' },
  createdAt: '2026-12-05T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
};

const org = {
  listOrganizations: () => [
    { id: 'org-1', name: 'Org One', code: 'o1', createdAt: '2026-12-05T00:00:00.000Z' },
  ],
} as unknown as OrgService;

const AGENT_TOKEN = 'board-agent-secret';
const AGENT_AUTH = { authorization: `Bearer ${AGENT_TOKEN}` };
const SERVICE_VERIFY_KEY = 'board-test-service-verify-key-0123456789';

function serviceJwt(scope: string[]): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'model-hub',
    sub: 'board-test',
    aud: ['zeus'],
    scope,
    iat: now,
    exp: now + 900,
    jti: 'board-test-jti',
  })).toString('base64url');
  const sig = createHmac('sha256', SERVICE_VERIFY_KEY).update(`${header}.${payload}`).digest().toString('base64url');
  return `${header}.${payload}.${sig}`;
}

let app: FastifyInstance | undefined;

async function assemble(options: { boardAgentToken?: string; serviceIdentityVerifyKey?: string } = {}): Promise<FastifyInstance> {
  const board = new BoardService({
    store: new MemoryBoardStore(),
    agents: () => ['codex'],
    employees: async (organizationId) =>
      [employee, employeeOther].filter((e) => !organizationId || e.organizationId === organizationId),
  });
  app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    ...(options.boardAgentToken ? { boardAgentToken: options.boardAgentToken } : {}),
    ...(options.serviceIdentityVerifyKey ? { serviceIdentityVerifyKey: options.serviceIdentityVerifyKey } : {}),
    orgService: org,
    boardService: board,
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('board HTTP face', () => {
  it('serves the page and requires the operator bearer for the API', async () => {
    const server = await assemble();
    const page = await server.inject({ method: 'GET', url: '/board' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.body).toContain('Apollo · 项目看板');
    expect(page.body).toContain('/api/v1/board');
    // The page is org-scoped: the server injects the org list, every board
    // call carries ?organizationId=, and new cards are stamped with it.
    expect(page.body).toContain('id="org-select"');
    expect(page.body).toContain('window.__ZEUS_BOARD_ORGS__=');
    expect(page.body).toContain('"id":"org-1"');
    expect(page.body).toContain("api('/api/v1/board/tasks' + orgQuery())");
    expect(page.body).toContain('body.organizationId = state.orgId');

    // Dispatching from the page must default to human review: an agent result
    // may never land in Done without a person accepting it.
    expect(page.body).toContain('id="d-review" type="checkbox" checked');
    expect(page.body).toContain("review: document.getElementById('d-review').checked");

    const unauthorized = await server.inject({ method: 'GET', url: '/api/v1/board/tasks' });
    expect(unauthorized.statusCode).toBe(401);
  });

  it('hands the operator token to embedded board frames', async () => {
    const server = await assemble();
    const standalone = await server.inject({ method: 'GET', url: '/board' });
    expect(standalone.body).not.toContain('window.__ZEUS_PAGE_TOKEN__="operator-secret"');
    const embedded = await server.inject({ method: 'GET', url: '/board?embed=1' });
    expect(embedded.statusCode).toBe(200);
    expect(embedded.body).toContain('window.__ZEUS_PAGE_TOKEN__="operator-secret"');
    expect(embedded.body).toContain('window.__ZEUS_BOARD_ORGS__=');
    expect(embedded.body).not.toContain('window.__ZEUS_HUB_AUTH__=true;');
  });

  it('adds read-only diagnostics with nudge fields on the detail endpoint', async () => {
    const server = await assemble();
    const description = [
      '## 定位',
      '- 页面：https://app.example.com/orders',
      '- 元素：`button.submit`（button）',
      '- 文本：提交订单',
      '- 视口：1440x900 × 1x · light',
      '- 仓库：zeus',
      '',
      '## 证据',
      '- 截图（只读，按此绝对路径直接打开看图，不要 cd 进去）：`/tmp/nudge/shot.png`',
      '',
      '## 约束',
      '- 只修改 zeus 当前隔离 worktree',
    ].join('\n');
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'Nudge card', description, repo: '/repos/zeus', assignee: '@agent:tst001' },
    });
    expect(created.statusCode).toBe(201);
    const moved = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-001/move',
      headers: AUTH,
      payload: { status: 'blocked' },
    });
    expect(moved.statusCode).toBe(200);

    const detail = await server.inject({ method: 'GET', url: '/api/v1/board/tasks/b-001', headers: AUTH });
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as {
      diagnostics?: {
        source?: { kind: string; implicit?: boolean };
        nudge?: { pageUrl?: string; element?: string; screenshot?: string; repo?: string };
        failure?: { kind: string; title: string };
      };
    };
    expect(body.diagnostics?.source).toEqual({ kind: 'nudge', label: 'nudge', implicit: true });
    expect(body.diagnostics?.nudge).toMatchObject({
      pageUrl: 'https://app.example.com/orders',
      element: 'button.submit',
      repo: 'zeus',
      screenshot: '/tmp/nudge/shot.png',
    });
    expect(body.diagnostics?.failure?.kind).toBe('unknown');
    expect(body.diagnostics?.failure?.title).toBe('卡片被阻塞');

    // The list payload stays untouched for CLI / nudge / scheduled callers.
    const listed = await server.inject({ method: 'GET', url: '/api/v1/board/tasks', headers: AUTH });
    const tasks = (listed.json() as { tasks: { diagnostics?: unknown }[] }).tasks;
    expect(tasks[0]?.diagnostics).toBeUndefined();
  });

  it('creates, lists, moves and reads a card', async () => {
    const server = await assemble();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'Ship the board', assignee: '@agent:tst001', acceptance: 'drag works' },
    });
    expect(created.statusCode).toBe(201);
    const card = created.json() as { id: string; status: string; assignee: { type: string; id: string } };
    expect(card.id).toBe('b-001');
    expect(card.status).toBe('todo');
    expect(card.assignee).toMatchObject({ type: 'agent', id: 'tst001' });

    const listed = await server.inject({ method: 'GET', url: '/api/v1/board/tasks', headers: AUTH });
    expect((listed.json() as { tasks: unknown[] }).tasks).toHaveLength(1);

    const illegal = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-001/move',
      headers: AUTH,
      payload: { status: 'done' },
    });
    expect(illegal.statusCode).toBe(409);
    expect((illegal.json() as { code: string }).code).toBe('BOARD_CONFLICT');

    const moved = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-001/move',
      headers: AUTH,
      payload: { status: 'in_progress' },
    });
    expect(moved.statusCode).toBe(200);
    expect((moved.json() as { status: string }).status).toBe('in_progress');
  });

  it('lets unassigned personal cards move freely while assigned cards keep strict moves', async () => {
    const server = await assemble();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'Personal tracking note' },
    });
    expect(created.statusCode).toBe(201);
    const personal = created.json() as { id: string; status: string };
    expect(personal.status).toBe('backlog');

    for (const status of ['in_progress', 'done', 'blocked', 'todo', 'backlog', 'in_review']) {
      const moved = await server.inject({
        method: 'POST',
        url: `/api/v1/board/tasks/${personal.id}/move`,
        headers: AUTH,
        payload: { status },
      });
      expect(moved.statusCode, status).toBe(200);
      expect((moved.json() as { status: string }).status).toBe(status);
    }

    const assigned = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'Agent work', assignee: '@agent:tst001' },
    });
    const card = assigned.json() as { id: string; status: string };
    expect(card.status).toBe('todo');
    const illegal = await server.inject({
      method: 'POST',
      url: `/api/v1/board/tasks/${card.id}/move`,
      headers: AUTH,
      payload: { status: 'done' },
    });
    expect(illegal.statusCode).toBe(409);
    expect((illegal.json() as { code: string }).code).toBe('BOARD_CONFLICT');
  });

  it('keeps a repo on the card and patches it', async () => {
    const server = await assemble();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'needs a repo', repo: ' /Users/me/zeus ' },
    });
    expect(created.statusCode).toBe(201);
    expect((created.json() as { repo?: string }).repo).toBe('/Users/me/zeus');

    const patched = await server.inject({
      method: 'PATCH',
      url: '/api/v1/board/tasks/b-001',
      headers: AUTH,
      payload: { repo: '/Users/me/bayjf' },
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as { repo?: string }).repo).toBe('/Users/me/bayjf');

    const cleared = await server.inject({
      method: 'PATCH',
      url: '/api/v1/board/tasks/b-001',
      headers: AUTH,
      payload: { repo: null },
    });
    expect((cleared.json() as { repo?: string }).repo).toBeUndefined();
  });

  it('lists employees, and refuses a bare runtime as assignee', async () => {
    const server = await assemble();
    const participants = await server.inject({
      method: 'GET',
      url: '/api/v1/board/participants',
      headers: AUTH,
    });
    const list = (participants.json() as { participants: { type: string; id: string }[] }).participants;
    expect(list[0]).toMatchObject({ type: 'agent', id: 'tst001' });
    expect(list.some((p) => p.id === 'codex')).toBe(false);

    const direct = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'direct runtime', assignee: '@agent:codex' },
    });
    expect(direct.statusCode).toBe(400);
    expect((direct.json() as { message: string }).message).toContain('create an agent employee with that runtime');

    const objectForm = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'object runtime', assignee: { type: 'agent', id: 'codex' } },
    });
    expect(objectForm.statusCode).toBe(400);
    expect((objectForm.json() as { message: string }).message).toContain('create an agent employee with that runtime');

    const bareId = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'bare runtime', assignee: '@codex' },
    });
    expect(bareId.statusCode).toBe(400);
    expect((bareId.json() as { message: string }).message).toContain('create an agent employee with that runtime');

    await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'run me', assignee: '@agent:tst001' },
    });
    const run = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-001/run',
      headers: AUTH,
      payload: { repo: '/tmp/repo' },
    });
    expect(run.statusCode).toBe(503);
    expect((run.json() as { code: string }).code).toBe('BOARD_EXEC_UNCONFIGURED');
  });

  it('scopes assignees and participants to the card organization', async () => {
    const server = await assemble();

    const org1 = await server.inject({
      method: 'GET',
      url: '/api/v1/board/participants?organizationId=org-1',
      headers: AUTH,
    });
    expect((org1.json() as { participants: { id: string }[] }).participants.map((p) => p.id)).toEqual(['tst001']);
    const org2 = await server.inject({
      method: 'GET',
      url: '/api/v1/board/participants?organizationId=org-2',
      headers: AUTH,
    });
    expect((org2.json() as { participants: { id: string }[] }).participants.map((p) => p.id)).toEqual(['bay1']);

    const crossOrg = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'cross org', organizationId: 'org-1', assignee: '@agent:bay1' },
    });
    expect(crossOrg.statusCode).toBe(400);
    expect((crossOrg.json() as { message: string }).message).toContain('another organization');

    const sameOrg = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'same org', organizationId: 'org-1', assignee: '@agent:tst001' },
    });
    expect(sameOrg.statusCode).toBe(201);

    const repatch = await server.inject({
      method: 'PATCH',
      url: '/api/v1/board/tasks/b-001',
      headers: AUTH,
      payload: { assignee: '@agent:bay1' },
    });
    expect(repatch.statusCode).toBe(400);
    expect((repatch.json() as { message: string }).message).toContain('another organization');
  });

  it('runs with the repo stored on the card', async () => {
    const server = await assemble();
    await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'carries its repo', repo: '/tmp/card-repo' },
    });
    await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'has no repo' },
    });

    // No body repo and no card repo: rejected before the executor check.
    const bare = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-002/run',
      headers: AUTH,
      payload: {},
    });
    expect(bare.statusCode).toBe(400);
    expect((bare.json() as { message: string }).message).toContain('set it on the card');

    // Card repo satisfies the requirement, so this falls through to the
    // unconfigured executor instead of failing on the missing repo.
    const fromCard = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-001/run',
      headers: AUTH,
      payload: {},
    });
    expect(fromCard.statusCode).toBe(503);
    expect((fromCard.json() as { code: string }).code).toBe('BOARD_EXEC_UNCONFIGURED');
  });

  it('rejects unknown status filters and unknown cards', async () => {
    const server = await assemble();
    const filter = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks?status=nope',
      headers: AUTH,
    });
    expect(filter.statusCode).toBe(400);

    const missing = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks/b-404',
      headers: AUTH,
    });
    expect(missing.statusCode).toBe(404);
    expect((missing.json() as { code: string }).code).toBe('BOARD_NOT_FOUND');
  });

  it('deletes settled cards only', async () => {
    const server = await assemble();
    await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'still running', assignee: '@agent:tst001' },
    });
    const active = await server.inject({
      method: 'DELETE',
      url: '/api/v1/board/tasks/b-001',
      headers: AUTH,
    });
    expect(active.statusCode).toBe(409);
    expect((active.json() as { code: string }).code).toBe('BOARD_CONFLICT');

    const blocked = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks/b-001/move',
      headers: AUTH,
      payload: { status: 'blocked' },
    });
    expect(blocked.statusCode).toBe(200);
    const deleted = await server.inject({
      method: 'DELETE',
      url: '/api/v1/board/tasks/b-001',
      headers: AUTH,
    });
    expect(deleted.statusCode).toBe(204);
    const gone = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks/b-001',
      headers: AUTH,
    });
    expect(gone.statusCode).toBe(404);
  });

  it('maps an org-layer review conflict to 409 instead of 500', async () => {
    const board = new BoardService({
      store: new MemoryBoardStore(),
      agents: () => ['codex'],
      employees: async () => [employee],
    });
    const created = await board.create({
      title: 'archived run',
      status: 'todo',
      organizationId: 'org-1',
      assignee: { type: 'agent', id: employee.id, name: employee.name },
    });
    board.linkExecution(created.id, {
      orgTaskId: 'task-archived',
      repo: '/tmp/repo',
      baseRef: 'HEAD',
      runtimeId: 'codex',
    });
    board.setStatus(created.id, 'in_review');

    const archivedOrg = {
      listOrganizations: () => [
        { id: 'org-1', name: 'Org One', code: 'o1', createdAt: '2026-12-05T00:00:00.000Z' },
      ],
      getTask: () => ({
        id: 'task-archived',
        organizationId: 'org-1',
        employeeId: employee.id,
        status: 'review',
      }),
      acceptTaskReview: () => {
        throw new OrgServiceError('TASK_CONFLICT', 'task task-archived is archived and cannot be reviewed');
      },
    } as unknown as OrgService;

    const server = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-test'),
      internalToken: TOKEN,
      orgService: archivedOrg,
      boardService: board,
    });
    try {
      const accepted = await server.inject({
        method: 'POST',
        url: '/api/v1/board/tasks/b-001/review/accept',
        headers: AUTH,
        payload: {},
      });
      expect(accepted.statusCode).toBe(409);
      const body = accepted.json() as { code: string; message: string };
      expect(body.code).toBe('TASK_CONFLICT');
      expect(body.message).toContain('archived');
    } finally {
      await server.close();
    }
  });

  it('limits the local board agent token to safe board writes and blocks human-gated routes', async () => {
    const server = await assemble({ boardAgentToken: AGENT_TOKEN });

    const list = await server.inject({ method: 'GET', url: '/api/v1/board/tasks', headers: AGENT_AUTH });
    expect(list.statusCode).toBe(200);

    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AGENT_AUTH,
      payload: { title: 'agent-created card' },
    });
    expect(created.statusCode).toBe(201);
    const card = created.json() as { id: string };
    expect(card.id).toBeTruthy();

    const patched = await server.inject({
      method: 'PATCH',
      url: `/api/v1/board/tasks/${card.id}`,
      headers: AGENT_AUTH,
      payload: { acceptance: 'checked by agent' },
    });
    expect(patched.statusCode).toBe(200);

    const createDone = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AGENT_AUTH,
      payload: { title: 'sneak into done', status: 'done' },
    });
    expect(createDone.statusCode).toBe(403);
    expect((createDone.json() as { code: string }).code).toBe('INSUFFICIENT_SCOPE');
    expect(createDone.headers['www-authenticate']).toContain('insufficient_scope');

    const reviewCard = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'waiting review', status: 'in_review' },
    });
    expect(reviewCard.statusCode).toBe(201);
    const reviewId = (reviewCard.json() as { id: string }).id;

    const moveDone = await server.inject({
      method: 'POST',
      url: `/api/v1/board/tasks/${reviewId}/move`,
      headers: AGENT_AUTH,
      payload: { status: 'done' },
    });
    expect(moveDone.statusCode).toBe(403);
    expect((moveDone.json() as { code: string }).code).toBe('INSUFFICIENT_SCOPE');

    const accept = await server.inject({
      method: 'POST',
      url: `/api/v1/board/tasks/${reviewId}/review/accept`,
      headers: AGENT_AUTH,
    });
    expect(accept.statusCode).toBe(403);

    const deleted = await server.inject({
      method: 'DELETE',
      url: `/api/v1/board/tasks/${card.id}`,
      headers: AGENT_AUTH,
    });
    expect(deleted.statusCode).toBe(403);
  });

  it('distinguishes missing scope (403) from invalid service credentials (401) and reserves admin actions', async () => {
    const server = await assemble({ serviceIdentityVerifyKey: SERVICE_VERIFY_KEY });
    const readAuth = { authorization: `Bearer ${serviceJwt(['zeus:board:read'])}` };
    const writeAuth = { authorization: `Bearer ${serviceJwt(['zeus:board:write'])}` };
    const adminAuth = { authorization: `Bearer ${serviceJwt(['zeus:board:admin'])}` };

    const read = await server.inject({ method: 'GET', url: '/api/v1/board/tasks', headers: readAuth });
    expect(read.statusCode).toBe(200);

    const writeWithoutScope = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: readAuth,
      payload: { title: 'should be forbidden' },
    });
    expect(writeWithoutScope.statusCode).toBe(403);
    expect(writeWithoutScope.headers['www-authenticate']).toContain('insufficient_scope');

    const createDone = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: writeAuth,
      payload: { title: 'write cannot set done', status: 'done' },
    });
    expect(createDone.statusCode).toBe(403);

    const blocked = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'settled for admin delete', status: 'blocked' },
    });
    expect(blocked.statusCode).toBe(201);
    const id = (blocked.json() as { id: string }).id;

    const writeDelete = await server.inject({
      method: 'DELETE',
      url: `/api/v1/board/tasks/${id}`,
      headers: writeAuth,
    });
    expect(writeDelete.statusCode).toBe(403);

    const adminDelete = await server.inject({
      method: 'DELETE',
      url: `/api/v1/board/tasks/${id}`,
      headers: adminAuth,
    });
    expect(adminDelete.statusCode).toBe(204);

    const invalid = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks',
      headers: { authorization: 'Bearer not-a-valid-jwt' },
    });
    expect(invalid.statusCode).toBe(401);
  });

  it('replays clientRef idempotently within one organization and rejects malformed keys', async () => {
    const server = await assemble();
    const payload = { title: 'Retry-safe card', clientRef: 'chat-turn-42' };
    const first = await server.inject({ method: 'POST', url: '/api/v1/board/tasks', headers: AUTH, payload });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as { id: string; clientRef: string; duplicate?: boolean };
    expect(firstBody.clientRef).toBe('chat-turn-42');
    expect(firstBody.duplicate).toBeUndefined();

    const replay = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'Retry-safe card (different title)', clientRef: '  chat-turn-42  ' },
    });
    expect(replay.statusCode).toBe(201);
    const replayBody = replay.json() as { id: string; duplicate?: boolean; title: string };
    expect(replayBody.id).toBe(firstBody.id);
    expect(replayBody.duplicate).toBe(true);
    expect(replayBody.title).toBe('Retry-safe card');

    const otherOrg = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'Other org same key', clientRef: 'chat-turn-42', organizationId: 'org-2' },
    });
    expect(otherOrg.statusCode).toBe(201);
    expect((otherOrg.json() as { id: string }).id).not.toBe(firstBody.id);

    const malformed = await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'bad key', clientRef: '   ' },
    });
    expect(malformed.statusCode).toBe(400);
    expect((malformed.json() as { code: string }).code).toBe('BOARD_VALIDATION');
  });

  it('searches board cards with q, status, assignee and limit filters', async () => {
    const server = await assemble();
    await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: { title: 'CSV export', description: 'download report', clientRef: 'csv-1' },
    });
    await server.inject({
      method: 'POST',
      url: '/api/v1/board/tasks',
      headers: AUTH,
      payload: {
        title: 'Export button',
        description: 'xlsx download',
        assignee: '@agent:tst001',
      },
    });

    const searched = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks?q=export+csv',
      headers: AUTH,
    });
    expect(searched.statusCode).toBe(200);
    const searchedTasks = (searched.json() as { tasks: { title: string }[] }).tasks;
    expect(searchedTasks.map((task) => task.title)).toEqual(['CSV export']);

    const byAssignee = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks?assignee=%40agent%3Atst001&status=todo',
      headers: AUTH,
    });
    expect(byAssignee.statusCode).toBe(200);
    expect((byAssignee.json() as { tasks: { title: string }[] }).tasks.map((task) => task.title)).toEqual([
      'Export button',
    ]);

    const limited = await server.inject({
      method: 'GET',
      url: '/api/v1/board/tasks?q=export&limit=1',
      headers: AUTH,
    });
    expect(limited.statusCode).toBe(200);
    expect((limited.json() as { tasks: unknown[] }).tasks).toHaveLength(1);

    for (const url of [
      '/api/v1/board/tasks?limit=0',
      '/api/v1/board/tasks?limit=101',
      '/api/v1/board/tasks?limit=abc',
      '/api/v1/board/tasks?status=nope',
    ]) {
      const bad = await server.inject({ method: 'GET', url, headers: AUTH });
      expect(bad.statusCode).toBe(400);
      expect((bad.json() as { code: string }).code).toBe('BOARD_VALIDATION');
    }
  });
});
