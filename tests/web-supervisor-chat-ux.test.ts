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

interface MessageSandbox {
  state: { chatExpandedMessages: Record<string, boolean>; chatSearchHighlightId: string | null };
  renderChatMessage: (message: { id: string; role: string; content: string; status?: string }) => string;
}

function loadMessages(): MessageSandbox {
  const sandbox = {
    state: { chatExpandedMessages: {}, chatSearchHighlightId: null },
    t: (key: string) => key,
    esc,
    formatChatBody: (content: string) => `<p>${esc(content)}</p>`,
    chatIsHumanConversation: (conversation?: { kind?: string }) => !!conversation && conversation.kind === 'human_dm',
  } as unknown as MessageSandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${slice('function renderChatMessage(m, failedAgent)', 'function renderChatStream(stream)')}
     this.renderChatMessage = renderChatMessage;`,
    sandbox,
  );
  return sandbox;
}

describe('supervisor chat M0 message folding', () => {
  it('renders completed agent replies collapsed by default with an accessible toggle', () => {
    const { renderChatMessage } = loadMessages();
    const html = renderChatMessage({ id: 'm1', role: 'agent', content: 'first line\nsecond line', status: 'complete' });
    expect(html).toContain('class="chat-agent-body collapsed"');
    expect(html).toContain('data-chat-fold="m1"');
    expect(html).toContain('aria-controls="chat-msg-body-m1"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('chat.expand');
    expect(html).toContain('chat-agent-avatar');
    expect(html).toContain('chat-agent-content');
    expect(html).toContain('chat-agent-name');
  });

  it('keeps manually expanded replies open and expands search targets', () => {
    const sandbox = loadMessages();
    sandbox.state.chatExpandedMessages.m1 = true;
    expect(sandbox.renderChatMessage({ id: 'm1', role: 'agent', content: 'long' })).not.toContain('chat-agent-body collapsed');
    sandbox.state.chatExpandedMessages.m1 = false;
    sandbox.state.chatSearchHighlightId = 'm1';
    const html = sandbox.renderChatMessage({ id: 'm1', role: 'agent', content: 'long' });
    expect(html).not.toContain('chat-agent-body collapsed');
    expect(html).toContain('jump-target');
    expect(html).toContain('aria-expanded="true"');
  });

  it('does not add folding controls to user or system messages', () => {
    const { renderChatMessage } = loadMessages();
    expect(renderChatMessage({ id: 'u1', role: 'user', content: 'question' })).not.toContain('data-chat-fold');
    expect(renderChatMessage({ id: 's1', role: 'system', content: 'note' })).not.toContain('data-chat-fold');
  });

  it('uses a four-line preview threshold and keeps technical controls in the options panel', () => {
    expect(HTML).toContain('max-height: 6.8em');
    expect(HTML).toContain('body.scrollHeight <= lineHeight * 4 + 2');
    expect(HTML).toContain('id="chatOptionsPanel"');
    expect(HTML).toContain('aria-controls="chatOptionsPanel"');
    expect(HTML).toContain('aria-controls="chatSearchBar"');
    expect(HTML).toContain('body.chat-search-open .chat-search-bar { display: flex; }');
  });
});

describe('supervisor chat M0 user message navigation', () => {
  it('mounts a desktop rail and mobile sheet with accessible controls', () => {
    expect(HTML).toContain('class="chat-thread-wrap"');
    expect(HTML).toContain('id="chatUserRail"');
    expect(HTML).toContain('id="chatUserNavToggle"');
    expect(HTML).toContain('id="chatUserNavScrim"');
    expect(HTML).toContain('data-chat-user-jump');
    expect(HTML).toContain('body.chat-user-nav-open .chat-user-rail');
    expect(HTML).toContain('"chat.userMessages": "用户消息定位"');
    expect(HTML).toContain('"chat.userMessages": "Jump to user message"');
  });

  it('shares message定位 between the rail and search and supports keyboard movement', () => {
    expect(SCRIPT).toContain('function renderChatUserRail()');
    expect(SCRIPT).toContain('function updateChatUserActive()');
    expect(SCRIPT).toContain('jumpToChatMessage(target.getAttribute(\'data-chat-user-jump\'))');
    expect(SCRIPT).toContain("ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp' && ev.key !== 'Home' && ev.key !== 'End'");
    expect(SCRIPT).toContain("$('chatLog').addEventListener('scroll', updateChatUserActive, { passive: true });");
  });

  it('adds cross-conversation search filters, result paging and conversation opening', () => {
    expect(HTML).toContain('id="chatSearchScope"');
    expect(HTML).toContain('id="chatSearchRole"');
    expect(HTML).toContain('id="chatSearchFrom"');
    expect(HTML).toContain('id="chatSearchTo"');
    expect(SCRIPT).toContain('/api/v1/chat/messages/search?${params.toString()}');
    expect(SCRIPT).toContain('data-chat-search-step');
    expect(SCRIPT).toContain('async function openChatSearchHit(hit, index)');
    expect(SCRIPT).toContain("String(ev.key || '').toLowerCase() === 'k'");
    expect(SCRIPT).toContain('data-chat-search-conversation');
  });
});
