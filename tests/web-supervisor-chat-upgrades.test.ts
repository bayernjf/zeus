/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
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

function sandboxForUpgrades(): Record<string, any> {
  const sandbox: Record<string, any> = {
    esc,
    t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
    tl: (key: string) => key,
    chatMemberInfo: (member: any) => ({
      id: String(member && member.employeeId || ''),
      name: String(member && member.employeeId === 'human-a' ? 'Alice' : (member && member.employeeId || '')),
      staffId: String(member && member.employeeId || ''),
      state: String(member && member.state || 'active'),
      role: String(member && member.role || 'participant'),
    }),
    chatMessageSenderName: (message: any) => String(message && (message.senderName || message.senderEmployeeId) || ''),
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice('function renderChatUpgradeSection(', 'async function openChatGroupDialog()')} this.renderChatUpgradeSection = renderChatUpgradeSection;`, sandbox);
  return sandbox;
}

const MESSAGES = [
  { id: 'm1', seq: 1, role: 'user', senderKind: 'human', senderEmployeeId: 'human-a', content: '先讨论执行方案' },
  { id: 'm2', seq: 2, role: 'user', senderKind: 'human', senderEmployeeId: 'human-b', content: '交给 agent-1' },
  { id: 'm3', seq: 3, role: 'system', senderKind: 'system', content: '系统消息不进入来源选择' },
];
const MEMBERS = [
  { employeeId: 'human-a', role: 'owner', state: 'active' },
  { employeeId: 'human-b', role: 'participant', state: 'active' },
  { employeeId: 'agent-1', role: 'agent', state: 'active', policy: 'manual' },
];

const CONVERSATION = {
  id: 'g1',
  kind: 'task_group',
  links: [
    { kind: 'board_card', objectId: 'b-001', role: 'primary' },
    { kind: 'meeting', objectId: 'mtg-1', role: 'context' },
    { kind: 'decision', objectId: 'dec_1', role: 'context' },
    { kind: 'org_task', objectId: 'task-1', role: 'context' },
  ],
  upgrades: [
    {
      id: 'up-m', kind: 'meeting', status: 'completed', targetObjectId: 'mtg-1',
      rationale: '形成会议结论', messageIds: ['m1', 'm2'],
    },
    {
      id: 'up-d', kind: 'decision', status: 'completed', targetObjectId: 'dec_1',
      rationale: '选择灰度', messageIds: ['m1'], decision: { chosen: ['灰度'], rejected: ['全量'] },
    },
    {
      id: 'up-e', kind: 'execution', status: 'requested',
      rationale: '落成可执行任务', messageIds: ['m2'],
      execution: { goal: '完成灰度', constraints: '不改后端', acceptance: '评审通过', assigneeEmployeeId: 'agent-1' },
    },
    {
      id: 'up-f', kind: 'execution', status: 'failed', errorCode: 'CHAT_UPGRADE_EXECUTION_FAILED',
      rationale: '重试创建任务', messageIds: ['m1'],
      execution: { goal: '重试目标', constraints: '重试约束', acceptance: '重试验收', assigneeEmployeeId: 'agent-1' },
    },
    {
      id: 'up-c', kind: 'execution', status: 'cancelled', rationale: '取消', messageIds: ['m1'],
    },
  ],
};

describe('CHAT-UP-05 task-group upgrade UI markup and contracts', () => {
  it('adds an upgrade entry beside group info and mobile-safe upgrade styles', () => {
    expect(HTML).toContain('id="chatGroupUpgradeToggle"');
    expect(HTML).toContain('data-i18n="chat.upgrades"');
    expect(HTML).toMatch(/\.chat-group-banner-actions \{[^}]*grid-area: action;[^}]*display: flex;/);
    expect(HTML).toMatch(/\.chat-group-banner-actions \{[^}]*flex-wrap: wrap;/);
    expect(HTML).toMatch(/\.chat-upgrade-source-option \{[^}]*min-height: 44px;/);
    expect(HTML).toMatch(/\.chat-upgrade-field textarea \{ min-height: 72px;/);
    expect(HTML).toMatch(/\.chat-upgrade-card \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
    expect(HTML).toMatch(/\.chat-upgrade-source-option input\[type="checkbox"\] \{[^}]*min-height: 18px;/);
    expect(HTML).toMatch(/@media \(max-width: 760px\)[\s\S]*\.chat-group-banner-actions \{ justify-content: flex-start; \}/);
    expect(HTML).toContain('if ($(\'chatGroupUpgradeToggle\')) $(\'chatGroupUpgradeToggle\').addEventListener(\'click\', function () { openChatGroupDialog(true); });');
  });

  it('loads detail upgrades into state and wires create, confirm, cancel and kind panels', () => {
    const thread = slice('async function loadChatThread()', 'async function loadEarlierChatMessages()');
    expect(thread).toContain('...(data && Array.isArray(data.upgrades) ? { upgrades: data.upgrades } : {}),');
    const dialog = slice('async function openChatGroupDialog()', 'async function openChatTaskGroupDialog()');
    expect(dialog).toContain('renderChatUpgradeSection(conv, { isOwner, messages: state.chatMessages || [], members: activeMembers, orgTasks })');
    expect(dialog).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades`, payload)");
    expect(dialog).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades/${encodeURIComponent(created.upgrade.id)}/confirm`, executionForm)");
    expect(dialog).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades/${encodeURIComponent(upgradeId)}/confirm`, form)");
    expect(dialog).toContain("principalApi('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/upgrades/${encodeURIComponent(upgradeId)}/cancel`, {})");
    expect(dialog).toContain('/execution-preflight');
    expect(dialog).toContain('chatUpgradeExecutionFormFrom(card)');
    expect(dialog).toContain('preflightUpgradeForm');
    expect(dialog).toContain('ensureUpgradePrechecks();');
    expect(SCRIPT).toContain("if (target.matches('[data-upgrade-field]'))");
    expect(dialog).toContain("t('chat.upgrade.needSources')");
    expect(dialog).toContain("t('chat.upgrade.needRationale')");
    expect(dialog).toContain("t('chat.upgrade.needDecision')");
    expect(dialog).toContain("t('chat.upgrade.needExecution')");
    expect(dialog).toContain('try { await loadChatThread(); renderInfo(); } catch');
    expect(SCRIPT).toContain("if (target.matches('[data-upgrade-kind]'))");
    expect(SCRIPT).toContain("panel.hidden = panel.getAttribute('data-upgrade-panel') !== kind;");
    expect(SCRIPT).toContain("jumpToChatMessage(messageId)");
  });

  it('renders owner creation form, records, execution confirm/cancel and result backlinks', () => {
    const sandbox = sandboxForUpgrades();
    const html = sandbox.renderChatUpgradeSection(CONVERSATION, { isOwner: true, messages: MESSAGES, members: MEMBERS });
    expect(html).toContain('data-upgrade-create');
    expect(html).toContain('data-upgrade-source value="m1"');
    expect(html).toContain('data-upgrade-source value="m2"');
    expect(html).not.toContain('data-upgrade-source value="m3"');
    expect(html).toContain('data-upgrade-kind');
    expect(html).toContain('value="meeting"');
    expect(html).toContain('value="decision"');
    expect(html).toContain('value="execution"');
    expect(html).toContain('data-upgrade-panel="decision" hidden');
    expect(html).toContain('data-upgrade-panel="execution" hidden');
    expect(html).toContain('data-upgrade-field="chosen"');
    expect(html).toContain('data-upgrade-field="rejected"');
    expect(html).toContain('data-upgrade-field="goal"');
    expect(html).toContain('data-upgrade-field="constraints"');
    expect(html).toContain('data-upgrade-field="acceptance"');
    expect(html).toContain('data-upgrade-field="assigneeEmployeeId"');
    expect(html).toContain('data-upgrade-field="title"');
    expect(html).toContain('data-upgrade-submit');
    expect(html).toContain('data-upgrade-precheck-box="create"');
    expect(html).toContain('chat.upgrade.precheckHint');
    expect(html).toContain('data-upgrade-card="up-m"');
    expect(html).toContain('data-upgrade-kind="meeting" data-upgrade-status="completed"');
    expect(html).toContain('data-upgrade-card="up-d"');
    expect(html).toContain('data-upgrade-card="up-e" data-upgrade-kind="execution" data-upgrade-status="requested"');
    expect(html).toContain('data-upgrade-confirm="up-e"');
    expect(html).toContain('data-upgrade-cancel="up-e"');
    expect(html).toContain('data-upgrade-preflight="up-e"');
    expect(html).toContain('data-upgrade-precheck-box="up-e"');
    expect(html).toContain('value="完成灰度"');
    expect(html).toContain('value="agent-1" selected');
    expect(html).toContain('data-upgrade-card="up-f" data-upgrade-kind="execution" data-upgrade-status="failed"');
    expect(html).toContain('chat.upgrade.error:{&quot;code&quot;:&quot;CHAT_UPGRADE_EXECUTION_FAILED&quot;}');
    expect(html).toContain('chat.upgrade.retry');
    expect(html).toContain('data-upgrade-confirm="up-f"');
    expect(html).not.toContain('data-upgrade-cancel="up-f"');
    expect(html).toContain('data-upgrade-card="up-c"');
    expect(html).not.toContain('data-upgrade-confirm="up-m"');
    expect(html).not.toContain('data-upgrade-confirm="up-d"');
    expect(html).toContain('data-upgrade-source-id="m1"');
    expect(html).toContain('data-upgrade-source-id="m2"');
    expect(html).toContain('data-upgrade-link-kind="meeting" data-upgrade-link-id="mtg-1" data-upgrade-link-role="context"');
    expect(html).toContain('data-upgrade-link-kind="decision" data-upgrade-link-id="dec_1" data-upgrade-link-role="context"');
    expect(html).toContain('data-upgrade-link-kind="org_task" data-upgrade-link-id="task-1" data-upgrade-link-role="context"');
    expect(html).toContain('data-upgrade-link-kind="board_card" data-upgrade-link-id="b-001" data-upgrade-link-role="primary"');
  });

  it('renders execution preflight states and keeps stale form results hidden', () => {
    const sandbox: Record<string, any> = {
      esc,
      t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
      state: { chatUpgradePrechecks: {} },
      renderChatOrgTaskPrecheckResultHtml: (preflight: any) => `<div data-stub-preflight>${String(preflight.ready)}</div>`,
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${slice('function chatUpgradeExecutionFormFromFields(', 'function chatOrgTaskStatusLabel(')}`
      + ' this.chatUpgradeExecutionFormFromFields = chatUpgradeExecutionFormFromFields;'
      + ' this.chatUpgradePrecheckKey = chatUpgradePrecheckKey;'
      + ' this.renderChatUpgradePrecheckHtml = renderChatUpgradePrecheckHtml;',
      sandbox,
    );
    const form = sandbox.chatUpgradeExecutionFormFromFields({
      goal: '目标', constraints: '约束', acceptance: '验收',
      assigneeEmployeeId: 'agent-1', workspaceRepo: '/repo/a', deadlineMs: 300000,
    });
    expect(form).toEqual({
      goal: '目标', constraints: '约束', acceptance: '验收',
      assigneeEmployeeId: 'agent-1', workspaceRepo: '/repo/a', deadlineMs: 300000,
    });
    expect(sandbox.chatUpgradeExecutionFormFromFields({ goal: '目标' })).toBeNull();

    const hint = sandbox.renderChatUpgradePrecheckHtml('up-1', null);
    expect(hint).toContain('chat.upgrade.precheckHint');
    expect(hint).toContain('data-upgrade-precheck-hint');

    const key = sandbox.chatUpgradePrecheckKey(form);
    sandbox.state.chatUpgradePrechecks['up-1'] = { key, status: 'ready', preflight: { ready: true, checks: [] } };
    const ready = sandbox.renderChatUpgradePrecheckHtml('up-1', form);
    expect(ready).toContain('data-upgrade-precheck-verdict="ready"');
    expect(ready).toContain('chat.upgrade.precheckReady');
    expect(ready).toContain('data-stub-preflight');

    sandbox.state.chatUpgradePrechecks['up-1'] = { key, status: 'ready', preflight: { ready: false, checks: [] } };
    const blocked = sandbox.renderChatUpgradePrecheckHtml('up-1', form);
    expect(blocked).toContain('data-upgrade-precheck-verdict="blocked"');
    expect(blocked).toContain('chat.upgrade.precheckBlocked');

    const stale = sandbox.renderChatUpgradePrecheckHtml('up-1', { ...form, workspaceRepo: '/repo/b' });
    expect(stale).toContain('data-upgrade-precheck-loading');

    sandbox.state.chatUpgradePrechecks['up-1'] = { key, status: 'error', message: 'offline' };
    const failed = sandbox.renderChatUpgradePrecheckHtml('up-1', form);
    expect(failed).toContain('data-upgrade-precheck-error');
    expect(failed).toContain('chat.upgrade.precheckFailed');
  });

  it('keeps non-owners read-only and still shows source trace and backlinks', () => {
    const sandbox = sandboxForUpgrades();
    const html = sandbox.renderChatUpgradeSection(CONVERSATION, { isOwner: false, messages: MESSAGES, members: MEMBERS });
    expect(html).not.toContain('data-upgrade-create');
    expect(html).not.toContain('data-upgrade-submit');
    expect(html).not.toContain('data-upgrade-confirm=');
    expect(html).not.toContain('data-upgrade-cancel=');
    expect(html).toContain('chat.upgrade.ownerOnly');
    expect(html).toContain('data-upgrade-card="up-e"');
    expect(html).toContain('data-upgrade-source-id="m1"');
    expect(html).toContain('data-upgrade-link-kind="org_task"');
  });

  it('renders empty states and escapes untrusted content in upgrades and source messages', () => {
    const sandbox = sandboxForUpgrades();
    const empty = sandbox.renderChatUpgradeSection({ kind: 'task_group', links: [], upgrades: [] }, { isOwner: true, messages: [], members: [] });
    expect(empty).toContain('chat.upgradeNoMessages');
    expect(empty).toContain('chat.upgrade.empty');
    expect(empty).not.toContain('data-upgrade-source value=');
    expect(empty).not.toContain('chat.upgrade.results');

    const evil = sandbox.renderChatUpgradeSection({
      kind: 'task_group',
      links: [{ kind: 'meeting', objectId: '<img src=x>', role: 'context' }],
      upgrades: [{
        id: 'u-evil', kind: 'meeting', status: 'completed', targetObjectId: '<img src=x>',
        rationale: '<script>alert(1)</script>', messageIds: ['m-evil'],
      }],
    }, {
      isOwner: true,
      messages: [{ id: 'm-evil', seq: 1, role: 'user', senderKind: 'human', senderEmployeeId: '<b>x</b>', content: '<img src=x onerror=1>' }],
      members: [{ employeeId: '<evil>', state: 'active' }],
    });
    expect(evil).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(evil).not.toContain('<script>alert(1)</script>');
    expect(evil).not.toContain('<img src=x');
    expect(evil).toContain('&lt;img src=x&gt;');
    expect(evil).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

function sandboxForConversationDetail(): Record<string, any> {
  const sandbox: Record<string, any> = {
    state: {
      chatConversationId: '',
      chatConversation: null,
      chatConversations: [],
    },
    chatConversationApi: () => Promise.resolve(null),
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice('function chatConversationWithDetail(', 'function chatEmployeeById(')} this.chatConversationWithDetail = chatConversationWithDetail; this.fetchChatConversationDetail = fetchChatConversationDetail;`, sandbox);
  return sandbox;
}

describe('CHAT-UP-05 upgrade detail refresh race regression', () => {
  it('preserves detail upgrades/links when a list summary replaces the current conversation', () => {
    const sandbox = sandboxForConversationDetail();
    const detail = {
      id: 'g1', kind: 'task_group', title: 'old', members: [{ employeeId: 'm1' }],
      upgrades: [{ id: 'u1', kind: 'meeting', status: 'completed' }],
      links: [{ kind: 'meeting', objectId: 'mtg-1', role: 'context' }],
    };
    const summary = { id: 'g1', kind: 'task_group', title: 'new', unreadCount: 2 };
    const merged = sandbox.chatConversationWithDetail(summary, detail);
    expect(merged.title).toBe('new');
    expect(merged.unreadCount).toBe(2);
    expect(merged.upgrades).toEqual(detail.upgrades);
    expect(merged.links).toEqual(detail.links);
    expect(merged.members).toEqual(detail.members);
    // A different conversation must not inherit stale detail.
    const other = sandbox.chatConversationWithDetail({ id: 'g2', kind: 'task_group' }, detail);
    expect(other.upgrades).toBeUndefined();
    expect(other.links).toBeUndefined();
  });

  it('fetches fresh upgrades for an open task-group dialog and ignores stale responses after switching', async () => {
    const sandbox = sandboxForConversationDetail();
    sandbox.state.chatConversationId = 'g1';
    sandbox.state.chatConversation = { id: 'g1', kind: 'task_group', title: 'summary', links: [{ kind: 'board_card', objectId: 'b-1', role: 'primary' }] };
    sandbox.state.chatConversations = [{ id: 'g1', kind: 'task_group', title: 'summary' }];
    sandbox.chatConversationApi = () => Promise.resolve({
      conversation: { id: 'g1', kind: 'task_group', title: 'fresh' },
      upgrades: [{ id: 'u2', kind: 'decision', status: 'completed' }],
    });
    const data = await sandbox.fetchChatConversationDetail('g1');
    expect(data.upgrades).toHaveLength(1);
    expect(sandbox.state.chatConversation.title).toBe('fresh');
    expect(sandbox.state.chatConversation.upgrades).toEqual([{ id: 'u2', kind: 'decision', status: 'completed' }]);
    expect(sandbox.state.chatConversation.links).toEqual([{ kind: 'board_card', objectId: 'b-1', role: 'primary' }]);
    expect(sandbox.state.chatConversations[0].upgrades).toHaveLength(1);

    // A response for a conversation the user already left must not overwrite state.
    let resolveSlow: (value: any) => void = () => {};
    const slow = new Promise(resolve => { resolveSlow = resolve; });
    sandbox.chatConversationApi = () => slow;
    const pending = sandbox.fetchChatConversationDetail('g1');
    sandbox.state.chatConversationId = 'g2';
    sandbox.state.chatConversation = { id: 'g2', kind: 'task_group', upgrades: [] };
    resolveSlow({ conversation: { id: 'g1', kind: 'task_group' }, upgrades: [{ id: 'late' }] });
    const late = await pending;
    expect(late).toBeNull();
    expect(sandbox.state.chatConversation).toEqual({ id: 'g2', kind: 'task_group', upgrades: [] });
  });

  it('wires the detail refresh into dialog opening and upgrade mutations', () => {
    const loadChat = slice('async function loadChat()', 'async function refreshChatConversations(');
    expect(loadChat).toContain('state.chatConversation = chatConversationWithDetail(current, state.chatConversation);');
    const dialog = slice('async function openChatGroupDialog()', 'async function openChatTaskGroupDialog()');
    expect(dialog).toContain('fetchChatConversationDetail(conversationId).catch(() => null),');
    expect(dialog.match(/await fetchChatConversationDetail\(conversationId\);/g)).toHaveLength(3);
    const searchHit = slice('async function openChatSearchHit(', 'async function newChatConversation()');
    expect(searchHit).toContain('if (data && Array.isArray(data.upgrades)) summary.upgrades = data.upgrades;');
  });
});
