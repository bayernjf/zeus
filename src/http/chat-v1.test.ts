import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { MemoryChatStore } from '../core/org/chat-store.js';
import type { Employee } from '../core/org/roster.js';
import { ChatConcurrencyLimitError, ChatEmployeeUnavailableError, ChatWorkspaceNotAllowedError } from '../core/org/chat-turn-service.js';
import { ensurePrivateChatWorkspace } from '../core/org/chat-workspace.js';
import { mkdtempSync, realpathSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  answerChatPermissionRoute,
  cancelChatTurnRoute,
  createChatConversationRoute,
  deleteChatConversationRoute,
  exportChatConversationRoute,
  getChatConversationRoute,
  listChatConversationsRoute,
  listChatEmployeesRoute,
  listChatMessagesRoute,
  listChatSkillsRoute,
  patchChatConversationRoute,
  postChatMessageRoute,
  retryChatTurnRoute,
  searchChatMessagesRoute,
  switchChatWorkspaceRoute,
  type ChatDeps,
} from './chat-v1.js';

class FakeReply {
  statusCode = 200;
  body: unknown = undefined;
  headers = new Map<string, string>();
  code(status: number): this {
    this.statusCode = status;
    return this;
  }
  send(body?: unknown): this {
    this.body = body;
    return this;
  }
  header(name: string, value: string): this {
    this.headers.set(name.toLowerCase(), value);
    return this;
  }
}

function reply(): { r: FakeReply; f: FastifyReply } {
  const r = new FakeReply();
  return { r, f: r as unknown as FastifyReply };
}

function request(input: { body?: unknown; params?: unknown; query?: unknown } = {}): FastifyRequest {
  return { body: input.body, params: input.params ?? {}, query: input.query ?? {} } as unknown as FastifyRequest;
}

function employee(overrides: Partial<Employee> & { id: string }): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    organizationId: 'org-1',
    staffId: `ZJ-${overrides.id}`,
    name: overrides.id,
    nameNorm: overrides.id.toLowerCase(),
    type: 'agent',
    status: 'active',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    ...overrides,
  };
}

function makeDeps(overrides: Partial<ChatDeps> = {}): ChatDeps {
  const store = new MemoryChatStore(() => new Date('2026-12-16T08:00:00.000Z'));
  const employees: Employee[] = [
    employee({ id: 'doubao', profile: { runtimeId: 'doubao' } }),
    employee({ id: 'codebuddy', profile: { runtimeId: 'codebuddy' } }),
    employee({ id: 'human-1', type: 'human' }),
    employee({ id: 'disabled-agent', status: 'disabled', profile: { runtimeId: 'doubao' } }),
  ];
  return {
    store,
    employees: () => employees,
    runtimes: () => ['doubao', 'codebuddy'],
    defaultOrganizationId: () => 'org-1',
    ...overrides,
  };
}

function seedTurn(deps: ChatDeps) {
  const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
  const turn = deps.store.createTurn({ conversationId: conversation.id, employeeId: 'doubao', runtime: 'doubao' });
  return { conversation, turn };
}

describe('chat-v1 routes (T0-M9a)', () => {
  it('lists active employees, runtime availability and fallback config', () => {
    const deps = makeDeps({
      runtimes: () => ['doubao'],
      defaultRuntime: 'doubao',
      fallbackRuntime: 'codebuddy',
    });
    const { r, f } = reply();
    listChatEmployeesRoute(deps, request(), f);
    const body = r.body as {
      employees: { id: string; runtimeId: string; runtimeAvailable: boolean }[];
      defaultRuntime: string;
      fallbackRuntime?: string;
    };
    expect(body.employees.map(e => e.id)).toEqual(['doubao', 'codebuddy', 'human-1']);
    expect(body.employees[0]).toMatchObject({ runtimeId: 'doubao', runtimeAvailable: true });
    expect(body.employees[1]).toMatchObject({ runtimeId: 'codebuddy', runtimeAvailable: false });
    expect(body.employees[2]).toMatchObject({ type: 'human', runtimeId: '', chatEnabled: false });
    expect(body.defaultRuntime).toBe('doubao');
    expect(body.fallbackRuntime).toBe('codebuddy');
  });

  it('returns employee role, declared skills and resolved team name for the chat shell', () => {
    const deps = makeDeps({
      employees: () => [employee({
        id: 'doubao',
        teamId: 'team-docs',
        profile: { runtimeId: 'doubao', role: '文档助手', skills: ['docs', 'review'] },
      })],
      teams: () => [{
        format: 'zeus-team', version: 1, id: 'team-docs', organizationId: 'org-1',
        name: '文档部', nameNorm: '文档部', createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z',
      }],
    });
    const { r, f } = reply();
    listChatEmployeesRoute(deps, request(), f);
    const body = r.body as { employees: Record<string, unknown>[] };
    expect(body.employees[0]).toMatchObject({
      id: 'doubao', role: '文档助手', skills: ['docs', 'review'], teamId: 'team-docs', teamName: '文档部',
    });
  });

  it('creates a conversation with the employee runtime by default', () => {
    const deps = makeDeps();
    const { r, f } = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao' } }), f);
    expect(r.statusCode).toBe(201);
    const conversation = (r.body as { conversation: { id: string; runtimeId: string; organizationId: string } }).conversation;
    expect(conversation.id.startsWith('cv_')).toBe(true);
    expect(conversation.runtimeId).toBe('doubao');
    expect(conversation.organizationId).toBe('org-1');
  });

  it('rejects a missing employeeId and an unknown runtime', () => {
    const deps = makeDeps();

    let out = reply();
    createChatConversationRoute(deps, request({ body: {} }), out.f);
    expect(out.r.statusCode).toBe(400);
    expect((out.r.body as { code: string }).code).toBe('VALIDATION_FAILED');

    out = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao', runtimeId: 'codex' } }), out.f);
    expect(out.r.statusCode).toBe(400);
    expect((out.r.body as { code: string }).code).toBe('RUNTIME_UNKNOWN');
  });

  it('refuses a missing or disabled employee with 409 EMPLOYEE_INACTIVE', () => {
    const deps = makeDeps();

    for (const employeeId of ['disabled-agent', 'ghost']) {
      const out = reply();
      createChatConversationRoute(deps, request({ body: { employeeId } }), out.f);
      expect(out.r.statusCode, employeeId).toBe(409);
      expect((out.r.body as { code: string }).code, employeeId).toBe('EMPLOYEE_INACTIVE');
    }

    const human = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'human-1' } }), human.f);
    expect(human.r.statusCode).toBe(401);
    expect((human.r.body as { code: string }).code).toBe('CHAT_AUTH_REQUIRED');
  });

  it('lists, gets, patches and 404s conversations', () => {
    const deps = makeDeps();
    const created = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    let out = reply();
    listChatConversationsRoute(deps, request({ query: { employeeId: 'doubao' } }), out.f);
    expect((out.r.body as { conversations: unknown[] }).conversations).toHaveLength(1);

    out = reply();
    getChatConversationRoute(deps, request({ params: { id: created.id } }), out.f);
    expect((out.r.body as { conversation: { id: string }; messages: unknown[] }).messages).toEqual([]);

    out = reply();
    patchChatConversationRoute(deps, request({ params: { id: created.id }, body: { title: '建卡', runtimeId: 'codebuddy' } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect((out.r.body as { conversation: { title: string; runtimeId: string } }).conversation).toMatchObject({
      title: '建卡',
      runtimeId: 'codebuddy',
    });

    out = reply();
    patchChatConversationRoute(deps, request({ params: { id: created.id }, body: { runtimeId: 'nope' } }), out.f);
    expect(out.r.statusCode).toBe(400);

    out = reply();
    getChatConversationRoute(deps, request({ params: { id: 'missing' } }), out.f);
    expect(out.r.statusCode).toBe(404);
    expect((out.r.body as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');

    out = reply();
    listChatMessagesRoute(deps, request({ params: { id: created.id } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect((out.r.body as { messages: unknown[] }).messages).toEqual([]);
  });
})

describe('chat message pagination (6.16)', () => {
  it('supports limit/before on both read faces and preserves legacy full reads', async () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const messages = Array.from({ length: 3 }, (_, i) => deps.store.appendMessage({ conversationId: conversation.id, role: 'user', content: `m${i}` }));
    let out = reply();
    listChatMessagesRoute(deps, request({ params: { id: conversation.id } }), out.f);
    expect(out.r.body).toEqual({ messages });
    out = reply();
    await getChatConversationRoute(deps, request({ params: { id: conversation.id } }), out.f);
    expect(out.r.body).toMatchObject({ messages, conversation: { id: conversation.id } });
    expect(out.r.body).not.toHaveProperty('hasMore');
    out = reply();
    listChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { limit: '2' } }), out.f);
    expect(out.r.body).toMatchObject({ messages: messages.slice(1), nextBefore: messages[1]?.id, hasMore: true });
    out = reply();
    await getChatConversationRoute(deps, request({ params: { id: conversation.id }, query: { limit: '1', before: messages[1]?.id } }), out.f);
    expect(out.r.body).toMatchObject({ messages: [messages[0]], nextBefore: null, hasMore: false });
  });

  it('rejects invalid limits and cursors without leaking whether another conversation owns an id', () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const other = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const foreign = deps.store.appendMessage({ conversationId: other.id, role: 'user', content: 'other' });
    for (const limit of ['0', '-1', '1.5', '101', 'abc', '']) {
      const out = reply();
      listChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { limit } }), out.f);
      expect(out.r.statusCode).toBe(400);
      expect((out.r.body as { code: string }).code).toBe('CHAT_MESSAGE_PAGE_INVALID');
    }
    for (const before of ['', 'missing', foreign.id]) {
      const out = reply();
      listChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { before } }), out.f);
      expect(out.r.statusCode).toBe(400);
      expect((out.r.body as { code: string }).code).toBe(before === '' ? 'CHAT_MESSAGE_PAGE_INVALID' : 'CHAT_MESSAGE_CURSOR_INVALID');
    }
  });
});

