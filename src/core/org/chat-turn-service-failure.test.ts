import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MemoryChatStore, type AppendMessageInput, type Conversation, type UpdateTurnPatch } from './chat-store.js';
import { ChatTurnEventHub, type ChatStreamEvent } from './chat-stream.js';
import { TurnRegistry } from './chat-turn-lifecycle.js';
import { ChatEmployeeUnavailableError, ChatTurnService } from './chat-turn-service.js';
import type { ChatTurnExecutor } from './chat-turn-exec.js';
import type { Employee } from './roster.js';

/**
 * Two ways a turn used to outlive the thing that stopped it:
 *
 * - the employee was disabled after the conversation was created. The board
 *   refuses that employee (`requireAgentEmployee`); chat only filtered the
 *   employee *list*, so the old conversation kept answering.
 * - a store write threw while the turn was starting. The durable `running` row
 *   stayed for the life of the process: the conversation refused messages and
 *   deletion, the employee's concurrency slot stayed taken, and `stop` answered
 *   `not_running`.
 */

type Fault = (method: 'appendMessage' | 'updateTurn', input: unknown) => boolean;

/** A memory store that throws from the writes its fault list names, as a full disk would. */
class FaultyStore extends MemoryChatStore {
  readonly faults: Fault[] = [];

  private trip(method: 'appendMessage' | 'updateTurn', input: unknown): boolean {
    const index = this.faults.findIndex(fault => fault(method, input));
    if (index < 0) return false;
    this.faults.splice(index, 1);
    return true;
  }

  override appendMessage(input: AppendMessageInput) {
    if (this.trip('appendMessage', input)) throw new Error('SQLITE_FULL: database or disk is full');
    return super.appendMessage(input);
  }

  override updateTurn(id: string, patch: UpdateTurnPatch) {
    if (this.trip('updateTurn', { id, patch })) throw new Error('SQLITE_FULL: database or disk is full');
    return super.updateTurn(id, patch);
  }
}

const answer = { output: '一次性回答', runtime: 'auriga', requestedRuntime: 'auriga', durationMs: 1, exitCode: 0, dir: '/tmp/x' };

function makeService(): {
  store: FaultyStore;
  hub: ChatTurnEventHub;
  service: ChatTurnService;
  executor: { run: ReturnType<typeof vi.fn> };
} {
  const store = new FaultyStore();
  const hub = new ChatTurnEventHub();
  const executor = { run: vi.fn(async () => answer) };
  const service = new ChatTurnService({
    store,
    hub,
    registry: new TurnRegistry(),
    runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-')),
    defaultRuntime: 'doubao',
    oneShotExecutor: executor as unknown as ChatTurnExecutor,
  });
  return { store, hub, service, executor };
}

function agent(overrides: Partial<Employee> = {}): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    id: 'emp-1',
    organizationId: 'org-1',
    teamId: 'team-1',
    staffId: 'AAA1',
    name: 'Agent One',
    nameNorm: 'agent one',
    type: 'agent',
    status: 'active',
    profile: { runtimeId: 'auriga', concurrency: 1 },
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

const start = (
  service: ChatTurnService,
  conversation: Conversation,
  employee: Employee | undefined,
  userText: string,
): { turn: { id: string } } => service.startTurn({ conversation, employee, skills: [], history: [], userText });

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

