import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MemoryChatStore, type ChatMessage, type ChatStore, type Conversation } from './chat-store.js';
import { ChatTurnEventHub, type ChatStreamEvent } from './chat-stream.js';
import { TurnRegistry, CANCELLED_TURN_NOTE, reconcileInterruptedTurns } from './chat-turn-lifecycle.js';
import { ChatTurnService, ChatQueueFullError, ChatTurnInProgressError, ChatConcurrencyLimitError } from './chat-turn-service.js';
import type { ChatTurnExecutor } from './chat-turn-exec.js';
import type { Employee } from './roster.js';
import type { ChatProjectionContext } from './chat-turn-contracts.js';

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
      write(chunk: Buffer, _encoding, callback) {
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

function makeService(overrides: {
  spawnImpl?: typeof import('node:child_process').spawn;
  oneShotExecutor?: ChatTurnExecutor;
  cancelGraceMs?: number;
  maxRunningTurns?: number;
  maxRunningTurnsPerEmployee?: number;
  agentQueueLimit?: number;
  resolveEmployee?: (employeeId: string) => Employee | undefined;
  resolveProjectionContext?: (conversation: Conversation, employeeId: string) => ChatProjectionContext | undefined;
  projectionMaxChars?: number;
  projectionWindowLimit?: number;
} = {}): {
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

function agentEmployee(id: string, runtimeId = 'doubao'): Employee {
  return {
    format: 'zeus-employee', version: 1, id, organizationId: 'org-1', staffId: id,
    name: id, nameNorm: id, type: 'agent', status: 'active',
    profile: { runtimeId, skills: [] },
    createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z',
  };
}

/**
 * M10b b2: one spawn per attempt, so a retried turn can face a different fake
 * agent than the attempt that failed (the retry path must not depend on the
 * first attempt's script).
 */
function sequenceSpawn(scenarios: Scenario[]): typeof import('node:child_process').spawn {
  const impls = scenarios.map(scenario => fakeAcpSpawn(scenario));
  let index = 0;
  return ((command: string, args: string[], options: Record<string, unknown>) => {
    const impl = impls[Math.min(index, impls.length - 1)]!;
    index += 1;
    return impl(command, args, options);
  }) as unknown as typeof import('node:child_process').spawn;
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

describe('ChatTurnService.startTurn idempotency (M10b b3)', () => {
  it('answers a repeated client request with the same turn and runs nothing twice', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('streaming') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const first = service.startTurn({ conversation, skills: [], history: [], userText: '1+1', clientRequestId: 'req-1' });
    const terminal = settle(hub, first.turn.id);
    const second = service.startTurn({ conversation, skills: [], history: [], userText: '1+1', clientRequestId: 'req-1' });
    await terminal;

    expect(second.duplicate).toBe(true);
    expect(second.turn.id).toBe(first.turn.id);
    expect(second.userMessage.id).toBe(first.userMessage.id);
    // One question, one answer: the repeat must not have opened an attempt.
    const messages = store.listMessages(conversation.id);
    expect(messages.filter(m => m.role === 'user')).toHaveLength(1);
    expect(messages.filter(m => m.role === 'agent')).toHaveLength(1);
    expect(store.getTurn(first.turn.id)?.attemptCount).toBe(1);
  });

  it('replays a repeat while the first turn is still running instead of refusing it', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('hang') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const first = service.startTurn({ conversation, skills: [], history: [], userText: 'run', clientRequestId: 'req-2' });
    await until(() => hub.snapshot(first.turn.id)?.accumulatedText === 'partial before stop');

    // A plain second submit would hit the single-flight gate; the same key must not.
    expect(() => service.startTurn({ conversation, skills: [], history: [], userText: 'run' })).toThrow(ChatTurnInProgressError);
    const repeat = service.startTurn({ conversation, skills: [], history: [], userText: 'run', clientRequestId: 'req-2' });
    expect(repeat.duplicate).toBe(true);
    expect(repeat.turn.id).toBe(first.turn.id);
    expect(store.getTurn(first.turn.id)?.status).toBe('running');
  });

  it('runs a triggered turn against an existing human message without adding a duplicate user row', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('streaming') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const trigger = store.appendMessage({
      conversationId: conversation.id, role: 'user', senderKind: 'human', senderEmployeeId: 'human-a',
      content: '触发消息',
    });

    const started = service.startTurn({
      conversation,
      skills: [],
      history: store.listMessages(conversation.id),
      userText: trigger.content,
      appendUserMessage: false,
      triggerMessageId: trigger.id,
      triggerPolicy: 'mention',
    });
    expect(started.userMessage.id).toBe(trigger.id);
    expect(store.getTurn(started.turn.id)).toMatchObject({ triggerMessageId: trigger.id, triggerPolicy: 'mention' });
    await settle(hub, started.turn.id);
    expect(store.listMessages(conversation.id).filter(item => item.role === 'user')).toHaveLength(1);

    const agentMessage = store.appendMessage({
      conversationId: conversation.id, role: 'agent', senderKind: 'agent', senderEmployeeId: 'doubao', content: '答复',
    });
    expect(() => service.startTurn({
      conversation,
      skills: [],
      history: store.listMessages(conversation.id),
      userText: agentMessage.content,
      appendUserMessage: false,
      triggerMessageId: agentMessage.id,
      triggerPolicy: 'reply',
    })).toThrow(/agent messages cannot trigger/);
  });

  it('scopes the key to the conversation and refuses to replay a turn without its question', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('streaming') });
    const first = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const other = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const a = service.startTurn({ conversation: first, skills: [], history: [], userText: 'a', clientRequestId: 'req-3' });
    const terminalA = settle(hub, a.turn.id);
    const b = service.startTurn({ conversation: other, skills: [], history: [], userText: 'b', clientRequestId: 'req-3' });
    const terminalB = settle(hub, b.turn.id);
    expect(b.duplicate).toBeUndefined();
    expect(b.turn.id).not.toBe(a.turn.id);
    await terminalA;
    await terminalB;

    // A row whose question never landed cannot be replayed, and creating a
    // second turn under the same key would break the unique index.
    const orphanConversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const orphan = store.createTurn({
      conversationId: orphanConversation.id,
      employeeId: 'doubao',
      runtime: 'doubao',
      clientRequestId: 'req-4',
    });
    expect(orphan.clientRequestId).toBe('req-4');
    expect(() =>
      service.startTurn({ conversation: orphanConversation, skills: [], history: [], userText: 'x', clientRequestId: 'req-4' }),
    ).toThrow(/has no user row/);
  });
});

