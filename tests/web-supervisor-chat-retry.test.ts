import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * T0-M10b b2/b4 (frontend half of retry + readable failure attribution): a turn
 * that settled as failed or cancelled renders a human-readable card carrying a
 * retry button and the raw reason folded away, and the button posts the retry
 * route and re-subscribes to the same turn's stream.
 *
 * The functions are evaluated for real out of the page script (same trick as
 * web-supervisor-chat-stop), so a renamed state field or an inverted branch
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

const esc = (value: unknown): string =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface CardSandbox {
  chatFailureIndex: (msgs: { turnId?: string; role: string; status?: string; failureKind?: string }[]) => Map<string, unknown>;
  renderChatFailureCard: (m: { turnId?: string; content: string; failureKind?: string }, agent: { status?: string; failureKind?: string }) => string;
}

function loadCards(): CardSandbox {
  const sandbox = { t: (key: string) => key, esc } as unknown as CardSandbox;
  vm.createContext(sandbox as unknown as object);
  vm.runInContext(
    `${slice('const CHAT_FAILURE_KINDS', 'function renderChatMessage(m, failedAgent)')}
     this.chatFailureIndex = chatFailureIndex;
     this.renderChatFailureCard = renderChatFailureCard;`,
    sandbox as unknown as object,
  );
  return sandbox;
}

interface RetrySandbox {
  state: {
    chatConversationId: string | null;
    chatEmployeeId: string | null;
    chatSendingByConversation: Record<string, string>;
  };
  retryChatTurn: (turnId: string) => Promise<void>;
}

function loadRetry(options: {
  api: (method: string, path: string, body?: unknown) => Promise<unknown>;
  sending?: Record<string, string>;
  current?: boolean;
}) {
  const toasts: [string, string][] = [];
  const subscribed: unknown[][] = [];
  const composed: number[] = [];
  const sandbox = {
    state: {
      chatConversationId: 'c1',
      chatEmployeeId: 'doubao',
      chatSendingByConversation: options.sending ?? {},
    },
    api: options.api,
    chatConversationApi: options.api,
    toast: (message: string, kind: string) => toasts.push([message, kind]),
    t: (key: string) => key,
    chatConversationSending: (pending: Record<string, string> | null, id: string | null) =>
      !!id && Object.prototype.hasOwnProperty.call(pending ?? {}, id),
    renderChatCompose: () => composed.push(1),
    clearChatSending: (conversationId: string) => {
      const next = { ...sandbox.state.chatSendingByConversation };
      delete next[conversationId];
      sandbox.state.chatSendingByConversation = next;
    },
    chatTurnIsCurrent: () => options.current ?? true,
    subscribeChatTurn: (...args: unknown[]) => subscribed.push(args),
  } as unknown as RetrySandbox & { state: RetrySandbox['state'] };
  vm.createContext(sandbox as unknown as object);
  vm.runInContext(
    `${slice('function chatConcurrencyLimitMessage(e) {', 'async function sendChat() {')}
     ${slice('async function retryChatTurn(turnId) {', "$('chatSend').addEventListener('click', function () {")}
     this.retryChatTurn = retryChatTurn;`,
    sandbox as unknown as object,
  );
  return { sandbox, toasts, subscribed, composed };
}

describe('supervisor chat failure card (M10b b4)', () => {
  it('indexes only turns whose last agent row settled failed or cancelled', () => {
    const { chatFailureIndex } = loadCards();
    const index = chatFailureIndex([
      { turnId: 't1', role: 'user' },
      { turnId: 't1', role: 'agent', status: 'failed', failureKind: 'timeout' },
      { turnId: 't1', role: 'system', failureKind: 'timeout' },
      { turnId: 't2', role: 'agent', status: 'cancelled' },
      // A retried turn is streaming again: its old failure must not resurface.
      { turnId: 't3', role: 'agent', status: 'failed', failureKind: 'exit_error' },
      { turnId: 't3', role: 'agent', status: 'streaming' },
      { turnId: 't4', role: 'agent', status: 'complete' },
    ]);
    expect([...index.keys()].sort()).toEqual(['t1', 't2']);
  });

  it('renders the readable reason, the folded raw error and a retry button', () => {
    const { renderChatFailureCard } = loadCards();
    const html = renderChatFailureCard(
      { turnId: 't1', content: '运行时 "doubao" 没答上来：timed out', failureKind: 'timeout' },
      { status: 'failed', failureKind: 'timeout' },
    );
    expect(html).toContain('chat.fail.timeout');
    expect(html).toContain('data-retry-turn="t1"');
    expect(html).toContain('chat.retry');
    expect(html).toContain('<details class="chat-fail-detail">');
    expect(html).toContain('chat.failDetail');
    expect(html).toContain(esc('运行时 "doubao" 没答上来：timed out'));
  });

  it('reads a stopped turn as cancelled and falls back to unknown for an unlisted kind', () => {
    const { renderChatFailureCard } = loadCards();
    expect(renderChatFailureCard({ turnId: 't2', content: '已停止这一轮' }, { status: 'cancelled' }))
      .toContain('chat.fail.cancelled');
    expect(renderChatFailureCard({ turnId: 't3', content: 'boom' }, { status: 'failed', failureKind: 'weird_kind' }))
      .toContain('chat.fail.unknown');
  });

  it('carries every failure kind in both resource tables', () => {
    const begin = HTML.indexOf('// I18N-RES-BEGIN');
    const end = HTML.indexOf('// I18N-RES-END');
    const block = HTML.slice(begin, end);
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    expect(match).toBeTruthy();
    const sandbox: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sandbox);
    vm.runInContext(`RES = ${match![1]!};`, sandbox);
    const kinds = ['rate_limit', 'auth', 'timeout', 'runtime_missing', 'empty_output', 'exit_error', 'unknown', 'cancelled'];
    for (const table of ['zh-CN', 'en'] as const) {
      for (const kind of kinds) {
        expect(sandbox.RES![table]![`chat.fail.${kind}`], `${table} chat.fail.${kind}`).toBeTruthy();
      }
      expect(sandbox.RES![table]!['chat.retry'], `${table} chat.retry`).toBeTruthy();
      expect(sandbox.RES![table]!['chat.retryFail'], `${table} chat.retryFail`).toBeTruthy();
      expect(sandbox.RES![table]!['chat.failDetail'], `${table} chat.failDetail`).toBeTruthy();
    }
    // The page's kind list and the tables must not drift apart.
    const declared = SCRIPT.slice(SCRIPT.indexOf('const CHAT_FAILURE_KINDS'), SCRIPT.indexOf('function chatFailureIndex'));
    for (const kind of kinds) expect(declared).toContain(`'${kind}'`);
  });
});

