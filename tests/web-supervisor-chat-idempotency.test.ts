import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * T0-M10b b3 (frontend half of idempotency): every send carries a client
 * request id, the same draft reuses its id across a retry, and a new draft gets
 * a new id — so a double submit or a re-send after a network error reaches the
 * server with the same key and comes back as the turn that already exists.
 *
 * `chatClientRequestId` and `sendChat` are evaluated for real out of the page
 * script, so a change to the send body or to the draft lifecycle fails here.
 */
const HTML = readSupervisorHtml();
const SCRIPT = HTML.slice(HTML.indexOf('// I18N-RES-END'));

function sendBlock(): string {
  const begin = SCRIPT.indexOf('function chatClientRequestId(content) {');
  const end = SCRIPT.indexOf('// ===== Slash skill menu (T0-M9c) =====', begin);
  expect(begin, 'chatClientRequestId not found').toBeGreaterThan(-1);
  expect(end, 'send block end marker not found').toBeGreaterThan(begin);
  return SCRIPT.slice(begin, end);
}

interface SendSandbox {
  state: {
    chatConversationId: string | null;
    chatEmployeeId: string | null;
    chatPendingSkills: { id: string }[];
    chatSendingByConversation: Record<string, string>;
    chatDraftRequest: { content: string; id: string } | null;
    chatMessages: { id: string; role?: string; content?: string }[];
  };
  sendChat: () => Promise<void>;
  chatClientRequestId: (content: string) => string;
}

function loadSend(options: {
  api: (method: string, path: string, body: unknown) => Promise<unknown>;
  value?: string;
  crypto?: boolean;
}) {
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const toasts: [string, string][] = [];
  const subscribed: unknown[][] = [];
  const messagesAtSubscribe: string[][] = [];
  const input = { value: options.value ?? '帮我建一张卡' };
  let uuidCounter = 0;
  const sandbox = {
    state: {
      chatConversationId: 'c1',
      chatEmployeeId: 'doubao',
      chatPendingSkills: [] as { id: string }[],
      chatSendingByConversation: {} as Record<string, string>,
      chatDraftRequest: null as { content: string; id: string } | null,
      chatMessages: [] as { id: string; role?: string; content?: string }[],
    },
    window: options.crypto === false ? {} : { crypto: { randomUUID: () => `uuid-${++uuidCounter}` } },
    $: () => input,
    api: async (method: string, path: string, body: unknown) => {
      calls.push({ method, path, body: body as Record<string, unknown> });
      return options.api(method, path, body);
    },
    toast: (message: string, kind: string) => toasts.push([message, kind]),
    t: (key: string) => key,
    chatConversationSending: (pending: Record<string, string> | null, id: string | null) =>
      !!id && Object.prototype.hasOwnProperty.call(pending ?? {}, id),
    closeChatSkillMenu: () => {},
    renderChatCompose: () => {},
    autosizeChatInput: () => {},
    renderChatChips: () => {},
    clearChatSending: (conversationId: string) => {
      const next = { ...sandbox.state.chatSendingByConversation };
      delete next[conversationId];
      sandbox.state.chatSendingByConversation = next;
    },
    chatTurnIsCurrent: () => true,
    chatIsHumanConversation: (conversation: { kind?: string } | null | undefined) =>
      conversation?.kind === 'human_dm',
    subscribeChatTurn: (...args: unknown[]) => {
      messagesAtSubscribe.push((sandbox.state.chatMessages || []).map((m: { id: string }) => m.id));
      subscribed.push(args);
    },
    refreshChatConversations: async () => {},
  } as unknown as SendSandbox & { state: SendSandbox['state'] };
  vm.createContext(sandbox as unknown as object);
  vm.runInContext(`${sendBlock()}\n this.sendChat = sendChat; this.chatClientRequestId = chatClientRequestId;`, sandbox as unknown as object);
  return { sandbox, calls, toasts, subscribed, messagesAtSubscribe, input };
}

