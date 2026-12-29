import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * T0-M10a a5 layout V1: the chat is the default workspace, the old navigation
 * moves into a grouped menu without losing routes, and the employee column
 * exposes the metadata needed to identify who is answering.
 */
const HTML = readSupervisorHtml();

describe('supervisor chat pagination (6.16)', () => {
  it('loads the latest bounded page, exposes older cursors and merges earlier pages', () => {
    expect(HTML).toContain('?limit=50`');
    expect(HTML).toContain('state.chatMessageNextBefore = (data && data.nextBefore) || null;');
    expect(HTML).toContain('state.chatMessageHasMore = !!(data && data.hasMore);');
    expect(HTML).toContain('before=${encodeURIComponent(before)}');
    expect(HTML).toContain('const merged = new Map(older.map(m => [m.id, m]));');
    expect(HTML).toContain('data-chat-earlier');
    expect(HTML).toContain('"chat.loadEarlier": "加载更早消息"');
    expect(HTML).toContain('"chat.loadEarlier": "Load earlier messages"');
  });
});

describe('supervisor chat message search (6.17)', () => {
  it('searches inside the open conversation, renders escaped highlights and jumps across pages', () => {
    expect(HTML).toContain('id="chatSearchForm"');
    expect(HTML).toContain('id="chatSearchInput"');
    expect(HTML).toContain('id="chatSearchResults"');
    expect(HTML).toContain('data-i18n-ph="chat.searchPlaceholder"');
    expect(HTML).toContain('data-i18n="chat.searchGo"');
    expect(HTML).toContain('"chat.searchPlaceholder": "搜索本会话消息"');
    expect(HTML).toContain('"chat.searchPlaceholder": "Search this conversation"');
    expect(HTML).toContain('/messages/search?q=${encodeURIComponent(query)}&limit=20');
    expect(HTML).toContain('if (seq !== state.chatSearchSeq) return;');
    expect(HTML).toContain('if (state.chatSearchScope === \'current\' && state.chatConversationId !== id) return;');
    expect(HTML).toContain('data-chat-search-hit="${esc(hit.id)}"');
    expect(HTML).toContain('highlightChatSnippet(hit.snippet, state.chatSearchQuery)');
    expect(HTML).toContain("+ '<mark>' + esc(source.slice(hit, hit + q.length)) + '</mark>'");
    expect(HTML).toContain('data-chat-msg-id="${esc(m.id)}"');
    expect(HTML).toContain("jump-target");
    expect(HTML).toContain('node.scrollIntoView({ block: \'center\' })');
    expect((HTML.match(/resetChatSearch\(\);/g) || []).length).toBeGreaterThanOrEqual(7);
  });
});

describe('supervisor chat export (6.18)', () => {
  it('offers a markdown export button that downloads with the conversation filename', () => {
    expect(HTML).toContain('id="chatExport"');
    expect(HTML).toContain('data-i18n="chat.export"');
    expect(HTML).toContain('data-i18n-title="chat.exportTitle"');
    expect(HTML).toContain('"chat.export": "导出"');
    expect(HTML).toContain('"chat.export": "Export"');
    expect(HTML).toContain('"chat.exportTitle": "导出为 Markdown"');
    expect(HTML).toContain('"chat.exportFail": "导出失败：{msg}"');
    expect(HTML).toContain('exportBtn.disabled = !state.chatConversationId;');
    expect(HTML).toContain('/api/v1/chat/conversations/${encodeURIComponent(id)}/export?format=markdown');
    expect(HTML).toContain('{ withHeaders: true }');
    expect(HTML).toContain("filename\\*=UTF-8''([^;]+)");
    expect(HTML).toContain("if ($('chatExport')) $('chatExport').addEventListener('click', downloadChatExport);");
  });
});