describe('supervisor chat retry button (M10b b2)', () => {
  it('posts the retry route and re-subscribes to the same turn', async () => {
    const calls: [string, string, unknown][] = [];
    const { sandbox, subscribed } = loadRetry({
      api: async (method, path, body) => {
        calls.push([method, path, body]);
        return { turn: { id: 'turn_1', status: 'running' } };
      },
    });
    await sandbox.retryChatTurn('turn_1');
    expect(calls).toEqual([['POST', '/api/v1/chat/turns/turn_1/retry', {}]]);
    expect(subscribed).toEqual([['turn_1', 'c1', 'doubao', { id: 'turn_1', status: 'running' }]]);
  });

  it('releases the sending slot and toasts when the retry is refused', async () => {
    const { sandbox, toasts, subscribed } = loadRetry({
      api: async () => {
        throw new Error('boom');
      },
    });
    await sandbox.retryChatTurn('turn_1');
    expect(toasts).toEqual([['chat.retryFail', 'bad']]);
    expect(subscribed).toEqual([]);
    expect(sandbox.state.chatSendingByConversation).toEqual({});
  });

  it('shows the readable concurrency message when a retry hits the 409 cap', async () => {
    const { sandbox, toasts, subscribed } = loadRetry({
      api: async () => {
        throw Object.assign(new Error('409 {"code":"CHAT_CONCURRENCY_LIMIT"}'), {
          status: 409,
          code: 'CHAT_CONCURRENCY_LIMIT',
          body: { code: 'CHAT_CONCURRENCY_LIMIT', scope: 'global', limit: 1, running: 1 },
        });
      },
    });
    await sandbox.retryChatTurn('turn_1');
    expect(toasts).toEqual([['chat.concurrencyLimit', 'bad']]);
    expect(subscribed).toEqual([]);
    expect(sandbox.state.chatSendingByConversation).toEqual({});
  });

  it('stays silent while the conversation already has a turn running', async () => {
    const { sandbox, subscribed } = loadRetry({
      api: async () => {
        throw new Error('must not be called');
      },
      sending: { c1: 'doubao' },
    });
    await sandbox.retryChatTurn('turn_1');
    expect(subscribed).toEqual([]);
  });

  it('routes a retry click to the retry action even without a live stream', () => {
    const source = SCRIPT.slice(SCRIPT.indexOf("$('chatLog').addEventListener('click', function (ev) {"));
    const end = source.indexOf('\n  });');
    expect(end, 'chat log click handler block not found').toBeGreaterThan(-1);
    const code = source.slice(0, end + '\n  });'.length);

    const retried: string[] = [];
    let handler: ((ev: unknown) => void) | null = null;
    const sandbox = {
      $: () => ({ addEventListener: (_type: string, fn: (ev: unknown) => void) => { handler = fn; } }),
      state: { chatStream: null },
      retryChatTurn: (turnId: string) => retried.push(turnId),
      copyChatCode: () => retried.push('copy'),
      answerChatPermission: () => retried.push('permission'),
    };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    expect(handler, 'the page registers a click handler on #chatLog').toBeTypeOf('function');

    const retryBtn = { dataset: { retryTurn: 'turn_9' } };
    const target = { closest: (selector: string) => (selector === '[data-retry-turn]' ? retryBtn : null) };
    handler!({ target });
    expect(retried).toEqual(['turn_9']);
  });
});