describe('ChatTurnService concurrency caps (M10b b5)', () => {
  it('refuses a new turn when the global cap is full and leaves no row behind', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('hang'), maxRunningTurns: 1 });
    const first = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const other = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const running = service.startTurn({ conversation: first, skills: [], history: [], userText: 'a' });
    await until(() => hub.snapshot(running.turn.id)?.accumulatedText === 'partial before stop');

    let thrown: unknown;
    try {
      service.startTurn({ conversation: other, skills: [], history: [], userText: 'b' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ChatConcurrencyLimitError);
    expect(thrown).toMatchObject({ scope: 'global', limit: 1, running: 1 });
    // Nothing is queued and nothing is written: the refused turn leaves no trace.
    expect(store.listTurns(other.id)).toEqual([]);
    expect(store.listMessages(other.id)).toEqual([]);
  });

  it('caps per employee and leaves another employee free', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('hang'), maxRunningTurnsPerEmployee: 1 });
    const doubaoA = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const doubaoB = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    // Same runtime, different employee: the cap counts employees, not runtimes.
    const codebuddy = store.createConversation({ employeeId: 'codebuddy', runtimeId: 'doubao' });

    const running = service.startTurn({ conversation: doubaoA, skills: [], history: [], userText: 'a' });
    await until(() => hub.snapshot(running.turn.id)?.accumulatedText === 'partial before stop');

    expect(() => service.startTurn({ conversation: doubaoB, skills: [], history: [], userText: 'b' }))
      .toThrow(ChatConcurrencyLimitError);
    const second = service.startTurn({ conversation: codebuddy, skills: [], history: [], userText: 'c' });
    expect(second.turn.status).toBe('running');
    expect(store.listRunningTurns()).toHaveLength(2);
  });

  it('frees the slot once a turn settles and stays unlimited by default', async () => {
    const { store, hub, service } = makeService({ spawnImpl: sequenceSpawn(['streaming', 'streaming']), maxRunningTurns: 1 });
    const first = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const other = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const running = service.startTurn({ conversation: first, skills: [], history: [], userText: 'a' });
    expect((await settle(hub, running.turn.id)).type).toBe('done');

    const second = service.startTurn({ conversation: other, skills: [], history: [], userText: 'b' });
    expect((await settle(hub, second.turn.id)).type).toBe('done');

    // No cap configured: two conversations may run at once.
    const unlimited = makeService({ spawnImpl: fakeAcpSpawn('hang') });
    const a = unlimited.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const b = unlimited.store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    unlimited.service.startTurn({ conversation: a, skills: [], history: [], userText: 'a' });
    unlimited.service.startTurn({ conversation: b, skills: [], history: [], userText: 'b' });
    expect(unlimited.store.listRunningTurns()).toHaveLength(2);
  });

  it('counts a retry as a new running turn', async () => {
    const { store, hub, service } = makeService({ spawnImpl: sequenceSpawn(['crash', 'hang']), maxRunningTurns: 1 });
    const first = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const other = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const failed = service.startTurn({ conversation: first, skills: [], history: [], userText: 'a' });
    expect((await settle(hub, failed.turn.id)).type).toBe('error');

    const running = service.startTurn({ conversation: other, skills: [], history: [], userText: 'b' });
    await until(() => hub.snapshot(running.turn.id)?.accumulatedText === 'partial before stop');

    // The failed turn is retryable, but a retry would put a second turn into
    // `running` while the cap is full.
    expect(() => service.retryTurn(failed.turn.id, { skills: [] })).toThrow(ChatConcurrencyLimitError);
    expect(store.getTurn(failed.turn.id)?.status).toBe('failed');
  });
});