describe('POST chat messages (M10a a4)', () => {
  function makeTurnService(overrides: { hasRunningTurn?: boolean } = {}) {
    const startTurn = vi.fn((input: { conversation: { id: string }; userText: string }) => ({
      turn: { id: 'turn_1', conversationId: input.conversation.id, status: 'running', attemptCount: 0, cancelRequested: false },
      userMessage: { id: 'msg_user_1', conversationId: input.conversation.id, role: 'user', content: input.userText },
    }));
    const hasRunningTurn = vi.fn(() => overrides.hasRunningTurn ?? false);
    return { startTurn, hasRunningTurn };
  }

  it('accepts a message asynchronously and returns 202 + turn id', async () => {
    const service = makeTurnService();
    const deps = makeDeps({ turnService: service as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '帮我建一张卡' } }), f);

    expect(r.statusCode).toBe(202);
    const body = r.body as { turn: { id: string }; userMessage: { role: string; content: string } };
    expect(body.turn.id).toBe('turn_1');
    expect(body.userMessage).toMatchObject({ role: 'user', content: '帮我建一张卡' });
    expect(service.startTurn).toHaveBeenCalledOnce();
    const input = service.startTurn.mock.calls[0]?.[0] as unknown as { userText: string; history: unknown[] };
    expect(input.userText).toBe('帮我建一张卡');
    expect(input.history).toEqual([]);
    expect(deps.store.getConversation(conversation.id)?.title).toBe('帮我建一张卡');
  });

  it('rejects empty content and a missing conversation', async () => {
    const deps = makeDeps({ turnService: makeTurnService() as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const bad = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '   ' } }), bad.f);
    expect(bad.r.statusCode).toBe(400);

    const missing = reply();
    await postChatMessageRoute(deps, request({ params: { id: 'missing' }, body: { content: 'x' } }), missing.f);
    expect(missing.r.statusCode).toBe(404);
  });

  it('rejects a second turn while one is running', async () => {
    const deps = makeDeps({ turnService: makeTurnService({ hasRunningTurn: true }) as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '在吗' } }), f);
    expect(r.statusCode).toBe(409);
    expect((r.body as { code: string }).code).toBe('CHAT_TURN_IN_PROGRESS');
  });

  it('answers 503 when the turn service is not assembled', async () => {
    const offline = makeDeps();
    const offlineConversation = offline.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const noExec = reply();
    await postChatMessageRoute(offline, request({ params: { id: offlineConversation.id }, body: { content: 'x' } }), noExec.f);
    expect(noExec.r.statusCode).toBe(503);
  });

  it('injects only active skills the employee may use', async () => {
    const service = makeTurnService();
    const specs: Record<string, { id: string; instructions: string; status: string }> = {
      'apollo-board': { id: 'apollo-board', instructions: 'BOARD-MANUAL', status: 'active' },
      docs: { id: 'docs', instructions: 'DOCS-MANUAL', status: 'deprecated' },
    };
    const deps = makeDeps({
      turnService: service as never,
      skills: id => specs[id] as never,
      // T0-M10d: profile.skills is the whitelist — an empty list allows none.
      employees: () => [employee({ id: 'doubao', profile: { runtimeId: 'doubao', skills: ['apollo-board', 'docs'] } })],
    });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(
      deps,
      request({ params: { id: conversation.id }, body: { content: '建卡', skillIds: ['apollo-board', 'docs', 'nope'] } }),
      f,
    );
    expect(r.statusCode).toBe(202);
    const input = service.startTurn.mock.calls[0]?.[0] as unknown as { skills: { id: string; instructions: string }[] };
    expect(input.skills).toEqual([{ id: 'apollo-board', instructions: 'BOARD-MANUAL' }]);
  });

  it('lists only active employee skills for the / picker', () => {
    const out = reply();
    const skills = [
      { id: 'docs', name: 'docs', description: '文档', version: '0.1.0', tags: [], sourceDir: '/x', contentSha: 'a', instructions: 'x', status: 'active' as const },
      { id: 'old', name: 'old', description: '旧', version: '0.1.0', tags: [], sourceDir: '/y', contentSha: 'b', instructions: 'y', status: 'deprecated' as const },
    ];
    const deps = makeDeps({ listSkills: () => skills });
    listChatSkillsRoute(deps, request({}), out.f);
    expect(out.r.statusCode).toBe(200);
    expect((out.r.body as { skills: { id: string }[] }).skills.map(s => s.id)).toEqual(['docs']);
  });

  it('fails closed: an employee without declared skills cannot inject any skill', async () => {
    const service = makeTurnService();
    const specs: Record<string, { id: string; instructions: string; status: string }> = {
      'apollo-board': { id: 'apollo-board', instructions: 'BOARD-MANUAL', status: 'active' },
    };
    const deps = makeDeps({ turnService: service as never, skills: id => specs[id] as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { r, f } = reply();
    await postChatMessageRoute(
      deps,
      request({ params: { id: conversation.id }, body: { content: '建卡', skillIds: ['apollo-board'] } }),
      f,
    );
    expect(r.statusCode).toBe(202);
    const input = service.startTurn.mock.calls[0]?.[0] as unknown as { skills: unknown[] };
    expect(input.skills).toEqual([]);
  });

  it('narrows the / skills catalogue to an employee whitelist (empty list = empty catalogue)', () => {
    const skills = [
      { id: 'docs', name: 'docs', description: '文档', version: '0.1.0', tags: [], sourceDir: '/x', contentSha: 'a', instructions: 'x', status: 'active' as const },
      { id: 'apollo-board', name: 'board', description: '看板', version: '0.1.0', tags: [], sourceDir: '/z', contentSha: 'c', instructions: 'z', status: 'active' as const },
    ];
    const deps = makeDeps({
      listSkills: () => skills,
      employees: () => [
        employee({ id: 'docs-agent', profile: { runtimeId: 'doubao', skills: ['docs'] } }),
        employee({ id: 'no-skills', profile: { runtimeId: 'doubao', skills: [] } }),
      ],
    });
    const scoped = reply();
    listChatSkillsRoute(deps, request({ query: { employeeId: 'docs-agent' } }), scoped.f);
    expect((scoped.r.body as { skills: { id: string }[] }).skills.map(s => s.id)).toEqual(['docs']);

    const empty = reply();
    listChatSkillsRoute(deps, request({ query: { employeeId: 'no-skills' } }), empty.f);
    expect((empty.r.body as { skills: { id: string }[] }).skills).toEqual([]);
  });
});

