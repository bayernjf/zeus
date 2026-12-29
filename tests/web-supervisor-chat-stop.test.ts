import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * T0-M10b b1 (frontend half of stop/cancel): while a turn runs, the send button
 * becomes a stop button that posts the cancel route; a `cancelled` stream event
 * closes the subscription like `done`/`error` do.
 *
 * The two functions are evaluated for real out of the page script (same trick as
 * web-supervisor-chat-compose), so a renamed state field or an inverted branch
 * fails here instead of only in a browser.
 */
const HTML = readSupervisorHtml();
const SCRIPT = HTML.slice(HTML.indexOf('// I18N-RES-END'));

function slice(startMarker: string, endMarker: string): string {
  const begin = SCRIPT.indexOf(startMarker);
  const end = SCRIPT.indexOf(endMarker, begin);
  expect(begin, `start marker not found: ${startMarker}`).toBeGreaterThan(-1);
  expect(end, `end marker not found: ${endMarker}`).toBeGreaterThan(begin);
  return SCRIPT.slice(begin, end);
}

interface FakeEl {
  disabled: boolean;
  textContent: string;
  attrs: Record<string, string>;
  classList: { toggled: [string, boolean][]; toggle(name: string, on: boolean): void };
  setAttribute(key: string, value: string): void;
  getAttribute(key: string): string | null;
}

function makeEl(): FakeEl {
  const el: FakeEl = {
    disabled: false,
    textContent: '',
    attrs: {},
    classList: {
      toggled: [],
      toggle(name: string, on: boolean) {
        el.classList.toggled.push([name, on]);
      },
    },
    setAttribute(key: string, value: string) {
      el.attrs[key] = value;
    },
    getAttribute(key: string) {
      return el.attrs[key] ?? null;
    },
  };
  return el;
}

interface ComposeSandbox {
  state: {
    chatSendingByConversation: Record<string, string>;
    chatConversationId: string | null;
    chatEmployees: { id: string; name: string }[];
    chatConversation: unknown;
    chatFallbackRuntime: string | null;
  };
  renderChatCompose: () => void;
}

function loadCompose(sending: Record<string, string>, conversationId: string | null) {
  const els: Record<string, FakeEl> = { chatInput: makeEl(), chatSend: makeEl(), chatStatus: makeEl() };
  const sandbox = {
    state: {
      chatSendingByConversation: sending,
      chatConversationId: conversationId,
      chatEmployees: [{ id: 'doubao', name: 'Doubao' }],
      chatConversation: null,
      chatFallbackRuntime: null,
    },
    $: (id: string) => els[id] ?? null,
    t: (key: string) => key,
    chatConversationSending: (pending: Record<string, string> | null, id: string | null) =>
      !!id && Object.prototype.hasOwnProperty.call(pending ?? {}, id),
    chatEffectiveRuntime: () => 'doubao',
    chatIsHumanConversation: (conversation: { kind?: string } | null | undefined) =>
      conversation?.kind === 'human_dm',
    chatFallbackFor: () => null,
    chatRuntimeOptions: () => {},
    autosizeChatInput: () => {},
  } as unknown as ComposeSandbox;
  vm.createContext(sandbox as unknown as object);
  vm.runInContext(
    `${slice('function renderChatCompose()', 'async function loadChat()')}
     this.renderChatCompose = renderChatCompose;`,
    sandbox as unknown as object,
  );
  return { sandbox, els };
}

interface StopSandbox {
  state: { chatStream: { turnId: string } | null };
  stopChatTurn: () => Promise<void>;
}

function loadStop(stream: { turnId: string } | null, api: (method: string, path: string, body?: unknown) => Promise<unknown>) {
  const toasts: [string, string][] = [];
  const sandbox = {
    state: { chatStream: stream },
    api,
    chatConversationApi: api,
    toast: (message: string, kind: string) => toasts.push([message, kind]),
    t: (key: string) => key,
  } as unknown as StopSandbox;
  vm.createContext(sandbox as unknown as object);
  vm.runInContext(
    `${slice('async function stopChatTurn()', "$('chatSend').addEventListener('click', function () {")}
     this.stopChatTurn = stopChatTurn;`,
    sandbox as unknown as object,
  );
  return { sandbox, toasts };
}

