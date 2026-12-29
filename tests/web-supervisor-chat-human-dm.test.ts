import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

const HTML = readSupervisorHtml();
const SCRIPT = HTML.slice(HTML.indexOf('// I18N-RES-END'));

function slice(start: string, end: string): string {
  const from = SCRIPT.indexOf(start);
  const to = SCRIPT.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`missing slice: ${start} -> ${end}`);
  return SCRIPT.slice(from, to);
}

const esc = (value: unknown): string => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function loadPrincipalApi() {
  const calls: Array<{ url: string; opts: Record<string, any> }> = [];
  const sandbox: Record<string, any> = {
    state: {
      conn: { base: 'http://127.0.0.1:8787/', token: 'operator-secret' },
      chatPrincipal: { principal: { id: 'p1', username: 'alice' }, csrf: 'csrf-1' },
      chatBindings: [{ employeeId: 'e1' }],
    },
    t: (key: string) => key,
    fetch: async (url: string, opts: Record<string, any>) => {
      calls.push({ url, opts });
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice('async function principalApi(', 'async function refreshChatPrincipal(')} this.principalApi = principalApi;`, sandbox);
  return { sandbox, calls };
}

describe('supervisor Human DM principal transport', () => {
  it('uses cookies and CSRF without ever forwarding the operator bearer token', async () => {
    const { sandbox, calls } = loadPrincipalApi();
    await sandbox.principalApi('POST', '/api/v1/chat/conversations/c1/messages', { content: 'hello' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:8787/api/v1/chat/conversations/c1/messages');
    expect(calls[0]!.opts.credentials).toBe('include');
    expect(calls[0]!.opts.headers).toMatchObject({
      'content-type': 'application/json',
      'x-zeus-csrf': 'csrf-1',
    });
    expect(calls[0]!.opts.headers).not.toHaveProperty('authorization');
    expect(JSON.parse(calls[0]!.opts.body)).toEqual({ content: 'hello' });
  });

  it('clears the local principal when the session expires', async () => {
    const { sandbox } = loadPrincipalApi();
    sandbox.fetch = async () => ({ ok: false, status: 401, text: async () => '{"message":"expired"}' });
    await expect(sandbox.principalApi('GET', '/api/v1/chat/principal-employees')).rejects.toMatchObject({ status: 401 });
    expect(sandbox.state.chatPrincipal).toBeNull();
    expect(sandbox.state.chatBindings).toEqual([]);
  });

  it('routes Human DM operations through principalApi and Agent DM through the operator API', () => {
    const calls: string[] = [];
    const sandbox: Record<string, any> = {
      chatIsHumanConversation: (conversation?: { kind?: string }) => conversation?.kind === 'human_dm',
      principalApi: () => calls.push('principal'),
      api: () => calls.push('operator'),
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function chatConversationApi(', 'function chatFallbackFor(')} this.chatConversationApi = chatConversationApi;`, sandbox);
    sandbox.chatConversationApi('GET', '/human', undefined, { kind: 'human_dm' });
    sandbox.chatConversationApi('GET', '/agent', undefined, { kind: 'agent_dm' });
    expect(calls).toEqual(['principal', 'operator']);
  });
});

