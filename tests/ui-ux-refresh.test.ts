import { readFileSync } from 'node:fs';
import { SCHEDULED_PAGE_HTML } from '../src/http/scheduled-page.js';
import { BOARD_PAGE_HTML } from '../src/http/board-page.js';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * Guards for the UI/UX pass over the supervisor shell and the embedded
 * Apollo board / scheduled consoles:
 *  - one shared token sheet across all three surfaces, with no raw colors or
 *    sub-12px text left in the page stylesheets;
 *  - theme changes follow the operator into the embedded iframes;
 *  - the supervisor chat collapses to a single pane on phones with a way back;
 *  - dialogs expose dialog semantics and keep keyboard focus inside.
 */
const SUPERVISOR = readSupervisorHtml();
const SUPERVISOR_CLIENT = readFileSync('src/http/client/supervisor.js', 'utf8');
const TOKENS = readFileSync('web/zeus-tokens.css', 'utf8');
const BOARD = BOARD_PAGE_HTML;
const SCHEDULED = SCHEDULED_PAGE_HTML;

function styleOf(source: string): string {
  const start = source.indexOf('<style>') + '<style>'.length;
  const end = source.indexOf('</style>', start);
  return source.slice(start, end);
}

describe('shared design tokens across supervisor, board and scheduled', () => {
  it('defines the alias / status / radius tokens in both themes', () => {
    for (const key of ['--muted', '--backlog', '--todo', '--progress', '--review', '--blocked', '--done', '--radius-sm', '--radius-md', '--radius-lg']) {
      expect(TOKENS.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2);
    }
  });

  it('links the shared token sheet from the embedded pages instead of local palettes', () => {
    expect(BOARD).toContain('<link rel="stylesheet" href="/zeus-tokens.css">');
    expect(SCHEDULED).toContain('<link rel="stylesheet" href="/zeus-tokens.css">');
    expect(styleOf(BOARD)).not.toContain(':root {');
    expect(styleOf(SCHEDULED)).not.toContain(':root {');
  });

  it('keeps raw colors and sub-12px text out of all three stylesheets', () => {
    for (const [name, html] of [['supervisor', SUPERVISOR], ['board', BOARD], ['scheduled', SCHEDULED]] as const) {
      const css = styleOf(html);
      expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) || [], `${name} raw hex`).toEqual([]);
      expect(css.match(/(?<![\w-])(rgba?|hsla?)\(/g) || [], `${name} raw color fn`).toEqual([]);
      const sizes = [...css.matchAll(/font-(?:size)?:\s*[^;{}]*?([0-9.]+)px/g)]
        .map(m => Number(m[1]))
        .filter(n => n < 12);
      expect(sizes, `${name} tiny text`).toEqual([]);
    }
  });
});

describe('theme and layout follow the supervisor shell', () => {
  it('posts the active theme into both embedded frames on toggle and on load', () => {
    expect(SUPERVISOR).toContain("type: 'zeus-theme'");
    expect(SUPERVISOR).toContain('frame.addEventListener(\'load\'');
    expect(BOARD).toContain("ev.data.type === 'zeus-theme'");
    expect(SCHEDULED).toContain("ev.data.type === 'zeus-theme'");
    expect(BOARD).toContain('window.parent.document.documentElement.dataset.theme');
    expect(SCHEDULED).toContain('window.parent.document.documentElement.dataset.theme');
  });

  it('switches the supervisor chat to a single pane on phones with a back control', () => {
    expect(SUPERVISOR).toContain('@media (max-width: 760px)');
    expect(SUPERVISOR).toContain('body.chat-thread-open .chat-sidebar { display: none; }');
    expect(SUPERVISOR).toContain('body.chat-thread-open .chat-main { display: flex; }');
    expect(SUPERVISOR).toContain('id="chatBack"');
    expect(SUPERVISOR).toContain('setChatThreadOpen(true)');
    expect(SUPERVISOR).toContain("$('chatBack')");
    expect(SUPERVISOR).toContain('height: 100dvh');
  });

  it('moves employee selection into an actionable new-conversation dialog and exposes disabled reasons', () => {
    expect(SUPERVISOR).toContain('data-pick-employee="${esc(employee.id)}"');
    expect(SUPERVISOR).toContain("closest('[data-pick-employee]')");
    expect(SUPERVISOR).toContain('openChatEmployee(employeeId)');
    expect(SUPERVISOR).toContain('chat-person-reason');
    expect(SUPERVISOR).toContain('actions.hidden = !emp');
    expect(SUPERVISOR).toContain('data-chat-new');
  });

  it('stacks scheduled task rows and keeps board columns mobile-sized', () => {
    expect(SCHEDULED).toContain('@media (max-width: 640px)');
    expect(SCHEDULED).toContain('.row { flex-direction: column; gap: 10px; padding: 14px; }');
    expect(SCHEDULED).toContain('.row-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(88px, 1fr)); gap: var(--touch-target-gap); width: 100%; }');
    expect(BOARD).toContain('repeat(6, minmax(240px, 82vw))');
    expect(BOARD).toContain("['backlog', '待处理'");
  });
});

