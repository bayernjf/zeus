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

function sandboxForOrgTasks(extra: Record<string, any> = {}): Record<string, any> {
  const sandbox: Record<string, any> = {
    esc,
    t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
    tl: (key: string, raw: string) => `${key}(${raw})`,
    state: {
      view: 'chat',
      chatConversation: { id: 'g1', kind: 'task_group', links: [] },
      chatOrgTaskDetails: {},
      chatEmployees: [],
      orgEmployees: [],
      orgOrgs: [],
      orgEmployeeFixTarget: null,
    },
    chatMemberInfo: (member: any) => ({
      id: String(member && member.employeeId || ''),
      name: String(member && member.employeeId || ''),
      staffId: String(member && member.employeeId || ''),
      state: String(member && member.state || 'active'),
      role: String(member && member.role || 'participant'),
    }),
    chatMessageSenderName: (message: any) => String(message && (message.senderName || message.senderEmployeeId) || ''),
    ...extra,
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice('function renderChatUpgradeSection(', 'async function openChatGroupDialog()')}\n${slice('function chatOrgTaskPrecheckErrorMessage(e) {', 'async function openChatTaskGroupDialog()')} this.renderChatUpgradeSection = renderChatUpgradeSection; this.renderChatOrgTaskDetail = renderChatOrgTaskDetail; this.chatOrgTaskErrorText = chatOrgTaskErrorText; this.renderChatOrgTaskStripHtml = renderChatOrgTaskStripHtml; this.chatOrgTaskStripItems = chatOrgTaskStripItems; this.chatOrgTaskLinkedInConversation = chatOrgTaskLinkedInConversation; this.renderChatOrgTaskInlineReviewHtml = renderChatOrgTaskInlineReviewHtml; this.renderChatOrgTaskPrecheckHtml = renderChatOrgTaskPrecheckHtml; this.renderChatOrgTaskPrecheckResultHtml = renderChatOrgTaskPrecheckResultHtml; this.chatOrgTaskPrecheckCheckText = chatOrgTaskPrecheckCheckText; this.chatOrgTaskPrecheckCheckFixHtml = chatOrgTaskPrecheckCheckFixHtml; this.openChatOrgTaskPrecheckFixTask = openChatOrgTaskPrecheckFixTask; this.openChatOrgTaskPrecheckFixEmployee = openChatOrgTaskPrecheckFixEmployee; this.consumeOrgEmployeeFixTarget = consumeOrgEmployeeFixTarget; this.renderChatOrgTaskEmployeeOptions = renderChatOrgTaskEmployeeOptions; this.renderChatOrgTaskWorkspaceOptions = renderChatOrgTaskWorkspaceOptions; this.chatOrgTaskPrecheckKey = chatOrgTaskPrecheckKey; this.chatOrgTaskFailureSummary = chatOrgTaskFailureSummary;`, sandbox);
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
      'chat.orgTask.stripPrecheckChipFailed', 'chat.orgTask.stripPrecheckRetry', 'chat.orgTask.stripPrecheckFailedUnknown',
      'chat.orgTask.stripFailSummary', 'chat.orgTask.stripFailSummaryUnknown', 'chat.orgTask.ownerOnly',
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
    expect(HTML).toContain('const form = chatUpgradeExecutionFormFrom(createEl);');
    expect(HTML).toContain('chatUpgradeExecutionFormFrom(card)');
    expect(HTML).toContain("const workspaceRepo = String(raw.workspaceRepo || '').trim();");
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

    expect(HTML).toContain("const deadlineMinutes = read('deadlineMinutes');");
    expect(HTML).toContain("...(deadlineMinutes ? { deadlineMs: Number(deadlineMinutes) * 60000 } : {})");
    expect(HTML).toContain('chatUpgradeExecutionFormFrom(createEl)');
    expect(HTML).toContain('chatUpgradeExecutionFormFrom(card)');
    expect(HTML).toContain("target.closest('[data-org-task-retry-edit]')");
    expect(HTML).toContain('data-retry-dialog');
    expect(HTML).toContain('data-retry-field="goal"');
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/dispatch', { retry: true, patch }");
    expect(HTML).toContain('patch.deadlineMs = dl ? Number(dl) * 60000 : null;');
    expect(HTML).toContain('.dlg-mask.retry-edit-mask { z-index: 88; }');
    expect(HTML).toContain('.dlg-mask.retry-edit-mask { align-items: flex-start; overflow-y: auto;');
    expect(HTML).toContain('.dlg-mask.retry-edit-mask > .dlg { margin: auto 0; }');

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

  it('CHAT-RETRY-EDIT-01 lets retry/reject edit assignee and workspace and gates submit on retry preflight', () => {
    const sandbox = sandboxForOrgTasks();
    const empOpts = sandbox.renderChatOrgTaskEmployeeOptions([
      { id: 'emp-a', organizationId: 'org-1', name: 'Agent <A>', type: 'agent', profile: {} },
      { id: 'emp-other', organizationId: 'org-2', name: 'Other Org', type: 'agent', profile: {} },
    ], 'org-1', 'emp-a');
    expect(empOpts).toContain('value="emp-a" selected');
    expect(empOpts).toContain('Agent &lt;A&gt;');
    expect(empOpts).not.toContain('emp-other');
    const missingEmpOpts = sandbox.renderChatOrgTaskEmployeeOptions([], 'org-1', 'emp-missing');
    expect(missingEmpOpts).toContain('<option value="emp-missing" selected>emp-missing</option>');
    const repoOpts = sandbox.renderChatOrgTaskWorkspaceOptions([{ repo: '/repo/good', name: 'Good' }], '/repo/missing');
    expect(repoOpts).toContain('<option value="/repo/missing" selected>/repo/missing</option>');

    expect(HTML).toContain('data-retry-field="employeeId"');
    expect(HTML).toContain('data-retry-field="workspaceRepo"');
    expect(HTML).toContain('renderChatOrgTaskEmployeeOptions(employees, orgId, currentEmpId)');
    expect(HTML).toContain('renderChatOrgTaskWorkspaceOptions(repos, currentRepo)');
    expect(HTML).toContain('data-retry-precheck-box');
    expect(HTML).toContain('data-retry-preflight');
    expect(HTML).toContain("'/api/v1/org/tasks/' + encodeURIComponent(taskIdStr) + '/preflight', { retry: true, patch }");
    expect(HTML).toContain("if (empVal !== currentEmpId) patch.employeeId = empVal;");
    expect(HTML).toContain("if (repoVal !== currentRepo) patch.workspaceBaseRepo = repoVal || null;");
    expect(HTML).toContain('if (!preflight || preflight.ready !== true)');
    expect(HTML).toContain('retryPrecheckResult = blocked;');
    expect(HTML).toContain("if (retry && blockedPreflight && blockedPreflight.status === 'failed')");
    expect(HTML).toContain('void openChatOrgTaskRetryDialog(taskId);');

    const block = HTML.slice(HTML.indexOf('// I18N-RES-BEGIN'), HTML.indexOf('// I18N-RES-END'));
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    const sb: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sb);
    vm.runInContext(`RES = ${match![1]!};`, sb);
    for (const key of ['chat.orgTask.retryPrecheckHint', 'chat.orgTask.precheck.msg.TASK_NOT_RETRYABLE']) {
      expect(typeof sb.RES!['zh-CN']![key] === 'string' && sb.RES!['zh-CN']![key]!.length > 0, `zh ${key}`).toBe(true);
      expect(typeof sb.RES!.en![key] === 'string' && sb.RES!.en![key]!.length > 0, `en ${key}`).toBe(true);
    }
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
      chatTaskGroupOwner: () => true,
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
    const sliceCode = slice('function chatOrgTaskStripRank(status) {', 'async function openChatGroupDialog()') + '\n' + slice('function chatOrgTaskPrecheckErrorMessage(e) {', 'async function openChatTaskGroupDialog()');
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
    const secondTimer = timers.length - 1;
    expect(secondTimer).toBeGreaterThan(0);
    await timers[secondTimer]!.cb();
    await new Promise(resolve => setImmediate(resolve));
    expect(toasts).toHaveLength(2);
    expect(toasts[1]!.msg).toContain('chat.orgTask.stripToastDone');
    expect(toasts[1]!.kind).toBe('ok');
    expect(runtimeSandbox.state.chatOrgTaskStripTimer).toBeNull();
    expect(stripEl.innerHTML).toContain('chat-org-task-strip-done-summary');
  });

describe('CHAT-STRIP-REVIEW-01 inline review panel in org task strip', () => {
  const reviewTask = {
    id: 'task-rv',
    status: 'review',
    title: '修改配置 <b>高亮</b>',
    workspaceBaseRepo: '/repo/demo',
    payload: {
      goal: '把 channel 改为 <img src=x onerror=alert(1)>',
      constraints: '不要改其他文件',
      acceptance: '输出 gamma',
      deadlineMs: 600000,
    },
    result: {
      workspaceChanges: {
        baseRepo: '/repo/demo',
        aheadCount: 2,
        files: ['docs/a.md', 'src/config.ts'],
        diffStat: ' 2 files changed',
        diffPatch: '+channel = gamma\n-old = 1\n<script>alert(1)</script>',
      },
    },
  };

  it('renders inline review toggle on strip pills and escapes inline review panel html', () => {
    const sandbox = sandboxForOrgTasks();
    const conv = { id: 'g-strip-rv', kind: 'task_group', links: [{ kind: 'org_task', objectId: 'task-rv', role: 'context' }] };
    const closedHtml = sandbox.renderChatOrgTaskStripHtml(conv, { 'task-rv': reviewTask }, false, '');
    expect(closedHtml).toContain('data-org-task-strip-review-diff="task-rv"');
    expect(closedHtml).toContain('aria-expanded="false"');
    expect(closedHtml).toContain('chat.orgTask.stripViewDiff');
    expect(closedHtml).not.toContain('data-inline-open="true"');

    const openHtml = sandbox.renderChatOrgTaskStripHtml(conv, { 'task-rv': reviewTask }, false, 'task-rv');
    expect(openHtml).toContain('aria-expanded="true"');
    expect(openHtml).toContain('chat.orgTask.stripHideDiff');
    expect(openHtml).toContain('data-inline-open="true"');
    expect(openHtml).toContain('data-org-task-strip-open="task-rv"');

    const html = sandbox.renderChatOrgTaskInlineReviewHtml(reviewTask, 'task-rv');
    expect(html).toContain('data-org-task-inline-review="task-rv"');
    expect(html).toContain('data-org-task-strip-accept="task-rv"');
    expect(html).toContain('data-org-task-strip-reject-toggle="task-rv"');
    expect(html).toContain('data-org-task-strip-reject-submit="task-rv"');
    expect(html).toContain('data-org-task-strip-reject-original="task-rv"');
    expect(html).toContain('data-strip-reject-box hidden');
    expect(html).toContain('data-strip-reject-field="feedback"');
    expect(html).toContain('data-strip-reject-field="deadlineMinutes"');
    expect(html).toContain('data-org-task-strip-open="task-rv"');
    expect(html).toContain('data-org-task-strip-inline-diff="task-rv"');
    expect(html).toContain('diff-add');
    expect(html).toContain('docs/a.md');
    expect(html).toContain('chat.orgTask.specSummary');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');

    // Non-review status does not expose accept/reject buttons; missing diff shows fallback output
    const doneHtml = sandbox.renderChatOrgTaskInlineReviewHtml({ ...reviewTask, status: 'done' }, 'task-rv');
    expect(doneHtml).not.toContain('data-org-task-strip-accept');
    expect(doneHtml).toContain('data-org-task-strip-open="task-rv"');
    const noDiffHtml = sandbox.renderChatOrgTaskInlineReviewHtml({
      id: 'task-nodiff', status: 'review', title: 'no diff', result: '纯文本结果 <b>x</b>',
    }, 'task-nodiff');
    expect(noDiffHtml).toContain('data-org-task-strip-inline-nodiff="task-nodiff"');
    expect(noDiffHtml).toContain('纯文本结果 &lt;b&gt;x&lt;/b&gt;');
    expect(HTML).toContain('id="chatOrgTaskInlineReview"');
  });

  function makeInlineRuntime(opts: { task?: Record<string, any>; apiFn?: (method: string, url: string, body?: unknown) => Promise<unknown>; confirmResult?: boolean } = {}) {
    const timers: Array<{ cb: () => void; ms: number }> = [];
    const toasts: Array<{ msg: string; kind: string }> = [];
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    const stripEl = { hidden: true, innerHTML: '' };
    const task = opts.task || reviewTask;
    const conv = { id: 'g-rv', kind: 'task_group', links: [{ kind: 'org_task', objectId: task.id, role: 'context' }] };
    let panelHtml = '';
    let panelWrites = 0;
    const panelEl: Record<string, any> = {
      hidden: true,
      dataset: {},
      get innerHTML() { return panelHtml; },
      set innerHTML(v: string) { panelHtml = v; panelWrites++; },
    };
    const sandbox: Record<string, any> = {
      state: {
        view: 'chat', chatConversationId: conv.id, chatConversation: conv,
        chatOrgTaskDetails: { [task.id]: task }, chatOrgTaskStripSeen: {}, chatOrgTaskStripTimer: null,
        chatOrgTaskStripExpandDone: false, chatOrgTaskStripRefreshing: false, chatOrgTaskStripReviewId: '',
      },
      $: (id: string) => (id === 'chatOrgTaskStrip' ? stripEl : (id === 'chatOrgTaskInlineReview' ? panelEl : null)),
      chatIsTaskGroup: (c: any) => !!(c && c.kind === 'task_group'),
      chatTaskGroupOwner: () => true,
      chatOrgTaskStatusLabel: (status: string) => `label-${status}`,
      chatOrgTaskStatusClass: (status: string) => (status === 'review' ? 'warn' : status === 'done' ? 'ok' : 'info'),
      renderWorkspaceDiffPatch: (patch: string) => `<pre>${esc(patch)}</pre>`,
      renderDeadlineMinutesOptions: () => '<option value="10">10m</option>',
      chatOrgTaskErrorText: (e: any, key?: string) => `${key || 'err'}:${String(e && e.message ? e.message : e)}`,
      esc,
      t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
      tl: (key: string, raw: string) => `${key}(${raw})`,
      toast: (msg: string, kind: string) => { toasts.push({ msg, kind }); },
      confirmDialog: async () => opts.confirmResult !== false,
      api: async (method: string, url: string, body?: unknown) => {
        calls.push({ method, url, body });
        if (opts.apiFn) return opts.apiFn(method, url, body);
        return { id: task.id, status: 'done', title: task.title };
      },
      setTimeout: (cb: () => void, ms: number) => { timers.push({ cb, ms }); return timers.length; },
      clearTimeout: () => {},
      document: { hidden: false },
      console,
      Promise,
      encodeURIComponent,
    };
    vm.createContext(sandbox);
    const code = slice('function chatOrgTaskStripRank(status) {', 'async function openChatGroupDialog()') + '\n' + slice('function chatOrgTaskPrecheckErrorMessage(e) {', 'async function openChatTaskGroupDialog()');
    vm.runInContext(`${code}
      this.renderChatOrgTaskStrip = renderChatOrgTaskStrip;
      this.refreshChatOrgTaskStrip = refreshChatOrgTaskStrip;
      this.handleChatOrgTaskInlineReviewAction = handleChatOrgTaskInlineReviewAction;
    `, sandbox);
    return { sandbox, stripEl, panelEl, panelStats: () => ({ writes: panelWrites }), toasts, timers, calls };
  }

  it('opens inline review panel and keeps panel DOM untouched across polls until status changes', async () => {
    let serverStatus = 'review';
    const { sandbox, stripEl, panelEl, panelStats } = makeInlineRuntime({
      apiFn: async (_method, url) => {
        expect(url).toBe('/api/v1/org/tasks/task-rv');
        return { ...reviewTask, status: serverStatus };
      },
    });

    await sandbox.handleChatOrgTaskInlineReviewAction('toggle', 'task-rv');
    expect(sandbox.state.chatOrgTaskStripReviewId).toBe('task-rv');
    expect(panelEl.hidden).toBe(false);
    expect(panelEl.innerHTML).toContain('data-org-task-inline-review="task-rv"');
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripHideDiff');
    expect(panelStats().writes).toBe(1);

    // Repeated polls while still in review never reassign innerHTML (typed feedback & scroll preserved)
    await sandbox.refreshChatOrgTaskStrip(true);
    await sandbox.refreshChatOrgTaskStrip(true);
    expect(panelStats().writes).toBe(1);

    // Toggle off collapses and clears panel
    await sandbox.handleChatOrgTaskInlineReviewAction('toggle', 'task-rv');
    expect(panelEl.hidden).toBe(true);
    expect(panelEl.innerHTML).toBe('');
    expect(sandbox.state.chatOrgTaskStripReviewId).toBe('');

    // Reopen, then status leaves review -> auto close without dialog
    await sandbox.handleChatOrgTaskInlineReviewAction('toggle', 'task-rv');
    expect(panelEl.hidden).toBe(false);
    serverStatus = 'running';
    await sandbox.refreshChatOrgTaskStrip(true);
    expect(panelEl.hidden).toBe(true);
    expect(sandbox.state.chatOrgTaskStripReviewId).toBe('');
  });

  it('handles inline accept, reject-submit patch/validation and reject-original via existing endpoints', async () => {
    const btnA = { disabled: false };
    const btnB = { disabled: false };
    const errBox = { textContent: '' };
    const moreBox = { open: false };
    const rejectBox = { hidden: true, querySelector: (sel: string) => (sel.includes('feedback') ? feedbackEl : null) };
    let focused = false;
    const feedbackEl = { value: '请改为 gamma', focus: () => { focused = true; } };
    const toggleBtn = { attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } };
    const fields: Record<string, { value: string }> = {
      feedback: feedbackEl,
      title: { value: '新标题' },
      goal: { value: '把 channel 改为 gamma' },
      constraints: { value: '只改配置' },
      acceptance: { value: '输出 gamma' },
      deadlineMinutes: { value: '30' },
    };
    const panelMock = {
      querySelector: (sel: string) => {
        if (sel === '[data-strip-reject-error]') return errBox;
        if (sel === '[data-strip-reject-more]') return moreBox;
        if (sel === '[data-strip-reject-box]') return rejectBox;
        if (sel === '[data-org-task-strip-reject-toggle]') return toggleBtn;
        const m = sel.match(/^\[data-strip-reject-field="([^"]+)"\]$/);
        return m ? fields[m[1]!] || null : null;
      },
      querySelectorAll: (sel: string) => (sel === '[data-inline-action-btn]' ? [btnA, btnB] : []),
    };

    // 1. reject-toggle opens box and focuses feedback
    const { sandbox: sbToggle } = makeInlineRuntime();
    await sbToggle.handleChatOrgTaskInlineReviewAction('reject-toggle', 'task-rv', panelMock);
    expect(rejectBox.hidden).toBe(false);
    expect(focused).toBe(true);
    expect(toggleBtn.attrs['aria-expanded']).toBe('true');

    // 2. reject-submit validation blocks missing goal and opens advanced fields
    fields.goal!.value = '';
    const { sandbox: sbVal, calls: valCalls } = makeInlineRuntime();
    const okVal = await sbVal.handleChatOrgTaskInlineReviewAction('reject-submit', 'task-rv', panelMock);
    expect(okVal).toBe(false);
    expect(valCalls).toHaveLength(0);
    expect(errBox.textContent).toContain('chat.orgTask.retryNeedFields');
    expect(moreBox.open).toBe(true);

    // 3. reject-submit posts retry+patch with feedback & deadline and updates cache/timer
    fields.goal!.value = '把 channel 改为 gamma';
    const { sandbox: sbRej, calls: rejCalls, toasts: rejToasts, timers: rejTimers, stripEl: rejStrip } = makeInlineRuntime({
      apiFn: async () => ({ id: 'task-rv', status: 'running', title: '新标题' }),
    });
    sbRej.state.chatOrgTaskStripReviewId = 'task-rv';
    const okRej = await sbRej.handleChatOrgTaskInlineReviewAction('reject-submit', 'task-rv', panelMock);
    expect(okRej).toBe(true);
    expect(rejCalls).toEqual([{
      method: 'POST',
      url: '/api/v1/org/tasks/task-rv/dispatch',
      body: {
        retry: true,
        patch: {
          title: '新标题', goal: '把 channel 改为 gamma', constraints: '只改配置', acceptance: '输出 gamma',
          deadlineMs: 1800000, feedback: '请改为 gamma',
        },
      },
    }]);
    expect(sbRej.state.chatOrgTaskDetails['task-rv'].status).toBe('running');
    expect(sbRej.state.chatOrgTaskStripReviewId).toBe('');
    expect(sbRej.state.chatOrgTaskStripSeen['g-rv:task-rv']).toBe('running');
    expect(rejToasts[rejToasts.length - 1]).toEqual({ msg: 'chat.orgTask.rejectedRerunning:{}', kind: 'ok' });
    expect(rejTimers[rejTimers.length - 1]!.ms).toBe(3000);
    expect(rejStrip.innerHTML).toContain('label-running');

    // 4. reject-original posts { retry: true }
    const { sandbox: sbOrig, calls: origCalls } = makeInlineRuntime({
      apiFn: async () => ({ id: 'task-rv', status: 'running', title: '修改配置' }),
    });
    const okOrig = await sbOrig.handleChatOrgTaskInlineReviewAction('reject-original', 'task-rv', panelMock);
    expect(okOrig).toBe(true);
    expect(origCalls).toEqual([{ method: 'POST', url: '/api/v1/org/tasks/task-rv/dispatch', body: { retry: true } }]);

    // 5. accept posts review/accept, updates done state, stops polling when all terminal
    const { sandbox: sbAcc, calls: accCalls, toasts: accToasts } = makeInlineRuntime({
      apiFn: async () => ({ id: 'task-rv', status: 'done', title: '修改配置' }),
    });
    sbAcc.state.chatOrgTaskStripReviewId = 'task-rv';
    const okAcc = await sbAcc.handleChatOrgTaskInlineReviewAction('accept', 'task-rv', panelMock);
    expect(okAcc).toBe(true);
    expect(accCalls).toEqual([{ method: 'POST', url: '/api/v1/org/tasks/task-rv/review/accept', body: {} }]);
    expect(sbAcc.state.chatOrgTaskDetails['task-rv'].status).toBe('done');
    expect(sbAcc.state.chatOrgTaskStripTimer).toBeNull();
    expect(accToasts[accToasts.length - 1]!.kind).toBe('ok');

    // 6. accept failure re-enables buttons and keeps task in review
    const { sandbox: sbFail, panelEl: failPanel } = makeInlineRuntime({
      apiFn: async () => { throw new Error('merge conflict'); },
    });
    await sbFail.handleChatOrgTaskInlineReviewAction('toggle', 'task-rv');
    expect(failPanel.hidden).toBe(false);
    const okFail = await sbFail.handleChatOrgTaskInlineReviewAction('accept', 'task-rv', panelMock);
    expect(okFail).toBe(false);
    expect(btnA.disabled).toBe(false);
    expect(btnB.disabled).toBe(false);
    expect(sbFail.state.chatOrgTaskDetails['task-rv'].status).toBe('review');
    expect(failPanel.hidden).toBe(false);
  });
});

});


describe('CHAT-DISPATCH-PRECHECK-01 inline preflight and pending task editor', () => {
  const pendingTask = {
    id: 'task-pc', organizationId: 'org-1', title: '预检任务 <b>x</b>', status: 'pending',
    employeeId: 'emp-a', workspaceBaseRepo: '/bad/repo',
    payload: {
      source: 'chat_task_group', goal: '写文档', constraints: '只改 docs', acceptance: '文件已提交',
      deadlineMs: 900000, runtimeId: 'codex',
    },
  };
  const blockedPreflight = {
    taskId: 'task-pc', status: 'pending', ready: false, mode: 'workspace',
    effective: { employeeId: 'emp-a', employeeName: 'Alpha', staffId: 'tst001', runtimeId: 'codex', workspaceBaseRepo: '/bad/repo', deadlineMs: 900000, effectiveDeadlineMs: 900000, defaultDeadlineMs: 600000 },
    checks: [
      { id: 'dependencies', severity: 'ok', code: 'DEPENDENCIES_OK', message: 'ok' },
      { id: 'assignee', severity: 'ok', code: 'ASSIGNEE_OK', message: 'Alpha', params: { name: 'Alpha', runtime: 'codex' } },
      { id: 'workspace', severity: 'error', code: 'WORKSPACE_REPO_NOT_ALLOWED', orgCode: 'WORKSPACE_REPO_NOT_ALLOWED', message: 'repo not allowed', params: { repo: '/bad/repo' } },
      { id: 'payload', severity: 'ok', code: 'PAYLOAD_OK', message: 'ok' },
      { id: 'deadline', severity: 'ok', code: 'DEADLINE_OVERRIDE', message: '15 min', params: { m: 15 } },
    ],
    blockers: [{ id: 'workspace', severity: 'error', code: 'WORKSPACE_REPO_NOT_ALLOWED', message: 'repo not allowed', params: { repo: '/bad/repo' } }],
    warnings: [],
  };
  const readyPreflight = {
    ...blockedPreflight,
    ready: true,
    checks: blockedPreflight.checks.map(c => (c.id === 'workspace'
      ? { id: 'workspace', severity: 'ok', code: 'WORKSPACE_OK', message: 'ready', params: { repo: '/repo/good' } }
      : c)),
    blockers: [],
  };

  it('localizes preflight checks by code with raw fallback and renders verdict/checks', () => {
    const sb = sandboxForOrgTasks();
    expect(sb.chatOrgTaskPrecheckCheckText({ id: 'workspace', severity: 'error', code: 'WORKSPACE_REPO_NOT_ALLOWED', params: { repo: '/bad' }, message: 'raw message' }))
      .toBe('chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_ALLOWED:{"repo":"/bad"}');
    // The page t() returns the bare key when a translation is missing: fall back to the server message then.
    const sbRawKey = sandboxForOrgTasks();
    sbRawKey.t = (key: string) => key;
    expect(sbRawKey.chatOrgTaskPrecheckCheckText({ code: 'UNKNOWN_FUTURE_CODE', message: 'fallback <msg>' })).toBe('fallback <msg>');
    expect(sbRawKey.chatOrgTaskPrecheckCheckText({ code: 'WORKSPACE_OK', params: { repo: '/r' }, message: 'raw fallback' })).toBe('raw fallback');
    expect(sb.chatOrgTaskPrecheckCheckText(null)).toBe('');

    expect(sb.renderChatOrgTaskPrecheckResultHtml(null)).toContain('chat.orgTask.precheckChecking:{}');
    const blockedHtml = sb.renderChatOrgTaskPrecheckResultHtml(blockedPreflight);
    expect(blockedHtml).toContain('data-precheck-verdict="blocked"');
    expect(blockedHtml).toContain('data-check-severity="error"');
    expect(blockedHtml).toContain('data-check-code="WORKSPACE_REPO_NOT_ALLOWED"');
    expect(blockedHtml).toContain('chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_ALLOWED:{&quot;repo&quot;:&quot;/bad/repo&quot;}');
    expect(blockedHtml).toContain('chat.orgTask.precheckModeWorkspace:{}');
    expect(blockedHtml).toContain('chat.orgTask.precheckBlockedBadge:{}');
    const readyHtml = sb.renderChatOrgTaskPrecheckResultHtml(readyPreflight);
    expect(readyHtml).toContain('data-precheck-verdict="ready"');
    expect(readyHtml).toContain('data-check-code="WORKSPACE_OK"');
    const chatWarn = sb.renderChatOrgTaskPrecheckResultHtml({
      taskId: 'task-pc', ready: true, mode: 'chat',
      checks: [{ id: 'workspace', severity: 'warning', code: 'NO_WORKSPACE_CHAT_ONLY', message: 'chat only' }], blockers: [], warnings: [{ code: 'NO_WORKSPACE_CHAT_ONLY' }],
    });
    expect(chatWarn).toContain('chat.orgTask.precheckModeChat:{}');
    expect(chatWarn).toContain('data-check-severity="warning"');
  });

  it('renders inline precheck form fields, repo/employee options and action buttons', () => {
    const sb = sandboxForOrgTasks();
    const employees = [
      { id: 'emp-human', name: 'Human <x>', staffId: 'h001', type: 'human', status: 'active', organizationId: 'org-1' },
      { id: 'emp-a', name: 'Alpha', staffId: 'tst001', type: 'agent', status: 'active', organizationId: 'org-1' },
      { id: 'emp-other', name: 'OtherOrg', staffId: 'o001', type: 'agent', status: 'active', organizationId: 'org-2' },
    ];
    const repos = [{ repo: '/repo/good', name: 'good<repo>' }, { repo: '/repo/other', name: 'other' }];
    const html = sb.renderChatOrgTaskPrecheckHtml(pendingTask, 'task-pc', blockedPreflight, employees, repos);
    expect(html).toContain('data-org-task-precheck-card="task-pc"');
    expect(html).toContain('data-precheck-field="title"');
    expect(html).toContain('value="预检任务 &lt;b&gt;x&lt;/b&gt;"');
    expect(html).toContain('data-precheck-field="employeeId"');
    expect(html).toContain('value="emp-a" selected');
    expect(html).not.toContain('emp-other');
    expect(html).toContain('Human &lt;x&gt;');
    expect(html).toContain('data-precheck-field="workspaceRepo"');
    expect(html).toContain('value="/bad/repo" selected');
    expect(html).toContain('value="/repo/good"');
    expect(html).toContain('good&lt;repo&gt;');
    expect(html).toContain('data-precheck-field="deadlineMinutes"');
    expect(html).toContain('<option value="15" selected>chat.upgrade.deadlineMinutes:{&quot;m&quot;:15}</option>');
    expect(html).toContain('data-precheck-field="goal"');
    expect(html).toContain('写文档');
    expect(html).toContain('data-org-task-precheck-save-dispatch="task-pc"');
    expect(html).toContain('data-org-task-precheck-save="task-pc"');
    expect(html).toContain('data-org-task-precheck-preview="task-pc"');
    expect(html).toContain('data-org-task-precheck-close="task-pc"');
    expect(html).toContain('data-check-severity="error"');
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toContain('<repo>');

    // Non-chat payload skips goal fields, keeps a checking placeholder and preserves an unknown employee id
    const nonChat = sb.renderChatOrgTaskPrecheckHtml({ id: 'task-apollo', status: 'pending', title: 'Apollo task', payload: {}, employeeId: 'emp-missing' }, 'task-apollo', null, [], []);
    expect(nonChat).toContain('data-precheck-checking="1"');
    expect(nonChat).not.toContain('data-precheck-field="goal"');
    expect(nonChat).toContain('value="emp-missing" selected');
  });

  it('shows preflight chip and config button on pending strip pills, and wires detail + endpoints', () => {
    const sb = sandboxForOrgTasks();
    const conv = { id: 'g-pc', kind: 'task_group', links: [{ kind: 'org_task', objectId: 'task-pc', role: 'context' }] };
    const tasks = { 'task-pc': pendingTask };
    const plain = sb.renderChatOrgTaskStripHtml(conv, tasks, false);
    expect(plain).toContain('data-org-task-strip-precheck="task-pc"');
    expect(plain).toContain('chat.orgTask.stripPrecheckConfig:{}');
    expect(plain).not.toContain('chat-org-task-precheck-chip');

    const blockedStrip = sb.renderChatOrgTaskStripHtml(conv, tasks, false, '', { 'task-pc': blockedPreflight }, 'task-pc');
    expect(blockedStrip).toContain('chat-org-task-precheck-chip bad');
    expect(blockedStrip).toContain('chat.orgTask.stripPrecheckChipBlock:{&quot;n&quot;:1}');
    expect(blockedStrip).toContain('data-inline-open="true"');
    expect(blockedStrip).toContain('aria-expanded="true"');

    const readyStrip = sb.renderChatOrgTaskStripHtml(conv, tasks, false, '', { 'task-pc': readyPreflight });
    expect(readyStrip).toContain('chat-org-task-precheck-chip ok');
    expect(readyStrip).toContain('chat.orgTask.stripPrecheckChipOk:{}');

    const warnStrip = sb.renderChatOrgTaskStripHtml(conv, tasks, false, '', { 'task-pc': { ready: false, blockers: [], warnings: [{ code: 'NO_WORKSPACE_CHAT_ONLY' }] } });
    expect(warnStrip).toContain('chat-org-task-precheck-chip warn');
    expect(warnStrip).toContain('chat.orgTask.stripPrecheckChipWarn:{}');

    const pendingKey = sb.chatOrgTaskPrecheckKey(pendingTask);
    const failedStrip = sb.renderChatOrgTaskStripHtml(conv, tasks, false, '', {}, '', { 'task-pc': { key: pendingKey, message: 'preflight down <img onerror=1>' } });
    expect(failedStrip).toContain('chat-org-task-precheck-chip bad chat-org-task-precheck-chip-fail');
    expect(failedStrip).toContain('role="status"');
    expect(failedStrip).toContain('chat.orgTask.stripPrecheckChipFailed:{&quot;msg&quot;:&quot;preflight down &lt;img onerror=1&gt;&quot;}');
    expect(failedStrip).toContain('data-org-task-strip-precheck-retry="task-pc"');
    expect(failedStrip).toContain('chat.orgTask.stripPrecheckRetry:{}');
    expect(failedStrip).not.toContain('<img');
    const staleFailedStrip = sb.renderChatOrgTaskStripHtml(conv, tasks, false, '', {}, '', { 'task-pc': { key: 'stale|key', message: 'old failure' } });
    expect(staleFailedStrip).not.toContain('chat.orgTask.stripPrecheckChipFailed');
    expect(staleFailedStrip).not.toContain('data-org-task-strip-precheck-retry');

    const detail = sb.renderChatOrgTaskDetail(pendingTask, 'task-pc');
    expect(detail).toContain('data-org-task-precheck="task-pc"');
    expect(HTML).toContain('id="chatOrgTaskInlinePrecheck"');
    expect(HTML).toContain('.chat-org-task-precheck-chip');
    expect(HTML).toContain("api('PATCH', '/api/v1/org/tasks/' + encodeURIComponent(id), { patch })");
    expect(HTML).toContain("api('POST', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/preflight', { patch })");
    expect(HTML).toContain("api('GET', '/api/v1/org/tasks/' + encodeURIComponent(id) + '/preflight')");
    expect(HTML).toContain("target.closest('[data-org-task-precheck]')");
    expect(HTML).toContain("target.closest('[data-org-task-strip-precheck]')");
    expect(HTML).toContain("target.closest('[data-org-task-precheck-save-dispatch]')");
    expect(HTML).toContain('handleChatOrgTaskPrecheckAction');
    expect(HTML).toContain('await ensureChatOrgTaskPreflights(convId);');
    expect(HTML).toContain('void ensureChatOrgTaskPreflights(conv.id);');
    expect(HTML).toContain("api('GET', '/api/v1/org/tasks/' + encodeURIComponent(entry.id) + '/preflight')");
    expect(HTML).toContain("target.closest('[data-org-task-strip-precheck-retry]')");
    expect(HTML).toContain('retryChatOrgTaskPreflight');
    expect(HTML).toContain('chat-org-task-precheck-chip-fail');
    expect(HTML).toContain('role="status"');
    expect(HTML).toContain('.chat-org-task-precheck-chip-fail { max-width: min(260px, 60vw); overflow: hidden; text-overflow: ellipsis; }');
    expect(HTML).toContain('.chat-org-task-strip-pill { flex-wrap: wrap; }');
  });

  function makePrecheckRuntime(opts: { task?: Record<string, any>; tasks?: Record<string, any>[]; apiFn: (method: string, url: string, body?: any) => Promise<any> }) {
    const timers: Array<{ cb: () => void; ms: number }> = [];
    const toasts: Array<{ msg: string; kind: string }> = [];
    const calls: Array<{ method: string; url: string; body: any }> = [];
    const taskList = Array.isArray(opts.tasks) && opts.tasks.length ? opts.tasks : [opts.task || pendingTask];
    const task = taskList[0]!;
    const conv = { id: 'g-pc', kind: 'task_group', links: taskList.map(t => ({ kind: 'org_task', objectId: t.id, role: 'context' })) };
    const stripEl: Record<string, any> = { hidden: true, innerHTML: '' };
    let panelHtml = '';
    let panelWrites = 0;
    const errBox = { textContent: '' };
    const resultBox = { innerHTML: '' };
    const fields: { title: { value: string }; employeeId: { value: string }; workspaceRepo: { value: string }; deadlineMinutes: { value: string }; goal: { value: string }; constraints: { value: string }; acceptance: { value: string } } = {
      title: { value: String(task.title || '') },
      employeeId: { value: String(task.employeeId || '') },
      workspaceRepo: { value: String(task.workspaceBaseRepo || '') },
      deadlineMinutes: { value: '15' },
      goal: { value: String(task.payload.goal || '') },
      constraints: { value: String(task.payload.constraints || '') },
      acceptance: { value: String(task.payload.acceptance || '') },
    };
    const buttons = [{ disabled: false }, { disabled: false }, { disabled: false }];
    const precheckPanelEl: Record<string, any> = {
      hidden: true,
      dataset: {},
      get innerHTML() { return panelHtml; },
      set innerHTML(v: string) { panelHtml = v; panelWrites++; },
      querySelector: (sel: string) => {
        if (sel === '[data-precheck-result]') return resultBox;
        if (sel === '[data-precheck-error]') return errBox;
        const m = /data-precheck-field="([^"]+)"/.exec(sel);
        if (m) return (fields as Record<string, { value: string }>)[m[1]!] || null;
        return null;
      },
      querySelectorAll: (sel: string) => (sel === '[data-inline-action-btn]' ? buttons : []),
      scrollIntoView: () => {},
    };
    const sandbox: Record<string, any> = {
      state: {
        view: 'chat', chatConversationId: conv.id, chatConversation: conv,
        chatOrgTaskDetails: Object.fromEntries(taskList.map(t => [t.id, t])), chatOrgTaskStripSeen: {}, chatOrgTaskStripTimer: null,
        chatOrgTaskStripExpandDone: false, chatOrgTaskStripRefreshing: false, chatOrgTaskStripReviewId: '',
        chatOrgTaskPrecheckOpenId: '', chatOrgTaskPrecheckCache: {}, chatOrgTaskPrecheckMeta: {}, chatOrgTaskPrecheckFailed: {}, chatOrgTaskPrecheckInflight: {}, chatOrgTaskPrecheckVersion: 0,
        chatEmployees: [{ id: String(task.employeeId || 'emp-a'), name: 'Alpha', staffId: 'tst001', type: 'agent', status: 'active', organizationId: String(task.organizationId || 'org-1') }],
      },
      $: (id: string) => (id === 'chatOrgTaskStrip' ? stripEl : (id === 'chatOrgTaskInlinePrecheck' ? precheckPanelEl : null)),
      chatIsTaskGroup: (c: any) => !!(c && c.kind === 'task_group'),
      chatTaskGroupOwner: () => true,
      chatOrgTaskStatusLabel: (status: string) => `label-${status}`,
      chatOrgTaskStatusClass: (status: string) => (status === 'pending' ? 'warn' : status === 'done' ? 'ok' : 'info'),
      renderDeadlineMinutesOptions: (ms?: number) => `<option value="">default</option><option value="15"${ms === 900000 ? ' selected' : ''}>15m</option>`,
      chatOrgTaskErrorText: (e: any, key?: string) => `${key || 'err'}:${String(e && e.message ? e.message : e)}`,
      toast: (msg: string, kind: string) => { toasts.push({ msg, kind }); },
      esc,
      t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
      tl: (key: string, raw: string) => `${key}(${raw})`,
      api: async (method: string, url: string, body?: unknown) => { calls.push({ method, url, body }); return opts.apiFn(method, url, body); },
      setTimeout: (cb: () => void, ms: number) => { timers.push({ cb, ms }); return timers.length; },
      clearTimeout: () => {},
      document: { hidden: false },
      console,
      Promise,
      encodeURIComponent,
    };
    vm.createContext(sandbox);
    const code = slice('function chatOrgTaskStripRank(status) {', 'async function openChatGroupDialog()') + '\n' + slice('function chatOrgTaskPrecheckErrorMessage(e) {', 'async function openChatTaskGroupDialog()');
    vm.runInContext(`${code}
      this.renderChatOrgTaskStrip = renderChatOrgTaskStrip;
      this.handleChatOrgTaskPrecheckAction = handleChatOrgTaskPrecheckAction;
      this.ensureChatOrgTaskPreflights = ensureChatOrgTaskPreflights;
      this.retryChatOrgTaskPreflight = retryChatOrgTaskPreflight;
      this.chatOrgTaskPrecheckKey = chatOrgTaskPrecheckKey;
    `, sandbox);
    return { sandbox, stripEl, precheckPanelEl, panelStats: () => ({ writes: panelWrites }), errBox, resultBox, fields, buttons, toasts, calls };
  }

  it('opens preflight from strip, previews edits in place, saves and save-dispatches with literal routes', async () => {
    const saveTask = { ...pendingTask, title: '预检任务已改', workspaceBaseRepo: '/repo/good', updatedAt: '2026-12-31T10:00:00.000Z' };
    const { sandbox, stripEl, precheckPanelEl, panelStats, resultBox, fields, calls, toasts } = makePrecheckRuntime({
      apiFn: async (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') return blockedPreflight;
        if (method === 'POST' && url === '/api/v1/org/tasks/task-pc/preflight') return readyPreflight;
        if (method === 'PATCH' && url === '/api/v1/org/tasks/task-pc') return { task: saveTask, preflight: readyPreflight };
        if (method === 'POST' && url === '/api/v1/org/tasks/task-pc/dispatch') return { task: { ...saveTask, status: 'running' } };
        throw new Error('unexpected ' + method + ' ' + url);
      },
    });

    await sandbox.handleChatOrgTaskPrecheckAction('toggle', 'task-pc');
    expect(sandbox.state.chatOrgTaskPrecheckOpenId).toBe('task-pc');
    expect(precheckPanelEl.hidden).toBe(false);
    expect(precheckPanelEl.innerHTML).toContain('data-org-task-precheck-card="task-pc"');
    expect(precheckPanelEl.innerHTML).toContain('chat.orgTask.precheck.msg.WORKSPACE_REPO_NOT_ALLOWED:{&quot;repo&quot;:&quot;/bad/repo&quot;}');
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipBlock:{&quot;n&quot;:1}');
    expect(stripEl.innerHTML).toContain('aria-expanded="true"');
    const writesAfterOpen = panelStats().writes;
    expect(writesAfterOpen).toBeGreaterThanOrEqual(1);

    // Repeated strip renders keep the panel DOM untouched (typed draft preserved)
    sandbox.renderChatOrgTaskStrip();
    sandbox.renderChatOrgTaskStrip();
    expect(panelStats().writes).toBe(writesAfterOpen);

    // Operator edits: retitle and pick the allow-listed repo before previewing
    fields.title.value = '预检任务已改';
    fields.workspaceRepo.value = '/repo/good';

    // Preview posts the edited patch, updates the result box in place and refreshes the strip chip
    const expectedPatch = { title: '预检任务已改', goal: '写文档', constraints: '只改 docs', acceptance: '文件已提交', deadlineMs: 900000, workspaceBaseRepo: '/repo/good', employeeId: 'emp-a' };
    const previewOk = await sandbox.handleChatOrgTaskPrecheckAction('preview', 'task-pc', precheckPanelEl);
    expect(previewOk).toBe(true);
    const previewCall = calls.find(c => c.method === 'POST' && c.url === '/api/v1/org/tasks/task-pc/preflight');
    expect(previewCall && previewCall.body).toEqual({ patch: expectedPatch });
    expect(resultBox.innerHTML).toContain('data-precheck-verdict="ready"');
    expect(panelStats().writes).toBe(writesAfterOpen);
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-pc'].ready).toBe(true);
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipOk:{}');

    // Save patches the pending task, updates details + cache and re-renders with saved values
    const saveOk = await sandbox.handleChatOrgTaskPrecheckAction('save', 'task-pc', precheckPanelEl);
    expect(saveOk).toBe(true);
    const patchCall = calls.find(c => c.method === 'PATCH' && c.url === '/api/v1/org/tasks/task-pc');
    expect(patchCall && patchCall.body).toEqual({ patch: expectedPatch });
    expect(sandbox.state.chatOrgTaskDetails['task-pc'].workspaceBaseRepo).toBe('/repo/good');
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-pc'].ready).toBe(true);
    expect(panelStats().writes).toBe(writesAfterOpen + 1);
    expect(toasts[toasts.length - 1]!.msg).toContain('chat.orgTask.precheckSaved');

    // Save & dispatch posts the patch to /dispatch, task goes running, panel closes and polling resumes
    const dispatchOk = await sandbox.handleChatOrgTaskPrecheckAction('save-dispatch', 'task-pc', precheckPanelEl);
    expect(dispatchOk).toBe(true);
    const dispatchCall = calls.find(c => c.method === 'POST' && c.url === '/api/v1/org/tasks/task-pc/dispatch');
    expect(dispatchCall && dispatchCall.body).toEqual({ patch: expectedPatch });
    expect(sandbox.state.chatOrgTaskDetails['task-pc'].status).toBe('running');
    expect(sandbox.state.chatOrgTaskPrecheckOpenId).toBe('');
    expect(precheckPanelEl.hidden).toBe(true);
    expect(toasts[toasts.length - 1]!.msg).toContain('chat.orgTask.dispatched');
  });

  it('keeps the draft and restores buttons when save-dispatch is blocked by preflight', async () => {
    const blockedErr = { message: 'repo not allowed', body: { code: 'WORKSPACE_REPO_NOT_ALLOWED', message: 'repo not allowed', details: { preflight: blockedPreflight } } };
    const { sandbox, precheckPanelEl, resultBox, errBox, fields, buttons, stripEl } = makePrecheckRuntime({
      apiFn: async (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') return blockedPreflight;
        if (method === 'POST' && url === '/api/v1/org/tasks/task-pc/dispatch') throw blockedErr;
        throw new Error('unexpected ' + method + ' ' + url);
      },
    });
    await sandbox.handleChatOrgTaskPrecheckAction('open', 'task-pc');
    fields.workspaceRepo.value = '/still/bad';
    const ok = await sandbox.handleChatOrgTaskPrecheckAction('save-dispatch', 'task-pc', precheckPanelEl);
    expect(ok).toBe(false);
    expect(resultBox.innerHTML).toContain('data-check-code="WORKSPACE_REPO_NOT_ALLOWED"');
    expect(errBox.textContent).toContain('err:repo not allowed');
    expect(buttons.every(b => b.disabled === false)).toBe(true);
    expect(sandbox.state.chatOrgTaskDetails['task-pc'].status).toBe('pending');
    expect(sandbox.state.chatOrgTaskPrecheckOpenId).toBe('task-pc');
    expect(precheckPanelEl.hidden).toBe(false);
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipBlock:{&quot;n&quot;:1}');
  });

  it('refuses to preview when required chat fields are blank', async () => {
    const { sandbox, precheckPanelEl, errBox, fields, calls } = makePrecheckRuntime({
      apiFn: async () => { throw new Error('should not call'); },
    });
    fields.goal.value = '   ';
    const ok = await sandbox.handleChatOrgTaskPrecheckAction('preview', 'task-pc', precheckPanelEl);
    expect(ok).toBe(false);
    expect(errBox.textContent).toContain('chat.orgTask.retryNeedFields');
    expect(calls).toEqual([]);
  });

  it('auto-preflights all pending tasks, caches by task signature and prunes non-pending tasks', async () => {
    const taskP2 = { ...pendingTask, id: 'task-p2', title: '第二项预检', workspaceBaseRepo: '/repo/good' };
    const taskDone = { ...pendingTask, id: 'task-done', status: 'done' };
    const { sandbox, stripEl, calls } = makePrecheckRuntime({
      tasks: [pendingTask, taskP2, taskDone],
      apiFn: (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') return Promise.resolve({ ...blockedPreflight, taskId: 'task-pc' });
        if (method === 'GET' && url === '/api/v1/org/tasks/task-p2/preflight') return Promise.resolve({ ...readyPreflight, taskId: 'task-p2' });
        return Promise.reject(new Error('unexpected ' + method + ' ' + url));
      },
    });

    expect(await sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(true);
    expect(calls.map(c => `${c.method} ${c.url}`).sort()).toEqual([
      'GET /api/v1/org/tasks/task-p2/preflight',
      'GET /api/v1/org/tasks/task-pc/preflight',
    ]);
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-pc'].ready).toBe(false);
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-p2'].ready).toBe(true);
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-done']).toBeUndefined();
    expect(stripEl.innerHTML).toContain('data-org-task-strip-precheck="task-pc"');
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipBlock:{&quot;n&quot;:1}');
    expect(stripEl.innerHTML).toContain('data-org-task-strip-precheck="task-p2"');
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipOk:{}');
    expect(sandbox.state.chatOrgTaskPrecheckVersion).toBe(1);

    // Repeat pass reuses cached results without network calls.
    expect(await sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(false);
    expect(calls).toHaveLength(2);

    // A task change invalidates only that task's cached preflight.
    sandbox.state.chatOrgTaskDetails['task-pc'] = { ...pendingTask, workspaceBaseRepo: '/repo/good', updatedAt: '2026-12-31T11:00:00.000Z' };
    expect(await sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.url).toBe('/api/v1/org/tasks/task-pc/preflight');

    // Non-pending tasks drop cached/metadata entries and are never fetched.
    sandbox.state.chatOrgTaskDetails['task-p2'] = { ...taskP2, status: 'done', updatedAt: '2026-12-31T11:01:00.000Z' };
    expect(await sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(false);
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-p2']).toBeUndefined();
    expect(sandbox.state.chatOrgTaskPrecheckMeta['task-p2']).toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it('skips auto-preflight for the task being edited and remembers failures per task signature', async () => {
    const taskP2 = { ...pendingTask, id: 'task-p2', title: '正常预检', workspaceBaseRepo: '/repo/good' };
    const { sandbox, stripEl, calls } = makePrecheckRuntime({
      tasks: [pendingTask, taskP2],
      apiFn: (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-p2/preflight') return Promise.resolve({ ...readyPreflight, taskId: 'task-p2' });
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') return Promise.reject(new Error('preflight down'));
        return Promise.reject(new Error('unexpected ' + method + ' ' + url));
      },
    });

    // Open task panel is handled by the explicit panel flow; auto pass skips it.
    sandbox.state.chatOrgTaskPrecheckOpenId = 'task-pc';
    await sandbox.ensureChatOrgTaskPreflights('g-pc');
    expect(calls.map(c => c.url)).toEqual(['/api/v1/org/tasks/task-p2/preflight']);
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipOk:{}');

    // Close panel: failing task is attempted once, failure remembered for this signature.
    sandbox.state.chatOrgTaskPrecheckOpenId = '';
    await sandbox.ensureChatOrgTaskPreflights('g-pc');
    expect(calls.filter(c => c.url === '/api/v1/org/tasks/task-pc/preflight')).toHaveLength(1);
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-pc']).toBeUndefined();
    expect(sandbox.state.chatOrgTaskPrecheckFailed['task-pc']).toMatchObject({ message: 'preflight down' });
    expect(stripEl.innerHTML).toContain('data-org-task-strip-precheck-retry="task-pc"');
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipFailed');
    await sandbox.ensureChatOrgTaskPreflights('g-pc');
    expect(calls.filter(c => c.url === '/api/v1/org/tasks/task-pc/preflight')).toHaveLength(1);

    // Task change makes the failed signature stale and allows a retry.
    sandbox.state.chatOrgTaskDetails['task-pc'] = { ...pendingTask, updatedAt: '2026-12-31T12:00:00.000Z' };
    await sandbox.ensureChatOrgTaskPreflights('g-pc');
    expect(calls.filter(c => c.url === '/api/v1/org/tasks/task-pc/preflight')).toHaveLength(2);
  });

  it('shows auto-preflight failure summary and recovers through explicit retry', async () => {
    let attempts = 0;
    const { sandbox, stripEl, calls } = makePrecheckRuntime({
      apiFn: (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') {
          attempts += 1;
          if (attempts === 1) return Promise.reject(new Error('preflight down <boom>'));
          return Promise.resolve({ ...readyPreflight, taskId: 'task-pc' });
        }
        return Promise.reject(new Error('unexpected ' + method + ' ' + url));
      },
    });

    expect(await sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(true);
    expect(calls).toHaveLength(1);
    expect(sandbox.state.chatOrgTaskPrecheckFailed['task-pc']).toEqual({ key: sandbox.chatOrgTaskPrecheckKey(pendingTask), message: 'preflight down <boom>' });
    expect(stripEl.innerHTML).toContain('role="status"');
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipFailed:{&quot;msg&quot;:&quot;preflight down &lt;boom&gt;&quot;}');
    expect(stripEl.innerHTML).toContain('data-org-task-strip-precheck-retry="task-pc"');
    expect(stripEl.innerHTML).not.toContain('<boom>');

    // Auto polling keeps the failure memory and does not refetch the same signature.
    expect(await sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(false);
    expect(calls).toHaveLength(1);

    // Explicit retry bypasses the failure memory and restores the ready chip.
    expect(await sandbox.retryChatOrgTaskPreflight('task-pc')).toBe(true);
    expect(calls).toHaveLength(2);
    expect(sandbox.state.chatOrgTaskPrecheckFailed['task-pc']).toBeUndefined();
    expect(sandbox.state.chatOrgTaskPrecheckCache['task-pc'].ready).toBe(true);
    expect(stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipOk:{}');
    expect(stripEl.innerHTML).not.toContain('data-org-task-strip-precheck-retry');
  });

  it('hides stale failure chips after signature changes and drops late retry results after conversation switches', async () => {
    let fail = true;
    const first = makePrecheckRuntime({
      apiFn: (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') {
          if (fail) return Promise.reject(new Error('still down'));
          return Promise.resolve({ ...readyPreflight, taskId: 'task-pc' });
        }
        return Promise.reject(new Error('unexpected ' + method + ' ' + url));
      },
    });
    await first.sandbox.ensureChatOrgTaskPreflights('g-pc');
    expect(first.stripEl.innerHTML).toContain('data-org-task-strip-precheck-retry="task-pc"');

    // Task signature change hides the old failure chip until a fresh preflight runs.
    first.sandbox.state.chatOrgTaskDetails['task-pc'] = { ...pendingTask, updatedAt: '2027-01-02T01:00:00.000Z' };
    fail = false;
    first.sandbox.renderChatOrgTaskStrip();
    expect(first.stripEl.innerHTML).not.toContain('chat.orgTask.stripPrecheckChipFailed');
    expect(first.stripEl.innerHTML).not.toContain('data-org-task-strip-precheck-retry');
    expect(await first.sandbox.ensureChatOrgTaskPreflights('g-pc')).toBe(true);
    expect(first.calls.filter(c => c.url === '/api/v1/org/tasks/task-pc/preflight')).toHaveLength(2);
    expect(first.stripEl.innerHTML).toContain('chat.orgTask.stripPrecheckChipOk:{}');

    let resolveFetch: ((value: unknown) => void) | undefined;
    const second = makePrecheckRuntime({
      apiFn: (method, url) => {
        if (method === 'GET' && url === '/api/v1/org/tasks/task-pc/preflight') {
          return new Promise((resolve) => { resolveFetch = resolve; });
        }
        return Promise.reject(new Error('unexpected ' + method + ' ' + url));
      },
    });
    const retryPromise = second.sandbox.retryChatOrgTaskPreflight('task-pc');
    expect(second.calls).toHaveLength(1);
    second.sandbox.state.chatConversationId = 'g-other';
    resolveFetch!({ ...readyPreflight, taskId: 'task-pc' });
    expect(await retryPromise).toBe(false);
    expect(second.sandbox.state.chatOrgTaskPrecheckCache['task-pc']).toBeUndefined();
    expect(second.sandbox.state.chatOrgTaskPrecheckFailed['task-pc']).toBeUndefined();
  });
describe('CHAT-STRIP-FAIL-01 failed task strip summary and actions', () => {
  const failedTask = {
    id: 'task-fail',
    status: 'failed',
    title: '失败任务',
    error: 'boom <img src=x onerror=1> Authorization: Bearer sk-secret123456789 token=abc123 /Users/jiangfeng/private/file.txt bob@example.com',
    payload: { goal: '修复失败' },
  };
  const failedConv = {
    id: 'g-fail',
    kind: 'task_group',
    links: [{ kind: 'org_task', objectId: 'task-fail', role: 'context' }],
  };

  it('renders redacted/escaped failure summary and owner-only retry actions', () => {
    const sb = sandboxForOrgTasks();
    const html = sb.renderChatOrgTaskStripHtml(failedConv, { 'task-fail': failedTask }, false, '', {}, '', {}, true);
    expect(html).toContain('chat-org-task-precheck-chip bad chat-org-task-fail-summary');
    expect(html).toContain('role="status"');
    expect(html).toContain('data-org-task-strip-fail-summary="task-fail"');
    expect(html).toContain('data-org-task-strip-retry-edit="task-fail"');
    expect(html).toContain('data-org-task-strip-retry="task-fail"');
    expect(html).toContain('chat.orgTask.stripFailSummary');
    expect(html).toContain('chat.orgTask.retryEdit');
    expect(html).toContain('chat.orgTask.retry');
    expect(html).toContain('&lt;img src=x onerror=1&gt;');
    expect(html).not.toContain('<img');
    expect(html).toContain('[redacted]');
    expect(html).not.toContain('sk-secret123456789');
    expect(html).not.toContain('abc123');
    expect(html).not.toContain('jiangfeng');
    expect(html).toContain('[email]');
    expect(html).toContain('~/private/file.txt');

    const readonly = sb.renderChatOrgTaskStripHtml(failedConv, { 'task-fail': failedTask }, false, '', {}, '', {}, false);
    expect(readonly).toContain('chat-org-task-fail-summary');
    expect(readonly).toContain('chat.orgTask.stripFailSummary');
    expect(readonly).not.toContain('data-org-task-strip-retry');
    expect(readonly).not.toContain('data-org-task-strip-retry-edit');

    const noError = sb.renderChatOrgTaskStripHtml(failedConv, { 'task-fail': { id: 'task-fail', status: 'failed' } }, false, '', {}, '', {}, true);
    expect(noError).toContain('chat.orgTask.stripFailSummaryUnknown');
    expect(noError).toContain('data-org-task-strip-retry="task-fail"');

    expect(sb.chatOrgTaskFailureSummary({ error: 'a'.repeat(400) }, 12)).toBe('aaaaaaaaaaa…');
    expect(sb.chatOrgTaskFailureSummary({ error: 'line1\nline2\t\t password=hunter2&x=1' }, 80)).toContain('password=[redacted]');
    expect(HTML).toContain("target.closest('[data-org-task-strip-retry-edit]')");
    expect(HTML).toContain("target.closest('[data-org-task-strip-retry]')");
    expect(HTML).toContain('openChatOrgTaskRetryEditFromStrip');
    expect(HTML).toContain('retryChatOrgTaskFromStrip');
    expect(HTML).toContain('chatTaskGroupOwner(state.chatConversation)');
    expect(HTML).toContain('state.chatOrgTaskPrecheckFailed || {}, chatTaskGroupOwner(state.chatConversation))');
    expect(HTML).toContain('chat.orgTask.ownerOnly');
    expect(HTML).toContain('chat-org-task-fail-summary');
    expect(HTML).toContain('.chat-org-task-fail-summary { max-width: min(300px, 60vw); overflow: hidden; text-overflow: ellipsis; }');
    expect(HTML).toContain("api('POST', '/api/v1/org/tasks/' + encodeURIComponent(taskId) + '/dispatch', { retry: true })");
    expect(HTML).toContain("await openChatOrgTaskRetryDialog(taskId, 'failed');");
    expect(HTML).toMatch(/@media \(max-width: 760px\)[\s\S]*\.chat-org-task-strip \.btn, \.chat-org-task-strip-toggle \{ min-height: 44px; \}/);
  });

  it('VM routes failed strip retry, edit, permission guard and blocked preflight', async () => {
    const makeRuntime = (opts: { owner?: boolean; apiFn?: (method: string, url: string, body: any) => Promise<any> }) => {
      const calls: { api: any[]; toast: { msg: string; kind: string }[]; dialog: any[]; snapshot: any[] } = { api: [], toast: [], dialog: [], snapshot: [] };
      let renders = 0;
      let stops = 0;
      let schedules = 0;
      const button = { disabled: false };
      const sandbox: Record<string, any> = {
        state: { chatConversation: failedConv, chatConversationId: failedConv.id, chatOrgTaskDetails: {}, chatOrgTaskStripSeen: {}, chatOrgTaskPrecheckCache: {} },
        t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
        toast: (msg: string, kind: string) => { calls.toast.push({ msg, kind }); },
        chatTaskGroupOwner: () => opts.owner !== false,
        api: (method: string, url: string, body: any) => {
          calls.api.push({ method, url, body });
          return opts.apiFn ? opts.apiFn(method, url, body) : Promise.resolve({ task: { id: 'task-fail', status: 'running' } });
        },
        applyChatOrgTaskSnapshot: (task: any) => { calls.snapshot.push(task); sandbox.state.chatOrgTaskDetails[task.id] = task; },
        loadChatOrgTaskSnapshot: () => Promise.resolve(null),
        renderChatOrgTaskStrip: () => { renders += 1; },
        stopChatOrgTaskStripPoll: () => { stops += 1; },
        scheduleChatOrgTaskStripPoll: () => { schedules += 1; },
        chatOrgTaskErrorText: (e: any) => `err:${String(e && e.message ? e.message : e)}`,
        openChatOrgTaskRetryDialog: (id: string, mode: string) => { calls.dialog.push({ id, mode }); return Promise.resolve(); },
        Promise,
        encodeURIComponent,
        console,
      };
      const code = slice('function chatOrgTaskFailureSummary(', 'function renderChatOrgTaskStripHtml(');
      vm.createContext(sandbox);
      vm.runInContext(`${code}
        this.retryChatOrgTaskFromStrip = retryChatOrgTaskFromStrip;
        this.openChatOrgTaskRetryEditFromStrip = openChatOrgTaskRetryEditFromStrip;
      `, sandbox);
      const callFn = (name: string, id: string, btn: { disabled: boolean }): Promise<unknown> => {
        const fn = sandbox[name] as ((taskId: string, button: { disabled: boolean }) => unknown) | undefined;
        return Promise.resolve(fn ? fn(id, btn) : undefined);
      };
      return {
        sandbox, calls, button,
        stats: () => ({ renders, stops, schedules }),
        retry: (id: string, btn: { disabled: boolean }): Promise<unknown> => callFn('retryChatOrgTaskFromStrip', id, btn),
        retryEdit: (id: string, btn: { disabled: boolean }): Promise<unknown> => callFn('openChatOrgTaskRetryEditFromStrip', id, btn),
      };
    };

    // Non-owner: no request/dialog, explicit denial toast.
    const guest = makeRuntime({ owner: false });
    expect(await guest.retry('task-fail', guest.button)).toBe(false);
    expect(await guest.retryEdit('task-fail', guest.button)).toBe(false);
    expect(guest.calls.api).toHaveLength(0);
    expect(guest.calls.dialog).toHaveLength(0);
    expect(guest.calls.toast.filter((x: { msg: string }) => x.msg.includes('chat.orgTask.ownerOnly'))).toHaveLength(2);
    expect(guest.button.disabled).toBe(false);

    // Owner success: retry endpoint, snapshot/seen update, strip render and poll restart.
    const owner = makeRuntime({});
    expect(await owner.retry('task-fail', owner.button)).toBe(true);
    expect(owner.calls.api).toEqual([{ method: 'POST', url: '/api/v1/org/tasks/task-fail/dispatch', body: { retry: true } }]);
    expect(owner.calls.snapshot).toEqual([{ id: 'task-fail', status: 'running' }]);
    expect(owner.sandbox.state.chatOrgTaskStripSeen['g-fail:task-fail']).toBe('running');
    expect(owner.stats()).toEqual({ renders: 1, stops: 1, schedules: 1 });
    expect(owner.calls.toast.some((x: { msg: string; kind: string }) => x.msg.includes('chat.orgTask.retried') && x.kind === 'ok')).toBe(true);
    expect(owner.button.disabled).toBe(false);

    // Blocked retry re-opens the existing edit-and-retry dialog to show preflight blockers.
    const blocked = makeRuntime({
      apiFn: () => Promise.reject(Object.assign(new Error('preflight blocked'), {
        body: { details: { preflight: { ready: false, status: 'failed', blockers: [{ code: 'WORKSPACE_REPO_NOT_ALLOWED' }] } } },
      })),
    });
    expect(await blocked.retry('task-fail', blocked.button)).toBe(false);
    expect(blocked.calls.dialog).toEqual([{ id: 'task-fail', mode: 'failed' }]);
    expect(blocked.sandbox.state.chatOrgTaskPrecheckCache['task-fail'].ready).toBe(false);
    expect(blocked.calls.toast.some((x: { msg: string; kind: string }) => x.msg.includes('chat.orgTask.precheckBlockedToast') && x.kind === 'bad')).toBe(true);
    expect(blocked.button.disabled).toBe(false);

    // Edit action routes to the same retry dialog for failed tasks.
    const edit = makeRuntime({});
    expect(await edit.retryEdit('task-fail', edit.button)).toBe(true);
    expect(edit.calls.dialog).toEqual([{ id: 'task-fail', mode: 'failed' }]);
    expect(edit.button.disabled).toBe(false);
  });
});

});

describe('CHAT-PRECHECK-FIX-01 actionable preflight blockers', () => {
  const blockerPreflight = {
    taskId: 'task-pc', status: 'pending', ready: false, mode: 'chat',
    checks: [
      {
        id: 'dependencies', severity: 'error', code: 'TASK_BLOCKED', message: 'blocked by deps', params: { ids: 'task-dep,task-other,task-missing,task-cached' },
        details: {
          blockedBy: ['task-dep', 'task-other', 'task-missing', 'task-cached'],
          blockedTasks: [
            { id: 'task-dep', title: '依赖 <b>任务</b>', status: 'pending' },
            { id: 'task-other', title: '未链接任务', status: 'running' },
          ],
        },
      },
      {
        id: 'assignee', severity: 'error', code: 'SKILL_UNRESOLVED', message: 'unknown skill "ghost"', params: { msg: 'unknown skill "ghost"', name: '<Skill & Agent>' },
        details: { employeeId: 'emp-bad', organizationId: 'org-1', employeeName: '<Skill & Agent>' },
      },
      { id: 'workspace', severity: 'warning', code: 'NO_WORKSPACE_CHAT_ONLY', message: 'chat only' },
    ],
    blockers: [],
    warnings: [],
  };

  it('renders escaped dependency titles/statuses with linked-only task buttons and skill employee entry', () => {
    const sb = sandboxForOrgTasks({
      state: {
        view: 'chat',
        chatConversation: { id: 'g1', kind: 'task_group', links: [{ kind: 'org_task', objectId: 'task-dep' }, { kind: 'org_task', objectId: 'task-cached' }] },
        chatOrgTaskDetails: { 'task-cached': { id: 'task-cached', title: '缓存 <任务>', status: 'failed' } },
        chatEmployees: [
          { id: 'emp-bad', organizationId: 'org-1', name: '<Skill & Agent>', type: 'agent', status: 'active' },
          { id: 'emp-a', organizationId: 'org-1', name: 'Alpha', type: 'agent', status: 'active' },
          { id: 'emp-h', organizationId: 'org-1', name: 'Human', type: 'human', status: 'active' },
          { id: 'emp-off', organizationId: 'org-1', name: 'Off', type: 'agent', status: 'disabled' },
          { id: 'emp-other', organizationId: 'org-2', name: 'OtherOrg', type: 'agent', status: 'active' },
        ],
        orgEmployees: [
          { id: 'emp-a', organizationId: 'org-1', name: 'Alpha', type: 'agent', status: 'active' },
          { id: 'emp-c', organizationId: 'org-1', name: 'Gamma', type: 'agent', status: 'active' },
        ],
        orgOrgs: [{ id: 'org-1' }],
        orgEmployeeFixTarget: null,
      },
    });
    const html = sb.renderChatOrgTaskPrecheckResultHtml(blockerPreflight);
    // Raw codes and localized check text stay intact.
    expect(html).toContain('data-check-code="TASK_BLOCKED"');
    expect(html).toContain('data-check-code="SKILL_UNRESOLVED"');
    expect(html).toContain('chat.orgTask.precheck.msg.TASK_BLOCKED');
    expect(html).toContain('chat.orgTask.precheck.msg.SKILL_UNRESOLVED');
    // Linked dependency title/status + escaped text + button.
    expect(html).toContain('data-precheck-fix-list="TASK_BLOCKED"');
    expect(html).toContain('data-precheck-fix-dep="task-dep"');
    expect(html).toContain('chat.orgTask.precheck.fixDependency:{&quot;title&quot;:&quot;依赖 &lt;b&gt;任务&lt;/b&gt;&quot;,&quot;status&quot;:&quot;chat.orgTask.status.pending(pending)&quot;}');
    expect(html).not.toContain('<b>任务</b>');
    expect(html).toContain('data-precheck-fix-task="task-dep"');
    expect(html).toContain('chat.orgTask.precheck.fixTaskAria:{&quot;title&quot;:&quot;依赖 &lt;b&gt;任务&lt;/b&gt;&quot;}');
    expect(html).toContain('chat.orgTask.precheck.fixTaskLabel');
    // Cached task fallback also renders and is linked -> button.
    expect(html).toContain('data-precheck-fix-dep="task-cached"');
    expect(html).toContain('缓存 &lt;任务&gt;');
    expect(html).toContain('data-precheck-fix-task="task-cached"');
    // Known but unlinked dependency: summary shown, no button.
    expect(html).toContain('data-precheck-fix-dep="task-other"');
    expect(html).toContain('未链接任务');
    expect(html).not.toContain('data-precheck-fix-task="task-other"');
    // Missing dependency: localized fallback, no button.
    expect(html).toContain('data-precheck-fix-missing-task="task-missing"');
    expect(html).toContain('chat.orgTask.precheck.fixDependencyMissing:{&quot;id&quot;:&quot;task-missing&quot;}');
    expect(html).not.toContain('data-precheck-fix-task="task-missing"');
    // Skill blocker: employee edit entry with escaped hint + available active same-org agent suggestions.
    expect(html).toContain('data-precheck-fix-list="SKILL_UNRESOLVED"');
    expect(html).toContain('data-precheck-fix-employee="emp-bad"');
    expect(html).toContain('data-precheck-fix-employee-org="org-1"');
    expect(html).toContain('chat.orgTask.precheck.fixEmployee:{}');
    expect(html).toContain('chat.orgTask.precheck.fixEmployeeHint:{&quot;name&quot;:&quot;&lt;Skill &amp; Agent&gt;&quot;}');
    expect(html).toContain('chat.orgTask.precheck.availableAgents:{&quot;names&quot;:&quot;Alpha, Gamma&quot;}');
    expect(html).toContain('data-precheck-agent-suggestions="1"');
    expect(html).not.toContain('OtherOrg');
    expect(html).not.toContain('Off');
    // Non-error checks expose no fix actions.
    expect(sb.chatOrgTaskPrecheckCheckFixHtml(blockerPreflight.checks[2])).toBe('');

    // Legacy payload without detail locator degrades to text, no action.
    const legacy = sb.renderChatOrgTaskPrecheckResultHtml({
      taskId: 'task-old', ready: false, mode: 'chat',
      checks: [{ id: 'assignee', severity: 'error', code: 'SKILL_UNRESOLVED', message: 'boom', params: { msg: 'boom' } }],
      blockers: [], warnings: [],
    });
    expect(legacy).toContain('data-precheck-fix-missing-employee="1"');
    expect(legacy).toContain('chat.orgTask.precheck.fixEmployeeUnavailable');
    expect(legacy).not.toContain('data-precheck-fix-employee=');
    // Params-only legacy TASK_BLOCKED still shows missing fallback (no blockedTasks/cache).
    const legacyDeps = sb.renderChatOrgTaskPrecheckResultHtml({
      taskId: 'task-old', ready: false, mode: 'chat',
      checks: [{ id: 'dependencies', severity: 'error', code: 'TASK_BLOCKED', message: 'blocked', params: { ids: 'task-legacy' } }],
      blockers: [], warnings: [],
    });
    expect(legacyDeps).toContain('data-precheck-fix-missing-task="task-legacy"');
    expect(legacyDeps).not.toContain('data-precheck-fix-task=');

    // Static wiring + styles across inline panel, retry dialog and group dialog.
    expect(HTML.match(/data-precheck-fix-task/g)?.length).toBeGreaterThanOrEqual(3);
    expect(HTML.match(/data-precheck-fix-employee/g)?.length).toBeGreaterThanOrEqual(3);
    expect(HTML).toContain('openChatOrgTaskPrecheckFixTask');
    expect(HTML).toContain('openChatOrgTaskPrecheckFixEmployee');
    expect(HTML).toContain('consumeOrgEmployeeFixTarget');
    expect(HTML).toContain('.chat-org-task-precheck-fix .btn { min-height: 44px; }');
    const block = HTML.slice(HTML.indexOf('// I18N-RES-BEGIN'), HTML.indexOf('// I18N-RES-END'));
    const match = block.match(/const RES = (\{[\s\S]*\});/);
    const resSandbox: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(resSandbox);
    vm.runInContext(`RES = ${match![1]!};`, resSandbox);
    for (const key of [
      'chat.orgTask.precheck.fixTaskLabel', 'chat.orgTask.precheck.fixTaskAria', 'chat.orgTask.precheck.fixDependency',
      'chat.orgTask.precheck.fixDependencyMissing', 'chat.orgTask.precheck.fixDependencyStatusMissing',
      'chat.orgTask.precheck.fixOpenTaskUnavailable', 'chat.orgTask.precheck.fixEmployee',
      'chat.orgTask.precheck.fixEmployeeHint', 'chat.orgTask.precheck.fixEmployeeUnavailable', 'chat.orgTask.precheck.availableAgents',
    ]) {
      expect(typeof resSandbox.RES!['zh-CN']![key] === 'string' && resSandbox.RES!['zh-CN']![key]!.length > 0, `zh ${key}`).toBe(true);
      expect(typeof resSandbox.RES!.en![key] === 'string' && resSandbox.RES!.en![key]!.length > 0, `en ${key}`).toBe(true);
    }
  });

  it('VM routes blocker actions and degrades when dependency/employee/permission is unavailable', async () => {
    const calls: { dialogs: any[]; toasts: { msg: string; kind: string }[]; openEmp: any[]; loadOrg: number } = { dialogs: [], toasts: [], openEmp: [], loadOrg: 0 };
    const state: Record<string, any> = {
      view: 'chat',
      chatConversation: { id: 'g1', kind: 'task_group', links: [{ kind: 'org_task', objectId: 'task-dep' }, { kind: 'org_task', objectId: 'task-boom' }] },
      chatOrgTaskDetails: {},
      chatEmployees: [],
      orgEmployees: [{ id: 'emp-a', organizationId: 'org-1', name: 'Alpha', type: 'agent', status: 'active' }],
      orgOrgs: [{ id: 'org-1', name: 'Org 1' }],
      orgEmployeeFixTarget: null,
    };
    const location = { hash: '#/chat' };
    let sb: Record<string, any> = {};
    sb = sandboxForOrgTasks({
      state,
      location,
      toast: (msg: string, kind: string) => { calls.toasts.push({ msg, kind }); },
      openChatGroupDialog: (opts: any) => {
        if (opts.taskId === 'task-boom') return Promise.reject(new Error('boom'));
        calls.dialogs.push(opts);
        return Promise.resolve();
      },
      openOrgEmployeeDialog: (orgId: string, emp: any) => { calls.openEmp.push({ orgId, id: emp.id }); return Promise.resolve(); },
      loadOrg: () => { calls.loadOrg += 1; return Promise.resolve(sb.consumeOrgEmployeeFixTarget() as Promise<boolean>); },
    });

    // Linked dependency opens the focused task dialog.
    expect(await sb.openChatOrgTaskPrecheckFixTask('task-dep')).toBe(true);
    expect(calls.dialogs).toEqual([{ taskId: 'task-dep' }]);
    // Unlinked / empty dependency degrades to toast and no dialog.
    expect(await sb.openChatOrgTaskPrecheckFixTask('task-other')).toBe(false);
    expect(await sb.openChatOrgTaskPrecheckFixTask('')).toBe(false);
    expect(await sb.openChatOrgTaskPrecheckFixTask('task-boom')).toBe(false);
    expect(calls.dialogs).toEqual([{ taskId: 'task-dep' }]);
    expect(calls.toasts.filter((x: any) => x.msg.includes('chat.orgTask.precheck.fixOpenTaskUnavailable') && x.kind === 'bad')).toHaveLength(3);

    // Employee entry from chat sets the focus target and navigates to #/org without loading yet.
    expect(await sb.openChatOrgTaskPrecheckFixEmployee('emp-a', 'org-1')).toBe(true);
    expect(state.orgEmployeeFixTarget).toEqual({ id: 'emp-a', orgId: 'org-1' });
    expect(location.hash).toBe('#/org');
    expect(calls.loadOrg).toBe(0);
    // After org data loads, consume opens the edit dialog and clears the target.
    expect(await sb.consumeOrgEmployeeFixTarget()).toBe(true);
    expect(calls.openEmp).toEqual([{ orgId: 'org-1', id: 'emp-a' }]);
    expect(state.orgEmployeeFixTarget).toBeNull();

    // Missing employee / org mismatch / empty id all degrade with localized toast.
    state.orgEmployeeFixTarget = { id: 'emp-missing', orgId: 'org-1' };
    expect(await sb.consumeOrgEmployeeFixTarget()).toBe(false);
    state.orgEmployeeFixTarget = { id: 'emp-a', orgId: 'org-2' };
    expect(await sb.consumeOrgEmployeeFixTarget()).toBe(false);
    expect(await sb.openChatOrgTaskPrecheckFixEmployee('', 'org-1')).toBe(false);
    expect(calls.openEmp).toEqual([{ orgId: 'org-1', id: 'emp-a' }]);
    expect(calls.toasts.filter((x: any) => x.msg.includes('chat.orgTask.precheck.fixEmployeeUnavailable') && x.kind === 'bad')).toHaveLength(3);

    // Already on Org: loadOrg runs immediately and consumes the target.
    state.view = 'org';
    location.hash = '#/org';
    expect(await sb.openChatOrgTaskPrecheckFixEmployee('emp-a', 'org-1')).toBe(true);
    expect(calls.loadOrg).toBe(1);
    expect(calls.openEmp).toHaveLength(2);
    expect(state.orgEmployeeFixTarget).toBeNull();
  });
});
