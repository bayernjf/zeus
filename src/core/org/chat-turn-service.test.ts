import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MemoryChatStore, type ChatStore } from './chat-store.js';
import { ChatTurnEventHub, type ChatStreamEvent } from './chat-stream.js';
import { TurnRegistry, CANCELLED_TURN_NOTE } from './chat-turn-lifecycle.js';
import { ChatTurnService } from './chat-turn-service.js';
import type { ChatTurnExecutor } from './chat-turn-exec.js';

/**
 * The turn service is exercised against a scriptable in-process fake ACP agent
 * (the same spawn seam as `acp-client.test.ts`): a full stream, a mid-turn crash
 * and a pending permission. UTF-8 chunk reassembly is covered by the client +
 * fake-server tests; here the turn service only ever receives whole strings.
 */

type Scenario = 'streaming' | 'permission' | 'crash' | 'hang' | 'wedged';

function fakeAcpSpawn(scenario: Scenario): typeof import('node:child_process').spawn {
  return ((_command: string, _args: string[], _spawnOptions: Record<string, unknown>) => {
    const stdout = new Readable({ read() {} });
    const stderr = new Readable({ read() {} });
    let pendingPermissionPromptId: number | string | undefined;
    let hangingPromptId: number | string | undefined;

    const push = (message: unknown): void => {
      stdout.push(`${JSON.stringify(message)}\n`);
    };
    const pushUpdate = (sessionId: string, update: Record<string, unknown>): void => {
      push({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
    };
    const textChunk = (sessionUpdate: string, text: string): Record<string, unknown> => ({
      sessionUpdate,
      content: { type: 'text', text },
    });

    const child = new EventEmitter() as unknown as ChildProcessWithoutNullStreams;

    const respond = (request: { id?: number | string; method?: string }): void => {
      if (request.id === undefined) return;
      let result: unknown = {};
      if (request.method === 'initialize') {
        result = {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { resume: true, close: true, systemPrompt: { mode: 'append' } },
            promptCapabilities: { image: false, audio: false },
            mcpCapabilities: { http: true, sse: false },
          },
          agentInfo: { name: 'fake-acp', version: '0.0.0' },
          authMethods: [],
        };
      } else if (request.method === 'session/new') {
        result = { sessionId: 'fake-session-1', modes: ['default', 'auto'] };
      } else if (request.method === 'session/prompt') {
        if (scenario === 'hang' || scenario === 'wedged') {
          // 'hang' honours session/cancel; 'wedged' ignores it and only dies
          // when the client tears the process group down.
          pushUpdate('fake-session-1', textChunk('agent_message_chunk', 'partial before stop'));
          hangingPromptId = request.id;
          return;
        }
        if (scenario === 'permission') {
          pushUpdate('fake-session-1', textChunk('agent_message_chunk', 'running a command'));
          push({
            jsonrpc: '2.0',
            id: 'perm-1',
            method: 'session/request_permission',
            params: {
              sessionId: 'fake-session-1',
              toolCall: { toolCallId: 'call_001' },
              options: [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }],
            },
          });
          pendingPermissionPromptId = request.id;
          return;
        }
        if (scenario === 'crash') {
          pushUpdate('fake-session-1', textChunk('agent_message_chunk', 'partial before crash'));
          child.emit('exit', 1);
          return;
        }
        pushUpdate('fake-session-1', textChunk('agent_thought_chunk', 'thinking'));
        pushUpdate('fake-session-1', textChunk('agent_message_chunk', '1+1 '));
        pushUpdate('fake-session-1', textChunk('agent_message_chunk', '等于 '));
        pushUpdate('fake-session-1', textChunk('agent_message_chunk', '2。'));
        pushUpdate('fake-session-1', { sessionUpdate: 'tool_call', toolCallId: 'call_001', title: 'Verify', kind: 'think', status: 'pending' });
        pushUpdate('fake-session-1', { sessionUpdate: 'tool_call_update', toolCallId: 'call_001', status: 'completed' });
        push({ jsonrpc: '2.0', id: request.id, result: { stopReason: 'end_turn' } });
        return;
      }
      push({ jsonrpc: '2.0', id: request.id, result });
    };

    const stdin = new Writable({
      write(chunk, _encoding, callback) {
        try {
          const parsed = JSON.parse(chunk.toString()) as { id?: number | string; method?: string; result?: unknown };
          if (pendingPermissionPromptId !== undefined && parsed.id === 'perm-1' && parsed.result !== undefined) {
            const promptId = pendingPermissionPromptId;
            pendingPermissionPromptId = undefined;
            push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
          } else if (scenario === 'hang' && parsed.method === 'session/cancel' && hangingPromptId !== undefined) {
            const promptId = hangingPromptId;
            hangingPromptId = undefined;
            push({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'cancelled' } });
          } else {
            respond(parsed);
          }
        } catch {
          // non-JSON line; ignore
        }
        callback();
      },
    });

    Object.assign(child, { pid: 4242, stdin, stdout, stderr, kill() {} });
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
}

function makeService(overrides: { spawnImpl?: typeof import('node:child_process').spawn; oneShotExecutor?: ChatTurnExecutor; cancelGraceMs?: number } = {}): {
  store: ChatStore;
  hub: ChatTurnEventHub;
  service: ChatTurnService;
} {
  const store = new MemoryChatStore();
  const hub = new ChatTurnEventHub();
  const service = new ChatTurnService({
    store,
    hub,
    registry: new TurnRegistry(),
    runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-')),
    defaultRuntime: 'doubao',
    ...overrides,
  });
  return { store, hub, service };
}

function settle(hub: ChatTurnEventHub, turnId: string): Promise<ChatStreamEvent> {
  return new Promise(resolve => {
    const unsubscribe = hub.subscribe(turnId, event => {
      if (event.type === 'done' || event.type === 'error' || event.type === 'cancelled') {
        unsubscribe();
        resolve(event);
      }
    });
  });
}

/** Poll a condition until true (the fake ACP agent progresses across ticks). */
async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition not met in time');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

describe('ChatTurnService', () => {
  it('streams an ACP answer into the body and settles the turn completed', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('streaming') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn, userMessage } = service.startTurn({ conversation, skills: [], history: [], userText: '1+1 等于几' });
    const done = await settle(hub, turn.id);
    expect(done.type).toBe('done');
    expect(done).toMatchObject({ runtime: 'doubao' });

    expect(hub.snapshot(turn.id)?.accumulatedText).toBe('1+1 等于 2。');
    expect(userMessage.role).toBe('user');
    expect(store.getTurn(turn.id)?.status).toBe('completed');

    const messages = store.listMessages(conversation.id);
    expect(messages.map(m => m.role)).toEqual(['user', 'agent']);
    expect(messages[1]).toMatchObject({ content: '1+1 等于 2。', status: 'complete', runtime: 'doubao' });

    expect(store.listEvents(turn.id).map(e => e.kind)).toEqual(['thought', 'tool_call', 'tool_update']);
  });

  it('marks a crashed ACP turn failed and keeps the partial body', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('crash') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run' });
    const terminal = await settle(hub, turn.id);
    expect(terminal.type).toBe('error');

    expect(store.getTurn(turn.id)?.status).toBe('failed');
    const agent = store.listMessages(conversation.id).find(m => m.role === 'agent');
    expect(agent?.content).toBe('partial before crash');
    expect(agent?.status).toBe('failed');
  });

  it('persists a pending permission and publishes a permission card', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('permission') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const events: ChatStreamEvent[] = [];
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run a command' });
    const unsubscribe = hub.subscribe(turn.id, e => events.push(e));
    await new Promise(resolve => setImmediate(resolve));
    unsubscribe();

    const permission = events.find((e): e is Extract<ChatStreamEvent, { type: 'permission' }> => e.type === 'permission');
    expect(permission?.permissionId).toBe('perm-1');

    const persisted = store.listEvents(turn.id);
    expect(persisted.map(e => e.kind)).toContain('permission');
    expect(persisted.find(e => e.kind === 'permission')?.status).toBe('pending');
  });

  it('answers a pending permission and flips the stored event to answered', async () => {
    const { store, service } = makeService({ spawnImpl: fakeAcpSpawn('permission') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run a command' });

    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission' && e.status === 'pending'));

    const ok = service.answerPermission(turn.id, 'perm-1', 'selected', 'allow-once');
    expect(ok).toBe(true);

    const persisted = store.listEvents(turn.id).find(e => e.kind === 'permission');
    expect(persisted?.status).toBe('answered');
    expect(persisted?.answeredAt).toBeTruthy();
  });

  it('rejects answering an unknown permission or turn', async () => {
    const { store, service } = makeService({ spawnImpl: fakeAcpSpawn('permission') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run a command' });

    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission'));
    expect(service.answerPermission(turn.id, 'no-such-perm', 'selected')).toBe(false);
    expect(service.answerPermission('no-such-turn', 'perm-1', 'selected')).toBe(false);
  });

  it('falls back to the one-shot executor for a non-ACP runtime', async () => {
    const { store, hub, service } = makeService({
      oneShotExecutor: {
        run: async () => ({ output: '一次性回答', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 5, exitCode: 0, dir: '/tmp/x' }),
      },
    });
    const conversation = store.createConversation({ employeeId: 'auriga', runtimeId: 'auriga' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'hi' });
    const done = await settle(hub, turn.id);
    expect(done.type).toBe('done');
    expect(hub.snapshot(turn.id)?.accumulatedText).toBe('一次性回答');
    expect(store.getTurn(turn.id)?.status).toBe('completed');

    const agent = store.listMessages(conversation.id).find(m => m.role === 'agent');
    expect(agent).toMatchObject({ content: '一次性回答', runtime: 'auriga', status: 'complete' });
  });
});

describe('ChatTurnService.cancelTurn (M10b b1)', () => {
  it('cancels a running turn and settles it cancelled, not failed', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('hang') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'long answer' });
    const terminal = settle(hub, turn.id);
    await until(() => hub.snapshot(turn.id)?.accumulatedText === 'partial before stop');

    const result = service.cancelTurn(turn.id);
    expect(result.ok).toBe(true);
    // ① the stop is durable before the agent even acknowledges it.
    expect(store.getTurn(turn.id)?.cancelRequested).toBe(true);

    expect((await terminal).type).toBe('cancelled');
    expect(store.getTurn(turn.id)?.status).toBe('cancelled');

    const messages = store.listMessages(conversation.id);
    const agent = messages.find(m => m.role === 'agent');
    // The partial body stays on its row; the stop is a reason-only system row.
    expect(agent).toMatchObject({ content: 'partial before stop', status: 'cancelled' });
    expect(messages.some(m => m.role === 'system' && m.content === CANCELLED_TURN_NOTE)).toBe(true);
  });

  it('answers every pending permission with cancelled on the way out', async () => {
    const { store, service } = makeService({ spawnImpl: fakeAcpSpawn('permission') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run a command' });

    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission' && e.status === 'pending'));
    expect(service.cancelTurn(turn.id).ok).toBe(true);

    const permission = store.listEvents(turn.id).find(e => e.kind === 'permission');
    expect(permission?.status).toBe('cancelled');
    expect(permission?.answeredAt).toBeTruthy();
  });

  it('kills a wedged turn after the grace period instead of waiting forever', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('wedged'), cancelGraceMs: 20 });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'never answers' });
    const terminal = settle(hub, turn.id);
    await until(() => hub.snapshot(turn.id)?.accumulatedText === 'partial before stop');

    expect(service.cancelTurn(turn.id).ok).toBe(true);
    // The agent ignores session/cancel, so only the kill can end this - and the
    // turn must still read as cancelled rather than as a crash.
    expect((await terminal).type).toBe('cancelled');
    expect(store.getTurn(turn.id)?.status).toBe('cancelled');
  });

  it('refuses to cancel an unknown or already settled turn', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('streaming') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: '1+1' });
    await settle(hub, turn.id);

    expect(service.cancelTurn(turn.id)).toEqual({ ok: false, reason: 'not_running' });
    expect(service.cancelTurn('no-such-turn')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('drops the one-shot answer when the turn was stopped meanwhile', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const { store, hub, service } = makeService({
      oneShotExecutor: {
        run: async () => {
          await gate;
          return { output: '迟到的回答', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 5, exitCode: 0, dir: '/tmp/x' };
        },
      },
    });
    const conversation = store.createConversation({ employeeId: 'auriga', runtimeId: 'auriga' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'hi' });
    const terminal = settle(hub, turn.id);
    await new Promise(resolve => setImmediate(resolve));

    expect(service.cancelTurn(turn.id).ok).toBe(true);
    release?.();

    // The one-shot child cannot be interrupted, so its answer arrives anyway -
    // it must not be published or written as a completed turn.
    expect((await terminal).type).toBe('cancelled');
    expect(store.getTurn(turn.id)?.status).toBe('cancelled');
    expect(hub.snapshot(turn.id)?.accumulatedText).toBe('');
    const agent = store.listMessages(conversation.id).find(m => m.role === 'agent');
    expect(agent?.content).toBe('');
  });
});