describe('supervisor chat stop button (M10b b1)', () => {
  it('turns the send button into an enabled stop button while a turn runs', () => {
    const { sandbox, els } = loadCompose({ c1: 'doubao' }, 'c1');
    sandbox.renderChatCompose();
    expect(els.chatSend!.disabled).toBe(false);
    expect(els.chatSend!.getAttribute('data-mode')).toBe('stop');
    expect(els.chatSend!.textContent).toBe('chat.stop');
    // The textarea stays locked: stopping is the only action while a turn runs.
    expect(els.chatInput!.disabled).toBe(true);
  });

  it('returns to send mode when nothing is running', () => {
    const { sandbox, els } = loadCompose({}, 'c1');
    sandbox.renderChatCompose();
    expect(els.chatSend!.disabled).toBe(false);
    expect(els.chatSend!.getAttribute('data-mode')).toBe('send');
    expect(els.chatSend!.textContent).toBe('chat.send');
    expect(els.chatInput!.disabled).toBe(false);
  });

  it('disables the button without a conversation, in either mode', () => {
    const { sandbox, els } = loadCompose({}, null);
    sandbox.renderChatCompose();
    expect(els.chatSend!.disabled).toBe(true);
  });

  it('routes a click to the cancel endpoint in stop mode and to send otherwise', () => {
    const source = SCRIPT.slice(SCRIPT.indexOf("$('chatSend').addEventListener('click', function () {"));
    const end = source.indexOf('\n  });');
    expect(end, 'click handler block not found').toBeGreaterThan(-1);
    const code = source.slice(0, end + '\n  });'.length);

    for (const [mode, expected] of [['stop', 'stop'], ['send', 'send']] as const) {
      const calls: string[] = [];
      const el = makeEl() as FakeEl & { addEventListener(type: string, fn: () => void): void };
      el.setAttribute('data-mode', mode);
      let handler: (() => void) | null = null;
      el.addEventListener = (_type: string, fn: () => void) => {
        handler = fn;
      };
      const sandbox = {
        $: () => el,
        stopChatTurn: () => calls.push('stop'),
        sendChat: () => calls.push('send'),
      };
      vm.createContext(sandbox);
      vm.runInContext(code, sandbox);
      expect(handler, 'the page registers a click handler on #chatSend').toBeTypeOf('function');
      handler!();
      expect(calls).toEqual([expected]);
    }
  });

  it('posts the cancel route for the running turn and stays silent without one', async () => {
    const calls: [string, string, unknown][] = [];
    const { sandbox } = loadStop({ turnId: 'turn_1' }, async (method, path, body) => {
      calls.push([method, path, body]);
      return {};
    });
    await sandbox.stopChatTurn();
    expect(calls).toEqual([['POST', '/api/v1/chat/turns/turn_1/cancel', {}]]);

    const idle = loadStop(null, async (method, path) => {
      throw new Error(`unexpected call ${method} ${path}`);
    });
    await idle.sandbox.stopChatTurn();
  });

  it('surfaces a failed stop as a toast instead of throwing', async () => {
    const { sandbox, toasts } = loadStop({ turnId: 'turn_1' }, async () => {
      throw new Error('boom');
    });
    await sandbox.stopChatTurn();
    expect(toasts).toEqual([['chat.stopFail', 'bad']]);
  });

  it('closes the subscription on a cancelled terminal event', () => {
    expect(SCRIPT).toContain("if (evt === 'done' || evt === 'error' || evt === 'cancelled')");
  });

  it('carries the stop strings in both resource tables', () => {
    const begin = HTML.indexOf('// I18N-RES-BEGIN');
    const end = HTML.indexOf('// I18N-RES-END');
    const block = HTML.slice(begin, end);
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    expect(match).toBeTruthy();
    const sandbox: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sandbox);
    vm.runInContext(`RES = ${match![1]!};`, sandbox);
    for (const table of ['zh-CN', 'en'] as const) {
      expect(sandbox.RES![table]!['chat.stop'], `${table} chat.stop`).toBeTruthy();
      expect(sandbox.RES![table]!['chat.stopFail'], `${table} chat.stopFail`).toBeTruthy();
    }
  });
});
