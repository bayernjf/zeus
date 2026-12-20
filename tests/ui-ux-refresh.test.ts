import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Guards for the UI/UX pass over the supervisor shell and the embedded
 * Apollo board / scheduled consoles:
 *  - one shared token sheet across all three surfaces, with no raw colors or
 *    sub-12px text left in the page stylesheets;
 *  - theme changes follow the operator into the embedded iframes;
 *  - the supervisor chat collapses to a single pane on phones with a way back;
 *  - dialogs expose dialog semantics and keep keyboard focus inside.
 */
const SUPERVISOR = readFileSync('web/supervisor/index.html', 'utf8');
const TOKENS = readFileSync('web/zeus-tokens.css', 'utf8');
const BOARD = readFileSync('src/http/board-page.ts', 'utf8');
const SCHEDULED = readFileSync('src/http/scheduled-page.ts', 'utf8');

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

  it('gives the empty chat state actionable employee picks and exposes disabled reasons', () => {
    expect(SUPERVISOR).toContain('data-chat-pick-employee="${esc(e.id)}"');
    expect(SUPERVISOR).toContain("closest('[data-chat-pick-employee]')");
    expect(SUPERVISOR).toContain('openChatEmployee(pickBtn.dataset.chatPickEmployee)');
    expect(SUPERVISOR).toContain('chat-person-reason');
    expect(SUPERVISOR).toContain('actions.hidden = !emp');
  });

  it('stacks scheduled task rows and keeps board columns mobile-sized', () => {
    expect(SCHEDULED).toContain('@media (max-width: 640px)');
    expect(SCHEDULED).toContain('.row { flex-direction: column; gap: 10px; padding: 14px; }');
    expect(SCHEDULED).toContain('.row-actions { flex-direction: row; flex-wrap: wrap; width: 100%; }');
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
    expect(SCHEDULED).toContain('function confirmDialog(message)');
    expect(SCHEDULED).toContain('role="alertdialog" aria-modal="true"');
    expect(SCHEDULED).toContain("document.getElementById('confirm-cancel').addEventListener('click'");
    expect(SCHEDULED).toContain("document.getElementById('confirm-ok').addEventListener('click'");
  });

  it('renders org employee tables as labelled cards on phones and hides the chat placeholder rail', () => {
    expect(SUPERVISOR).toContain('class="org-table"');
    expect(SUPERVISOR).toContain('data-label="${esc(t(\'col.staff\'))}"');
    expect(SUPERVISOR).toContain('#orgBody .org-table td::before');
    expect(SUPERVISOR).toContain('#orgBody .org-table tr { display: grid;');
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
    expect(SCHEDULED).toContain("top.classList.add('embedded')");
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
    expect(BOARD).toContain('<nav id="col-nav" class="col-nav" aria-label="看板列"></nav>');
    expect(BOARD).toContain('data-col-jump=');
    expect(BOARD).toContain("setAttribute('aria-current', 'true')");
    expect(BOARD).toContain('.col-nav button { display: inline-flex; align-items: center; gap: 5px; min-height: 44px;');
  });

  it('raises chat mobile touch targets, removes duplicate runtime badges and shows a history empty state', () => {
    expect(SUPERVISOR).toContain('.chat-suggest { min-height: 44px; padding: 10px 14px; }');
    expect(SUPERVISOR).toContain('.chat-config-link { display: inline-flex; align-items: center; min-height: 44px;');
    expect(SUPERVISOR).toContain('e.runtimeId && e.runtimeId !== e.name');
    expect(SUPERVISOR).toContain('t(\'chat.pickEmployeeConv\')');
    expect(SUPERVISOR).toContain('t(\'chat.runtimeValue\'');
  });

  it('folds legacy org panels into advanced details and humanizes org labels', () => {
    expect(SUPERVISOR).toContain('<details class="advanced-panel">');
    expect(SUPERVISOR).toContain('data-i18n="org.newEmployee"');
    expect(SUPERVISOR).toContain('data-i18n="org.titleHint"');
    expect(SUPERVISOR).toContain('tl(\'org.type.\' + e.type, e.type)');
    expect(SUPERVISOR).toContain('tl(\'org.status.\' + (e.status || \'\'), e.status || \'—\')');
    expect(SUPERVISOR).toContain('class="btn small org-profile-btn"');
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
