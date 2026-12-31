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

function sandboxForOrgTasks(): Record<string, any> {
  const sandbox: Record<string, any> = {
    esc,
    t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
    tl: (key: string, raw: string) => `${key}(${raw})`,
    chatMemberInfo: (member: any) => ({
      id: String(member && member.employeeId || ''),
      name: String(member && member.employeeId || ''),
      staffId: String(member && member.employeeId || ''),
      state: String(member && member.state || 'active'),
      role: String(member && member.role || 'participant'),
    }),
    chatMessageSenderName: (message: any) => String(message && (message.senderName || message.senderEmployeeId) || ''),
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice('function renderChatUpgradeSection(', 'async function openChatGroupDialog()')} this.renderChatUpgradeSection = renderChatUpgradeSection; this.renderChatOrgTaskDetail = renderChatOrgTaskDetail; this.chatOrgTaskErrorText = chatOrgTaskErrorText; this.renderChatOrgTaskStripHtml = renderChatOrgTaskStripHtml; this.chatOrgTaskStripItems = chatOrgTaskStripItems;`, sandbox);
  return sandbox;
}

const CONVERSATION = {
  id: 'g1',
  kind: 'task_group',
  links: [
    { kind: 'org_task', objectId: 'task-1', role: 'context' },
    { kind: 'meeting', objectId: 'mtg-1', role: 'context' },
  ],
  upgrades: [],
};

describe('CHAT-UP-04 execution task dispatch and result backlink UI', () => {
  it('renders org task status, dispatch button, result and error inside the group backlinks', () => {
    const sandbox = sandboxForOrgTasks();
    const pending = sandbox.renderChatUpgradeSection(CONVERSATION, {
      isOwner: true, messages: [], members: [],
      orgTasks: { 'task-1': { id: 'task-1', status: 'pending', employeeId: 'emp-agent', updatedAt: '2026-12-30T01:00:00.000Z' } },
    });
    expect(pending).toContain('data-upgrade-link-kind="org_task" data-upgrade-link-id="task-1" data-upgrade-link-role="context"');
    expect(pending).toContain('data-org-task-host="task-1"');
    expect(pending).toContain('data-org-task-detail="task-1"');
    expect(pending).toContain('data-org-task-status="pending"');
    expect(pending).toContain('data-org-task-dispatch="task-1"');
    expect(pending).toContain('data-org-task-refresh="task-1"');
    expect(pending).toContain('chat.orgTask.status.pending(pending)');
    expect(pending).toContain('chat.orgTask.dispatch');

    const running = sandbox.renderChatOrgTaskDetail({
      id: 'task-1', status: 'running', progress: [{ stage: 'apollo:execute', percent: 40, at: '2026-12-30T01:01:00.000Z' }],
    }, 'task-1');
    expect(running).toContain('data-org-task-status="running"');
    expect(running).toContain('chat.orgTask.progress:{}: apollo:execute (40%)');
    expect(running).not.toContain('data-org-task-dispatch=');

    const done = sandbox.renderChatOrgTaskDetail({
      id: 'task-1', status: 'done', result: { summary: '已输出问题清单', count: 3 },
    }, 'task-1');
    expect(done).toContain('data-org-task-status="done"');
    expect(done).toContain('<summary>chat.orgTask.result:{}</summary>');
    expect(done).toContain('&quot;summary&quot;: &quot;已输出问题清单&quot;');
    expect(done).not.toContain('data-org-task-dispatch=');

    const failed = sandbox.renderChatOrgTaskDetail({
      id: 'task-1', status: 'failed', error: 'org task payload does not declare <b>a supported arm</b>',
    }, 'task-1');
    expect(failed).toContain('data-org-task-status="failed"');
    expect(failed).toContain('chat.orgTask.error:{}: org task payload does not declare &lt;b&gt;a supported arm&lt;/b&gt;');
    expect(failed).not.toContain('<b>a supported arm</b>');
    expect(failed).not.toContain('data-org-task-dispatch=');
    expect(failed).toContain('data-org-task-retry="task-1"');
    expect(failed).toContain('chat.orgTask.retry');

    const empty = sandbox.renderChatOrgTaskDetail(null, 'task-1');
    expect(empty).toContain('chat.orgTask.loading');
    expect(empty).toContain('data-org-task-refresh="task-1"');
    const emptyError = sandbox.renderChatOrgTaskDetail(null, 'task-1', 'load <script>x</script>');
    expect(emptyError).toContain('load &lt;script&gt;x&lt;/script&gt;');
    expect(emptyError).not.toContain('<script>x</script>');

    const dispatchError = sandbox.renderChatOrgTaskDetail({ id: 'task-1', status: 'pending' }, 'task-1', '派发失败 <x>');
    expect(dispatchError).toContain('data-org-task-dispatch="task-1"');
    expect(dispatchError).toContain('派发失败 &lt;x&gt;');
  });

  it('maps executor errors and keeps dispatch/get call sites, polling and host updates wired', () => {
    const sandbox = sandboxForOrgTasks();
    expect(sandbox.chatOrgTaskErrorText({ code: 'ORG_EXECUTOR_UNCONFIGURED', message: 'no executor' })).toContain('chat.orgTask.executorUnconfigured');
    const failed = sandbox.chatOrgTaskErrorText({ code: 'CONFLICT', body: { message: 'task not pending' }, message: '409 task not pending' });
    expect(failed).toContain('chat.orgTask.failed:{"msg":"task not pending"}');
    const loadFailed = sandbox.chatOrgTaskErrorText({ message: '404 gone' }, 'chat.orgTask.loadFailed');
    expect(loadFailed).toContain('chat.orgTask.loadFailed:{"msg":"404 gone"}');

    expect(HTML).toContain("api('GET', '/api/v1/org/tasks/' + encodeURIComponent(taskId))");
    expect(HTML).toContain("api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/dispatch', payload)");
    expect(HTML).toContain("const payload = retry ? { retry: true } : {};");
    expect(HTML).toContain('renderChatOrgTaskDetail(task, taskId)');
    expect(HTML).toContain("target.closest('[data-org-task-dispatch]')");
    expect(HTML).toContain("target.closest('[data-org-task-retry]')");
    expect(HTML).toContain("chat.orgTask.retried");
    expect(HTML).toContain("target.closest('[data-org-task-cancel]')");
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/cancel'");
    expect(HTML).toContain("target.closest('[data-org-task-refresh]')");
    expect(HTML).toContain('scheduleChatOrgTaskPoll(task)');
    expect(HTML).toContain('}, 1500);');
    expect(HTML).toContain('renderChatUpgradeSection(conv, { isOwner, messages: state.chatMessages || [], members: activeMembers, orgTasks })');
    expect(HTML).toContain('loadChatOrgTaskLinks();');
    expect(HTML).toContain('.chat-upgrade-link-task');
    expect(HTML).toContain('.chat-org-task-result');
    expect(HTML).toMatch(/@media \(max-width: 760px\)[\s\S]*\.chat-org-task-row \.btn, \.chat-upgrade-link-task \.btn \{ min-height: 44px; \}/);
  });

  it('has all chat.orgTask keys in both i18n tables', () => {
    const block = HTML.slice(HTML.indexOf('// I18N-RES-BEGIN'), HTML.indexOf('// I18N-RES-END'));
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    expect(match).toBeTruthy();
    const sandbox: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sandbox);
    vm.runInContext(`RES = ${match![1]!};`, sandbox);
    const zh = sandbox.RES!['zh-CN']!;
    const en = sandbox.RES!.en!;
    const keys = [
      'chat.orgTask.loading', 'chat.orgTask.refresh', 'chat.orgTask.dispatch', 'chat.orgTask.retry',
      'chat.orgTask.retried', 'chat.orgTask.cancel', 'chat.orgTask.cancelConfirm', 'chat.orgTask.cancelled',
      'chat.orgTask.cancelFailed', 'chat.orgTask.assignee',
      'chat.orgTask.updated', 'chat.orgTask.progress', 'chat.orgTask.result', 'chat.orgTask.error',
      'chat.orgTask.runningHint', 'chat.orgTask.dispatched', 'chat.orgTask.failed', 'chat.orgTask.loadFailed',
      'chat.orgTask.executorUnconfigured', 'chat.orgTask.status.pending', 'chat.orgTask.status.dispatched',
      'chat.orgTask.status.running', 'chat.orgTask.status.review', 'chat.orgTask.status.awaiting_decision',
      'chat.orgTask.status.done', 'chat.orgTask.status.failed', 'chat.orgTask.status.cancelled',
      'chat.orgTask.stripTitle', 'chat.orgTask.stripShowDone', 'chat.orgTask.stripHideDone', 'chat.orgTask.stripGoReview',
      'chat.orgTask.stripToastReview', 'chat.orgTask.stripToastFailed', 'chat.orgTask.stripToastDone',
    ];
    for (const key of keys) {
      expect(Object.hasOwn(zh, key), `zh ${key}`).toBe(true);
      expect(Object.hasOwn(en, key), `en ${key}`).toBe(true);
    }
  });
  it('shows the cancel action only for active org task statuses', () => {
    const sandbox = sandboxForOrgTasks();
    for (const status of ['pending', 'dispatched', 'running', 'review', 'awaiting_decision']) {
      const html = sandbox.renderChatOrgTaskDetail({ id: 'task-1', status }, 'task-1');
      expect(html, status).toContain('data-org-task-cancel="task-1"');
      expect(html, status).toContain('chat.orgTask.cancel');
    }
    for (const status of ['done', 'failed', 'cancelled']) {
      const html = sandbox.renderChatOrgTaskDetail({ id: 'task-1', status }, 'task-1');
      expect(html, status).not.toContain('data-org-task-cancel=');
    }
    expect(HTML).toContain("await confirmDialog({ body: t('chat.orgTask.cancelConfirm'), danger: true })");
    expect(HTML).toContain('.dlg-mask.confirm-mask { z-index: 90; }');
    expect(HTML).toContain("mask.className = 'dlg-mask confirm-mask'");
    expect(HTML).toContain('document.body.appendChild(mask);');
    expect(HTML).toContain("chatOrgTaskErrorText(e, 'chat.orgTask.cancelFailed')");
  });


  it('maps /api/v1/apollo/repos path items into workspace options', async () => {
    const sandbox = sandboxForOrgTasks();
    sandbox.api = async () => ({
      repos: [
        { path: '/Users/x/git-e2e-test', name: 'git-e2e-test', exists: true, branch: 'main' },
        { path: '/Users/x/missing', name: 'missing', exists: false, branch: null },
        { repo: '/Users/x/legacy', exists: true, branch: 'dev' },
      ],
    });
    const repos = await sandbox.loadChatUpgradeRepos();
    expect(repos).toEqual([
      { repo: '/Users/x/git-e2e-test', name: 'git-e2e-test' },
      { repo: '/Users/x/legacy', name: 'legacy' },
    ]);
    expect(sandbox.renderChatUpgradeWorkspaceOptions('/Users/x/git-e2e-test')).toContain('value="/Users/x/git-e2e-test" selected');
  });

  it('renders workspace repo select options escaped and passes workspaceRepo on confirm', () => {
    const sandbox = sandboxForOrgTasks();
    vm.runInContext('chatUpgradeReposCache = [{ repo: "/repos/alpha", name: "alpha<repo>" }, { repo: "/repos/beta", name: "beta" }];', sandbox);
    const opts = sandbox.renderChatUpgradeWorkspaceOptions('/repos/beta');
    expect(opts).toContain('<option value="">' + 'chat.upgrade.workspaceRepoNone:{}' + '</option>');
    expect(opts).toContain('value="/repos/alpha"');
    expect(opts).toContain('alpha&lt;repo&gt;');
    expect(opts).toContain('value="/repos/beta" selected');
    expect(opts).not.toContain('alpha<repo>');
    expect(sandbox.renderChatUpgradeWorkspaceOptions('')).not.toContain('selected');

    const formHtml = sandbox.renderChatUpgradeSection(CONVERSATION, {
      isOwner: true,
      messages: [],
      members: [{ employeeId: 'emp-agent', role: 'participant', state: 'active' }],
      orgTasks: {},
    });
    expect(formHtml).toContain('data-upgrade-field="workspaceRepo"');

    expect(HTML).toContain('data-upgrade-field="workspaceRepo"');
    expect(HTML).toContain('renderChatUpgradeWorkspaceOptions(execution.workspaceRepo)');
    expect(HTML).toContain('const workspaceRepo = upgradeFieldValue(createEl, \'workspaceRepo\');');
    expect(HTML).toContain('const workspaceRepo = upgradeFieldValue(card, \'workspaceRepo\');');
    expect(HTML).toContain('if (workspaceRepo) form.workspaceRepo = workspaceRepo;');
    expect(HTML).toContain("api('GET', '/api/v1/apollo/repos')");
    expect(HTML).toContain('loadChatUpgradeRepos().then(');
  });

  it('shows workspace change summary and review accept/reject actions only for review status', () => {
    const sandbox = sandboxForOrgTasks();
    const review = sandbox.renderChatOrgTaskDetail({
      id: 'task-1',
      status: 'review',
      result: {
        arm: 'chat',
        workspace: { path: '/tmp/ws/<b>x</b>', baseRepo: '/repos/alpha' },
        workspaceChanges: {
          path: '/tmp/ws/<b>x</b>', baseRepo: '/repos/alpha', baseCommit: 'abc123', headCommit: 'def456',
          aheadCount: 2, uncommitted: 1, untracked: 3,
          files: ['docs/a.md', '<img src=x onerror=1>'],
          diffStat: ' docs/a.md | 2 +-\n<script>alert(1)</script>',
          diffPatch: '--- a/docs/a.md\n+++ b/docs/a.md\n@@ -1 +1 @@\n-old <script>alert(2)</script>\n+new line',
        },
      },
    }, 'task-1');
    expect(review).toContain('data-org-task-status="review"');
    expect(review).toContain('data-org-task-review-accept="task-1"');
    expect(review).toContain('data-org-task-review-reject="task-1"');
    expect(review).toContain('data-org-task-workspace-changes="task-1"');
    expect(review).toContain('chat.orgTask.workspaceChanges');
    expect(review).toContain('chat.orgTask.workspaceCommits:{}: 2');
    expect(review).toContain('chat.orgTask.workspaceUncommitted:{}');
    expect(review).toContain('chat.orgTask.workspaceUntracked:{}');
    expect(review).toContain('docs/a.md');
    expect(review).toContain('&lt;img src=x onerror=1&gt;');
    expect(review).not.toContain('<img src=x');
    expect(review).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(review).not.toContain('<script>alert(1)</script>');
    expect(review).toContain('/tmp/ws/&lt;b&gt;x&lt;/b&gt;');
    expect(review).toContain('<details class="chat-org-task-result-wrap"><summary>');
    expect(review).toContain('data-org-task-diff-patch="task-1"');
    expect(review).toContain('chat.orgTask.workspaceDiffPatch');
    expect(review).toContain('<span class="diff-line diff-add">+new line\n</span>');
    expect(review).toContain('<span class="diff-line diff-del">-old &lt;script&gt;alert(2)&lt;/script&gt;\n</span>');
    expect(review).not.toContain('<script>alert(2)</script>');
    expect(review).toContain('chat-workspace-diff" open');
    expect(review).toContain('data-org-task-cancel="task-1"');

    const reviewNoChanges = sandbox.renderChatOrgTaskDetail({ id: 'task-1', status: 'review' }, 'task-1');
    expect(reviewNoChanges).toContain('data-org-task-review-accept="task-1"');
    expect(reviewNoChanges).not.toContain('data-org-task-workspace-changes=');

    for (const status of ['pending', 'running', 'done', 'failed']) {
      const html = sandbox.renderChatOrgTaskDetail({
        id: 'task-1', status,
        result: { workspaceChanges: { aheadCount: 1, files: ['a.txt'], diffStat: '' } },
      }, 'task-1');
      expect(html, status).not.toContain('data-org-task-review-accept=');
      expect(html, status).not.toContain('data-org-task-review-reject=');
    }
    const done = sandbox.renderChatOrgTaskDetail({
      id: 'task-1', status: 'done', result: { workspaceChanges: { aheadCount: 1, files: ['a.txt'] } },
    }, 'task-1');
    expect(done).toContain('<details class="chat-org-task-result-wrap">');

    expect(HTML).toContain("target.closest('[data-org-task-review-accept]')");
    expect(HTML).toContain("target.closest('[data-org-task-review-reject]')");
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/review/accept'");
    expect(HTML).toContain("openChatOrgTaskRetryDialog(rejectTaskId, 'review')");
    expect(HTML).toContain("confirmDialog({ body: t('chat.orgTask.reviewAcceptConfirm'), danger: false })");
    expect(HTML).toContain('.chat-workspace-summary');
    expect(HTML).toContain('.chat-workspace-files');
  });

  it('CHAT-P2-01 renders per-task deadline options, deadline meta, and edit-and-retry entry/dialog wiring', () => {
    const sandbox = sandboxForOrgTasks();
    const defOpts = sandbox.renderDeadlineMinutesOptions(undefined);
    expect(defOpts).toContain('<option value="">' + 'chat.upgrade.deadlineDefault:{}' + '</option>');
    expect(defOpts).toContain('value="5"');
    expect(defOpts).toContain('value="240"');
    expect(defOpts).not.toContain('value="45"');
    const custom = sandbox.renderDeadlineMinutesOptions(45 * 60_000);
    expect(custom).toContain('value="45" selected');
    expect(custom.indexOf('value="30"')).toBeLessThan(Number(custom.indexOf('value="45"')));
    expect(custom.indexOf('value="45"')).toBeLessThan(Number(custom.indexOf('value="60"')));

    const failedWithDeadline = sandbox.renderChatOrgTaskDetail({
      id: 'task-1', status: 'failed', error: 'timeout', payload: { deadlineMs: 5 * 60_000 },
    }, 'task-1');
    expect(failedWithDeadline).toContain('data-org-task-retry="task-1"');
    expect(failedWithDeadline).toContain('data-org-task-retry-edit="task-1"');
    expect(failedWithDeadline).toContain('chat.orgTask.deadlineLabel:{}: chat.orgTask.deadlineMinutes:{&quot;m&quot;:&quot;5&quot;}');
    const failedNoDeadline = sandbox.renderChatOrgTaskDetail({ id: 'task-1', status: 'failed' }, 'task-1');
    expect(failedNoDeadline).toContain('data-org-task-retry-edit="task-1"');
    expect(failedNoDeadline).not.toContain('chat.orgTask.deadlineLabel');
    const running = sandbox.renderChatOrgTaskDetail({ id: 'task-1', status: 'running' }, 'task-1');
    expect(running).not.toContain('data-org-task-retry-edit');

    const formHtml = sandbox.renderChatUpgradeSection(CONVERSATION, {
      isOwner: true, messages: [], members: [{ employeeId: 'emp-agent', role: 'participant', state: 'active' }], orgTasks: {},
    });
    expect(formHtml).toContain('data-upgrade-field="deadlineMinutes"');

    expect(HTML).toContain("upgradeFieldValue(createEl, 'deadlineMinutes')");
    expect(HTML).toContain("upgradeFieldValue(card, 'deadlineMinutes')");
    expect(HTML).toContain("target.closest('[data-org-task-retry-edit]')");
    expect(HTML).toContain('data-retry-dialog');
    expect(HTML).toContain('data-retry-field="goal"');
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/dispatch', { retry: true, patch }");
    expect(HTML).toContain('patch.deadlineMs = dl ? Number(dl) * 60000 : null;');
    expect(HTML).toContain('.dlg-mask.retry-edit-mask { z-index: 88; }');

    const block = HTML.slice(HTML.indexOf('// I18N-RES-BEGIN'), HTML.indexOf('// I18N-RES-END'));
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    const sb: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sb);
    vm.runInContext(`RES = ${match![1]!};`, sb);
    const keys = [
      'chat.upgrade.deadline', 'chat.upgrade.deadlineDefault', 'chat.upgrade.deadlineMinutes',
      'chat.orgTask.deadlineLabel', 'chat.orgTask.deadlineMinutes', 'chat.orgTask.retryEdit',
      'chat.orgTask.retryEditTitle', 'chat.orgTask.retryEditHint', 'chat.orgTask.retrySubmit', 'chat.orgTask.titleField', 'chat.orgTask.retryNeedFields',
    ];
    for (const key of keys) {
      expect(typeof sb.RES!['zh-CN']![key] === 'string' && sb.RES!['zh-CN']![key]!.length > 0, `zh ${key}`).toBe(true);
      expect(typeof sb.RES!.en![key] === 'string' && sb.RES!.en![key]!.length > 0, `en ${key}`).toBe(true);
    }
  });

  it('has all workspace upgrade and review i18n keys in both zh-CN and en', () => {
    const block = HTML.slice(HTML.indexOf('// I18N-RES-BEGIN'), HTML.indexOf('// I18N-RES-END'));
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    const sandbox: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sandbox);
    vm.runInContext(`RES = ${match![1]!};`, sandbox);
    const zh = sandbox.RES!['zh-CN']!;
    const en = sandbox.RES!.en!;
    const keys = [
      'chat.upgrade.workspaceRepo', 'chat.upgrade.workspaceRepoNone', 'chat.upgrade.workspaceHint',
      'chat.orgTask.workspace', 'chat.orgTask.workspaceChanges', 'chat.orgTask.workspaceCommits',
      'chat.orgTask.workspaceFiles', 'chat.orgTask.workspaceUncommitted', 'chat.orgTask.workspaceUntracked',
      'chat.orgTask.workspaceDiffStat', 'chat.orgTask.reviewAccept', 'chat.orgTask.reviewReject',
      'chat.orgTask.reviewAcceptConfirm', 'chat.orgTask.reviewRejectConfirm',
      'chat.orgTask.reviewAccepted', 'chat.orgTask.reviewRejected', 'chat.orgTask.reviewFailed',
      'chat.orgTask.workspaceDiffPatch', 'chat.orgTask.rejectEditTitle', 'chat.orgTask.rejectEditHint',
      'chat.orgTask.rejectSubmit', 'chat.orgTask.rejectOriginal', 'chat.orgTask.rejectedRerunning',
      'chat.orgTask.retryFeedback', 'chat.orgTask.retryFeedbackHint', 'chat.orgTask.lastRunFeedback',
      'chat.orgTask.specSummary', 'chat.orgTask.viewSourceMessages',
    ];
    for (const key of keys) {
      expect(typeof zh[key] === 'string' && zh[key].length > 0, `zh ${key}`).toBe(true);
      expect(typeof en[key] === 'string' && en[key].length > 0, `en ${key}`).toBe(true);
    }
  });

  it('CHAT-REVIEW-01 wires review reject-edit dialog mode, original rerun action, and review-only diff open state', () => {
    const sandbox = sandboxForOrgTasks();
    const doneWithDiff = sandbox.renderChatOrgTaskDetail({
      id: 'task-1', status: 'done', result: { workspaceChanges: { aheadCount: 1, files: ['a.md'], diffPatch: '+done line' } },
    }, 'task-1');
    expect(doneWithDiff).toContain('data-org-task-diff-patch="task-1"');
    expect(doneWithDiff).toContain('<details class="chat-org-task-result-wrap chat-workspace-diff" data-org-task-diff-patch="task-1">');
    expect(doneWithDiff).not.toContain('chat-workspace-diff" open');
    expect(doneWithDiff).not.toContain('data-org-task-review-reject=');

    expect(HTML).toContain('const isReviewReject = mode === \'review\';');
    expect(HTML).toContain('data-retry-original');
    expect(HTML).toContain('data-retry-mode="${isReviewReject ? \'review\' : \'failed\'}"');
    expect(HTML).toContain("openChatOrgTaskRetryDialog(rejectTaskId, 'review')");
    expect(HTML).toContain("confirmDialog({ body: t('chat.orgTask.reviewRejectConfirm'), danger: true })");
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/dispatch', { retry: true }");
    expect(HTML).toContain('.chat-workspace-diff-pre .diff-add');
    expect(HTML).toContain('.chat-workspace-diff-pre .diff-del');
  });

  it('CHAT-RETRY-FEEDBACK-01 renders feedback input in retry dialog and last rerun feedback in detail card', () => {
    const sandbox = sandboxForOrgTasks();
    const withFb = sandbox.renderChatOrgTaskDetail({
      id: 'task-9', status: 'running',
      payload: { source: 'chat_task_group', goal: 'g', rerunContext: { priorStatus: 'failed', feedback: '先跑通最小测试路径' } },
    }, 'task-9');
    expect(withFb).toContain('data-org-task-rerun-feedback="task-9"');
    expect(withFb).toContain('先跑通最小测试路径');
    expect(withFb).toContain('chat.orgTask.lastRunFeedback');

    const noFb = sandbox.renderChatOrgTaskDetail({ id: 'task-9', status: 'failed', payload: { goal: 'g' } }, 'task-9');
    expect(noFb).not.toContain('data-org-task-rerun-feedback');

    expect(HTML).toContain('data-retry-field="feedback"');
    expect(HTML).toContain("const feedbackVal = fieldVal('feedback');");
    expect(HTML).toContain('if (feedbackVal) patch.feedback = feedbackVal;');
    expect(HTML).toContain("t('chat.orgTask.retryFeedbackHint')");
  });

  it('CHAT-REVIEW-SPEC-01 renders goal/constraints/acceptance spec block and wires source message jump button', () => {
    const sandbox = sandboxForOrgTasks();
    const html = sandbox.renderChatOrgTaskDetail({
      id: 'task-spec-1', status: 'review',
      payload: {
        source: 'chat_task_group', goal: '把 <script>alert(1)</script> 写入文档',
        constraints: '只改 docs/spec.md', acceptance: '文件含 beta 且已提交',
        sourceMessageIds: ['msg_001', 'msg_002'], conversationId: 'cv_123',
      },
    }, 'task-spec-1');
    expect(html).toContain('data-org-task-spec="task-spec-1" open');
    expect(html).toContain('chat.orgTask.specSummary');
    expect(html).toContain('chat.upgrade.goal');
    expect(html).toContain('chat.upgrade.constraints');
    expect(html).toContain('chat.upgrade.acceptance');
    expect(html).toContain('文件含 beta 且已提交');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('data-org-task-source-msg="msg_001"');
    expect(html).toContain('data-org-task-source-conv="cv_123"');
    expect(html).toContain('(2)');

    const nonSpec = sandbox.renderChatOrgTaskDetail({ id: 'task-raw', status: 'done' }, 'task-raw');
    expect(nonSpec).not.toContain('data-org-task-spec=');
    expect(nonSpec).not.toContain('data-org-task-source-msg=');

    expect(HTML).toContain('data-org-task-source-msg');
    expect(HTML).toContain("const taskSourceBtn = target.closest('[data-org-task-source-msg]');");
    expect(HTML).toContain('await jumpToChatMessage(messageId);');
    expect(HTML).toContain('await openChatSearchHit({ id: messageId, conversationId: convId });');
    expect(HTML).toContain('.chat-org-task-spec-body');
  });

  it('CHAT-TASK-STRIP-01 renders ordered persistent task strip with dispatch/review actions and collapses done tasks', () => {
    const sandbox = sandboxForOrgTasks();
    const conv = {
      id: 'g-strip', kind: 'task_group',
      links: [
        { kind: 'org_task', objectId: 't-done', role: 'context' },
        { kind: 'org_task', objectId: 't-pending', role: 'context' },
        { kind: 'org_task', objectId: 't-running', role: 'context' },
        { kind: 'org_task', objectId: 't-review', role: 'context' },
        { kind: 'meeting', objectId: 'm-1', role: 'context' },
        { kind: 'org_task', objectId: 't-done', role: 'context' },
      ],
    };
    const tasks = {
      't-done': { id: 't-done', status: 'done', title: '已完成任务' },
      't-pending': { id: 't-pending', status: 'pending', title: '待派发 <script>alert(1)</script>' },
      't-running': { id: 't-running', status: 'running', title: '正在写代码' },
      't-review': { id: 't-review', status: 'review', title: '待人审任务' },
    };
    const items = sandbox.chatOrgTaskStripItems(conv, tasks);
    expect(items.map((it: any) => it.id)).toEqual(['t-running', 't-review', 't-pending', 't-done']);

    const html = sandbox.renderChatOrgTaskStripHtml(conv, tasks, false);
    expect(html).toContain('chat.orgTask.stripTitle');
    expect(html).toContain('(4)');
    expect(html).toContain('data-org-task-strip-pill="t-running"');
    expect(html).toContain('data-org-task-strip-pill="t-review"');
    expect(html).toContain('data-org-task-strip-dispatch="t-pending"');
    expect(html).not.toContain('data-org-task-strip-dispatch="t-running"');
    expect(html).toContain('data-org-task-strip-open="t-review"');
    expect(html).toContain('chat.orgTask.stripGoReview');
    expect(html).toContain('data-org-task-strip-toggle="1"');
    expect(html).toContain('chat.orgTask.stripShowDone');
    expect(html).not.toContain('data-org-task-strip-pill="t-done"');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');

    const expanded = sandbox.renderChatOrgTaskStripHtml(conv, tasks, true);
    expect(expanded).toContain('data-org-task-strip-pill="t-done"');
    expect(expanded).toContain('chat.orgTask.stripHideDone');

    // All finished: collapsed strip shows summary instead of disappearing
    const allDoneConv = { id: 'g2', kind: 'task_group', links: [{ kind: 'org_task', objectId: 't-done', role: 'context' }] };
    const allDoneHtml = sandbox.renderChatOrgTaskStripHtml(allDoneConv, tasks, false);
    expect(allDoneHtml).toContain('chat-org-task-strip-done-summary');
    expect(allDoneHtml).toContain('data-org-task-strip-toggle="1"');

    // Unknown (unloaded) tasks still render loading placeholder and do not throw
    const loadingHtml = sandbox.renderChatOrgTaskStripHtml(conv, {}, false);
    expect(loadingHtml).toContain('data-org-task-strip-pill="t-running" data-status="loading"');
    expect(loadingHtml).toContain('chat.orgTask.loading');

    // Non-task-group or no org_task links returns empty (hides strip)
    expect(sandbox.renderChatOrgTaskStripHtml({ kind: 'agent_dm', links: conv.links }, tasks)).toBe('');
    expect(sandbox.renderChatOrgTaskStripHtml({ kind: 'task_group', links: [{ kind: 'meeting', objectId: 'm-1' }] }, {})).toBe('');

    // Static HTML and runtime wiring
    expect(HTML).toContain('id="chatOrgTaskStrip"');
    expect(HTML).toContain('function scheduleChatOrgTaskStripPoll()');
    expect(HTML).toContain('async function refreshChatOrgTaskStrip(silent)');
    expect(HTML).toContain("toast(t('chat.orgTask.stripToastReview', { title }), 'ok');");
    expect(HTML).toContain("toast(t('chat.orgTask.stripToastFailed', { title }), 'bad');");
    expect(HTML).toContain("toast(t('chat.orgTask.stripToastDone', { title }), 'ok');");
    expect(HTML).toContain('if (taskId) await openChatGroupDialog({ taskId });');
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/dispatch', {}");
    expect(HTML).toContain('stopChatOrgTaskStripPoll();');
    expect(HTML).toContain('void refreshChatOrgTaskStrip(true);');
    expect(HTML).toContain('.chat-org-task-strip-pill');
    expect(HTML).not.toMatch(/\.chat-org-task-strip[^{]*\{[^}]*font-size:\s*(?:[0-9]|1[01])px/);
  });

  it('CHAT-TASK-STRIP-01 runtime poll updates cache, toasts status transitions while dialog closed and stops on terminal states', async () => {
    const timers: Array<{ cb: () => void; ms: number }> = [];
    const toasts: Array<{ msg: string; kind: string }> = [];
    let nextStatus = 'running';
    const stripEl = { hidden: true, innerHTML: '' };
    const conv = { id: 'g-live', kind: 'task_group', links: [{ kind: 'org_task', objectId: 'task-live', role: 'context' }] };
    const runtimeSandbox: Record<string, any> = {
      state: {
        view: 'chat', chatConversationId: 'g-live', chatConversation: conv,
        chatOrgTaskDetails: {}, chatOrgTaskStripSeen: {}, chatOrgTaskStripTimer: null,
        chatOrgTaskStripExpandDone: false, chatOrgTaskStripRefreshing: false,
      },
      $: (id: string) => (id === 'chatOrgTaskStrip' ? stripEl : null),
      chatIsTaskGroup: (c: any) => !!(c && c.kind === 'task_group'),
      esc,
      tl: (key: string, raw: string) => `${key}(${raw})`,
      chatOrgTaskStatusLabel: (status: string) => `label-${status}`,
      chatOrgTaskStatusClass: (status: string) => (status === 'done' ? 'ok' : status === 'review' ? 'warn' : 'info'),
      api: async (_method: string, url: string) => {
        expect(url).toBe('/api/v1/org/tasks/task-live');
        return { id: 'task-live', status: nextStatus, title: '状态条实时任务' };
      },
      toast: (msg: string, kind: string) => { toasts.push({ msg, kind }); },
      setTimeout: (cb: () => void, ms: number) => { timers.push({ cb, ms }); return timers.length; },
      clearTimeout: () => {},
      document: { hidden: false },
      console,
      Promise,
      encodeURIComponent,
    };
    runtimeSandbox.t = (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`;
    vm.createContext(runtimeSandbox);
    const sliceCode = slice('function chatOrgTaskStripRank(status) {', 'async function openChatGroupDialog()') + '\n' + slice('function renderChatOrgTaskStrip() {', 'async function openChatTaskGroupDialog()');
    vm.runInContext(`${sliceCode}
      this.renderChatOrgTaskStrip = renderChatOrgTaskStrip;
      this.scheduleChatOrgTaskStripPoll = scheduleChatOrgTaskStripPoll;
      this.refreshChatOrgTaskStrip = refreshChatOrgTaskStrip;
      this.stopChatOrgTaskStripPoll = stopChatOrgTaskStripPoll;
    `, runtimeSandbox);

    // Initial silent refresh populates cache without toast and schedules 3000ms running poll
    await runtimeSandbox.refreshChatOrgTaskStrip(true);
    expect(stripEl.hidden).toBe(false);
    expect(stripEl.innerHTML).toContain('label-running');
    expect(toasts).toHaveLength(0);
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(3000);

    // Duplicate schedule call does not reset or duplicate pending timer
    runtimeSandbox.scheduleChatOrgTaskStripPoll();
    expect(timers).toHaveLength(1);

    // Simulate dialog closed (only strip timer running): task transitions to review
    nextStatus = 'review';
    const firstTick = timers[0]!.cb;
    await firstTick();
    await new Promise(resolve => setImmediate(resolve));
    expect(stripEl.innerHTML).toContain('label-review');
    expect(toasts).toEqual([{ msg: 'chat.orgTask.stripToastReview:{"title":"状态条实时任务"}', kind: 'ok' }]);
    expect(runtimeSandbox.state.chatOrgTaskStripTimer).toBe(2);

    // Transition review -> done toasts and stops polling because all linked tasks are terminal
    nextStatus = 'done';
    const secondTimer = timers.findIndex((tm, idx) => idx > 0);
    expect(secondTimer).toBeGreaterThan(0);
    await timers[secondTimer]!.cb();
    await new Promise(resolve => setImmediate(resolve));
    expect(toasts).toHaveLength(2);
    expect(toasts[1]!.msg).toContain('chat.orgTask.stripToastDone');
    expect(toasts[1]!.kind).toBe('ok');
    expect(runtimeSandbox.state.chatOrgTaskStripTimer).toBeNull();
    expect(stripEl.innerHTML).toContain('chat-org-task-strip-done-summary');
  });
});
