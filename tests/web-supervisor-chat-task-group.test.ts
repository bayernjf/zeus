/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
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

describe('CHAT-TG-06 task-group markup and responsive CSS', () => {
  it('renders header, participants, anchor, mention/reply controls and a new-group entry', () => {
    expect(HTML).toContain('id="chatNewGroup"');
    expect(HTML).toContain('id="chatGroupBanner"');
    expect(HTML).toContain('id="chatGroupAnchorKind"');
    expect(HTML).toContain('id="chatGroupAnchorTitle"');
    expect(HTML).toContain('id="chatGroupAnchorStatus"');
    expect(HTML).toContain('id="chatGroupParticipantsSummary"');
    expect(HTML).toContain('id="chatGroupAgentStatus" role="status" aria-live="polite"');
    expect(HTML).toContain('id="chatGroupInfoToggle"');
    expect(HTML).toContain('id="chatComposeToolbar"');
    expect(HTML).toContain('id="chatMentionToggle" aria-haspopup="listbox"');
    expect(HTML).toContain('aria-controls="chatMentionMenu"');
    expect(HTML).toContain('id="chatReplyBar"');
    expect(HTML).toContain('id="chatMentionMenu" role="listbox"');
  });

  it('keeps mobile task-group controls usable at 360/390px without horizontal overflow', () => {
    expect(HTML).toMatch(/\.chat-group-banner \.btn \{[^}]*min-height: 44px;/);
    expect(HTML).toMatch(/\.chat-mention-toggle \{ min-height: 44px;/);
    expect(HTML).toMatch(/\.chat-group-member select, \.chat-group-add select, \.chat-group-dlg \.btn, \.chat-group-dlg input, \.chat-group-dlg select \{ min-height: 44px; \}/);
    expect(HTML).toMatch(/\.chat-mention-item \{ display: grid;[^}]*min-height: 48px;/);
    expect(HTML).toMatch(/\.chat-participant-option \{[^}]*min-height: 48px;/);
    expect(HTML).toContain('grid-template-areas: "main action" "sub action";');
    expect(HTML).toContain('@media (max-width: 760px)');
    expect(HTML).toMatch(/\.chat-group-dlg \{ width: 100vw; max-width: 100vw;/);
    expect(HTML).toMatch(/\.chat-mention-menu \{ position: fixed; left: 0; right: 0; bottom: 0;/);
    expect(HTML).toContain('minmax(0, 1fr)');
    expect(HTML).toContain('text-overflow: ellipsis');
    expect(HTML).toContain('overflow-wrap: anywhere');
  });

  it('expresses agent state with text, not color alone', () => {
    expect(SCRIPT).toContain("t(turn.status === 'queued' ? 'chat.agentQueued' : 'chat.agentRunning')");
    expect(SCRIPT).toContain("t(turn.status === 'queued' ? 'chat.agentQueued' : 'chat.agentRunning')");
    expect(SCRIPT).toContain("info.type === 'agent' ? t('chat.agentIdle') : ''");
    expect(SCRIPT).toContain("chat.agentQueued");
    expect(SCRIPT).toContain("chat.agentRunning");
  });
});

describe('CHAT-TG-06 task-group client contracts', () => {
  it('sends task-group messages with principalApi, replyTo, and queue-aware follow-up', () => {
    const send = slice('async function sendChat()', '// ===== Slash skill menu');
    expect(send).toContain('if (taskGroup && !state.chatPrincipal)');
    expect(send).toContain("const replyToMessageId = state.chatReplyTo && state.chatReplyTo.id ? String(state.chatReplyTo.id) : '';");
    expect(send).toContain('if (replyToMessageId) body.replyToMessageId = replyToMessageId;');
    expect(send).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/messages`, body)");
    expect(send).toContain('triggeredTurns');
    expect(send).toContain('triggerErrors');
    expect(send).toContain("t('chat.queueFullFor', { names })");
    expect(send).toContain("t('chat.agentQueuedToast', { name: queuedNames.join(t('chat.memberSeparator')) })");
    expect(send.indexOf('clearChatSending(conversationId);')).toBeGreaterThan(-1);
    expect(send.indexOf('subscribeChatTurn(streamTurn.id')).toBeGreaterThan(send.indexOf('clearChatSending(conversationId);'));
    expect(send).toContain('const streamTurn = triggeredTurns.find');
    expect(send).toContain('scheduleChatTaskGroupPoll();');
  });

  it('loads active turns and marks task-group reads read for the current principal', () => {
    const thread = slice('async function loadChatThread()', 'async function loadEarlierChatMessages()');
    expect(thread).toContain('setChatTaskGroupTurns(id, Array.isArray(data && data.activeTurns) ? data.activeTurns : []);');
    expect(thread).toContain('chatIsPrincipalConversation(state.chatConversation)');
    expect(thread).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(id)}/read`, {})");
    expect(thread).toContain('subscribeChatTurn(running[0].id, id, state.chatEmployeeId, running[0])');
  });

  it('implements group info, policy/remove/add/trigger, and new task-group creation flows', () => {
    const info = slice('async function openChatGroupDialog()', 'async function openChatTaskGroupDialog()');
    expect(info).toContain("principalApi('GET', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members`)");
    expect(info).toContain("principalApi('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(employeeId)}`, { state: 'left' })");
    expect(info).toContain("principalApi('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(employeeId)}`, { policy })");
    expect(info).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/members`, payload)");
    expect(info).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/agent-turns`, { employeeId, clientRequestId })");
    expect(info).toContain('AGENT_QUEUE_FULL');
    expect(info).toContain("['manual', 'mention', 'reply']");

    const create = slice('async function openChatTaskGroupDialog()', "  $('chatSend').addEventListener");
    expect(create).toContain("principalApi('GET', '/api/v1/chat/principal-employees')");
    expect(create).toContain('`/api/v1/board/tasks?organizationId=${encodeURIComponent(orgId)}`');
    expect(create).toContain('`/api/v1/org/tasks?organizationId=${encodeURIComponent(orgId)}`');
    expect(create).toContain("kind: 'task_group', organizationId: orgId, anchor: { kind, objectId }, participants");
    expect(create).toContain("const payload = { kind: 'task_group'");
    expect(create).toContain('data-new-group-participant');
    expect(create).toContain('data-new-group-anchor');
  });

  it('inserts staff ids (unique even for duplicate names) into the draft', () => {
    const mention = slice('function chatMentionCandidates()', 'function closeChatGroupDialogs()');
    expect(mention).toContain("data-chat-mention=\"${esc(member.staffId)}\"");
    expect(mention).toContain("const token = '@' + (item ? item.staffId : staffId) + ' ';");
    expect(mention).toContain('state.chatMentionOpen = false;');
  });
});

describe('CHAT-TG-06 task-group VM behavior', () => {
  it('renders group senders, reply quotes and reply actions without using the DM employee slot', () => {
    const sandbox: Record<string, any> = {
      state: {
        chatConversation: { kind: 'task_group', id: 'g1' },
        chatPrincipal: { principal: { id: 'p1' } },
        chatEmployees: [
          { id: 'human-a', name: 'Alice', staffId: 'staff-a', type: 'human' },
          { id: 'agent-1', name: 'Bot', staffId: 'staff-bot', type: 'agent' },
        ],
        chatEmployeeId: '',
        chatSearchHighlightId: null,
        chatExpandedMessages: {},
        chatMessages: [{ id: 'm1', role: 'user', senderEmployeeId: 'human-a', content: '请处理' }],
      },
      chatIsHumanConversation: (conversation?: { kind?: string }) => conversation?.kind === 'human_dm',
      t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
      esc,
      formatChatBody: (content: string) => `<p>${esc(content)}</p>`,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function renderChatMessage(', 'function renderChatStream(')} this.renderChatMessage = renderChatMessage;`, sandbox);

    const human = sandbox.renderChatMessage({ id: 'm1', role: 'user', senderEmployeeId: 'human-a', content: '请处理' });
    expect(human).toContain('class="chat-msg human"');
    expect(human).toContain('Alice');
    expect(human).toContain('data-chat-reply="m1"');

    const agent = sandbox.renderChatMessage({ id: 'm2', role: 'agent', senderEmployeeId: 'agent-1', content: '完成', replyToMessageId: 'm1' });
    expect(agent).toContain('class="chat-msg agent"');
    expect(agent).toContain('Bot');
    expect(agent).not.toContain('chat.noRole');
    expect(agent).toContain('class="chat-reply-quote"');
    expect(agent).toContain('Alice');
    expect(agent).toContain('data-chat-reply="m2"');
  });

  it('merges running/queued turns into task-group conversation state', () => {
    const sandbox: Record<string, any> = {
      state: {
        chatEmployees: [{ id: 'agent-1', name: 'Bot', staffId: 'staff-bot', type: 'agent' }],
        chatStream: null,
        chatTaskGroupStatus: { g1: [{ id: 't1', employeeId: 'agent-1', status: 'queued' }] },
      },
      chatConversationEmployee: () => null,
      chatEmployeeRunning: () => false,
      t: (key: string) => key,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function chatIsHumanConversation(', 'function chatFallbackFor(')}`, sandbox);
    vm.runInContext(`${slice('function chatConversationState(', 'function renderChatEmployeeOptions(')} this.chatConversationState = chatConversationState;`, sandbox);
    const queued = sandbox.chatConversationState({ id: 'g1', kind: 'task_group' });
    expect(queued).toMatchObject({ running: false, queued: true, disabled: false, taskGroup: true });
    sandbox.state.chatTaskGroupStatus = { g1: [{ id: 't1', employeeId: 'agent-1', status: 'running' }] };
    const running = sandbox.chatConversationState({ id: 'g1', kind: 'task_group' });
    expect(running).toMatchObject({ running: true, queued: false, taskGroup: true });
  });

  it('renders the group banner with anchor, participant summary and text agent status', () => {
    const els: Record<string, any> = {};
    for (const id of ['chatGroupBanner', 'chatGroupAnchorKind', 'chatGroupAnchorTitle', 'chatGroupAnchorStatus', 'chatGroupParticipantsSummary', 'chatGroupAgentStatus', 'chatGroupInfoToggle']) {
      els[id] = { hidden: true, textContent: '', setAttribute() {} };
    }
    const sandbox: Record<string, any> = {
      state: {
        view: 'board',
        chatConversation: {
          id: 'g1', kind: 'task_group', title: 'M2 任务群',
          anchor: { kind: 'board_card', objectId: 'b-001', title: '实现 M2', status: 'in_progress' },
          members: [
            { employeeId: 'human-a', role: 'owner', state: 'active' },
            { employeeId: 'agent-1', role: 'agent', state: 'active', policy: 'mention' },
          ],
        },
        chatEmployees: [
          { id: 'human-a', name: 'Alice', staffId: 'staff-a', type: 'human' },
          { id: 'agent-1', name: 'Bot', staffId: 'staff-bot', type: 'agent' },
        ],
        chatTaskGroupStatus: { g1: [{ id: 't1', employeeId: 'agent-1', status: 'running' }] },
        chatStream: null,
      },
      $: (id: string) => els[id] ?? null,
      t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
      esc,
      chatEmployeeInitial: (name: string) => String(name || '?').slice(0, 1).toUpperCase(),
      chatOrgTaskStripItems: () => [{ task: { status: 'done' } }],
      renderChatOrgTaskStrip: () => {},
      stopChatOrgTaskStripPoll: () => {},
      scheduleChatOrgTaskStripPoll: () => {},
      refreshChatOrgTaskStrip: () => Promise.resolve(),
      ensureChatOrgTaskPreflights: () => Promise.resolve(false),
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function chatIsHumanConversation(', 'function chatFallbackFor(')}`, sandbox);
    vm.runInContext(`${slice('function renderChatGroupBanner()', '// 6.18: 会话导出')} this.renderChatGroupBanner = renderChatGroupBanner;`, sandbox);
    sandbox.renderChatGroupBanner();
    expect(els.chatGroupBanner.hidden).toBe(false);
    expect(els.chatGroupAnchorKind.textContent).toContain('chat.anchor.board_card');
    expect(els.chatGroupAnchorTitle.textContent).toBe('实现 M2');
    expect(els.chatGroupAnchorStatus.textContent).toBe('in_progress');
    expect(els.chatGroupParticipantsSummary.textContent).toContain('"n":2');
    expect(els.chatGroupParticipantsSummary.textContent).toContain('Alice');
    expect(els.chatGroupParticipantsSummary.textContent).toContain('Bot (staff-bot)');
    expect(els.chatGroupAgentStatus.textContent).toContain('chat.agentStatus');
    expect(els.chatGroupAgentStatus.textContent).toContain('chat.agentRunning');
    expect(els.chatGroupInfoToggle.textContent).toContain('chat.groupInfo');

    sandbox.state.chatConversation = { id: 'g2', kind: 'human_dm' };
    sandbox.renderChatGroupBanner();
    expect(els.chatGroupBanner.hidden).toBe(true);
  });

  it('opens the mention menu with unique staff ids and inserts the chosen mention', () => {
    const menu: Record<string, any> = { hidden: true, innerHTML: '', querySelector: () => null };
    const toggle: Record<string, any> = { attrs: {}, setAttribute(key: string, value: string) { this.attrs[key] = value; } };
    const input: Record<string, any> = {
      value: 'hi', selectionStart: 2, selectionEnd: 2, focused: false,
      setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; },
      focus() { this.focused = true; },
    };
    const sandbox: Record<string, any> = {
      state: {
        chatConversation: {
          kind: 'task_group',
          members: [
            { employeeId: 'a1', role: 'owner', state: 'active' },
            { employeeId: 'a2', role: 'agent', state: 'active', policy: 'mention' },
          ],
        },
        chatEmployees: [
          { id: 'a1', name: '重名助手', staffId: 'dup-staff-a', type: 'agent' },
          { id: 'a2', name: '重名助手', staffId: 'dup-staff-b', type: 'agent' },
        ],
        chatMentionItems: [], chatMentionIndex: 0, chatMentionOpen: false,
      },
      $: (id: string) => (id === 'chatMentionMenu' ? menu : id === 'chatMentionToggle' ? toggle : id === 'chatInput' ? input : null),
      t: (key: string) => key,
      esc,
      chatEmployeeInitial: (name: string) => String(name || '?').slice(0, 1).toUpperCase(),
      autosizeChatInput: () => {},
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function chatIsHumanConversation(', 'function chatFallbackFor(')}`, sandbox);
    vm.runInContext(`${slice('function chatMentionCandidates()', 'function closeChatGroupDialogs()')}`, sandbox);
    sandbox.renderChatMentionMenu();
    expect(menu.hidden).toBe(true);
    expect(toggle.attrs['aria-expanded']).toBe('false');
    sandbox.openChatMentionMenu();
    expect(menu.hidden).toBe(false);
    expect(menu.innerHTML).toContain('data-chat-mention="dup-staff-a"');
    expect(menu.innerHTML).toContain('data-chat-mention="dup-staff-b"');
    expect(menu.innerHTML).toContain('aria-selected="true"');
    sandbox.moveChatMentionSelection(1);
    expect(sandbox.state.chatMentionIndex).toBe(1);
    sandbox.insertChatMention('dup-staff-b');
    expect(input.value).toBe('hi @dup-staff-b ');
    expect(input.selectionStart).toBe('hi @dup-staff-b '.length);
    expect(input.focused).toBe(true);
    expect(sandbox.state.chatMentionOpen).toBe(false);
    expect(menu.hidden).toBe(true);
  });

  it('handles mention keyboard navigation before sending', () => {
    const inserted: string[] = [];
    let closed = 0;
    const sandbox: Record<string, any> = {
      state: {
        chatMentionOpen: true,
        chatMentionItems: [{ staffId: 'staff-a' }, { staffId: 'staff-b' }],
        chatMentionIndex: 0,
        chatSkillItems: [],
      },
      $: () => null,
      moveChatMentionSelection: (delta: number) => { sandbox.state.chatMentionIndex += delta; },
      insertChatMention: (staffId: string) => { inserted.push(staffId); },
      closeChatMentionMenu: () => { closed += 1; },
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function chatInputKeydown(', 'async function stopChatTurn()')} this.chatInputKeydown = chatInputKeydown;`, sandbox);
    const down = { isComposing: false, key: 'ArrowDown', preventDefault() {} };
    sandbox.chatInputKeydown(down);
    expect(sandbox.state.chatMentionIndex).toBe(1);
    const enter = { isComposing: false, key: 'Enter', preventDefault() {} };
    sandbox.chatInputKeydown(enter);
    expect(inserted).toEqual(['staff-b']);
    expect(closed).toBe(0);
  });

  it('keeps task-group input usable while agents run and never turns send into stop', () => {
    const els: Record<string, any> = {};
    const makeEl = (): any => {
      const el: any = {
        hidden: true, disabled: false, textContent: '', className: '', value: '',
        attrs: {} as Record<string, string>, classes: {} as Record<string, boolean>,
        setAttribute(k: string, v: string) { el.attrs[k] = v; },
        getAttribute(k: string) { return el.attrs[k] ?? null; },
        classList: { toggle(k: string, on: boolean) { el.classes[k] = on; } },
      };
      return el;
    };
    for (const id of ['chatInput', 'chatSend', 'chatSkills', 'chatComposeToolbar', 'chatMentionToggle', 'chatStatus', 'chatReplyBar']) {
      els[id] = makeEl();
    }
    const sandbox: Record<string, any> = {
      state: {
        chatConversationId: 'g1',
        chatConversation: { id: 'g1', kind: 'task_group' },
        chatEmployeeId: '',
        chatSendingByConversation: {},
        chatEmployees: [],
        chatMentionOpen: false,
        chatMentionItems: [],
        chatTaskGroupStatus: {},
        chatReplyTo: null,
        chatStream: null,
      },
      $: (id: string) => els[id] ?? null,
      t: (key: string) => key,
      chatConversationSending: (pending: Record<string, string>, id: string) => !!id && Object.prototype.hasOwnProperty.call(pending || {}, id),
      chatIsHumanConversation: (conversation?: { kind?: string }) => conversation?.kind === 'human_dm',
      chatEffectiveRuntime: () => '',
      chatFallbackFor: () => null,
      chatRuntimeOptions: () => {},
      autosizeChatInput: () => {},
      renderChatReplyBar: () => {},
      renderChatMentionMenu: () => {},
      scheduleChatTaskGroupPoll: () => {},
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function renderChatCompose()', 'async function loadChat()')} this.renderChatCompose = renderChatCompose;`, sandbox);
    sandbox.state.chatTaskGroupStatus = { g1: [{ id: 't1', employeeId: 'a1', status: 'running' }] };
    sandbox.renderChatCompose();
    expect(els.chatSend.textContent).toBe('chat.send');
    expect(els.chatSend.getAttribute('data-mode')).toBe('send');
    expect(els.chatSend.disabled).toBe(false);
    expect(els.chatInput.disabled).toBe(false);
    expect(els.chatSkills.hidden).toBe(true);
    expect(els.chatComposeToolbar.hidden).toBe(false);
    expect(els.chatMentionToggle.hidden).toBe(false);

    sandbox.state.chatSendingByConversation = { g1: '' };
    sandbox.renderChatCompose();
    expect(els.chatSend.textContent).toBe('chat.sending');
    expect(els.chatSend.getAttribute('data-mode')).toBe('send');
    expect(els.chatSend.disabled).toBe(true);
    expect(els.chatSend.classes.danger).toBe(false);
    expect(els.chatInput.disabled).toBe(true);
  });
});

describe('CHAT-TG-07 chat metrics monitor panel', () => {
  it('ships a monitor panel and loads the chat metrics snapshot', () => {
    expect(HTML).toContain('id="chatMetricsBody"');
    expect(HTML).toContain('GET /api/v1/chat/metrics');
    expect(SCRIPT).toContain("api('GET', '/api/v1/chat/metrics')");
    expect(SCRIPT).toContain('renderChatMetrics(chatMetrics)');
    expect(SCRIPT).toContain("t('chatMetrics.upgradeBreakdown'");
    expect(SCRIPT).toContain('chatMetrics.failed');
  });

  it('renders upgrade rate as unavailable instead of faking zero', () => {
    const render = slice('function renderChatMetrics(m)', 'function renderMetrics(m)');
    expect(render).toContain("pct(upgrades.successRate)");
    expect(render).toContain("t('chatMetrics.upgradeBreakdown'");
    expect(render).toContain("pct = /** @param {any} [v] */ v => v == null ? '—'");
    const els: Record<string, any> = { chatMetricsBody: { innerHTML: '' } };
    const sandbox: Record<string, any> = {
      $: (id: string) => els[id] ?? null,
      t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
      emptyRow: (msg: string) => `<div class="empty">${msg || 'none'}</div>`,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${slice('function renderChatMetrics(m)', 'function renderMetrics(m)')} this.renderChatMetrics = renderChatMetrics;`, sandbox);
    sandbox.renderChatMetrics({ upgrades: { enabled: true, total: 0, completed: 0, failed: 0, cancelled: 0, requested: 0, successRate: null } });
    expect(els.chatMetricsBody.innerHTML).toContain('>—</div>');
    expect(els.chatMetricsBody.innerHTML).toContain('chatMetrics.upgradeBreakdown:{"completed":0,"failed":0,"requested":0,"cancelled":0}');
    sandbox.renderChatMetrics({ upgrades: { enabled: true, total: 2, completed: 1, failed: 1, cancelled: 0, requested: 0, successRate: 0.5 } });
    expect(els.chatMetricsBody.innerHTML).toContain('class="value bad">50%</div>');
    expect(els.chatMetricsBody.innerHTML).toContain('chatMetrics.upgradeBreakdown:{"completed":1,"failed":1,"requested":0,"cancelled":0}');
  });
});
