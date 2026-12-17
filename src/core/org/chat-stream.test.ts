import { describe, expect, it } from 'vitest';
import { MemoryChatStore, type ChatStore } from './chat-store.js';
import { ChatTurnEventHub, streamChatTurnEvents, type ChatStreamSocket } from './chat-stream.js';

function makeSocket(): { chunks: string[]; socket: ChatStreamSocket; state: { ended: boolean } } {
  const state = { chunks: [] as string[], ended: false };
  const socket: ChatStreamSocket = {
    writableEnded: false,
    destroyed: false,
    write(chunk: string): boolean {
      state.chunks.push(chunk);
      return true;
    },
    end(): void {
      state.ended = true;
    },
    destroy(): void {
      state.ended = true;
    },
    on(): unknown {
      return undefined;
    },
  };
  return { chunks: state.chunks, socket, state };
}

function parseEvents(chunks: string[]): { type: string; data: Record<string, unknown> }[] {
  const blocks = chunks.join('').split('\n\n');
  const events: { type: string; data: Record<string, unknown> }[] = [];
  for (const block of blocks) {
    let type = '';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) type = line.slice('event: '.length);
      else if (line.startsWith('data: ')) data += line.slice('data: '.length);
    }
    if (type && data) events.push({ type, data: JSON.parse(data) as Record<string, unknown> });
  }
  return events;
}

function setup(store?: ChatStore): { store: ChatStore; hub: ChatTurnEventHub } {
  return { store: store ?? new MemoryChatStore(), hub: new ChatTurnEventHub() };
}

describe('ChatTurnEventHub', () => {
  it('folds deltas into the snapshot and retains non-body events', () => {
    const { hub } = setup();
    hub.publish('t1', { type: 'delta', turnId: 't1', attempt: 1, text: '你' });
    hub.publish('t1', { type: 'delta', turnId: 't1', attempt: 1, text: '好' });
    hub.publish('t1', { type: 'thought', turnId: 't1', attempt: 1, text: 'thinking' });

    const snapshot = hub.snapshot('t1');
    expect(snapshot?.accumulatedText).toBe('你好');
    expect(snapshot?.events.map(e => e.type)).toEqual(['thought']);
    expect(snapshot?.terminal).toBeUndefined();
  });

  it('remembers the terminal event and delivers live deltas', () => {
    const { hub } = setup();
    const received: string[] = [];
    hub.subscribe('t1', event => received.push(event.type));
    hub.publish('t1', { type: 'delta', turnId: 't1', attempt: 1, text: 'a' });
    hub.publish('t1', { type: 'done', turnId: 't1', attempt: 1 });
    expect(received).toEqual(['delta', 'done']);
    expect(hub.snapshot('t1')?.terminal?.type).toBe('done');
    expect(hub.snapshot('t1')?.accumulatedText).toBe('a');
  });
});

describe('streamChatTurnEvents', () => {
  it('streams a snapshot then live deltas and closes on done', () => {
    const { store, hub } = setup();
    const conversation = store.createConversation({ employeeId: 'e1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'e1', runtime: 'doubao', requestedRuntime: 'doubao' });
    hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: 1, text: '前半' });

    const { chunks, socket, state } = makeSocket();
    streamChatTurnEvents(socket, { turnId: turn.id, store, hub });

    let events = parseEvents(chunks);
    expect(events[0]).toMatchObject({ type: 'status', data: { snapshot: '前半', status: 'running' } });

    hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: 1, text: '后半' });
    hub.publish(turn.id, { type: 'done', turnId: turn.id, attempt: 1, durationMs: 12 });

    events = parseEvents(chunks);
    expect(events.map(e => e.type)).toEqual(['status', 'delta', 'done']);
    expect(events[1]?.data).toMatchObject({ text: '后半' });
    expect(state.ended).toBe(true);
  });

  it('replays non-body events between the snapshot and the live tail', () => {
    const { store, hub } = setup();
    const conversation = store.createConversation({ employeeId: 'e1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'e1', runtime: 'doubao', requestedRuntime: 'doubao' });
    hub.publish(turn.id, { type: 'delta', turnId: turn.id, attempt: 1, text: 'x' });
    hub.publish(turn.id, { type: 'tool_call', turnId: turn.id, attempt: 1, toolCallId: 'call_1', status: 'pending' });
    hub.publish(turn.id, { type: 'permission', turnId: turn.id, attempt: 1, permissionId: 'perm_1', toolCallId: 'call_1', options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }] });

    const { chunks, socket } = makeSocket();
    streamChatTurnEvents(socket, { turnId: turn.id, store, hub });

    const events = parseEvents(chunks);
    expect(events.map(e => e.type)).toEqual(['status', 'tool_call', 'permission']);
    expect(events[0]?.data).toMatchObject({ snapshot: 'x' });
    expect(events[2]?.data).toMatchObject({ permissionId: 'perm_1' });
  });

  it('reconstructs a terminal turn from the store when the hub is empty', () => {
    const store = new MemoryChatStore();
    const hub = new ChatTurnEventHub();
    const conversation = store.createConversation({ employeeId: 'e1', runtimeId: 'doubao' });
    const turn = store.createTurn({ conversationId: conversation.id, employeeId: 'e1', runtime: 'doubao', requestedRuntime: 'doubao' });
    store.appendMessage({ conversationId: conversation.id, role: 'agent', content: '完整回答', turnId: turn.id, status: 'complete', runtime: 'doubao' });
    store.updateTurn(turn.id, { status: 'completed', endedAt: new Date().toISOString() });

    const { chunks, socket, state } = makeSocket();
    streamChatTurnEvents(socket, { turnId: turn.id, store, hub });

    const events = parseEvents(chunks);
    expect(events.map(e => e.type)).toEqual(['status', 'done']);
    expect(events[0]?.data).toMatchObject({ snapshot: '完整回答', status: 'completed' });
    expect(events[1]?.type).toBe('done');
    expect(state.ended).toBe(true);
  });
});