describe('ChatTurnService employee availability', () => {
  it('refuses to start a turn for a disabled agent employee and leaves no turn behind', () => {
    const { store, service, executor } = makeService();
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });

    expect(() => start(service, conversation, agent({ status: 'disabled' }), 'hi')).toThrow(ChatEmployeeUnavailableError);

    expect(executor.run).not.toHaveBeenCalled();
    expect(store.listTurns(conversation.id)).toHaveLength(0);
    expect(service.hasRunningTurn(conversation.id)).toBe(false);
  });

  it('refuses a human employee even when the conversation names it', () => {
    const { store, service, executor } = makeService();
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });

    expect(() => start(service, conversation, agent({ type: 'human' }), 'hi')).toThrow(/not an agent \(human\)/);

    expect(executor.run).not.toHaveBeenCalled();
  });

  it('runs for an active agent employee', async () => {
    const { store, hub, service, executor } = makeService();
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });

    const { turn } = start(service, conversation, agent(), 'hi');

    expect((await settle(hub, turn.id)).type).toBe('done');
    expect(executor.run).toHaveBeenCalledTimes(1);
  });

  it('refuses to retry a turn once the employee is disabled', async () => {
    const { store, hub, service, executor } = makeService();
    // The real one-shot executor throws on a non-zero exit; mirror that shape.
    executor.run.mockRejectedValueOnce(Object.assign(new Error('runtime exited with code 1'), { kind: 'exit_error' }));
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });
    const { turn } = start(service, conversation, agent(), 'hi');
    expect((await settle(hub, turn.id)).type).toBe('error');
    expect(store.getTurn(turn.id)?.status).toBe('failed');

    expect(() => service.retryTurn(turn.id, { employee: agent({ status: 'disabled' }), skills: [] })).toThrow(
      ChatEmployeeUnavailableError,
    );

    expect(executor.run).toHaveBeenCalledTimes(1);
    // The refusal came before the reopen: the turn is still its old failed self.
    expect(store.getTurn(turn.id)?.status).toBe('failed');
    expect(service.hasRunningTurn(conversation.id)).toBe(false);
  });
});

describe('ChatTurnService when a store write fails under a starting turn', () => {
  const roleIs = (role: AppendMessageInput['role']) => (method: string, input: unknown): boolean =>
    method === 'appendMessage' && (input as AppendMessageInput).role === role;
  const userRow = roleIs('user');
  const agentRow = roleIs('agent');
  const systemRow = roleIs('system');

  it('settles the turn when its question row cannot be written', () => {
    const { store, service, hub, executor } = makeService();
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });
    store.faults.push(userRow);

    expect(() => start(service, conversation, undefined, 'hi')).toThrow(/disk is full/);

    const [turn] = store.listTurns(conversation.id);
    expect(turn?.status).toBe('failed');
    expect(store.listRunningTurns()).toHaveLength(0);
    expect(service.hasRunningTurn(conversation.id)).toBe(false);
    expect(hub.snapshot(turn!.id)?.terminal?.type).toBe('error');
    expect(executor.run).not.toHaveBeenCalled();
    expect(store.listMessages(conversation.id).some(m => m.role === 'system' && m.content.includes('这一轮没能启动'))).toBe(true);
    // Nothing is held: the conversation takes the next message.
    expect(() => start(service, conversation, undefined, 'again')).not.toThrow();
  });

  it('settles the turn and closes the stream when the attempt cannot be opened', async () => {
    const { store, service, hub } = makeService();
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });
    store.faults.push(agentRow);

    const { turn } = start(service, conversation, undefined, 'hi');
    const terminal = settle(hub, turn.id);

    expect((await terminal).type).toBe('error');
    expect(store.getTurn(turn.id)?.status).toBe('failed');
    expect(service.hasRunningTurn(conversation.id)).toBe(false);
    expect(service.cancelTurn(turn.id)).toEqual({ ok: false, reason: 'not_running' });
  });

  it('keeps nothing registered when even the settlement cannot be written, and lets a stop finish it', async () => {
    const { store, service, hub } = makeService();
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'auriga' });
    // The question row and the settlement's own system note both fail.
    store.faults.push(userRow, systemRow);

    expect(() => start(service, conversation, undefined, 'hi')).toThrow(/disk is full/);

    const [turn] = store.listTurns(conversation.id);
    // The row is still `running` (nothing could write), but the conversation is not locked.
    expect(turn?.status).toBe('running');
    expect(service.hasRunningTurn(conversation.id)).toBe(false);

    // Store healthy again: the operator's stop settles the orphan.
    const stopped = settle(hub, turn!.id);
    expect(service.cancelTurn(turn!.id).ok).toBe(true);
    expect((await stopped).type).toBe('cancelled');
    expect(store.getTurn(turn!.id)?.status).toBe('cancelled');
  });
});
