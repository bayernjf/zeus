import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * Contract guard for office-chat runtime display and in-flight conversation
 * ownership. The console is one inline script; pure state policy lives in a
 * marker block so it can run under VM without mounting the DOM.
 */
const HTML = readFileSync('web/supervisor/index.html', 'utf8');

function loadChatPolicy(): {
  chatEffectiveRuntime: (conversation: unknown, employee: unknown) => string;
  chatFallbackFor: (primary: string, fallback: string) => string;
  chatConversationSending: (pending: Record<string, unknown>, id: string) => boolean;
  chatTurnIsCurrent: (state: Record<string, unknown>, employeeId: string, conversationId: string) => boolean;
} {
  const begin = HTML.indexOf('// CHAT-POLICY-BEGIN');
  const end = HTML.indexOf('// CHAT-POLICY-END');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const sandbox: Record<string, unknown> = {};
  vm.createContext(sandbox);
  vm.runInContext(
    `${HTML.slice(begin, end)}
this.chatEffectiveRuntime = chatEffectiveRuntime;
this.chatFallbackFor = chatFallbackFor;
this.chatConversationSending = chatConversationSending;
this.chatTurnIsCurrent = chatTurnIsCurrent;`,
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
});
