import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * T0-M10a a5 leftovers: conversation row hover rename/delete (PATCH/DELETE
 * contracts, running guard) and the chat empty state showing profile role,
 * whitelisted skills and suggested openers.
 */
const HTML = readSupervisorHtml();

function loadRes(): Record<string, Record<string, string>> {
  const begin = HTML.indexOf('// I18N-RES-BEGIN');
  const end = HTML.indexOf('// I18N-RES-END');
  const block = HTML.slice(begin, end);
  const match = block.match(/const RES = (\{[\s\S]*\});/);
  const sandbox: Record<string, unknown> = {};
  vm.createContext(sandbox);
  vm.runInContext(`RES = ${match![1]!};`, sandbox);
  return sandbox.RES as Record<string, Record<string, string>>;
}

function slice(startMarker: string, endMarker: string): string {
  const start = HTML.indexOf(startMarker);
  const end = HTML.indexOf(endMarker, start);
  expect(start, startMarker).toBeGreaterThan(-1);
  expect(end, endMarker).toBeGreaterThan(start);
  return HTML.slice(start, end);
}

describe('supervisor conversation management (T0-M10a a5)', () => {
  it('renders each conversation as a main button plus hover rename/delete actions', () => {
    const list = slice('function renderChatConversations()', '// ===== T0-M10a a5: conversation rename / delete =====');
    expect(list).toContain('class="chat-conv-main"');
    expect(list).toContain('data-conv-id="${esc(conversation.id)}"');
    expect(list).toContain('data-conv-rename="${esc(conversation.id)}"');
    expect(list).toContain('data-conv-delete="${esc(conversation.id)}"');
    expect(list).toContain('chat-conv-avatar');
    expect(list).toContain('conversation.lastMessage.preview');
    expect(list).toContain('chatConversationState(conversation)');
    expect(list).toContain("t('chat.rename')");
    expect(list).toContain("t('chat.delete')");
    expect(HTML).toContain('.chat-conv:hover .chat-conv-actions');
    expect(HTML).toContain('.chat-conv:focus-within .chat-conv-actions');
    expect(HTML).toContain('@media (hover: none)');
  });

  it('renames via PATCH with a trimmed single-line title and handles the two dialogs', () => {
    const rename = slice('async function renameChatConversation(', 'async function deleteChatConversation(');
    expect(rename).toContain("chatConversationApi('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}`, { title: next }, conv)");
    expect(rename).toContain("t('chat.renameDone')");
    expect(rename).toContain("t('chat.renameFail'");
    const dialog = slice('function chatConversationRenameDialog(', 'async function renameChatConversation(');
    expect(dialog).toContain('maxlength="120"');
    expect(dialog).toContain("ev.key === 'Enter'");
    expect(dialog).toContain("ev.key === 'Escape'");
    expect(dialog).toContain("replace(/\\s+/g, ' ')");
    expect(HTML).toContain("chatConversationRenameDialog(chatConversationTitle(conv))");
  });

  it('deletes via DELETE with confirmation, refuses running conversations and picks the next one', () => {
    const start = HTML.indexOf('async function deleteChatConversation(');
    expect(start).toBeGreaterThan(-1);
    const body = HTML.slice(start, start + 3200);
    expect(body).toContain("api('DELETE', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}`)");
    expect(body).toContain('confirmDialog');
    expect(body).toContain('danger: true');
    expect(body).toContain("t('chat.deleteConfirm'");
    expect(body).toContain("t('chat.deleteRunning')");
    expect(body).toContain('chatConversationSending');
    expect(body).toContain('CHAT_CONVERSATION_RUNNING');
    expect(body).toContain('selectChatConversation(next.id)');
    expect(body).toContain('newChatConversation()');
  });

  it('delegates conversation row clicks to rename/delete before selecting the conversation', () => {
    const handler = slice("$('chatConvs').addEventListener('click'", "// 代码块复制按钮 + 重试按钮 + 权限卡应答");
    const renameIdx = handler.indexOf("closest('[data-conv-rename]')");
    const deleteIdx = handler.indexOf("closest('[data-conv-delete]')");
    const mainIdx = handler.indexOf("closest('.chat-conv-main')");
    expect(renameIdx).toBeGreaterThan(-1);
    expect(deleteIdx).toBeGreaterThan(-1);
    expect(mainIdx).toBeGreaterThan(-1);
    expect(renameIdx).toBeLessThan(mainIdx);
    expect(deleteIdx).toBeLessThan(mainIdx);
    expect(handler).toContain('renameChatConversation(renameBtn.dataset.convRename)');
    expect(handler).toContain('deleteChatConversation(deleteBtn.dataset.convDelete)');
    expect(handler).toContain('selectChatConversation(btn.dataset.convId)');
  });

  it('shows an empty state with role, whitelisted skills and suggested openers that fill the input', () => {
    const empty = slice('function renderChatEmptyState()', 'function renderChatThread()');
    expect(empty).toContain('emp.role');
    expect(empty).toContain("t('chat.noRole')");
    expect(empty).toContain('emp.skills');
    expect(empty).toContain("t('chat.noSkills')");
    expect(empty).toContain("t('chat.skillsLabel')");
    expect(empty).toContain('data-chat-suggest="${i}"');
    expect(empty).toContain("t('chat.workspaceHint')");
    expect(empty).toContain("t('chat.workspacePick')");
    expect(empty).toContain('data-open-workspace');
    expect(empty).toContain('chat-empty-avatar');
    expect(empty).toContain('chat-empty-role');
    expect(empty).toContain("t('chat.welcomeTitle')");
    expect(empty).toContain('data-chat-new');

    const thread = slice('function renderChatThread()', 'function renderChatChips()');
    expect(thread).toContain('renderChatEmptyState()');

    const apply = slice('function applyChatSuggestion(', 'function renderChatThread()');
    expect(apply).toContain("$('chatInput')");
    expect(apply).toContain('el.value = text');
    const suggestion = slice('function chatSuggestionText(', 'function renderChatEmptyState()');
    expect(suggestion).toContain("t('chat.suggest1')");
    expect(suggestion).toContain("t('chat.suggest2')");
    expect(suggestion).toContain("t('chat.suggest3')");

    const logHandler = slice("$('chatLog').addEventListener('click'", "if ($('chatWorkspaceChip'))");
    expect(logHandler).toContain("closest('[data-chat-suggest]')");
    expect(logHandler).toContain('applyChatSuggestion(Number(suggestBtn.dataset.chatSuggest))');
  });

  it('keeps new zh-CN / en keys in parity with matching placeholders', () => {
    const RES = loadRes();
    const zh = RES['zh-CN']!;
    const en = RES.en!;
    const keys = [
      'chat.rename',
      'chat.renameShort',
      'chat.renameTitle',
      'chat.renameHint',
      'chat.renameDone',
      'chat.renameFail',
      'chat.delete',
      'chat.deleteShort',
      'chat.deleteTitle',
      'chat.deleteConfirm',
      'chat.deleteDone',
      'chat.deleteFail',
      'chat.deleteRunning',
      'chat.skillsLabel',
      'chat.noSkills',
      'chat.suggest1',
      'chat.suggest2',
      'chat.suggest3',
    ];
    for (const key of keys) {
      expect(Object.hasOwn(zh, key), `zh-CN:${key}`).toBe(true);
      expect(Object.hasOwn(en, key), `en:${key}`).toBe(true);
      const paramsOf = (value: string) => (value.match(/\{[^}]+\}/g) || []).sort();
      expect(paramsOf(en[key]!), key).toEqual(paramsOf(zh[key]!));
    }
  });
});