describe('supervisor chat layout V1', () => {
  it('opens on chat and gives it the full workspace layout', () => {
    expect(HTML).toContain("let target = VIEWS[h === 'roster' ? 'org' : h] ? (h === 'roster' ? 'org' : h) : 'chat';");
    expect(HTML).toContain("document.body.classList.toggle('chat-mode', target === 'chat');");
    expect(HTML).toContain('grid-template-columns: 320px minmax(0, 1fr) 38px;');
    expect(HTML).toContain('class="chat-artifact-rail"');
  });

  it('keeps every existing route in the grouped feature menu', () => {
    const start = HTML.indexOf('<div class="feature-menu-mask"');
    const end = HTML.indexOf('</main>', start);
    const menu = HTML.slice(start, end);
    const routes = ['board', 'chat', 'scheduled', 'meetings', 'evals', 'monitor', 'oversight', 'grants', 'org', 'runtimes', 'catalog', 'memory', 'audit', 'connect'];
    for (const route of routes) expect(menu).toContain(`data-view="${route}" href="#/${route}"`);
    expect(menu).toContain('id="featureBoard"');
    expect((menu.match(/class="nav-item"/g) || []).length).toBe(14);
  });

  it('embeds Apollo board inside the supervisor instead of opening a new tab', () => {
    expect(HTML).toContain('const VIEWS = { scheduled: 1, board: 1, chat: 1,');
    expect(HTML).toContain('<section id="view-board" hidden>');
    expect(HTML).toContain('id="boardFrame"');
    expect(HTML).toContain("frame.setAttribute('src', state.conn.base.replace(/\\/+$/, '') + '/board?embed=1')");
    expect(HTML).toContain('<a class="rail-item" id="navBoard" data-view="board" href="#/board"');
    expect(HTML).not.toContain('data-board-link');
    expect(HTML).not.toContain('id="navBoard" data-view="board" href="#/board" target="_blank"');
    expect(HTML).not.toContain('id="featureBoard" target="_blank"');
  });

  it('closes the feature menu with Escape, outside click or route selection', () => {
    expect(HTML).toContain("if (event.key === 'Escape') { closeFeatureMenu(); return; }");
    expect(HTML).toContain("if (event.target === $('featureMenu')) closeFeatureMenu();");
    expect(HTML).toContain("document.querySelectorAll('#featureMenu [data-view]').forEach(link => link.addEventListener('click', function () { closeFeatureMenu(false); }));");
  });

  it('renders employee identity, role, team, runtime and live presence', () => {
    expect(HTML).toContain('chat-person-avatar');
    expect(HTML).toContain('employee.role || t(\'chat.noRole\')');
    expect(HTML).toContain('employee.teamName || employee.teamId || t(\'chat.noTeam\')');
    expect(HTML).toContain('class="chat-runtime-badge"');
    expect(HTML).toContain('function chatConversationState(conversation)');
    expect(HTML).toContain("const running = !!(conversation && conversation.activeTurn)");
    expect(HTML).toContain("$('chatEmployeeState')");
    expect(HTML).toContain("(running ? ' running' : (disabled ? ' offline' : ' online'))");
  });

  it('keeps the mobile chat sidebar and message-search controls compact', () => {
    expect(HTML).toContain('<div class="chat-sidebar-search">');
    expect(HTML).not.toMatch(/<div class="chat-search">\s*<input id="chatSearch"/);
    expect(HTML).toContain('.chat-sidebar-search { margin: 0 14px 10px; }');
    expect(HTML).toContain('.main .chat-search-bar .btn { white-space: nowrap; flex: 0 0 auto; padding: 8px 10px; }');
    expect(HTML).toContain('.chat-sidebar-search input { min-height: 44px; font-size: 16px; }');
  });

  it('uses the product name Zeus as the only console brand', () => {
    expect(HTML).toContain('<title>Zeus</title>');
    expect(HTML).toContain('"app.brand": "Zeus"');
    expect(HTML).toContain("document.title = t('app.brand');");
    expect(HTML).not.toContain('Zeus 监督台');
    expect(HTML).not.toContain('Zeus Supervisor');
    expect(HTML).not.toContain('Zeus 工作台');
    expect(HTML).not.toContain('Zeus Workbench');
  });

  it('collapses mobile chrome into icon triggers, labeled tabs and folded forms', () => {
    expect(HTML).toContain('id="btnTopbarMore"');
    expect(HTML).toContain('id="topbarMenu"');
    expect(HTML).toContain('id="mRefresh"');
    expect(HTML).toContain('id="mPoll"');
    expect(HTML).toContain('data-poll-toggle');
    expect(HTML).toContain('.panel h2 .hint, .advanced-panel > summary .hint { display: none; }');
    expect(HTML).toContain('body.chat-thread-open nav.side { display: none; }');
    expect(HTML).toContain(".rail-item .rail-label { position: static; display: block; opacity: 1; transform: none;");
    expect(HTML).toContain('.rail-item:hover .rail-label, .rail-item:focus-visible .rail-label { opacity: 1; transform: none; }');
    expect(HTML).toContain('id="chatSearchToggle"');
    expect(HTML).toContain('id="chatOptionsToggle"');
    expect(HTML).toContain('id="chatSearchToggle" data-i18n-aria="chat.searchToggle"');
    expect(HTML).toContain('details class="advanced-panel mobile-fold"');
    expect(HTML).toContain('details class="decl-form advanced-panel mobile-fold" id="skillRegisterForm"');
    expect(HTML).toContain('id="memoryEraseForm"');
    expect(HTML).toContain('initMobileFolds()');
    expect(HTML).toContain("localStorage.getItem('zeus_chat_last_conversation')");
    expect(HTML).toContain("document.querySelectorAll('[data-poll-toggle]')");
  });

  it('humanizes the unconfigured eval store and hides raw API failures', () => {
    expect(HTML).toContain('"eval.unconfigured": "评测存储未配置——还没有可读取的评测运行记录"');
    expect(HTML).toContain("e && e.status === 404 ? t('eval.unconfigured')");
    expect(HTML).toContain('"meet.count": "{n} 场"');
    expect(HTML).toContain('"eval.count": "{n} 次"');
  });

  it('renders chat as the static default instead of waiting for route()', () => {
    expect(HTML).toContain('<body class="chat-mode">');
    expect(HTML).toContain('<section id="view-chat">');
    expect(HTML).toContain('<section id="view-monitor" hidden>');
  });

  it('centers the send button inside the textarea without inline-block baseline gap', () => {
    expect(HTML).toContain('.chat-input-wrap textarea { display: block; width: 100%; min-height: 54px;');
    expect(HTML).toContain('.chat-send { position: absolute; right: 10px; bottom: 9px;');
    expect(HTML).toContain('.chat-send { min-height: 44px; right: 8px; bottom: 8px; }');
  });
});

