import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * T0-M10a a5 (remaining frontend): the `/` skill menu is narrowed to the
 * selected employee's declared skills, the compose textarea grows with its
 * content, and every code block in the thread carries a copy button.
 *
 * The whitelist helpers are evaluated for real out of the page script (same
 * trick as web-supervisor-i18n), so a renamed field or an inverted condition
 * fails here instead of only in a browser.
 */
const HTML = readSupervisorHtml();

interface ChatSandbox {
  state: {
    chatEmployees: { id: string; skills?: string[] }[];
    chatEmployeeId: string | null;
    chatSkills: { id: string }[];
    chatPendingSkills: { id: string }[];
  };
  chatEmployeeSkillAllowlist: () => Set<string> | null;
  chatAllowedSkills: () => { id: string }[];
  pruneChatPendingSkills: () => void;
  renderChatChips: () => void;
}

function loadHelpers(): ChatSandbox {
  const begin = HTML.indexOf('function chatEmployeeSkillAllowlist');
  const end = HTML.indexOf('function closeChatSkillMenu');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const sandbox = {
    state: { chatEmployees: [], chatEmployeeId: null, chatSkills: [], chatPendingSkills: [] },
    renderChatChips: () => {},
  } as unknown as ChatSandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${HTML.slice(begin, end)}
     this.chatEmployeeSkillAllowlist = chatEmployeeSkillAllowlist;
     this.chatAllowedSkills = chatAllowedSkills;
     this.pruneChatPendingSkills = pruneChatPendingSkills;`,
    sandbox,
  );
  return sandbox;
}

describe('supervisor chat slash-menu whitelist', () => {
  it('narrows the catalog to the skills the selected employee declares', () => {
    const s = loadHelpers();
    s.state.chatEmployees = [{ id: 'doubao', skills: ['docs', 'review'] }];
    s.state.chatEmployeeId = 'doubao';
    s.state.chatSkills = [{ id: 'docs' }, { id: 'review' }, { id: 'apollo-board' }];
    expect([...s.chatEmployeeSkillAllowlist()!].sort()).toEqual(['docs', 'review']);
    expect(s.chatAllowedSkills().map(x => x.id)).toEqual(['docs', 'review']);
  });

  it('fails closed when the employee declares no skills (empty list = no skills)', () => {
    const s = loadHelpers();
    s.state.chatEmployees = [{ id: 'doubao', skills: [] }];
    s.state.chatEmployeeId = 'doubao';
    s.state.chatSkills = [{ id: 'docs' }, { id: 'apollo-board' }];
    expect(s.chatEmployeeSkillAllowlist()).not.toBeNull();
    expect(s.chatEmployeeSkillAllowlist()?.size).toBe(0);
    expect(s.chatAllowedSkills()).toEqual([]);
  });

  it('stays unrestricted while no employee is selected', () => {
    const s = loadHelpers();
    s.state.chatEmployees = [{ id: 'doubao', skills: ['docs'] }];
    s.state.chatEmployeeId = null;
    s.state.chatSkills = [{ id: 'docs' }];
    expect(s.chatEmployeeSkillAllowlist()).toBeNull();
  });

  it('drops pending chips the newly selected employee may not use', () => {
    const s = loadHelpers();
    let rendered = 0;
    s.renderChatChips = () => { rendered += 1; };
    s.state.chatEmployees = [{ id: 'doubao', skills: ['docs'] }];
    s.state.chatEmployeeId = 'doubao';
    s.state.chatPendingSkills = [{ id: 'docs' }, { id: 'apollo-board' }];
    s.pruneChatPendingSkills();
    expect(s.state.chatPendingSkills.map(x => x.id)).toEqual(['docs']);
    expect(rendered).toBe(1);
  });

  it('prunes pending chips when the employee declares no skills', () => {
    const s = loadHelpers();
    s.state.chatEmployees = [{ id: 'doubao', skills: [] }];
    s.state.chatEmployeeId = 'doubao';
    s.state.chatPendingSkills = [{ id: 'apollo-board' }];
    s.pruneChatPendingSkills();
    expect(s.state.chatPendingSkills).toEqual([]);
  });

  it('sends skills structured (no /skillId text stripping) and removes the slash trigger on pick', () => {
    expect(HTML).not.toContain("split('/' + id).join('')");
    expect(HTML).toContain("skillIds: skills");
    const pick = HTML.slice(HTML.indexOf('function selectChatSkill'), HTML.indexOf('function autosizeChatInput'));
    expect(pick).toContain('el.value.slice(0, m.start) + el.value.slice(m.end)');
    expect(pick).not.toContain("'/' + item.id");
  });

  it('shows an empty state instead of a silently closed menu', () => {
    expect(HTML).toContain("state.chatSkillEmptyKey = 'chat.skillsNone';");
    expect(HTML).toContain("state.chatSkillEmptyKey = state.chatSkillItems.length ? '' : 'chat.skillsNoMatch';");
    expect(HTML).toContain('<div class="chat-skill-empty">');
    expect(HTML).toContain("state.chatSkillEmptyKey = '';");
  });

  it('re-prunes on employee switch and on employee reload', () => {
    expect(HTML).toMatch(/async function openChatEmployee\([\s\S]*?pruneChatPendingSkills\(\);/);
    expect(HTML).toMatch(/async function loadChat\(\)[\s\S]*?pruneChatPendingSkills\(\);/);
  });
});

describe('supervisor chat compose', () => {
  it('grows the textarea up to the CSS ceiling and resets after a send', () => {
    expect(HTML).toContain("el.style.height = 'auto';");
    expect(HTML).toContain("el.style.height = Math.min(el.scrollHeight, 180) + 'px';");
    expect(HTML).toContain("min-height: 54px; max-height: 180px; resize: none; overflow-y: auto;");
    expect(HTML).toMatch(/addEventListener\('input', function \(\) \{ autosizeChatInput\(\); updateChatSlashMenu\(\); \}\)/);
    expect(HTML).toMatch(/el\.value = '';\s*\n\s*autosizeChatInput\(\);/);
  });

  it('puts a copy button on every code block, streaming or settled', () => {
    expect(HTML).toContain('function chatCodeBlock(code)');
    expect(HTML).toContain('class="chat-copy-btn" data-copy-code data-i18n="chat.copy"');
    // Both renderers must route through the same wrapper, so a streamed block
    // keeps its button once the turn settles.
    const body = HTML.slice(HTML.indexOf('function formatChatBody'), HTML.indexOf('function renderChatConversations'));
    expect(body).toContain('return chatCodeBlock(blocks[Number(block[1])]);');
    const stream = HTML.slice(HTML.indexOf('function formatChatStreamBody'), HTML.indexOf('function renderChatMessage'));
    expect(stream).toContain('return chatCodeBlock(blocks[Number(block[1])]);');
    expect(stream).toContain('renderSegments(safe.slice(0, open.index)) + chatCodeBlock(open[1])');
  });

  it('copies with clipboard, execCommand and selection as fallbacks', () => {
    const copy = HTML.slice(HTML.indexOf('async function copyChatCode'), HTML.indexOf('function chatInputKeydown'));
    expect(copy).toContain('navigator.clipboard.writeText(text)');
    expect(copy).toContain("document.execCommand('copy')");
    expect(copy).toContain('range.selectNodeContents(pre)');
    expect(copy).toContain("toast(t('chat.copyFail'), 'bad')");
  });

  it('handles copy clicks even when no turn is streaming', () => {
    // The permission-card branch needs a live stream; copy must not be gated
    // behind it, or settled messages lose their button.
    const handler = HTML.slice(HTML.indexOf("$('chatLog').addEventListener('click'"), HTML.indexOf('function startPoll'));
    expect(handler).toContain("const copyBtn = target.closest('[data-copy-code]');");
    expect(handler).toContain('if (copyBtn) { copyChatCode(copyBtn); return; }');
    expect(handler.indexOf('copyChatCode(copyBtn)')).toBeLessThan(handler.indexOf('if (!stream) return;'));
  });
});