describe('dialog semantics, focus traps and reduced motion', () => {
  it('marks the embedded dialogs up as dialogs with labelled headings', () => {
    for (const html of [BOARD, SCHEDULED]) {
      expect(html).toContain('role="dialog" aria-modal="true"');
      expect(html).toContain('aria-labelledby=');
    }
    expect(BOARD).toContain('for="auth-token"');
    expect(BOARD).toContain('for="c-title"');
    expect(SCHEDULED).toContain('for="e-name"');
    expect(SCHEDULED).toContain('for="e-prompt"');
  });

  it('traps Tab focus inside the topmost open dialog', () => {
    expect(BOARD).toContain("document.querySelectorAll('.overlay:not(.hidden)')");
    expect(SCHEDULED).toContain("document.querySelectorAll('.overlay:not(.hidden)')");
    expect(BOARD).toContain('lastItem.focus()');
    expect(SCHEDULED).toContain('lastItem.focus()');
  });

  it('honours prefers-reduced-motion on all three surfaces', () => {
    expect(SUPERVISOR).toContain('@media (prefers-reduced-motion: reduce)');
    expect(BOARD).toContain('@media (prefers-reduced-motion: reduce)');
    expect(SCHEDULED).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('embedded pages follow the supervisor language and avoid native confirms', () => {
  it('posts the active language from the supervisor and consumes it in both frames', () => {
    expect(SUPERVISOR).toContain("postToFrames({ type: 'zeus-lang', lang: lang })");
    expect(SUPERVISOR).toContain("postToFrame(frame, { type: 'zeus-lang', lang: lang })");
    for (const html of [BOARD, SCHEDULED]) {
      expect(html).toContain("ev.data.type === 'zeus-lang'");
      expect(html).toContain('window.__ZEUS_ON_LANG__');
      expect(html).toContain('window.parent.document.documentElement.lang === \'en\'');
    }
  });

  it('ships English chrome in the embedded pages while keeping Chinese as the default', () => {
    expect(BOARD).toContain('data-en="＋ New task"');
    expect(BOARD).toContain("function T(zh, en) { return pageLang === 'en' ? en : zh; }");
    expect(BOARD).toContain('function colLabel(key)');
    expect(SCHEDULED).toContain('data-en="＋ New scheduled task"');
    expect(SCHEDULED).toContain("function T(zh, en) { return pageLang === 'en' ? en : zh; }");
    expect(SCHEDULED).toContain('id="confirm"');
  });

  it('replaces window.confirm in the scheduled console with an in-page confirm dialog', () => {
    expect(SCHEDULED).not.toContain('window.confirm(');
    expect(SCHEDULED).toContain('function confirmDialog(message, options)');
    expect(SCHEDULED).toContain('role="alertdialog" aria-modal="true"');
    expect(SCHEDULED).toContain("document.getElementById('confirm-cancel').addEventListener('click'");
    expect(SCHEDULED).toContain("document.getElementById('confirm-ok').addEventListener('click'");
  });

  it('renders org employee tables as labelled cards on phones and hides the chat placeholder rail', () => {
    expect(SUPERVISOR).toContain('class="org-table"');
    expect(SUPERVISOR).toContain('</colgroup><thead><tr>');
    expect(SUPERVISOR).toContain('</tr></thead><tbody>');
    expect(SUPERVISOR).toContain('scope="col"');
    expect(SUPERVISOR).toContain('cell-skill');
    expect(SUPERVISOR).toContain('org-person-sub');
    expect(SUPERVISOR).toContain("data-label=\"${esc(t('col.type'))}\"");
    expect(SUPERVISOR).toContain("data-label=\"${esc(t('col.runtime'))}\"");
    expect(SUPERVISOR).toContain("data-label=\"${esc(t('col.skill'))}\"");
    expect(SUPERVISOR).toContain('#view-org .org-table tr.org-employee-row td.cell-runtime::before');
    expect(SUPERVISOR).toContain('#view-org .org-table tr.org-employee-row { display: grid;');
    expect(SUPERVISOR).toContain('.org-page-actions');
    expect(SUPERVISOR).toContain('.chat-artifact-rail { display: none;');
    expect(SUPERVISOR).toContain('if (head) head.hidden = !emp;');
  });
});

describe('supervisor admin views stay usable on phones', () => {
  it('turns data-driven tables into labelled cards on small screens', () => {
    expect(SUPERVISOR).toContain('function enhanceResponsiveTables(root)');
    expect(SUPERVISOR).toContain("table.classList.add('responsive-table')");
    expect(SUPERVISOR).toContain("firstRow.classList.add('responsive-table-head')");
    expect(SUPERVISOR).toContain("cell.setAttribute('data-label', headers[index])");
    expect(SUPERVISOR).toContain('observeResponsiveTables()');
    expect(SUPERVISOR).toContain('.main table.responsive-table tr { display: grid;');
    expect(SUPERVISOR).toContain('.main table.responsive-table td::before');
  });

  it('collapses inline grids, wraps panel headers and styles the connector declaration form', () => {
    expect(SUPERVISOR).toContain('.main .grid[style*="grid-template-columns"] { grid-template-columns: minmax(0, 1fr) !important; }');
    expect(SUPERVISOR).toContain('.panel h2 { flex-wrap: wrap; align-items: flex-start;');
    expect(SUPERVISOR).toContain('.decl-form .grid2 { display: grid; grid-template-columns: 150px minmax(0, 1fr);');
    expect(SUPERVISOR).toContain('.decl-form .grid2 { grid-template-columns: minmax(0, 1fr); gap: 4px; }');
    expect(SUPERVISOR).toContain('.body > .row.inline { display: flex; flex-wrap: wrap;');
  });

  it('keeps mobile form controls and audit filters touch-sized', () => {
    expect(SUPERVISOR).toContain('.main .btn, .main .btn.small { min-height: 44px; white-space: normal;');
    expect(SUPERVISOR).toContain('.audit-filter select, .audit-filter input { flex: 1 1 140px;');
  });
});


describe('audit unavailable state is explained instead of surfacing a raw 404', () => {
  it('maps a missing audit route to a configuration hint in both languages', () => {
    expect(SUPERVISOR).toContain('"audit.notEnabled": "审计日志未启用（服务端未设置 ZEUS_AUDIT_FILE）"');
    expect(SUPERVISOR).toContain('"audit.notEnabled": "Audit log is not enabled (ZEUS_AUDIT_FILE is not set on the server)"');
    expect(SUPERVISOR).toContain('function auditErrorMessage(e)');
    expect(SUPERVISOR).toContain("if (e && e.status === 404) return t('audit.notEnabled')");
    expect(SUPERVISOR).toContain('emptyRow(auditErrorMessage(e2))');
  });
});

describe('core workspace polish pass', () => {
  it('keeps the scheduled create action in embedded mode and wires the shell refresh to iframes', () => {
    expect(SCHEDULED).not.toContain("top.style.display = 'none'");
    expect(SCHEDULED).toContain("top.classList.add(hostToolbar ? 'host-toolbar' : 'embedded')");
    expect(SCHEDULED).toContain('.top.embedded #new-btn');
    expect(SCHEDULED).toContain("T('已启用', 'Enabled')");
    expect(SCHEDULED).toContain('<button class="primary" data-act="run"');
    expect(SCHEDULED).toContain('button.danger { color: var(--btn-danger-text)');
    expect(SUPERVISOR).toContain("postToFrame($('boardFrame'), { type: 'zeus-refresh' })");
    expect(SUPERVISOR).toContain("postToFrame($('scheduledFrame'), { type: 'zeus-refresh' })");
    expect(BOARD).toContain("ev.data.type === 'zeus-refresh'");
    expect(BOARD).toContain("window.addEventListener('zeus-refresh'");
    expect(SCHEDULED).toContain("ev.data.type === 'zeus-refresh'");
  });

  it('fits six board columns on a 1440px desktop and adds a mobile column navigator', () => {
    expect(BOARD).toContain('grid-template-columns: repeat(6, minmax(200px, 1fr));');
    expect(BOARD).toContain('<nav id="col-nav" class="col-nav" aria-label="看板列"');
    expect(BOARD).toContain('id="col-nav-wrap"');
    expect(BOARD).toContain('data-col-jump=');
    expect(BOARD).toContain("setAttribute('aria-current', 'true')");
    expect(BOARD).toContain('.col-nav button { display: inline-flex; align-items: center; gap: 5px; min-height: 44px;');
  });

  it('raises chat mobile touch targets and shows a conversation-first empty state', () => {
    expect(SUPERVISOR).toContain('.chat-suggest { min-height: 44px; padding: 10px 14px; }');
    expect(SUPERVISOR).toContain('.chat-config-link { display: none; }');
    expect(SUPERVISOR).toContain('employee.runtimeId && employee.runtimeId !== employee.name');
    expect(SUPERVISOR).toContain("'chat.noConversations'");
    expect(SUPERVISOR).toContain('t(\'chat.runtimeValue\'');
  });

  it('folds legacy org panels into advanced details and humanizes org labels', () => {
    expect(SUPERVISOR).toContain('<details class="advanced-panel">');
    expect(SUPERVISOR).toContain('data-i18n="org.newEmployee"');
    expect(SUPERVISOR).toContain('data-i18n="org.executorsHint"');
    expect(SUPERVISOR).toContain('"page.sub.org": "团队结构与员工编制"');
    expect(SUPERVISOR_CLIENT).toContain('if (subtitle) subtitle.textContent = t(\'page.sub.\' + pageKey);');
    expect(SUPERVISOR).toContain('tl(\'org.type.\' + e.type, e.type)');
    expect(SUPERVISOR).toContain('tl(\'org.status.\' + (e.status || \'\'), e.status || \'—\')');
    expect(SUPERVISOR).toContain('class="btn small org-profile-btn"');
  });
});

describe('admin form and runtime layout guards', () => {
  it('prevents desktop grant/contract forms from overflowing their grid columns', () => {
    expect(SUPERVISOR).toContain('.grid > * { min-width: 0; }');
    expect(SUPERVISOR).toContain('.form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }');
    expect(SUPERVISOR).toContain('.form .row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; min-width: 0; }');
    expect(SUPERVISOR).toContain('.form .row.inline { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }');
    expect(SUPERVISOR).toContain('.form input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),');
    expect(SUPERVISOR).toContain('width: 100%; min-width: 0; box-sizing: border-box;');
  });

  it('aligns memory recall fields consistently on desktop and stacks them on phones', () => {
    expect(SUPERVISOR).toContain('class="row inline memory-recall-form"');
    expect(SUPERVISOR).toContain('.body > .row.inline.memory-recall-form { display: grid; grid-template-columns: minmax(0, 1fr) 96px 112px auto;');
    expect(SUPERVISOR).toContain('.body > .row.inline.memory-recall-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
    expect(SUPERVISOR).not.toContain('id="memLimit" type="number" min="1" value="10" style="width:72px"');
    expect(SUPERVISOR).not.toContain('id="memAlpha" type="number" min="0" max="1" step="0.1" value="0.5" style="width:72px"');
  });

  it('removes the blank mobile label above the recognize button', () => {
    expect(SUPERVISOR).toContain('.form .row.inline > .row:has(.btn) > label { display: none; }');
  });

  it('keeps the recognize row inline and the replay action compact on desktop', () => {
    expect(SUPERVISOR).toContain('<div class="row inline recognize-row">');
    expect(SUPERVISOR).toContain('.form .row.inline.recognize-row { grid-template-columns: minmax(0, 1fr) 180px auto; align-items: end; }');
    expect(SUPERVISOR).toContain('.form .row.inline.recognize-row { grid-template-columns: 1fr; align-items: stretch; }');
    expect(SUPERVISOR).toContain('.body > .row.inline > .row:has(.btn) { flex: 0 0 auto; }');
    expect(SUPERVISOR).toContain('.body > .row.inline > .row:has(.btn) { flex: 0 0 100%; }');
  });

  it('keeps the unified panel header, API chip and empty state rules', () => {
    expect(SUPERVISOR).toContain('[hidden] { display: none !important; }');
    expect(SUPERVISOR).toContain('id="viewSubtitle"');
    expect(SUPERVISOR).toContain('.panel h2 { margin: 0; padding: 12px 16px; font-size: 14px; font-weight: 650;');
    expect(SUPERVISOR).toContain('flex-wrap: wrap; gap: 4px 8px;');
    expect(SUPERVISOR).toContain('max-width: 100%; padding: 2px 8px;');
    expect(SUPERVISOR).toContain('white-space: normal; overflow-wrap: anywhere;');
    expect(SUPERVISOR).toContain('.empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 116px;');
    expect(SUPERVISOR).toContain('.empty::before { content: ""; width: 28px; height: 28px;');
    expect(SUPERVISOR).toContain('#view-memory .panel:has(> .body:empty) { display: none; }');
    expect(SUPERVISOR).toContain('"access.noDataDomain": "暂无数据域"');
    expect(SUPERVISOR_CLIENT).toContain('access.noDataDomain');
  });

  it('keeps mobile headers, hidden API hints and history padding consistent', () => {
    expect(SUPERVISOR).toContain('.page-heading { flex: 0 1 auto; flex-wrap: nowrap; min-width: 0; }');
    expect(SUPERVISOR).toContain('.panel h2 .hint, .advanced-panel > summary .hint { display: none; }');
    expect(SUPERVISOR).toContain('.panel h2.hist-head .hint { display: none; }');
    expect(SUPERVISOR).toContain('.panel h2.hist-head { padding: 12px 14px 0; }');
    expect(SUPERVISOR).toContain('.hist-meta { padding: 8px 14px 0; }');
    expect(SUPERVISOR).toContain('.hist-note { padding: 12px 14px; }');
  });

  it('keeps runtime metadata readable and badges compact inside mobile cards', () => {
    expect(SUPERVISOR).toContain('.rt-name-sub { margin-top: 2px; font-family: var(--sans); font-size: 12px; color: var(--text-3); }');
    expect(SUPERVISOR).toContain('.rt-version { white-space: nowrap; word-break: normal; }');
    expect(SUPERVISOR).toContain('.main table.responsive-table td > .st { align-self: flex-start; }');
    expect(SUPERVISOR).toContain('.main table.responsive-table td.rt-status-cell { flex-direction: row; flex-wrap: wrap;');
    expect(SUPERVISOR).toContain('class="rt-name-sub"');
    expect(SUPERVISOR).toContain('class="rt-version"');
    expect(SUPERVISOR).toContain('class="rt-status-cell"');
    expect(SUPERVISOR).not.toContain('font-size:11px');
    expect(SUPERVISOR_CLIENT).not.toMatch(/font-size: ?1[01](?:\.[0-9]+)?px/);
  });

  it('lays out the mobile feature menu in two columns so all destinations fit', () => {
    expect(SUPERVISOR).toContain('.feature-menu-group { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }');
    expect(SUPERVISOR).toContain('.feature-menu-group h3 { grid-column: 1 / -1; margin: 0; padding: 0 4px; }');
  });

  it('hides the inactive memory erase subject field and its label by default', () => {
    expect(SUPERVISOR).toContain('<label for="memEraseSubject" id="memEraseSubjectLabel" data-i18n="mem.eraseSubject" hidden>');
    expect(SUPERVISOR).toContain('<input id="memEraseSubject" autocomplete="off" hidden>');
  });
});

describe('shared scrollbar polish', () => {
  it('defines themed slim scrollbars and color-scheme in shared tokens', () => {
    expect(TOKENS).toContain('color-scheme: dark;');
    expect(TOKENS).toContain('color-scheme: light;');
    expect(TOKENS).toContain('--scrollbar-thumb:');
    expect(TOKENS).toContain('*::-webkit-scrollbar {');
    expect(TOKENS).toContain('*::-webkit-scrollbar-thumb:hover');
    expect(TOKENS).toContain('@supports (-moz-appearance: none)');
    expect(BOARD).not.toContain('::-webkit-scrollbar { width: 10px; height: 10px; }');
  });
});

describe('second UI review fixes', () => {
  it('ships primitive, semantic and component token layers with 3:1 control borders', () => {
    expect(TOKENS).toContain('Layer 1: primitive palette');
    expect(TOKENS).toContain('Layer 2: semantic tokens');
    expect(TOKENS).toContain('Layer 3: component tokens');
    expect(TOKENS).toContain('--line-strong: #6b7d8f;');
    expect(TOKENS).toContain('--line-strong: #74828f;');
    expect(TOKENS).toContain('--control-border: var(--line-strong);');
    expect(TOKENS).toContain('--focus-ring-width: 2px;');
    const hex = (key: string): string => {
      const m = TOKENS.match(new RegExp(`${key}:\\s*(#[0-9a-fA-F]{6})`));
      return m && m[1] ? m[1] : '';
    };
    const channel = (value: string, start: number) => {
      const c = parseInt(value.slice(start, start + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    const luminance = (value: string) =>
      0.2126 * channel(value, 1) + 0.7152 * channel(value, 3) + 0.0722 * channel(value, 5);
    const ratio = (a: string, b: string) => {
      const l1 = luminance(a);
      const l2 = luminance(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    expect(ratio(hex('--p-border-dark'), hex('--p-neutral-850'))).toBeGreaterThanOrEqual(3);
    expect(ratio(hex('--p-border-dark'), hex('--btn-primary-bg'))).toBeGreaterThanOrEqual(3);
    expect(ratio(hex('--p-border-light'), hex('--p-neutral-000'))).toBeGreaterThanOrEqual(3);
    expect(ratio(hex('--p-border-light'), hex('--p-bg-light'))).toBeGreaterThanOrEqual(3);
  });

  it('unifies keyboard focus rings across supervisor, board and scheduled', () => {
    for (const html of [SUPERVISOR, BOARD, SCHEDULED]) {
      expect(html).toContain('outline: var(--focus-ring-width) solid var(--focus-ring)');
      expect(html).toContain(':focus-visible');
    }
    expect(SUPERVISOR).toContain('.rail-item:focus-visible');
  });

  it('opens the board detail dialog at scrollTop 0 instead of focusing the footer', () => {
    expect(BOARD).toContain('<div class="modal wide" tabindex="-1">');
    expect(BOARD).toContain('modalEl.scrollTop = 0;');
    expect(BOARD).toContain('modalEl.focus({ preventScroll: true })');
    expect(BOARD).not.toContain('closeBtn.focus()');
  });

  it('guards scheduled drafts and keeps editor actions sticky with live errors', () => {
    expect(SCHEDULED).toContain('var editorSnapshot = \'\';');
    expect(SCHEDULED).toContain('function serializeEditor()');
    expect(SCHEDULED).toContain('function requestCloseEditor()');
    expect(SCHEDULED).toContain('有未保存的修改，确定放弃吗？');
    expect(SCHEDULED).toContain('id="e-error" role="alert" aria-live="assertive"');
    expect(SCHEDULED).toContain('class="modal editor-modal"');
    expect(SCHEDULED).toContain('class="editor-scroll"');
    expect(SCHEDULED).toContain('max-height: calc(100dvh - 10vh - 4px)');
    expect(SCHEDULED).toContain('function setEditorError(message, fieldId)');
    expect(SCHEDULED).toContain('aria-invalid');
  });

  it('fits six board columns at 1366px and collapses filters + table view on phones', () => {
    expect(BOARD).toContain('@media (max-width: 1400px) and (min-width: 901px)');
    expect(BOARD).toContain('repeat(6, minmax(168px, 1fr))');
    expect(BOARD).toContain('id="filters-toggle"');
    expect(BOARD).toContain('id="board-filters"');
    expect(BOARD).toContain('id="saved-filter-select"');
    expect(BOARD).toContain('id="table-wrap"');
    expect(BOARD).toContain('id="view-table-btn"');
    expect(BOARD).toContain('function applySavedFilter(id)');
    expect(BOARD).toContain('function saveCurrentFilter()');
    expect(BOARD).toContain('input, select, textarea { font-size: 16px; }');
  });

  it('distinguishes runtime and assignee metadata and shortens ISO timestamps on cards', () => {
    expect(BOARD).toContain('function displayTitle(title)');
    expect(BOARD).toContain('ICON_RUNTIME');
    expect(BOARD).toContain('ICON_USER');
    expect(BOARD).toContain('chip-runtime');
    expect(BOARD).toContain('chip-assignee');
  });

  it('adds a keyboard command menu and compact bottom navigation on phones', () => {
    expect(SUPERVISOR).toContain('id="commandMenu"');
    expect(SUPERVISOR).toContain('id="commandInput"');
    expect(SUPERVISOR).toContain('zeus-command-open');
    expect(SUPERVISOR).toContain("String(event.key).toLowerCase() === 'k'");
    expect(SUPERVISOR).toContain('cmd.newTask');
    expect(SUPERVISOR).toContain('.side { position: fixed; left: 0; right: 0; bottom: 0;');
    expect(SUPERVISOR).toContain('.rail-item .rail-label { display: none; }');
    expect(BOARD).toContain("ev.data.type === 'zeus-board-new'");
    expect(SCHEDULED).toContain('zeus-command-open');
  });

  it('tightens the chat composer and mobile chat header', () => {
    expect(SUPERVISOR).toContain('.chat-compose-inner { width: 100%; max-width: 820px;');
    expect(SUPERVISOR).toContain('class="btn primary chat-send"');
    expect(SUPERVISOR).toContain('.chat-runtime-detail { display: block; margin-top: 2px; }');
    expect(SUPERVISOR).toContain('.chat-head-actions { width: 100%; flex-wrap: nowrap; gap: 6px; }');
  });

  it('folds scheduled row actions behind a More menu and compacts the embedded toolbar', () => {
    expect(SCHEDULED).toContain('<details class="row-more">');
    expect(SCHEDULED).toContain('class="row-more-menu"');
    expect(SCHEDULED).toContain('.top.embedded .tools { display: grid; grid-template-columns: minmax(0, 1fr) auto;');
    expect(SCHEDULED).toContain('button, input:not([type=checkbox]), select { min-height: 44px; }');
    expect(SCHEDULED).toContain('input, select, textarea { font-size: 16px; }');
  });

  it('merges the scheduled toolbar into the supervisor topbar via host messages', () => {
    expect(SUPERVISOR).toContain('id="hostScheduledOrg"');
    expect(SUPERVISOR).toContain('id="hostScheduledNew"');
    expect(SUPERVISOR).toContain('/scheduled?embed=1&hostToolbar=1');
    expect(SUPERVISOR).toContain('function syncHostScheduledToolbar()');
    expect(SUPERVISOR).toContain("event.data.type === 'zeus-scheduled-toolbar'");
    expect(SUPERVISOR).toContain("type: 'zeus-scheduled-org'");
    expect(SUPERVISOR).toContain("type: 'zeus-scheduled-new'");
    expect(SUPERVISOR).toContain('scheduled-mode .host-sched-org');
    expect(SCHEDULED).toContain('.top.host-toolbar { display: none; }');
    expect(SCHEDULED).toContain('var hostToolbar = bootParams.has(\'embed\') && bootParams.has(\'hostToolbar\');');
    expect(SCHEDULED).toContain('function postHostToolbar()');
    expect(SCHEDULED).toContain('function setOrgId(next)');
    expect(SCHEDULED).toContain("type: 'zeus-scheduled-toolbar'");
    expect(SCHEDULED).toContain("type === 'zeus-scheduled-new'");
  });

  it('adds mobile column scroll arrows with disabled-state tracking', () => {
    expect(BOARD).toContain('id="col-nav-prev"');
    expect(BOARD).toContain('id="col-nav-next"');
    expect(BOARD).toContain('function updateColNavArrows()');
    expect(BOARD).toContain('function scrollColNav(direction)');
    expect(BOARD).toContain('nav.scrollLeft > 8');
    expect(BOARD).toContain('.col-nav-arrow:disabled { opacity: .28; cursor: default; }');
    expect(BOARD).toContain("wrap.classList.toggle('can-left', canLeft);");
  });

  it('uses semantic table headers and compact org cards on phones', () => {
    expect(SUPERVISOR).toContain('<thead><tr>');
    expect(SUPERVISOR).toContain('th scope="col"');
    expect(SUPERVISOR).toContain('"person status" "type runtime" "skill skill" "actions actions"');
    expect(SUPERVISOR).toContain('#view-org .org-table td.cell-skill.is-empty { display: none; }');
    expect(SUPERVISOR).toContain('.org-card-head');
    expect(SUPERVISOR).toContain('.org-row-actions');
  });
});

describe('mobile control system polish', () => {
  it('defines shared touch target, spacing and radius tokens', () => {
    expect(TOKENS).toContain('--touch-target-size: 44px;');
    expect(TOKENS).toContain('--touch-target-gap: 8px;');
    expect(TOKENS).toContain('--mobile-control-radius: 12px;');
  });

  it('keeps chat controls touch-sized and moves conversation actions into the row flow', () => {
    expect(SUPERVISOR).toContain('.chat-new-icon { width: auto; min-width: var(--touch-target-size); height: var(--touch-target-size);');
    expect(SUPERVISOR).toContain('.chat-back { width: var(--touch-target-size); height: var(--touch-target-size);');
    expect(SUPERVISOR).toContain('.chat-conv { display: grid; grid-template-columns: minmax(0, 1fr) auto;');
    expect(SUPERVISOR).toContain('.chat-conv-act { display: inline-flex; align-items: center; justify-content: center; width: var(--touch-target-size); height: var(--touch-target-size);');
    expect(SUPERVISOR).toContain('.chat-copy-btn { top: 4px; right: 4px; display: inline-flex;');
    expect(SUPERVISOR).toContain('.chat-chip button { display: inline-flex; align-items: center; justify-content: center; width: var(--touch-target-size); height: var(--touch-target-size);');
  });

  it('marks action cells and keeps their buttons compact instead of stretched', () => {
    expect(SUPERVISOR_CLIENT).toContain("cell.classList.add('responsive-table-actions')");
    expect(SUPERVISOR_CLIENT).toContain('class="table-actions"');
    expect(SUPERVISOR).toContain('.main table.responsive-table td.responsive-table-actions { flex-direction: row; flex-wrap: wrap;');
    expect(SUPERVISOR).toContain('.main table.responsive-table td.responsive-table-actions .btn { flex: 0 0 auto; width: auto;');
  });

  it('equalizes scheduled row actions and uses two-column form and dialog actions', () => {
    expect(SCHEDULED).toContain('grid-template-columns: repeat(auto-fit, minmax(88px, 1fr)); gap: var(--touch-target-gap);');
    expect(SCHEDULED).toContain('.actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--touch-target-gap); }');
    expect(SUPERVISOR).toContain('.form .actions, .dlg .dlg-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(BOARD).toContain('.actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--touch-target-gap); }');
    expect(SUPERVISOR).toContain('.dlg .org-dlg-body { flex: 1 1 auto; min-height: 0;');
    expect(SUPERVISOR).toContain('.dlg .dlg-actions { flex: 0 0 auto; }');
  });
});

describe('mobile a11y verification follow-ups', () => {
  it('keeps phone inputs at 16px and dialog targets at 44px', () => {
    expect(SUPERVISOR).toContain('.command-close { width: 44px; height: 44px; flex: none; }');
    expect(SUPERVISOR).toContain('.command-item { min-height: 44px; }');
    expect(SUPERVISOR).toContain('.audit-filter select, .audit-filter input { font-size: 16px; }');
    expect(BOARD).toContain('.task-table tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 10px; min-height: 44px; margin-bottom: 10px; padding: 12px;');
    expect(BOARD).toContain('.field label.check-field { min-height: 44px; align-items: center; }');
    expect(SCHEDULED).toContain('.day { min-width: 44px; min-height: 44px; padding: 7px 0; }');
    expect(SCHEDULED).toContain('.check { min-height: 44px; align-items: center; }');
  });

  it('restores focus when command, feature, detail, create, editor, history and result dialogs close', () => {
    expect(SUPERVISOR).toContain('let featureReturnFocus = null;');
    expect(SUPERVISOR).toContain('let commandReturnFocus = null;');
    expect(SUPERVISOR).toContain('closeCommandMenu(false);');
    expect(SUPERVISOR).toContain("event.data.type === 'zeus-scheduled-focus'");
    expect(BOARD).toContain('var detailReturnFocus = null;');
    expect(BOARD).toContain('var detailReturnId = null;');
    expect(BOARD).toContain('var createReturnFocus = null;');
    expect(BOARD).toContain('function closeCreate(restoreFocus)');
    expect(BOARD).toContain("var openers = document.querySelectorAll('.card[data-id], tr[data-id]');");
    expect(BOARD).toContain('openers.item(oi).focus();');
    expect(SCHEDULED).toContain('var editorReturnFocus = null;');
    expect(SCHEDULED).toContain('var historyReturnFocus = null;');
    expect(SCHEDULED).toContain('var resultReturnFocus = null;');
    expect(SCHEDULED).toContain('function restoreEditorFocus()');
    expect(SCHEDULED).toContain('function restoreRowFocus(trigger, id)');
    expect(SCHEDULED).toContain('historyReturnId');
    expect(SCHEDULED).toContain('resultReturnId');
    expect(SCHEDULED).toContain('function closeResult(restoreFocus)');
    expect(SCHEDULED).toContain("location.origin);\n      return;");
  });
});