describe('ChatTurnService.retryTurn (M10b b2)', () => {
  it('runs a cancelled turn again on a new attempt without asking twice', async () => {
    const { store, hub, service } = makeService({ spawnImpl: sequenceSpawn(['hang', 'streaming']) });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: '1+1 等于几' });
    const stopped = settle(hub, turn.id);
    await until(() => hub.snapshot(turn.id)?.accumulatedText === 'partial before stop');
    expect(service.cancelTurn(turn.id).ok).toBe(true);
    expect((await stopped).type).toBe('cancelled');

    // Subscribe before the retry so the new terminal event cannot be missed.
    const retried = settle(hub, turn.id);
    expect(service.retryTurn(turn.id, { skills: [] }).ok).toBe(true);

    // The reopened turn must not carry the previous attempt's outcome.
    expect(store.getTurn(turn.id)).toMatchObject({ status: 'running', cancelRequested: false });
    expect(store.getTurn(turn.id)?.endedAt).toBeUndefined();
    expect(store.getTurn(turn.id)?.failureKind).toBeUndefined();

    expect((await retried).type).toBe('done');
    expect(store.getTurn(turn.id)).toMatchObject({ status: 'completed', attemptCount: 2 });

    const messages = store.listMessages(conversation.id);
    // One question only: a retry re-runs the turn, it never appends a user row.
    expect(messages.filter(m => m.role === 'user')).toHaveLength(1);
    const agents = messages.filter(m => m.role === 'agent');
    // The stopped attempt keeps its partial body as history; the retry answers
    // on a fresh agent row.
    expect(agents.map(m => m.attempt)).toEqual([1, 2]);
    expect(agents[0]).toMatchObject({ content: 'partial before stop', status: 'cancelled' });
    expect(agents[1]).toMatchObject({ content: '1+1 等于 2。', status: 'complete' });
    expect(store.listTurnAttempts(turn.id).map(a => a.attempt)).toEqual([1, 2]);
  });

  it('retries a failed turn and clears the old failure on the way out', async () => {
    const { store, hub, service } = makeService({ spawnImpl: sequenceSpawn(['crash', 'streaming']) });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run' });
    expect((await settle(hub, turn.id)).type).toBe('error');
    expect(store.getTurn(turn.id)?.failureKind).toBeTruthy();

    const retried = settle(hub, turn.id);
    expect(service.retryTurn(turn.id, { skills: [] }).ok).toBe(true);
    expect((await retried).type).toBe('done');
    expect(store.getTurn(turn.id)).toMatchObject({ status: 'completed', attemptCount: 2 });
    expect(store.getTurn(turn.id)?.failureKind).toBeUndefined();
  });

  it('reuses the original question and keeps the previous attempt as history', async () => {
    const seen: { userText: string; history: { role: string; attempt?: number; content: string }[] }[] = [];
    let failFirst = true;
    const { store, hub, service } = makeService({
      oneShotExecutor: {
        run: async input => {
          seen.push({
            userText: input.userText,
            history: input.history.map(m => ({ role: m.role, content: m.content, ...(m.attempt !== undefined ? { attempt: m.attempt } : {}) })),
          });
          if (failFirst) throw new Error('boom');
          return { output: '第二次答上来了', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 5, exitCode: 0, dir: '/tmp/x' };
        },
      },
    });
    const conversation = store.createConversation({ employeeId: 'auriga', runtimeId: 'auriga' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: '帮我建一张卡' });
    expect((await settle(hub, turn.id)).type).toBe('error');
    failFirst = false;

    const retried = settle(hub, turn.id);
    expect(service.retryTurn(turn.id, { skills: [] }).ok).toBe(true);
    expect((await retried).type).toBe('done');

    expect(seen[1]?.userText).toBe('帮我建一张卡');
    // The question travels as `userText`; replaying it as history would ask twice.
    expect(seen[1]?.history.some(m => m.role === 'user')).toBe(false);
    expect(seen[1]?.history.some(m => m.role === 'agent' && m.attempt === 1)).toBe(true);
    expect(store.listMessages(conversation.id).filter(m => m.role === 'user')).toHaveLength(1);
  });

  it('refuses a completed turn, an unknown turn and a turn whose question row is gone', async () => {
    const { store, hub, service } = makeService({ spawnImpl: fakeAcpSpawn('streaming') });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: '1+1' });
    await settle(hub, turn.id);
    expect(service.retryTurn(turn.id, { skills: [] })).toEqual({ ok: false, reason: 'not_retryable' });
    expect(service.retryTurn('no-such-turn', { skills: [] })).toEqual({ ok: false, reason: 'not_found' });

    const orphan = store.createTurn({ conversationId: conversation.id, employeeId: 'doubao', runtime: 'doubao' });
    store.updateTurn(orphan.id, { status: 'failed', failureKind: 'exit_error' });
    expect(service.retryTurn(orphan.id, { skills: [] })).toEqual({ ok: false, reason: 'prompt_missing' });
  });

  it('refuses to retry while the conversation already has a turn running', async () => {
    const { store, hub, service } = makeService({ spawnImpl: sequenceSpawn(['crash', 'hang']) });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'first' });
    expect((await settle(hub, turn.id)).type).toBe('error');

    const second = service.startTurn({ conversation, skills: [], history: [], userText: 'second' });
    await until(() => hub.snapshot(second.turn.id)?.accumulatedText === 'partial before stop');

    // Single-flight is a conversation rule: the retry must not race the new turn.
    expect(service.retryTurn(turn.id, { skills: [] })).toEqual({ ok: false, reason: 'in_progress' });
    expect(store.getTurn(turn.id)?.status).toBe('failed');
  });
});

