import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * Contract guard for office-chat runtime display and in-flight conversation
 * ownership. The console is one inline script; pure state policy lives in a
 * marker block so it can run under VM without mounting the DOM.
 */
const HTML = readSupervisorHtml();

function loadChatPolicy(): {
  chatEffectiveRuntime: (conversation: unknown, employee: unknown) => string;
  chatFallbackFor: (primary: string, fallback: string) => string;
  chatConversationSending: (pending: Record<string, unknown>, id: string) => boolean;
  chatTurnIsCurrent: (state: Record<string, unknown>, employeeId: string, conversationId: string) => boolean;
  chatStreamStatusText: (stream: unknown, nowMs?: number) => string;
} {
  const begin = HTML.indexOf('// CHAT-POLICY-BEGIN');
  const end = HTML.indexOf('// CHAT-POLICY-END');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const sandbox: Record<string, unknown> = {
    t: (key: string, params: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${HTML.slice(begin, end)}
this.chatEffectiveRuntime = chatEffectiveRuntime;
this.chatFallbackFor = chatFallbackFor;
this.chatConversationSending = chatConversationSending;
this.chatTurnIsCurrent = chatTurnIsCurrent;
this.chatStreamStatusText = chatStreamStatusText;`,
    sandbox,
  );
  return sandbox as never;
}

describe('supervisor chat runtime policy', () => {
  const policy = loadChatPolicy();

  it('prefers the conversation runtime over the employee default', () => {
    expect(policy.chatEffectiveRuntime({ runtimeId: 'codebuddy' }, { runtimeId: 'doubao' })).toBe('codebuddy');
    expect(policy.chatEffectiveRuntime(null, { runtimeId: 'doubao' })).toBe('doubao');
    expect(policy.chatEffectiveRuntime(null, null)).toBe('');
  });

  it('only advertises a fallback that differs from the primary runtime', () => {
    expect(policy.chatFallbackFor('codebuddy', 'doubao')).toBe('doubao');
    expect(policy.chatFallbackFor('doubao', 'doubao')).toBe('');
    expect(policy.chatFallbackFor('doubao', '  ')).toBe('');
  });

  it('tracks sending state per conversation and validates the viewed conversation', () => {
    const pending = { cv_a: 'emp_1' };
    expect(policy.chatConversationSending(pending, 'cv_a')).toBe(true);
    expect(policy.chatConversationSending(pending, 'cv_b')).toBe(false);
    expect(policy.chatConversationSending({}, '')).toBe(false);

    const state = { chatEmployeeId: 'emp_1', chatConversationId: 'cv_a' };
    expect(policy.chatTurnIsCurrent(state, 'emp_1', 'cv_a')).toBe(true);
    expect(policy.chatTurnIsCurrent(state, 'emp_1', 'cv_b')).toBe(false);
    expect(policy.chatTurnIsCurrent(state, 'emp_2', 'cv_a')).toBe(false);
  });

  it('formats a running stream elapsed label from its start timestamp', () => {
    expect(policy.chatStreamStatusText({ status: 'running', runtime: 'doubao', startedAt: 1000 }, 3100))
      .toBe('chat.streaming:{"runtime":"doubao","s":2}');
    expect(policy.chatStreamStatusText({ status: 'running', runtime: 'doubao', startedAt: 1000 }, 900))
      .toBe('chat.streaming:{"runtime":"doubao","s":0}');
    expect(policy.chatStreamStatusText({ status: 'failed', runtime: 'doubao', startedAt: 1000 }, 9000))
      .toBe('failed');
    expect(policy.chatStreamStatusText(null)).toBe('');
  });
});

describe('supervisor chat send wiring', () => {
  it('does not use one global sending flag that can label another conversation', () => {
    expect(HTML).toContain('chatSendingByConversation');
    expect(HTML).not.toMatch(/state\.chatSending(?:\s*[;=.)])/);
  });

  it('captures the request conversation and avoids clearing a switched-to draft', () => {
    const sendStart = HTML.indexOf('async function sendChat()');
    const sendEnd = HTML.indexOf('// ===== Slash skill menu', sendStart);
    const body = HTML.slice(sendStart, sendEnd);

    expect(body).toContain('const conversationId = state.chatConversationId;');
    expect(body).toContain('const employeeId = state.chatEmployeeId;');
    expect(body).toContain('chatTurnIsCurrent(state, employeeId, conversationId)');
    // T0-M10a a5: the sending flag now outlives the POST (a streaming turn keeps
    // it until the SSE reaches a terminal state), so the release moved into
    // clearChatSending. The invariant is unchanged: it deletes the captured
    // conversation key, never whichever conversation the operator switched to.
    expect(body).toContain('clearChatSending(conversationId)');
    const clearStart = HTML.indexOf('function clearChatSending(conversationId)');
    const clearEnd = HTML.indexOf('function handleChatStreamEvent', clearStart);
    expect(clearStart).toBeGreaterThan(-1);
    expect(HTML.slice(clearStart, clearEnd)).toContain('delete pending[conversationId]');
  });

  it('renders actual and requested runtime after fallback', () => {
    expect(HTML).toContain("t('chat.runtimeFallback'");
    expect(HTML).toContain("t('chat.thinkingFallback'");
  });

  it('starts a 1s elapsed ticker for each stream and clears it when the stream stops', () => {
    const subscribeStart = HTML.indexOf('async function subscribeChatTurn(');
    const subscribeEnd = HTML.indexOf('async function answerChatPermission(');
    const subscribe = HTML.slice(subscribeStart, subscribeEnd);
    expect(subscribeStart).toBeGreaterThan(-1);
    expect(subscribe).toContain('state.chatStream = stream;');
    expect(subscribe).toContain('state.chatStreamTimer = setInterval(updateChatStreamElapsed, 1000);');

    const updateStart = HTML.indexOf('function updateChatStreamElapsed()');
    const updateEnd = HTML.indexOf('function clearChatSending(', updateStart);
    const updater = HTML.slice(updateStart, updateEnd);
    expect(updater).toContain('clearInterval(state.chatStreamTimer);');
    expect(updater).toContain("log.querySelectorAll('[data-chat-elapsed]')");
    expect(HTML).toContain('<span class="chat-stream-waiting" data-chat-elapsed>');
    expect(HTML).toContain('<span class="meta" data-chat-elapsed>');
  });

  it('updates elapsed labels in place without re-rendering the thread', () => {
    const policyBegin = HTML.indexOf('// CHAT-POLICY-BEGIN');
    const policyEnd = HTML.indexOf('// CHAT-POLICY-END');
    const updateBegin = HTML.indexOf('function updateChatStreamElapsed()');
    const updateEnd = HTML.indexOf('function clearChatSending(', updateBegin);
    expect(updateBegin).toBeGreaterThan(-1);
    expect(updateEnd).toBeGreaterThan(updateBegin);
    const labels = [{ textContent: '正在输出（doubao）· 0s' }, { textContent: '正在输出（doubao）· 0s' }];
    const cleared: number[] = [];
    const sandbox: Record<string, unknown> = {
      state: {
        chatStream: { status: 'running', runtime: 'doubao', startedAt: 1000, conversationId: 'cv_a' },
        chatStreamTimer: 7,
        chatStreamAbort: null,
      },
      $: (id: string) => (id === 'chatLog'
        ? { querySelectorAll: (sel: string) => (sel === '[data-chat-elapsed]' ? labels : []) }
        : null),
      t: (key: string, params: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`,
      clearChatSending: () => {},
      clearInterval: (id: number) => cleared.push(id),
      Date: class { static now() { return 3100; } },
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${HTML.slice(policyBegin, policyEnd)}
${HTML.slice(updateBegin, updateEnd)}
this.updateChatStreamElapsed = updateChatStreamElapsed;
this.stopChatStream = stopChatStream;`,
      sandbox,
    );
    const call = sandbox as unknown as {
      state: { chatStreamTimer: number | null; chatStream: unknown };
      updateChatStreamElapsed: () => void;
      stopChatStream: () => void;
    };
    call.updateChatStreamElapsed();
    expect(labels.map(l => l.textContent)).toEqual([
      'chat.streaming:{"runtime":"doubao","s":2}',
      'chat.streaming:{"runtime":"doubao","s":2}',
    ]);
    call.stopChatStream();
    expect(cleared).toEqual([7]);
    expect(call.state.chatStreamTimer).toBeNull();
    expect(call.state.chatStream).toBeNull();
  });
});