describe('supervisor chat send idempotency (M10b b3)', () => {
  it('posts a client request id with the message and drops the draft once accepted', async () => {
    const { sandbox, calls, subscribed } = loadSend({
      api: async () => ({ turn: { id: 'turn_1', status: 'running' } }),
    });
    await sandbox.sendChat();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe('/api/v1/chat/conversations/c1/messages');
    expect(calls[0]?.body).toMatchObject({ content: '帮我建一张卡', skillIds: [], clientRequestId: 'uuid-1' });
    expect(subscribed).toEqual([['turn_1', 'c1', 'doubao', { id: 'turn_1', status: 'running' }]]);
    // The key belongs to this draft only: the next message must not reuse it.
    expect(sandbox.state.chatDraftRequest).toBeNull();
  });

  it('echoes the accepted user message into the thread before subscribing to the reply stream', async () => {
    const accepted = {
      id: 'msg_user_1',
      role: 'user',
      content: '帮我建一张卡',
      turnId: 'turn_1',
      createdAt: '2026-12-28T00:00:00.000Z',
    };
    const { sandbox, messagesAtSubscribe, subscribed } = loadSend({
      api: () => Promise.resolve({ turn: { id: 'turn_1', status: 'running' }, userMessage: accepted }),
    });
    await sandbox.sendChat();

    expect(subscribed).toHaveLength(1);
    expect(sandbox.state.chatMessages).toEqual([accepted]);
    expect(messagesAtSubscribe).toEqual([['msg_user_1']]);
  });

  it('does not duplicate the user message when an idempotent replay returns it again', async () => {
    const accepted = {
      id: 'msg_user_1',
      role: 'user',
      content: '帮我建一张卡',
      turnId: 'turn_1',
      createdAt: '2026-12-28T00:00:00.000Z',
    };
    const { sandbox, calls, input } = loadSend({
      api: () => Promise.resolve({ turn: { id: 'turn_1', status: 'running' }, userMessage: accepted, duplicate: true }),
    });
    await sandbox.sendChat();
    sandbox.state.chatSendingByConversation = {};
    input.value = '帮我建一张卡';
    await sandbox.sendChat();

    expect(calls).toHaveLength(2);
    expect(sandbox.state.chatMessages).toEqual([accepted]);
  });

  it('reuses the same key when the same draft is re-sent after a failed post', async () => {
    const { sandbox, calls, toasts } = loadSend({
      api: async () => {
        throw new Error('network down');
      },
    });
    await sandbox.sendChat();
    await sandbox.sendChat();

    expect(calls).toHaveLength(2);
    expect(calls[0]?.body.clientRequestId).toBe('uuid-1');
    // Same text, same key — the server answers with the turn it already created
    // instead of running the question twice.
    expect(calls[1]?.body.clientRequestId).toBe('uuid-1');
    expect(toasts).toEqual([['chat.sendFail', 'bad'], ['chat.sendFail', 'bad']]);
    // The slot is released on failure, so the retry is not blocked by the guard.
    expect(sandbox.state.chatSendingByConversation).toEqual({});
  });

  it('mints a new key as soon as the draft text changes', async () => {
    const { sandbox, calls, input } = loadSend({
      api: async () => ({ turn: { id: 'turn_1' } }),
    });
    await sandbox.sendChat();
    // The SSE terminal releases the sending slot; the next message is a new draft.
    sandbox.state.chatSendingByConversation = {};
    input.value = '换一个问题';
    await sandbox.sendChat();

    expect(calls[0]?.body.clientRequestId).toBe('uuid-1');
    expect(calls[1]?.body.clientRequestId).toBe('uuid-2');
  });

  it('keeps one key per draft text', () => {
    const { sandbox } = loadSend({ api: async () => ({ turn: { id: 'turn_1' } }) });
    const first = sandbox.chatClientRequestId('问题一');
    expect(sandbox.chatClientRequestId('问题一')).toBe(first);
    expect(sandbox.chatClientRequestId('问题二')).not.toBe(first);
  });

  it('shows the readable concurrency message when a send hits the 409 cap', async () => {
    const { sandbox, toasts } = loadSend({
      api: async () => {
        throw Object.assign(new Error('409 {"code":"CHAT_CONCURRENCY_LIMIT"}'), {
          status: 409,
          code: 'CHAT_CONCURRENCY_LIMIT',
          body: { code: 'CHAT_CONCURRENCY_LIMIT', scope: 'global', limit: 1, running: 1 },
        });
      },
    });
    await sandbox.sendChat();
    expect(toasts).toEqual([['chat.concurrencyLimit', 'bad']]);
    // The 409 is a refusal, not an acceptance: the draft and its idempotency
    // key stay so the operator can resend once a running turn settles.
    expect(sandbox.state.chatDraftRequest).not.toBeNull();
    expect(sandbox.state.chatSendingByConversation).toEqual({});
  });

  it('falls back to a generated key where crypto.randomUUID is unavailable', async () => {
    const { sandbox, calls } = loadSend({
      api: async () => ({ turn: { id: 'turn_1' } }),
      crypto: false,
    });
    await sandbox.sendChat();

    const id = calls[0]?.body.clientRequestId;
    expect(typeof id).toBe('string');
    expect(String(id)).toMatch(/^req-/);
  });
});