describe('chat runtime allow-list (M10a a6)', () => {
  function makeAllowlistDeps(overrides: Partial<ChatDeps> = {}): ChatDeps {
    const store = new MemoryChatStore(() => new Date('2026-12-16T08:00:00.000Z'));
    const employees: Employee[] = [
      employee({ id: 'doubao', profile: { runtimeId: 'doubao' } }),
      employee({ id: 'codebuddy', profile: { runtimeId: 'codebuddy' } }),
      employee({ id: 'auriga', profile: { runtimeId: 'auriga' } }),
    ];
    return {
      store,
      employees: () => employees,
      runtimes: () => ['doubao', 'codebuddy', 'auriga'],
      allowedRuntimes: () => new Set(['doubao', 'codebuddy']),
      acpRuntimes: () => ['doubao', 'codebuddy'],
      ...overrides,
    };
  }

  it('marks a runtime outside the allow-list chatEnabled=false with a reason, and returns the acp bit', () => {
    const deps = makeAllowlistDeps();
    const { r, f } = reply();
    listChatEmployeesRoute(deps, request(), f);
    const body = r.body as {
      employees: { id: string; runtimeId: string; chatEnabled: boolean; chatDisabledReason?: string }[];
      acpRuntimes?: string[];
    };
    const byId = Object.fromEntries(body.employees.map(e => [e.id, e]));
    expect(byId.doubao).toMatchObject({ chatEnabled: true });
    expect(byId.codebuddy).toMatchObject({ chatEnabled: true });
    expect(byId.auriga).toMatchObject({ chatEnabled: false, chatDisabledReason: '本轮不接 auriga' });
    expect(byId.auriga).not.toHaveProperty('chatDisabledReason', undefined);
    expect(body.acpRuntimes).toEqual(['doubao', 'codebuddy']);
  });

  it('rejects creating a conversation on a runtime outside the allow-list', () => {
    const deps = makeAllowlistDeps();
    const { r, f } = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'auriga' } }), f);
    expect(r.statusCode).toBe(400);
    expect((r.body as { code: string }).code).toBe('CHAT_RUNTIME_NOT_ALLOWED');
  });

  it('rejects patching a conversation onto a runtime outside the allow-list', () => {
    const deps = makeAllowlistDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { r, f } = reply();
    patchChatConversationRoute(deps, request({ params: { id: conversation.id }, body: { runtimeId: 'auriga' } }), f);
    expect(r.statusCode).toBe(400);
    expect((r.body as { code: string }).code).toBe('CHAT_RUNTIME_NOT_ALLOWED');
  });

  it('rejects sending a message on a conversation whose runtime left the allow-list', async () => {
    const deps = makeAllowlistDeps();
    // The conversation was created while the list was wider; now auriga is banned.
    const conversation = deps.store.createConversation({ employeeId: 'auriga', runtimeId: 'auriga' });
    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '在吗' } }), f);
    expect(r.statusCode).toBe(400);
    expect((r.body as { code: string }).code).toBe('CHAT_RUNTIME_NOT_ALLOWED');
  });

  it('still answers 404 before the allow-list check for a missing conversation', async () => {
    const deps = makeAllowlistDeps();
    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: 'missing' }, body: { content: 'x' } }), f);
    expect(r.statusCode).toBe(404);
  });

  it('does not gate when no allow-list is assembled (back-compat)', () => {
    // Absent allowedRuntimes → the allow-list check is a no-op.
    const deps = makeDeps({
      runtimes: () => ['doubao', 'codebuddy', 'auriga'],
      employees: () => [
        employee({ id: 'doubao', profile: { runtimeId: 'doubao' } }),
        employee({ id: 'auriga', profile: { runtimeId: 'auriga' } }),
      ],
    });
    const { r, f } = reply();
    listChatEmployeesRoute(deps, request(), f);
    const body = r.body as { employees: { id: string; chatEnabled: boolean }[] };
    expect(body.employees.find(e => e.id === 'auriga')).toMatchObject({ chatEnabled: true });
  });
});