describe('ChatTurnService task-group FIFO queue (CHAT-TG-04)', () => {
  const taskGroup = (store: ChatStore) =>
    store.createConversation({ employeeId: '', kind: 'task_group', organizationId: 'org-1', runtimeId: '' });
  const trigger = (store: ChatStore, conversationId: string, content: string) =>
    store.appendMessage({ conversationId, role: 'user', senderKind: 'human', senderEmployeeId: 'human-a', content });

  it('allows different agents to run concurrently and drains one agent FIFO', async () => {
    const { store, hub, service } = makeService({
      spawnImpl: sequenceSpawn(['hang', 'streaming', 'streaming', 'streaming']),
      resolveEmployee: id => agentEmployee(id),
    });
    const conversation = taskGroup(store);
    const m1 = trigger(store, conversation.id, 'm1');
    const m2 = trigger(store, conversation.id, 'm2');
    const m3 = trigger(store, conversation.id, 'm3');
    const m4 = trigger(store, conversation.id, 'm4');
    const agent1 = agentEmployee('agent-1');
    const agent2 = agentEmployee('agent-2');
    const start = (message: ChatMessage, employee: Employee) => service.startTurn({
      conversation, employee, skills: [], history: store.listMessages(conversation.id),
      userText: message.content, appendUserMessage: false, triggerMessageId: message.id,
      triggerPolicy: 'mention', runtimeId: 'doubao',
    });

    const first = start(m1, agent1);
    const second = start(m2, agent1);
    const third = start(m3, agent1);
    const other = start(m4, agent2);
    expect(first.turn.status).toBe('running');
    expect(second).toMatchObject({ queued: true, turn: { status: 'queued', triggerPolicy: 'mention' } });
    expect(third.turn.status).toBe('queued');
    expect(other.turn.status).toBe('running');

    const firstTerminal = settle(hub, first.turn.id);
    const secondTerminal = settle(hub, second.turn.id);
    const thirdTerminal = settle(hub, third.turn.id);
    const otherTerminal = settle(hub, other.turn.id);
    await until(() => hub.snapshot(first.turn.id)?.accumulatedText === 'partial before stop');
    expect(service.cancelTurn(first.turn.id).ok).toBe(true);
    expect((await firstTerminal).type).toBe('cancelled');
    expect(store.getTurn(second.turn.id)?.status).toBe('running');
    expect(store.getTurn(third.turn.id)?.status).toBe('queued');
    await Promise.all([secondTerminal, thirdTerminal, otherTerminal]);
    expect(store.getTurn(second.turn.id)?.status).toBe('completed');
    expect(store.getTurn(third.turn.id)?.status).toBe('completed');
    expect(store.getTurn(other.turn.id)?.status).toBe('completed');
    expect(store.listMessages(conversation.id).filter(message => message.role === 'user')).toHaveLength(4);
  });

  it('bounds active plus queued triggers at five and rejects the sixth with AGENT_QUEUE_FULL', async () => {
    const { store, hub, service } = makeService({
      spawnImpl: fakeAcpSpawn('hang'),
      resolveEmployee: id => agentEmployee(id),
    });
    const conversation = taskGroup(store);
    const agent = agentEmployee('agent-1');
    const accepted: ReturnType<ChatTurnService['startTurn']>[] = [];
    for (let index = 0; index < 5; index += 1) {
      const message = trigger(store, conversation.id, `m${index}`);
      accepted.push(service.startTurn({
        conversation, employee: agent, skills: [], history: store.listMessages(conversation.id),
        userText: message.content, appendUserMessage: false, triggerMessageId: message.id,
        triggerPolicy: 'mention', runtimeId: 'doubao',
      }));
    }
    expect(accepted[0]!.turn.status).toBe('running');
    expect(accepted.slice(1).every(item => item.turn.status === 'queued')).toBe(true);

    const extra = trigger(store, conversation.id, 'overflow');
    let overflow: unknown;
    try {
      service.startTurn({
        conversation, employee: agent, skills: [], history: store.listMessages(conversation.id),
        userText: extra.content, appendUserMessage: false, triggerMessageId: extra.id,
        triggerPolicy: 'mention', runtimeId: 'doubao',
      });
    } catch (error) {
      overflow = error;
    }
    expect(overflow).toBeInstanceOf(ChatQueueFullError);
    expect((overflow as ChatQueueFullError).code).toBe('AGENT_QUEUE_FULL');
    expect((overflow as ChatQueueFullError).limit).toBe(5);
    expect(store.listQueuedTurns(conversation.id, 'agent-1')).toHaveLength(4);

    // Cancelling a queued turn frees a FIFO slot without touching the runner.
    expect(service.cancelTurn(accepted[1]!.turn.id).ok).toBe(true);
    expect(store.getTurn(accepted[1]!.turn.id)?.status).toBe('cancelled');
    const nextMessage = trigger(store, conversation.id, 'after-cancel');
    const next = service.startTurn({
      conversation, employee: agent, skills: [], history: store.listMessages(conversation.id),
      userText: nextMessage.content, appendUserMessage: false, triggerMessageId: nextMessage.id,
      triggerPolicy: 'mention', runtimeId: 'doubao',
    });
    expect(next.queued).toBe(true);
    expect(store.listQueuedTurns(conversation.id, 'agent-1')).toHaveLength(4);

    for (const item of [...accepted.slice(2).map(entry => entry.turn.id), next.turn.id]) {
      expect(service.cancelTurn(item).ok).toBe(true);
    }
    const terminal = settle(hub, accepted[0]!.turn.id);
    expect(service.cancelTurn(accepted[0]!.turn.id).ok).toBe(true);
    await terminal;
  });

  it('keeps queued turns after restart, reconciles running, and resumes FIFO', async () => {
    const store = new MemoryChatStore();
    const hub = new ChatTurnEventHub();
    const conversation = taskGroup(store);
    const m1 = trigger(store, conversation.id, 'before restart');
    const m2 = trigger(store, conversation.id, 'queued before restart');
    const running = store.createTurn({
      conversationId: conversation.id, employeeId: 'agent-1', status: 'running', runtime: 'doubao',
      triggerMessageId: m1.id, triggerPolicy: 'mention',
    });
    const queued = store.createTurn({
      conversationId: conversation.id, employeeId: 'agent-1', status: 'queued', runtime: 'doubao',
      triggerMessageId: m2.id, triggerPolicy: 'mention',
    });

    expect(reconcileInterruptedTurns(store)).toBe(1);
    expect(store.getTurn(running.id)?.status).toBe('interrupted');
    expect(store.getTurn(queued.id)?.status).toBe('queued');

    const service = new ChatTurnService({
      store, hub, registry: new TurnRegistry(),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-')),
      defaultRuntime: 'doubao',
      spawnImpl: fakeAcpSpawn('streaming'),
      resolveEmployee: id => id === 'agent-1' ? agentEmployee(id) : undefined,
    });
    const terminal = settle(hub, queued.id);
    expect(service.recoverQueuedTurns()).toBe(1);
    expect((await terminal).type).toBe('done');
    expect(store.getTurn(queued.id)?.status).toBe('completed');
  });

  it('drops a cancelled turn late answer before the queued turn writes its own row', async () => {
    let releaseFirst: (() => void) | undefined;
    const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
    let calls = 0;
    const { store, hub, service } = makeService({
      oneShotExecutor: {
        run: async () => {
          calls += 1;
          if (calls === 1) {
            await gate;
            return { output: '迟到的回答', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 5, exitCode: 0, dir: '/tmp/x' };
          }
          return { output: '新回答', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 5, exitCode: 0, dir: '/tmp/x' };
        },
      },
      resolveEmployee: id => agentEmployee(id, 'auriga'),
    });
    const conversation = taskGroup(store);
    const m1 = trigger(store, conversation.id, 'first');
    const m2 = trigger(store, conversation.id, 'second');
    const agent = agentEmployee('agent-1', 'auriga');
    const first = service.startTurn({
      conversation, employee: agent, skills: [], history: store.listMessages(conversation.id),
      userText: m1.content, appendUserMessage: false, triggerMessageId: m1.id,
      triggerPolicy: 'mention', runtimeId: 'auriga',
    });
    await new Promise(resolve => setImmediate(resolve));
    const second = service.startTurn({
      conversation, employee: agent, skills: [], history: store.listMessages(conversation.id),
      userText: m2.content, appendUserMessage: false, triggerMessageId: m2.id,
      triggerPolicy: 'mention', runtimeId: 'auriga',
    });
    expect(second.queued).toBe(true);
    const firstTerminal = settle(hub, first.turn.id);
    const secondTerminal = settle(hub, second.turn.id);
    expect(service.cancelTurn(first.turn.id).ok).toBe(true);
    releaseFirst?.();
    expect((await firstTerminal).type).toBe('cancelled');
    expect((await secondTerminal).type).toBe('done');

    const messages = store.listMessages(conversation.id);
    expect(messages.find(message => message.turnId === first.turn.id && message.role === 'agent')?.content).toBe('');
    expect(messages.find(message => message.turnId === second.turn.id && message.role === 'agent')?.content).toBe('新回答');
    expect(hub.snapshot(first.turn.id)?.accumulatedText).toBe('');
  });
});


