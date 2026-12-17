import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { MemoryChatStore } from '../core/org/chat-store.js';
import type { Employee } from '../core/org/roster.js';
import {
  createChatConversationRoute,
  getChatConversationRoute,
  listChatConversationsRoute,
  listChatEmployeesRoute,
  listChatMessagesRoute,
  listChatSkillsRoute,
  patchChatConversationRoute,
  postChatMessageRoute,
  type ChatDeps,
} from './chat-v1.js';

class FakeReply {
  statusCode = 200;
  body: unknown = undefined;
  code(status: number): this {
    this.statusCode = status;
    return this;
  }
  send(body?: unknown): this {
    this.body = body;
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
    expect(body.employees.map(e => e.id)).toEqual(['doubao', 'codebuddy']);
    expect(body.employees[0]).toMatchObject({ runtimeId: 'doubao', runtimeAvailable: true });
    expect(body.employees[1]).toMatchObject({ runtimeId: 'codebuddy', runtimeAvailable: false });
    expect(body.defaultRuntime).toBe('doubao');
    expect(body.fallbackRuntime).toBe('codebuddy');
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

  it('rejects missing employee, non-agent employee and unknown runtime', () => {
    const deps = makeDeps();

    let out = reply();
    createChatConversationRoute(deps, request({ body: {} }), out.f);
    expect(out.r.statusCode).toBe(400);
    expect((out.r.body as { code: string }).code).toBe('VALIDATION_FAILED');

    out = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'human-1' } }), out.f);
    expect(out.r.statusCode).toBe(404);
    expect((out.r.body as { code: string }).code).toBe('EMPLOYEE_NOT_FOUND');

    out = reply();
    createChatConversationRoute(deps, request({ body: { employeeId: 'doubao', runtimeId: 'codex' } }), out.f);
    expect(out.r.statusCode).toBe(400);
    expect((out.r.body as { code: string }).code).toBe('RUNTIME_UNKNOWN');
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

describe('POST chat messages (T0-M9b)', () => {
  it('records the turn and answers with the agent reply', async () => {
    const run = vi.fn(async (_input: unknown) => ({
      output: '好，这就建卡',
      runtime: 'doubao',
      requestedRuntime: 'codebuddy',
      durationMs: 4200,
      exitCode: 0,
      dir: '/tmp/x',
    }));
    const deps = makeDeps({ turnExecutor: { run } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '帮我建一张卡' } }), f);

    expect(r.statusCode).toBe(200);
    const body = r.body as {
      userMessage: { role: string; content: string };
      reply: { role: string; content: string; runtime: string; requestedRuntime: string; durationMs: number };
    };
    expect(body.userMessage).toMatchObject({ role: 'user', content: '帮我建一张卡' });
    expect(body.reply).toMatchObject({
      role: 'agent',
      content: '好，这就建卡',
      runtime: 'doubao',
      requestedRuntime: 'codebuddy',
      durationMs: 4200,
    });
    expect(deps.store.listMessages(conversation.id)).toHaveLength(2);
    expect(deps.store.listMessages(conversation.id)[1]).toMatchObject({
      runtime: 'doubao',
      requestedRuntime: 'codebuddy',
    });
    expect(deps.store.getConversation(conversation.id)?.title).toBe('帮我建一张卡');

    // Second turn carries the first exchange as history.
    const second = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '再建一张' } }), second.f);
    const secondInput = run.mock.calls[1]?.[0] as unknown as { history: { content: string }[]; userText: string };
    expect(secondInput.history.map(m => m.content)).toEqual(['帮我建一张卡', '好，这就建卡']);
    expect(secondInput.userText).toBe('再建一张');
  });

  it('records a system message when the runtime fails', async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error('runtime "doubao" timed out after 600s'), { kind: 'timeout' });
    });
    const deps = makeDeps({ turnExecutor: { run } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '在吗' } }), f);

    expect(r.statusCode).toBe(200);
    const body = r.body as { reply: { role: string; content: string; failureKind?: string } };
    expect(body.reply.role).toBe('system');
    expect(body.reply.failureKind).toBe('timeout');
    expect(body.reply.content).toContain('没答上来');
    expect(deps.store.listMessages(conversation.id).map(m => m.role)).toEqual(['user', 'system']);
  });

  it('rejects a second turn while one is in flight, and validates input', async () => {
    let finish: (() => void) | undefined;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    const run = vi.fn(async () => {
      await pending;
      return { output: '迟到的回答', runtime: 'doubao', durationMs: 10, exitCode: 0, dir: '/tmp/x' };
    });
    const deps = makeDeps({ turnExecutor: { run } as never });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const first = reply();
    const firstCall = postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '一号' } }), first.f);
    const second = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '二号' } }), second.f);
    expect(second.r.statusCode).toBe(409);
    expect((second.r.body as { code: string }).code).toBe('CHAT_TURN_IN_PROGRESS');
    finish?.();
    await firstCall;
    expect(first.r.statusCode).toBe(200);

    const bad = reply();
    await postChatMessageRoute(deps, request({ params: { id: conversation.id }, body: { content: '   ' } }), bad.f);
    expect(bad.r.statusCode).toBe(400);

    const missing = reply();
    await postChatMessageRoute(deps, request({ params: { id: 'missing' }, body: { content: 'x' } }), missing.f);
    expect(missing.r.statusCode).toBe(404);

    const offline = makeDeps();
    const offlineConversation = offline.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const noExec = reply();
    await postChatMessageRoute(offline, request({ params: { id: offlineConversation.id }, body: { content: 'x' } }), noExec.f);
    expect(noExec.r.statusCode).toBe(503);
  });

  it('injects only active skills the employee may use', async () => {
    const run = vi.fn(async (_input: unknown) => ({ output: 'ok', runtime: 'doubao', durationMs: 1, exitCode: 0, dir: '/tmp/x' }));
    const specs: Record<string, { id: string; instructions: string; status: string }> = {
      'apollo-board': { id: 'apollo-board', instructions: 'BOARD-MANUAL', status: 'active' },
      docs: { id: 'docs', instructions: 'DOCS-MANUAL', status: 'deprecated' },
    };
    const deps = makeDeps({
      turnExecutor: { run } as never,
      skills: id => specs[id] as never,
    });
    const conversation = deps.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { r, f } = reply();
    await postChatMessageRoute(
      deps,
      request({ params: { id: conversation.id }, body: { content: '建卡', skillIds: ['apollo-board', 'docs', 'nope'] } }),
      f,
    );
    expect(r.statusCode).toBe(200);
    const input = run.mock.calls[0]?.[0] as unknown as { skills: { id: string; instructions: string }[] };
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
});