describe('answer chat permission (M10a a5)', () => {
  it('answers a pending permission through the turn service', () => {
    const answerPermission = vi.fn(() => true);
    const deps = makeDeps({
      turnService: { startTurn: vi.fn(), hasRunningTurn: vi.fn(), answerPermission } as never,
    });
    const { turn } = seedTurn(deps);
    const { r, f } = reply();
    answerChatPermissionRoute(
      deps,
      request({ params: { turnId: turn.id, permissionId: 'perm-1' }, body: { outcome: 'selected', optionId: 'allow-once' } }),
      f,
    );
    expect(r.statusCode).toBe(200);
    expect((r.body as { answered: boolean; permissionId: string; outcome: string })).toMatchObject({
      answered: true,
      permissionId: 'perm-1',
      outcome: 'selected',
    });
    expect(answerPermission).toHaveBeenCalledWith(turn.id, 'perm-1', 'selected', 'allow-once');
  });

  it('rejects an invalid outcome', () => {
    const deps = makeDeps({ turnService: { answerPermission: vi.fn() } as never });
    const { turn } = seedTurn(deps);
    const { r, f } = reply();
    answerChatPermissionRoute(
      deps,
      request({ params: { turnId: turn.id, permissionId: 'perm-1' }, body: { outcome: 'maybe' } }),
      f,
    );
    expect(r.statusCode).toBe(400);
    expect((r.body as { code: string }).code).toBe('VALIDATION_FAILED');
  });

  it('answers 404 when the permission is unknown', () => {
    const deps = makeDeps({ turnService: { answerPermission: vi.fn(() => false) } as never });
    const { turn } = seedTurn(deps);
    const { r, f } = reply();
    answerChatPermissionRoute(
      deps,
      request({ params: { turnId: turn.id, permissionId: 'perm-1' }, body: { outcome: 'cancelled' } }),
      f,
    );
    expect(r.statusCode).toBe(404);
    expect((r.body as { code: string }).code).toBe('PERMISSION_NOT_FOUND');
  });

  it('answers 503 when the turn service is not assembled', () => {
    const offline = makeDeps();
    const { turn } = seedTurn(offline);
    const { r, f } = reply();
    answerChatPermissionRoute(
      offline,
      request({ params: { turnId: turn.id, permissionId: 'perm-1' }, body: { outcome: 'selected' } }),
      f,
    );
    expect(r.statusCode).toBe(503);
  });
});

describe('cancel chat turn (M10b b1)', () => {
  it('stops a running turn and answers 202', () => {
    const cancelTurn = vi.fn((turnId: string) => ({ ok: true, turn: { id: turnId, status: 'running' } }));
    const deps = makeDeps({ turnService: { cancelTurn } as never });
    const { turn } = seedTurn(deps);
    const { r, f } = reply();
    cancelChatTurnRoute(deps, request({ params: { turnId: turn.id } }), f);
    expect(r.statusCode).toBe(202);
    expect(r.body).toMatchObject({ cancelRequested: true });
    expect(cancelTurn).toHaveBeenCalledWith(turn.id);
  });

  it('answers 404 for an unknown turn and 409 for one that is not running', () => {
    const unknown = makeDeps({ turnService: { cancelTurn: () => ({ ok: false, reason: 'not_found' }) } as never });
    const a = reply();
    cancelChatTurnRoute(unknown, request({ params: { turnId: 'nope' } }), a.f);
    expect(a.r.statusCode).toBe(404);
    expect((a.r.body as { code: string }).code).toBe('CHAT_TURN_NOT_FOUND');

    const settled = makeDeps({ turnService: { cancelTurn: () => ({ ok: false, reason: 'not_running' }) } as never });
    const { turn } = seedTurn(settled);
    const b = reply();
    cancelChatTurnRoute(settled, request({ params: { turnId: turn.id } }), b.f);
    expect(b.r.statusCode).toBe(409);
    expect((b.r.body as { code: string }).code).toBe('CHAT_TURN_NOT_RUNNING');
  });

  it('answers 503 when the turn service is not assembled', () => {
    const offline = makeDeps();
    const { turn } = seedTurn(offline);
    const { r, f } = reply();
    cancelChatTurnRoute(offline, request({ params: { turnId: turn.id } }), f);
    expect(r.statusCode).toBe(503);
  });
});