describe('ChatTurnService task-group context projection (CHAT-TG-05)', () => {
  const taskGroup = (store: ChatStore) =>
    store.createConversation({ employeeId: '', kind: 'task_group', organizationId: 'org-1', runtimeId: '' });
  const human = (store: ChatStore, conversationId: string, content: string, mentionEmployeeIds?: string[]) =>
    store.appendMessage({
      conversationId, role: 'user', senderKind: 'human', senderEmployeeId: 'human-a', content,
      ...(mentionEmployeeIds ? { mentionEmployeeIds } : {}),
    });

  it('projects task-group context, persists the manifest, and never hands raw history to the executor', async () => {
    const seen: Array<{ projectionText?: string | undefined; historyLength: number; userText: string }> = [];
    const { store, hub, service } = makeService({
      resolveProjectionContext: () => ({
        anchor: {
          kind: 'board_card', objectId: 'b-001', title: '实现上下文投影', status: 'in_progress',
          organizationId: 'org-1', acceptance: '相同输入得到相同投影', constraints: '不得读取其他会话',
        },
        participants: [
          { employeeId: 'human-a', name: '张三', staffId: 'tst1', type: 'human', role: 'owner' },
          { employeeId: 'agent-1', name: 'Agent One', staffId: 'tst2', type: 'agent', role: 'agent', policy: 'mention' },
        ],
        workspace: { kind: 'private', label: '任务群临时工作区', permissionMode: 'ask', allowedTools: ['read_file'] },
      }),
      oneShotExecutor: {
        run: async (input) => {
          seen.push({ projectionText: input.projectionText, historyLength: input.history.length, userText: input.userText });
          return { output: '投影回答', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 1, exitCode: 0, dir: '/tmp/x' };
        },
      },
    });
    const conversation = taskGroup(store);
    const contextHuman = human(store, conversation.id, '窗口内背景消息');
    const streaming = store.appendMessage({
      conversationId: conversation.id, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-2',
      status: 'streaming', content: '其他 agent 的未完成推理内容',
    });
    const trigger = human(store, conversation.id, '@agent-1 请开始任务', ['agent-1']);
    const dmConversation = store.createConversation({ employeeId: 'agent-1', kind: 'human_dm', runtimeId: 'auriga' });
    const dmMessage = human(store, dmConversation.id, 'Human DM 私密消息');
    const agent = agentEmployee('agent-1', 'auriga');
    const { turn } = service.startTurn({
      conversation, employee: agent, skills: [],
      history: [dmMessage, contextHuman, streaming, trigger],
      userText: trigger.content, appendUserMessage: false, triggerMessageId: trigger.id,
      triggerPolicy: 'mention', runtimeId: 'auriga',
    });
    expect((await settle(hub, turn.id)).type).toBe('done');

    expect(seen).toHaveLength(1);
    expect(seen[0]?.historyLength).toBe(0);
    expect(seen[0]?.userText).toBe('@agent-1 请开始任务');
    expect(seen[0]?.projectionText).toContain('实现上下文投影');
    expect(seen[0]?.projectionText).toContain('相同输入得到相同投影');
    expect(seen[0]?.projectionText).toContain('张三');
    expect(seen[0]?.projectionText).toContain(contextHuman.id);
    expect(seen[0]?.projectionText).not.toContain('Human DM 私密消息');
    expect(seen[0]?.projectionText).not.toContain('未完成推理内容');
    expect(seen[0]?.projectionText).not.toContain(trigger.id);

    const persisted = store.getTurn(turn.id);
    expect(persisted?.projectionVersion).toBe('chat-context-projection-v1');
    const manifest = JSON.parse(persisted?.projectionJson ?? '{}') as {
      includedMessageIds: string[];
      excluded: Array<{ reason: string; messageId?: string }>;
      included: Array<{ kind: string; ref: string }>;
      watermark: { usedChars: number; maxChars: number };
    };
    expect(manifest.includedMessageIds).toEqual([contextHuman.id, trigger.id]);
    expect(manifest.excluded).toContainEqual({ reason: 'agent_reasoning', messageId: streaming.id });
    expect(manifest.included).toContainEqual({ kind: 'task_anchor', ref: 'task:board_card:b-001' });
    expect(manifest.included).toContainEqual({ kind: 'message', ref: trigger.id, messageId: trigger.id, source: 'trigger' });
    expect(manifest.watermark.usedChars).toBeLessThanOrEqual(manifest.watermark.maxChars);
  });

  it('opens a fresh ACP generation for every task-group turn instead of resuming a shared session', async () => {
    const { store, hub, service } = makeService({
      spawnImpl: sequenceSpawn(['streaming', 'streaming']),
      resolveProjectionContext: () => ({
        anchor: { kind: 'org_task', objectId: 'task-1', title: '组织任务', status: 'pending', organizationId: 'org-1' },
        participants: [{ employeeId: 'agent-1', name: 'Agent One', staffId: 'tst2', type: 'agent', role: 'agent' }],
      }),
    });
    const conversation = taskGroup(store);
    const firstTrigger = human(store, conversation.id, '第一问');
    const secondTrigger = human(store, conversation.id, '第二问');
    const agent = agentEmployee('agent-1');
    const start = (trigger: ChatMessage) => service.startTurn({
      conversation, employee: agent, skills: [], history: [], userText: trigger.content,
      appendUserMessage: false, triggerMessageId: trigger.id, triggerPolicy: 'mention', runtimeId: 'doubao',
    });
    const first = start(firstTrigger);
    expect((await settle(hub, first.turn.id)).type).toBe('done');
    const afterFirst = store.listSessionGenerations(conversation.id);
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]).toMatchObject({ kind: 'new' });
    expect(afterFirst[0]?.closedAt).toBeUndefined();

    const second = start(secondTrigger);
    expect((await settle(hub, second.turn.id)).type).toBe('done');
    const afterSecond = store.listSessionGenerations(conversation.id);
    expect(afterSecond).toHaveLength(2);
    expect(afterSecond[0]?.closedReason).toBe('projection_boundary');
    expect(afterSecond[0]?.closedAt).toBeDefined();
    expect(afterSecond[1]).toMatchObject({ kind: 'new' });
    expect(store.getTurn(first.turn.id)?.projectionVersion).toBe('chat-context-projection-v1');
    expect(store.getTurn(second.turn.id)?.projectionVersion).toBe('chat-context-projection-v1');
  });
});