describe('supervisor org page redesign', () => {
  it('uses a header toolbar, org cards, team sections and semantic employee tables', () => {
    expect(HTML).toContain('class="org-page"');
    expect(HTML).not.toContain('class="org-page-head"');
    expect(HTML).toContain('class="org-page-actions"');
    expect(HTML).toContain('class="org-card"');
    expect(HTML).toContain('class="org-card-head"');
    expect(HTML).toContain('class="org-card-actions"');
    expect(HTML).toContain('class="org-team"');
    expect(HTML).toContain('class="org-inline-empty"');
    expect(HTML).toContain('class="org-table-wrap"');
    expect(HTML).toContain('class="org-row-actions"');
    expect(HTML).toContain('class="org-skill-chip"');
    expect(HTML).toContain('class="org-person-sub mono"');
  });

  it('only shows the empty-org hint when there are neither teams nor unassigned employees', () => {
    expect(HTML).toContain('const unassigned = emps.filter(');
    expect(HTML).toContain("const noTeams = !sections ? `<div class=\"org-inline-empty\">${esc(t('org.noTeams'))}</div>` : '';");
    expect(HTML).not.toContain("if (!teams.length) html += `<div class=\"empty\"");
  });

  it('renders org cards and two-column touch targets on phones without horizontal scroll', () => {
    expect(HTML).toContain('#view-org .org-page-actions { display: grid; grid-template-columns: 1fr 1fr;');
    expect(HTML).toContain('#view-org .org-card-actions { display: grid; grid-template-columns: 1fr 1fr;');
    expect(HTML).toContain('#view-org .org-row-actions { display: grid; grid-template-columns: 1fr 1fr;');
    expect(HTML).toContain('#view-org .org-table { display: block; width: 100%; min-width: 0;');
    expect(HTML).toContain('"person status" "type runtime" "skill skill" "actions actions"');
    expect(HTML).not.toContain('#orgBody .org-table tr { display: grid;');
  });

  it('keeps employee profile and edit actions reachable inside the actions column', () => {
    expect(HTML).toContain('data-read="employee-profile"');
    expect(HTML).toContain('data-act="org-edit-employee"');
    expect(HTML).toContain('data-act="org-edit-team"');
    expect(HTML).toContain('class="org-table-wrap"');
    expect(HTML).toContain('colspan="6"');
  });

  it('renders the employee profile as a readable grid and keeps dialogs above the mobile nav', () => {
    expect(HTML).toContain('class="emp-profile"');
    expect(HTML).toContain('class="emp-profile-item');
    expect(HTML).toContain('.emp-profile { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(HTML).not.toContain('JSON.stringify(emp || {}, null, 2)');
    expect(HTML).toContain('.dlg-mask { z-index: 80;');
    expect(HTML).toContain('.dlg.org-dlg { width: calc(100vw - 24px);');
  });
});