describe('supervisor Human DM send and presentation', () => {
  it('sends a human message with clientMessageId and never calls the Agent turn API', async () => {
    const calls: Array<[string, string, unknown]> = [];
    const input = { value: '  hello human  ' };
    const sandbox: Record<string, any> = {
      state: {
        chatConversationId: 'c1',
        chatConversation: { id: 'c1', kind: 'human_dm' },
        chatEmployeeId: 'e1',
        chatSendingByConversation: {},
        chatPendingSkills: [],
        chatDraftRequest: null,
        chatMessages: [],
      },
      $: (id: string) => id === 'chatInput' ? input : null,
      t: (key: string) => key,
      toast: () => {},
      chatIsHumanConversation: (conversation?: { kind?: string }) => conversation?.kind === 'human_dm',
      chatConversationSending: () => false,
      chatConcurrencyLimitMessage: () => null,
      closeChatSkillMenu: () => {},
      renderChatCompose: () => {},
      principalApi: async (method: string, path: string, body: unknown) => {
        calls.push([method, path, body]);
        return { message: { id: 'm1', role: 'user', content: 'hello human' } };
      },
      api: async () => { throw new Error('Agent API must not be called'); },
      chatClientRequestId: () => 'client-1',
      clearChatSending: (conversationId: string) => { delete sandbox.state.chatSendingByConversation[conversationId]; },
      chatTurnIsCurrent: () => true,
      autosizeChatInput: () => {},
      renderChatChips: () => {},
      renderChatThread: () => {},
      refreshChatConversations: async () => {},
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('async function sendChat()', '// ===== Slash skill menu')} this.sendChat = sendChat;`, sandbox);
    await sandbox.sendChat();
    expect(calls).toEqual([[
      'POST',
      '/api/v1/chat/conversations/c1/messages',
      { content: 'hello human', clientMessageId: 'client-1' },
    ]]);
    expect(input.value).toBe('');
    expect(sandbox.state.chatMessages).toEqual([{ id: 'm1', role: 'user', content: 'hello human' }]);
    expect(sandbox.state.chatSendingByConversation).toEqual({});
  });

  it('keeps the unread summary when loading the raw conversation and marks it read', () => {
    const thread = slice('async function loadChatThread()', 'async function loadEarlierChatMessages()');
    expect(thread).toContain('...(state.chatConversation || {})');
    expect(thread).toContain('...((data && data.conversation) || {})');
    expect(thread).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(id)}/read`, {})");
  });

  it('renders the other human on the left and the current principal on the right', () => {
    const sandbox: Record<string, any> = {
      state: {
        chatConversation: { kind: 'human_dm' },
        chatPrincipal: { principal: { id: 'p1' } },
        chatEmployees: [{ id: 'e1', name: 'Bob' }],
        chatEmployeeId: 'e1',
        chatSearchHighlightId: null,
        chatExpandedMessages: {},
      },
      chatIsHumanConversation: (conversation?: { kind?: string }) => conversation?.kind === 'human_dm',
      t: (key: string) => key,
      esc,
      formatChatBody: (content: string) => `<p>${esc(content)}</p>`,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function renderChatMessage(', 'function renderChatStream(')} this.renderChatMessage = renderChatMessage;`, sandbox);
    const incoming = sandbox.renderChatMessage({ id: 'm2', role: 'user', content: 'from Bob', senderPrincipalId: 'p2' });
    const own = sandbox.renderChatMessage({ id: 'm1', role: 'user', content: 'from me', senderPrincipalId: 'p1' });
    expect(incoming).toContain('class="chat-msg human"');
    expect(incoming).toContain('Bob');
    expect(incoming).not.toContain('data-chat-fold');
    expect(own).toContain('class="chat-msg user"');
  });

  it('shows Human and unread badges while retaining conversation history', () => {
    const list = slice('function renderChatConversations()', '// ===== T0-M10a a5: conversation rename / delete =====');
    expect(list).toContain('class="chat-conv-kind"');
    expect(list).toContain('class="chat-conv-unread"');
    expect(list).toContain("human ? '' : `<button type=\"button\" class=\"chat-conv-act danger\"");
  });

  it('exposes account management on mobile and lets the local owner provision another principal', () => {
    expect(HTML).toContain('data-menu-action="account"');
    expect(SCRIPT).toContain("else if (action === 'account') openChatAccountDialog()");
    const account = slice('async function openChatAccountDialog()', '// ===== 派发意图 =====');
    expect(account).toContain('data-account-create-principal');
    expect(account).toContain("principalApi('POST', createPrincipal ? '/api/v1/chat/principals'");
    expect(account).toContain('data-account-principal');
    expect(account).toContain("principalApi('GET', '/api/v1/chat/principals')");
  });

  it('shows human employee binding status in the organization view', () => {
    expect(SCRIPT).toContain("employee.chatBinding = chatEmployee ? (chatEmployee.bindingPrincipalId ? 'bound' : 'unbound') : 'unknown'");
    expect(SCRIPT).toContain("t(e.chatBinding === 'bound' ? 'org.chatBound'");
  });
});