describe('send chat message idempotency (M10b b3)', () => {
  /** The first-submit shape: a fresh turn, no duplicate flag. */
  function makeTurnService() {
    const startTurn = vi.fn((input: { conversation: { id: string }; userText: string }) => ({
      turn: { id: 'turn_1', conversationId: input.conversation.id, status: 'running', attemptCount: 0, cancelRequested: false },
      userMessage: { id: 'msg_user_1', conversationId: input.conversation.id, role: 'user', content: input.userText },
    }));
    return { startTurn, hasRunningTurn: vi.fn(() => false) };
  }

  it('passes the idempotency key through and flags nothing on a first submit', async () => {
    const service = makeTurnService();
    const deps = makeDeps({ turnService: service as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi', clientRequestId: 'req-1' } }), f);

    expect(r.statusCode).toBe(202);
    expect(r.body).not.toHaveProperty('duplicate');
    const input = service.startTurn.mock.calls[0]?.[0] as unknown as { clientRequestId?: string };
    expect(input.clientRequestId).toBe('req-1');
  });

  it('refuses a malformed idempotency key instead of silently dropping it', async () => {
    const service = makeTurnService();
    const deps = makeDeps({ turnService: service as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    for (const clientRequestId of [42, '', '   ', 'x'.repeat(129)]) {
      const { r, f } = reply();
      await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi', clientRequestId } }), f);
      expect(r.statusCode, String(clientRequestId).slice(0, 8)).toBe(400);
      expect((r.body as { code: string }).code).toBe('VALIDATION_FAILED');
    }
    // A dropped key is what lets a double submit run twice.
    expect(service.startTurn).not.toHaveBeenCalled();
  });

  it('replays a repeat of the same key even while that turn is still running', async () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const existing = deps.store.createTurn({
      conversationId: conversation.id,
      employeeId: 'doubao',
      runtime: 'doubao',
      clientRequestId: 'req-1',
    });
    const userMessage = deps.store.appendMessage({
      conversationId: conversation.id,
      role: 'user',
      content: 'hi',
      turnId: existing.id,
    });
    const startTurn = vi.fn(() => ({ turn: existing, userMessage, duplicate: true }));
    const hasRunningTurn = vi.fn(() => true);
    deps.turnService = { startTurn, hasRunningTurn } as never;

    // A plain submit is still refused while a turn runs…
    const plain = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi' } }), plain.f);
    expect(plain.r.statusCode).toBe(409);
    expect(startTurn).not.toHaveBeenCalled();

    // …but the same key must reach the service instead of the single-flight gate.
    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi', clientRequestId: 'req-1' } }), f);
    expect(r.statusCode).toBe(202);
    expect(r.body).toMatchObject({ duplicate: true, turn: { id: existing.id } });
    expect(startTurn).toHaveBeenCalledOnce();
    // A replay must not retitle the conversation from the repeated content.
    expect(deps.store.getConversation(conversation.id)?.title).not.toBe('hi');
  });
});

describe('retry chat turn (M10b b2)', () => {
  /** A turn that settled as `failed`, carrying the skills it was started with. */
  function settledTurn(deps: ChatDeps) {
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const turn = deps.store.createTurn({
      conversationId: conversation.id,
      employeeId: 'doubao',
      runtime: 'doubao',
      skillIdsJson: '["apollo-board","docs"]',
    });
    deps.store.updateTurn(turn.id, { status: 'failed', failureKind: 'timeout' });
    return { conversation, turn };
  }

  it('reopens a settled turn and answers 202 with the skills it was started with', () => {
    const retryTurn = vi.fn((_turnId: string, _input: { skills: unknown[] }) => ({
      ok: true,
      turn: { id: 'turn_1', status: 'running' },
    }));
    const specs: Record<string, { id: string; instructions: string; status: string }> = {
      'apollo-board': { id: 'apollo-board', instructions: 'BOARD-MANUAL', status: 'active' },
      docs: { id: 'docs', instructions: 'DOCS-MANUAL', status: 'deprecated' },
    };
    const deps = makeDeps({
      turnService: { retryTurn } as never,
      skills: id => specs[id] as never,
      employees: () => [employee({ id: 'doubao', profile: { runtimeId: 'doubao', skills: ['apollo-board', 'docs'] } })],
    });
    const { turn } = settledTurn(deps);

    const { r, f } = reply();
    retryChatTurnRoute(deps, request({ params: { turnId: turn.id } }), f);

    expect(r.statusCode).toBe(202);
    expect(r.body).toMatchObject({ turn: { id: 'turn_1', status: 'running' } });
    expect(retryTurn).toHaveBeenCalledWith(turn.id, expect.anything());
    // The retry reuses the turn's own skill ids, filtered exactly like a send.
    const input = retryTurn.mock.calls[0]?.[1] as unknown as { skills: { id: string; instructions: string }[] };
    expect(input.skills).toEqual([{ id: 'apollo-board', instructions: 'BOARD-MANUAL' }]);
  });

  it('maps the service refusals onto 404 and 409', () => {
    const cases = [
      ['not_found', 404, 'CHAT_TURN_NOT_FOUND'],
      ['not_retryable', 409, 'CHAT_TURN_NOT_RETRYABLE'],
      ['in_progress', 409, 'CHAT_TURN_IN_PROGRESS'],
      ['prompt_missing', 409, 'CHAT_TURN_NOT_RETRYABLE'],
    ] as const;
    for (const [reason, status, code] of cases) {
      const deps = makeDeps({ turnService: { retryTurn: () => ({ ok: false, reason }) } as never });
      const { turn } = settledTurn(deps);
      const { r, f } = reply();
      retryChatTurnRoute(deps, request({ params: { turnId: turn.id } }), f);
      expect(r.statusCode, reason).toBe(status);
      expect((r.body as { code: string }).code, reason).toBe(code);
    }
  });

  it('answers 404 for a turn the store does not know, without calling the service', () => {
    const retryTurn = vi.fn();
    const deps = makeDeps({ turnService: { retryTurn } as never });
    const { r, f } = reply();
    retryChatTurnRoute(deps, request({ params: { turnId: 'nope' } }), f);
    expect(r.statusCode).toBe(404);
    expect((r.body as { code: string }).code).toBe('CHAT_TURN_NOT_FOUND');
    expect(retryTurn).not.toHaveBeenCalled();
  });

  it('answers 503 without a turn service and 400 when the runtime left the allow-list', () => {
    const offline = makeDeps();
    const { turn } = settledTurn(offline);
    const a = reply();
    retryChatTurnRoute(offline, request({ params: { turnId: turn.id } }), a.f);
    expect(a.r.statusCode).toBe(503);

    const retryTurn = vi.fn();
    const banned = makeDeps({
      turnService: { retryTurn } as never,
      allowedRuntimes: () => new Set(['codebuddy']),
    });
    const { turn: bannedTurn } = settledTurn(banned);
    const b = reply();
    retryChatTurnRoute(banned, request({ params: { turnId: bannedTurn.id } }), b.f);
    expect(b.r.statusCode).toBe(400);
    expect((b.r.body as { code: string }).code).toBe('CHAT_RUNTIME_NOT_ALLOWED');
    expect(retryTurn).not.toHaveBeenCalled();
  });
});

describe('chat concurrency limit (M10b b5)', () => {
  it('answers 409 with the cap and the occupancy when a send is refused', async () => {
    const startTurn = vi.fn(() => {
      throw new ChatConcurrencyLimitError('global', 2, 2);
    });
    const deps = makeDeps({ turnService: { startTurn, hasRunningTurn: () => false } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi' } }), f);

    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ code: 'CHAT_CONCURRENCY_LIMIT', scope: 'global', limit: 2, running: 2 });
  });

  it('names the employee when the per-employee cap is the one that is full', async () => {
    const startTurn = vi.fn(() => {
      throw new ChatConcurrencyLimitError('employee', 1, 1, 'doubao');
    });
    const deps = makeDeps({ turnService: { startTurn, hasRunningTurn: () => false } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi' } }), f);

    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({
      code: 'CHAT_CONCURRENCY_LIMIT',
      scope: 'employee',
      limit: 1,
      running: 1,
      employeeId: 'doubao',
    });
  });

  it('refuses a retry the same way, because a retry is a new running turn', () => {
    const retryTurn = vi.fn(() => {
      throw new ChatConcurrencyLimitError('global', 1, 1);
    });
    const deps = makeDeps({ turnService: { retryTurn } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const turn = deps.store.createTurn({ conversationId: conversation.id, employeeId: 'doubao', runtime: 'doubao' });
    deps.store.updateTurn(turn.id, { status: 'failed', failureKind: 'exit_error' });

    const { r, f } = reply();
    retryChatTurnRoute(deps, request({ params: { turnId: turn.id } }), f);

    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ code: 'CHAT_CONCURRENCY_LIMIT', scope: 'global', limit: 1, running: 1 });
  });
});


describe('chat workspace binding and permission card routes (T0-M10c)', () => {
  it('creates a conversation in its private workspace and returns the workspace view', () => {
    const root = mkdtempSync(join(tmpdir(), 'zeus-chat-ws-http-'));
    const deps = makeDeps({ workspacesRoot: root });
    const { r, f } = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao' } }), f);
    expect(r.statusCode).toBe(201);
    const created = (r.body as { conversation: { id: string; workspaceKind: string; workspaceDir?: string; workspaceLabel?: string } }).conversation;
    expect(created.workspaceKind).toBe('private');
    expect(created.workspaceDir).toBe(join(root, created.id));
    expect(created.workspaceLabel).toBe('本次会话私有（临时）');

    const out = reply();
    getChatConversationRoute(deps, request({ params: { id: created.id } }), out.f);
    expect(out.r.body).toMatchObject({
      workspace: { kind: 'private', dir: join(root, created.id), permissionMode: 'ask' },
    });
  });

  it('binds a new conversation to an allowed repo and rejects any other path', () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-chat-repo-')));
    const deps = makeDeps({ workspaceAllowedRepos: () => [repo] });
    const ok = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao', workspaceKind: 'repo', repoPath: repo } }), ok.f);
    expect(ok.r.statusCode).toBe(201);
    expect(ok.r.body).toMatchObject({
      conversation: { workspaceKind: 'repo', workspaceDir: repo, workspaceLabel: repo.split('/').pop() },
    });

    const bad = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao', workspaceKind: 'repo', repoPath: '/tmp/not-allowed' } }), bad.f);
    expect(bad.r.statusCode).toBe(400);
    expect((bad.r.body as { code: string }).code).toBe('CHAT_WORKSPACE_NOT_ALLOWED');
  });

  it('switches workspace through the turn service and maps running / not-allowed results', () => {
    const conversation = { id: 'cv_1', employeeId: 'doubao', runtimeId: 'doubao', title: 'x', createdAt: 't', updatedAt: 't', workspaceKind: 'private' as const };
    const switchWorkspace = vi.fn((_id: string, target: { kind: string; repoPath?: string }) => {
      if (target.kind === 'repo' && target.repoPath === '/blocked') return { ok: false, reason: 'not_allowed' };
      if (target.kind === 'repo' && target.repoPath === '/running') return { ok: false, reason: 'running' };
      return {
        ok: true,
        conversation: { ...conversation, workspaceKind: target.kind, workspaceDir: target.kind === 'repo' ? target.repoPath : '/ws/cv_1', workspaceLabel: 'proj' },
        message: { id: 'msg_sys', role: 'system', content: '工作区已切换' },
      };
    });
    const deps = makeDeps();
    deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const conv = deps.store.listConversations()[0]!;
    deps.turnService = { switchWorkspace, hasRunningTurn: vi.fn(() => false) } as never;

    const ok = reply();
    switchChatWorkspaceRoute(deps, request({ params: { id: conv.id }, body: { kind: 'repo', repoPath: '/repo/a' } }), ok.f);
    expect(ok.r.statusCode).toBe(200);
    expect(ok.r.body).toMatchObject({ conversation: { workspaceKind: 'repo' }, workspace: { kind: 'repo', label: 'proj' } });
    expect(switchWorkspace).toHaveBeenCalledWith(conv.id, { kind: 'repo', repoPath: '/repo/a' });

    const blocked = reply();
    switchChatWorkspaceRoute(deps, request({ params: { id: conv.id }, body: { kind: 'repo', repoPath: '/blocked' } }), blocked.f);
    expect(blocked.r.statusCode).toBe(400);
    expect((blocked.r.body as { code: string }).code).toBe('CHAT_WORKSPACE_NOT_ALLOWED');

    const running = reply();
    switchChatWorkspaceRoute(deps, request({ params: { id: conv.id }, body: { kind: 'repo', repoPath: '/running' } }), running.f);
    expect(running.r.statusCode).toBe(409);
    expect((running.r.body as { code: string }).code).toBe('CHAT_TURN_IN_PROGRESS');

    const badKind = reply();
    switchChatWorkspaceRoute(deps, request({ params: { id: conv.id }, body: { kind: 'other' } }), badKind.f);
    expect(badKind.r.statusCode).toBe(400);

    const missing = reply();
    switchChatWorkspaceRoute(deps, request({ params: { id: 'cv_missing' }, body: { kind: 'private' } }), missing.f);
    expect(missing.r.statusCode).toBe(404);
  });

  it('reports repo branch/dirty and active runs for a repo-bound conversation', async () => {
    const deps = makeDeps({ workspaceAllowedRepos: () => ['/repo/a'] });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao', workspaceKind: 'repo', workspaceDir: '/repo/a', workspaceLabel: 'a' });
    deps.workspaceRepoStatus = vi.fn(async () => ({ branch: 'dev', head: 'abc123', dirty: true, detail: 'dirty', activeRuns: 2 }));
    const out = reply();
    const result = getChatConversationRoute(deps, request({ params: { id: conversation.id } }), out.f);
    await result;
    expect(out.r.body).toMatchObject({
      workspace: { kind: 'repo', repo: { branch: 'dev', head: 'abc123', dirty: true, activeRuns: 2 } },
    });
  });

  it('refuses to send or retry when the bound repo left the allow-list (readable 409)', async () => {
    const startTurn = vi.fn(() => {
      throw new ChatWorkspaceNotAllowedError('cv_x', '/repo/removed');
    });
    const deps = makeDeps({ turnService: { startTurn, hasRunningTurn: vi.fn(() => false) } as never });
    const conversation = deps.store.createConversation({
      employeeId: 'doubao', runtimeId: 'doubao', workspaceKind: 'repo', workspaceDir: '/repo/removed', workspaceLabel: 'removed',
    });
    const out = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi' } }), out.f);
    expect(out.r.statusCode).toBe(409);
    expect(out.r.body).toMatchObject({ code: 'CHAT_WORKSPACE_NOT_ALLOWED', workspaceDir: '/repo/removed' });

    const retryTurn = vi.fn(() => {
      throw new ChatWorkspaceNotAllowedError(conversation.id, '/repo/removed');
    });
    deps.turnService = { retryTurn, hasRunningTurn: vi.fn(() => false) } as never;
    const turn = deps.store.createTurn({ conversationId: conversation.id, employeeId: 'doubao', runtime: 'doubao' });
    const retry = reply();
    retryChatTurnRoute(deps, request({ params: { turnId: turn.id } }), retry.f);
    expect(retry.r.statusCode).toBe(409);
    expect((retry.r.body as { code: string }).code).toBe('CHAT_WORKSPACE_NOT_ALLOWED');
  });

  it('answers a permission with scope=session and surfaces first-answer-wins as 409', () => {
    const answerPermissionDetailed = vi.fn()
      .mockReturnValueOnce({ ok: true, outcome: 'selected', optionId: 'allow_always' })
      .mockReturnValueOnce({ ok: false, reason: 'already_resolved', status: 'answered' });
    const deps = makeDeps({ turnService: { answerPermissionDetailed } as never });
    const { turn } = seedTurn(deps);

    const first = reply();
    answerChatPermissionRoute(deps, request({
      params: { turnId: turn.id, permissionId: 'perm-1' },
      body: { outcome: 'selected', scope: 'session' },
    }), first.f);
    expect(first.r.statusCode).toBe(200);
    expect(first.r.body).toMatchObject({ answered: true, outcome: 'selected', scope: 'session', optionId: 'allow_always' });
    expect(answerPermissionDetailed).toHaveBeenCalledWith(turn.id, 'perm-1', 'selected', undefined, 'session');

    const second = reply();
    answerChatPermissionRoute(deps, request({
      params: { turnId: turn.id, permissionId: 'perm-1' },
      body: { outcome: 'selected', scope: 'session' },
    }), second.f);
    expect(second.r.statusCode).toBe(409);
    expect(second.r.body).toMatchObject({ code: 'PERMISSION_ALREADY_RESOLVED', status: 'answered' });

    const invalidScope = reply();
    answerChatPermissionRoute(deps, request({
      params: { turnId: turn.id, permissionId: 'perm-1' },
      body: { outcome: 'selected', scope: 'forever' },
    }), invalidScope.f);
    expect(invalidScope.r.statusCode).toBe(400);
  });
});

describe('chat conversation rename / delete (T0-M10a a5)', () => {
  it('trims rename titles to one line and rejects empty or over-long titles', () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const ok = reply();
    patchChatConversationRoute(
      deps,
      request({ params: { id: conversation.id }, body: { title: '  新 标题\n第二行  ' } }),
      ok.f,
    );
    expect(ok.r.statusCode).toBe(200);
    expect((ok.r.body as { conversation: { title: string } }).conversation.title).toBe('新 标题 第二行');

    const empty = reply();
    patchChatConversationRoute(deps, request({ params: { id: conversation.id }, body: { title: '   ' } }), empty.f);
    expect(empty.r.statusCode).toBe(400);
    expect((empty.r.body as { code: string }).code).toBe('CHAT_TITLE_INVALID');
    expect(deps.store.getConversation(conversation.id)?.title).toBe('新 标题 第二行');

    const tooLong = reply();
    patchChatConversationRoute(
      deps,
      request({ params: { id: conversation.id }, body: { title: '标'.repeat(121) } }),
      tooLong.f,
    );
    expect(tooLong.r.statusCode).toBe(400);
    expect((tooLong.r.body as { code: string }).code).toBe('CHAT_TITLE_INVALID');
    expect(deps.store.getConversation(conversation.id)?.title).toBe('新 标题 第二行');
  });

  it('deletes an idle private conversation with its rows and private workspace, never a repo directory', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-chat-ws-del-')));
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-chat-repo-del-')));
    writeFileSync(join(repo, 'keep.txt'), 'keep');
    const deps = makeDeps({ workspacesRoot: root, turnService: { hasRunningTurn: vi.fn(() => false) } as never });

    const conv = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const wsDir = ensurePrivateChatWorkspace(root, conv.id);
    writeFileSync(join(wsDir, 'draft.txt'), 'draft');
    deps.store.appendMessage({ conversationId: conv.id, role: 'user', content: 'hi' });
    const settled = deps.store.createTurn({ conversationId: conv.id, employeeId: 'doubao', runtime: 'doubao' });
    deps.store.updateTurn(settled.id, { status: 'completed' });
    deps.store.createSessionGeneration({ conversationId: conv.id, kind: 'new' });

    const out = reply();
    deleteChatConversationRoute(deps, request({ params: { id: conv.id } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect(out.r.body).toEqual({ deleted: true, id: conv.id });
    expect(deps.store.getConversation(conv.id)).toBeUndefined();
    expect(deps.store.listMessages(conv.id)).toEqual([]);
    expect(deps.store.listTurns(conv.id)).toEqual([]);
    expect(deps.store.listSessionGenerations(conv.id)).toEqual([]);
    expect(existsSync(wsDir)).toBe(false);
    expect(existsSync(root)).toBe(true);

    const repoConv = deps.store.createConversation({
      employeeId: 'doubao', runtimeId: 'doubao', workspaceKind: 'repo', workspaceDir: repo, workspaceLabel: 'repo',
    });
    const repoOut = reply();
    deleteChatConversationRoute(deps, request({ params: { id: repoConv.id } }), repoOut.f);
    expect(repoOut.r.statusCode).toBe(200);
    expect(deps.store.getConversation(repoConv.id)).toBeUndefined();
    expect(existsSync(join(repo, 'keep.txt'))).toBe(true);
    rmSync(root, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  });

  it('refuses to delete while a turn runs (store or in-memory) and 404s an unknown id', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-chat-ws-run-')));
    const deps = makeDeps({ workspacesRoot: root, turnService: { hasRunningTurn: vi.fn(() => false) } as never });
    const conv = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const wsDir = ensurePrivateChatWorkspace(root, conv.id);
    const turn = deps.store.createTurn({ conversationId: conv.id, employeeId: 'doubao', runtime: 'doubao' });
    deps.store.updateTurn(turn.id, { status: 'running' });

    const blocked = reply();
    deleteChatConversationRoute(deps, request({ params: { id: conv.id } }), blocked.f);
    expect(blocked.r.statusCode).toBe(409);
    expect((blocked.r.body as { code: string }).code).toBe('CHAT_CONVERSATION_RUNNING');
    expect(deps.store.getConversation(conv.id)).toBeDefined();
    expect(existsSync(wsDir)).toBe(true);

    const deps2 = makeDeps({ workspacesRoot: root, turnService: { hasRunningTurn: vi.fn(() => true) } as never });
    const conv2 = deps2.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const inMemory = reply();
    deleteChatConversationRoute(deps2, request({ params: { id: conv2.id } }), inMemory.f);
    expect(inMemory.r.statusCode).toBe(409);
    expect((inMemory.r.body as { code: string }).code).toBe('CHAT_CONVERSATION_RUNNING');
    expect(deps2.store.getConversation(conv2.id)).toBeDefined();

    const missing = reply();
    deleteChatConversationRoute(deps2, request({ params: { id: 'cv_missing' } }), missing.f);
    expect(missing.r.statusCode).toBe(404);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('chat employee availability guard (T0-M9a)', () => {
  function makeTurnService() {
    const startTurn = vi.fn(() => ({
      turn: { id: 'turn_1', status: 'running', attemptCount: 0, cancelRequested: false },
      userMessage: { id: 'msg_user_1', role: 'user', content: 'hi' },
    }));
    const retryTurn = vi.fn(() => ({ ok: true, turn: { id: 'turn_1', status: 'running' } }));
    return { startTurn, retryTurn, hasRunningTurn: vi.fn(() => false) };
  }

  it('refuses to send a message when the employee left the roster or was disabled', async () => {
    const service = makeTurnService();
    const deps = makeDeps({ turnService: service as never });

    for (const employeeId of ['disabled-agent', 'ghost']) {
      const conversation = deps.store.createConversation({ employeeId, runtimeId: 'doubao' });
      const { r, f } = reply();
      await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi' } }), f);
      expect(r.statusCode, employeeId).toBe(409);
      expect((r.body as { code: string }).code, employeeId).toBe('EMPLOYEE_INACTIVE');
    }
    expect(service.startTurn).not.toHaveBeenCalled();
  });

  it('refuses to retry a turn when the employee left the roster or was disabled', () => {
    const service = makeTurnService();
    const deps = makeDeps({ turnService: service as never });

    for (const employeeId of ['disabled-agent', 'ghost']) {
      const conversation = deps.store.createConversation({ employeeId, runtimeId: 'doubao' });
      const turn = deps.store.createTurn({ conversationId: conversation.id, employeeId, runtime: 'doubao' });
      const { r, f } = reply();
      retryChatTurnRoute(deps, request({ params: { turnId: turn.id } }), f);
      expect(r.statusCode, employeeId).toBe(409);
      expect((r.body as { code: string }).code, employeeId).toBe('EMPLOYEE_INACTIVE');
    }
    expect(service.retryTurn).not.toHaveBeenCalled();
  });

  it('maps ChatEmployeeUnavailableError from a send to 409', async () => {
    const startTurn = vi.fn(() => {
      throw new ChatEmployeeUnavailableError('doubao', 'status is disabled');
    });
    const deps = makeDeps({ turnService: { startTurn, hasRunningTurn: vi.fn(() => false) } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: 'hi' } }), f);
    expect(r.statusCode).toBe(409);
    expect((r.body as { code: string }).code).toBe('EMPLOYEE_INACTIVE');
  });

  it('maps ChatEmployeeUnavailableError from a retry to 409', () => {
    const retryTurn = vi.fn(() => {
      throw new ChatEmployeeUnavailableError('doubao', 'status is disabled');
    });
    const deps = makeDeps({ turnService: { retryTurn } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const turn = deps.store.createTurn({ conversationId: conversation.id, employeeId: 'doubao', runtime: 'doubao' });

    const { r, f } = reply();
    retryChatTurnRoute(deps, request({ params: { turnId: turn.id } }), f);
    expect(r.statusCode).toBe(409);
    expect((r.body as { code: string }).code).toBe('EMPLOYEE_INACTIVE');
  });
});

describe('chat title bound and list filter (T0-M10a a5)', () => {
  it('rejects a create-time title over the size bound', () => {
    const deps = makeDeps();
    const out = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao', title: '标'.repeat(121) } }), out.f);
    expect(out.r.statusCode).toBe(400);
    expect((out.r.body as { code: string }).code).toBe('CHAT_TITLE_INVALID');
  });

  it('ignores a non-string (repeated) employeeId query filter', () => {
    const deps = makeDeps();
    deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    deps.store.createConversation({ employeeId: 'codebuddy', runtimeId: 'codebuddy' });

    const out = reply();
    listChatConversationsRoute(deps, request({ query: { employeeId: ['doubao', 'codebuddy'] } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect((out.r.body as { conversations: unknown[] }).conversations).toHaveLength(2);
  });
});

describe('chat one-shot runs cleanup (T0-M10c)', () => {
  it('removes the runs directory when deleting a conversation', () => {
    const runsRoot = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-chat-runs-del-')));
    const deps = makeDeps({ runsRoot, turnService: { hasRunningTurn: vi.fn(() => false) } as never });

    const conv = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    // Simulate the one-shot executor's `<runsRoot>/<conversationId>` scratch dir.
    const runDir = ensurePrivateChatWorkspace(runsRoot, conv.id);
    writeFileSync(join(runDir, 'prompt.txt'), 'prompt');

    const out = reply();
    deleteChatConversationRoute(deps, request({ params: { id: conv.id } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect(existsSync(runDir)).toBe(false);
    expect(existsSync(runsRoot)).toBe(true);
    rmSync(runsRoot, { recursive: true, force: true });
  });
});

describe('chat message search (6.17)', () => {
  it('returns newest-first snippet hits with match counts, a bounded snippet and hasMore', () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const first = deps.store.appendMessage({ conversationId: conversation.id, role: 'user', content: '部署 auth 失败，auth 报错两次' });
    const second = deps.store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '与 AUTH 无关' });
    deps.store.appendMessage({ conversationId: conversation.id, role: 'user', content: '无关消息' });
    const other = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    deps.store.appendMessage({ conversationId: other.id, role: 'user', content: 'auth 在别的会话' });

    let out = reply();
    searchChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { q: 'auth' } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect(out.r.body).toEqual({
      query: 'auth',
      results: [
        { id: second.id, role: 'agent', createdAt: second.createdAt, snippet: '与 AUTH 无关', matchCount: 1 },
        { id: first.id, role: 'user', createdAt: first.createdAt, snippet: '部署 auth 失败，auth 报错两次', matchCount: 2 },
      ],
      hasMore: false,
    });

    out = reply();
    searchChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { q: ' auth ', limit: '1' } }), out.f);
    expect(out.r.body).toMatchObject({ query: 'auth', hasMore: true });
    expect((out.r.body as { results: unknown[] }).results).toHaveLength(1);

    const long = deps.store.appendMessage({ conversationId: conversation.id, role: 'agent', content: `${'x'.repeat(300)}needle${'y'.repeat(300)}` });
    out = reply();
    searchChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { q: 'needle', limit: '1' } }), out.f);
    const hit = (out.r.body as { results: { id: string; snippet: string; matchCount: number }[] }).results[0];
    expect(hit?.id).toBe(long.id);
    expect(hit?.matchCount).toBe(1);
    expect(hit?.snippet.startsWith('…')).toBe(true);
    expect(hit?.snippet.endsWith('…')).toBe(true);
    expect(hit?.snippet).toContain('needle');
    expect(hit?.snippet.length ?? 0).toBeLessThanOrEqual(162);
  });

  it('rejects a missing, blank, oversized or repeated query and invalid limits, and 404s an unknown conversation', () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    deps.store.appendMessage({ conversationId: conversation.id, role: 'user', content: 'auth' });

    for (const query of [{}, { q: '' }, { q: '   ' }, { q: ['auth', 'x'] }, { q: 'a'.repeat(201) }]) {
      const out = reply();
      searchChatMessagesRoute(deps, request({ params: { id: conversation.id }, query }), out.f);
      expect(out.r.statusCode).toBe(400);
      expect((out.r.body as { code: string }).code).toBe('CHAT_MESSAGE_SEARCH_INVALID');
    }
    for (const limit of ['0', '-1', '1.5', '101', 'abc', '']) {
      const out = reply();
      searchChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { q: 'auth', limit } }), out.f);
      expect(out.r.statusCode).toBe(400);
      expect((out.r.body as { code: string }).code).toBe('CHAT_MESSAGE_SEARCH_INVALID');
    }

    const missing = reply();
    searchChatMessagesRoute(deps, request({ params: { id: 'nope' }, query: { q: 'auth' } }), missing.f);
    expect(missing.r.statusCode).toBe(404);
    expect((missing.r.body as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');

    // 200 characters is the accepted maximum; it simply matches nothing here.
    const ok = reply();
    searchChatMessagesRoute(deps, request({ params: { id: conversation.id }, query: { q: 'a'.repeat(200) } }), ok.f);
    expect(ok.r.statusCode).toBe(200);
    expect(ok.r.body).toEqual({ query: 'a'.repeat(200), results: [], hasMore: false });
  });
});

describe('chat conversation export (6.18)', () => {
  it('exports the full history as markdown with a UTF-8 download filename', () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao', title: '部署/复盘' });
    deps.store.appendMessage({ conversationId: conversation.id, role: 'user', content: '第一问' });
    deps.store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '第二答', runtime: 'doubao', status: 'complete' });
    deps.store.appendMessage({ conversationId: conversation.id, role: 'system', content: '第三行', failureKind: 'timeout' });

    const out = reply();
    exportChatConversationRoute(deps, request({ params: { id: conversation.id }, query: { format: 'markdown' } }), out.f);
    expect(out.r.statusCode).toBe(200);
    expect(out.r.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const disposition = out.r.headers.get('content-disposition') ?? '';
    expect(disposition.startsWith('attachment;')).toBe(true);
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('部署-复盘-')}`);
    expect(disposition).toContain('.md');
    const body = out.r.body as string;
    expect(body).toContain('# 部署/复盘');
    expect(body).toContain('- 员工：doubao（doubao）');
    expect(body).toContain('- 运行时：doubao');
    expect(body).toContain('## 用户');
    expect(body).toContain('## 助手（doubao）');
    expect(body).toContain('## 系统');
    expect(body).toContain('第一问');
    expect(body).toContain('第二答');
    expect(body).toContain('> 失败类型 timeout（超时）');
    expect(body.indexOf('第一问')).toBeLessThan(body.indexOf('第二答'));
  });

  it('defaults to markdown, accepts md, and rejects unknown formats or conversations', () => {
    const deps = makeDeps();
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    for (const query of [{}, { format: 'md' }]) {
      const out = reply();
      exportChatConversationRoute(deps, request({ params: { id: conversation.id }, query }), out.f);
      expect(out.r.statusCode).toBe(200);
      expect(typeof out.r.body).toBe('string');
    }

    for (const query of [{ format: 'pdf' }, { format: '' }, { format: ['markdown', 'md'] }]) {
      const bad = reply();
      exportChatConversationRoute(deps, request({ params: { id: conversation.id }, query }), bad.f);
      expect(bad.r.statusCode).toBe(400);
      expect((bad.r.body as { code: string }).code).toBe('CHAT_EXPORT_FORMAT_INVALID');
    }

    const missing = reply();
    exportChatConversationRoute(deps, request({ params: { id: 'nope' } }), missing.f);
    expect(missing.r.statusCode).toBe(404);
    expect((missing.r.body as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
  });
});
