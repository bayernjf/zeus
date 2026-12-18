import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * T0-M10c console contract: workspace chip, switch dialog (repo list from the
 * shared Apollo endpoint, confirm + impact text, new-conversation branch),
 * three-way permission card (allow once / session / reject) and zh/en parity
 * for every new key.
 */
const HTML = readFileSync('web/supervisor/index.html', 'utf8');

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

describe('supervisor chat workspace (T0-M10c)', () => {
  it('renders the workspace chip and first-screen private-workspace hint', () => {
    expect(HTML).toContain('id="chatWorkspaceChip"');
    expect(HTML).toContain('id="chatWorkspaceLabel"');
    expect(HTML).toContain('id="chatWorkspaceMeta"');
    expect(HTML).toContain('data-open-workspace');
    expect(HTML).toContain("t('chat.workspaceHint')");
    expect(HTML).toContain("t('chat.workspacePick')");
  });

  it('picks repositories from the shared Apollo repo endpoint and switches via the workspace route', () => {
    const start = HTML.indexOf('async function openChatWorkspaceDialog()');
    const end = HTML.indexOf('async function applyChatWorkspace', start);
    const body = HTML.slice(start, end);
    expect(body).toContain("api('GET', '/api/v1/apollo/repos')");
    expect(body).toContain('chat-ws-option');
    expect(body).toContain("t('chat.workspaceConfirm'");
    expect(body).toContain("t('chat.workspaceImpact')");
    expect(body).toContain('data-ws-new');
    expect(body).toContain('data-ws-switch');

    const applyStart = HTML.indexOf('async function applyChatWorkspace');
    const applyEnd = HTML.indexOf('async function newConversationInWorkspace', applyStart);
    const apply = HTML.slice(applyStart, applyEnd);
    expect(apply).toContain("'/api/v1/chat/conversations/'");
    expect(apply).toContain("'/workspace'");

    // Switching while a turn runs is refused in the UI (backend also 409s).
    const openStart = HTML.indexOf('async function openChatWorkspaceDialog()');
    expect(HTML.slice(openStart, openStart + 400)).toContain('chatConversationSending');
  });

  it('offers allow once / allow for this session / reject on a permission card', () => {
    expect(HTML).toContain('data-perm-scope="once"');
    expect(HTML).toContain('data-perm-scope="session"');
    expect(HTML).toContain('data-perm-reject');
    expect(HTML).toContain("t('chat.permAllowOnce')");
    expect(HTML).toContain("t('chat.permAllowSession')");
    expect(HTML).toContain("t('chat.permExpired')");
    const answerStart = HTML.indexOf('async function answerChatPermission');
    const answerEnd = HTML.indexOf('function chatClientRequestId', answerStart);
    const body = HTML.slice(answerStart, answerEnd);
    expect(body).toContain('scope');
    expect(body).toContain('PERMISSION_ALREADY_RESOLVED');
  });

  it('keeps new zh-CN / en keys in parity with matching placeholders', () => {
    const RES = loadRes();
    const zh = RES['zh-CN']!;
    const en = RES.en!;
    const keys = [
      'chat.workspace',
      'chat.workspacePrivate',
      'chat.workspacePick',
      'chat.workspaceHint',
      'chat.workspaceTitle',
      'chat.workspaceCurrent',
      'chat.workspaceConfirm',
      'chat.workspaceImpact',
      'chat.workspaceSwitch',
      'chat.workspaceNewConv',
      'chat.workspaceSwitched',
      'chat.workspaceFail',
      'chat.workspaceDisabled',
      'chat.workspaceClickHint',
      'chat.workspaceUnavailable',
      'chat.workspaceDirty',
      'chat.workspaceClean',
      'chat.workspaceActiveRuns',
      'chat.workspaceRepoMeta',
      'chat.permAllowOnce',
      'chat.permAllowSession',
      'chat.permExpired',
      'chat.permPath',
      'chat.permCommand',
    ];
    for (const key of keys) {
      expect(Object.hasOwn(zh, key), `zh-CN:${key}`).toBe(true);
      expect(Object.hasOwn(en, key), `en:${key}`).toBe(true);
      const paramsOf = (value: string) => (value.match(/\{[^}]+\}/g) || []).sort();
      expect(paramsOf(en[key]!), key).toEqual(paramsOf(zh[key]!));
    }
  });
});