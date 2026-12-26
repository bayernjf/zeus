import { describe, expect, it } from 'vitest';
import { BOARD_PAGE_HTML } from '../src/http/board-page.js';

/**
 * T0-M10e (Apollo board P2): contract tests for the single-file board page.
 * The page has no bundler; these assertions guard the DOM order, first-screen
 * review/run actions, human-readable failure blocks and the create dialog
 * autorun flow against regressions.
 */
function between(start: string, end: string): string {
  const from = BOARD_PAGE_HTML.indexOf(start);
  const to = BOARD_PAGE_HTML.indexOf(end, from);
  expect(from, start).toBeGreaterThan(-1);
  expect(to, end).toBeGreaterThan(from);
  return BOARD_PAGE_HTML.slice(from, to);
}

describe('board page M10e P2 polish', () => {
  it('keeps the card face to the compact hierarchy and drops drag-to-move', () => {
    const card = between('function cardHtml(task)', 'function render()');
    expect(card).toContain('class="card" tabindex="0" role="button"');
    expect(card).toContain('chip source nudge');
    expect(card).toContain('chip runtime');
    expect(card).toContain('card-status ');
    expect(card).toContain('card-assignee muted');
    expect(card).toContain('fmtShort(task.updatedAt)');
    expect(card).toContain('fmtElapsed(task.updatedAt)');
    expect(BOARD_PAGE_HTML).toContain('-webkit-line-clamp: 2');
    expect(BOARD_PAGE_HTML).not.toContain('draggable="true"');
    expect(BOARD_PAGE_HTML).not.toContain("addEventListener('dragstart'");
    expect(BOARD_PAGE_HTML).not.toContain('drop-target');
    expect(BOARD_PAGE_HTML).not.toContain('function bindDrag');
    // Explicit click + keyboard activation replaced the old drag binding.
    expect(BOARD_PAGE_HTML).toContain("event.target.closest('.card')");
    expect(BOARD_PAGE_HTML).toContain("openDetail(card.getAttribute('data-id'))");
    expect(BOARD_PAGE_HTML).toContain("event.key !== 'Enter' && event.key !== ' '");
  });

  it('adds runtime/repo filters and searches descriptions and source labels', () => {
    expect(BOARD_PAGE_HTML).toContain('id="runtime-filter"');
    expect(BOARD_PAGE_HTML).toContain('id="repo-filter"');
    expect(BOARD_PAGE_HTML).toContain("getElementById('runtime-filter').addEventListener('change'");
    expect(BOARD_PAGE_HTML).toContain("getElementById('repo-filter').addEventListener('change'");
    const matches = between('function matchesFilters(task, query)', 'function cardHtml(task)');
    expect(matches).toContain('runtimeOf(task) !== state.runtime');
    expect(matches).toContain('repoOf(task) !== state.repo');
    expect(matches).toContain('task.description ||');
    expect(matches).toContain('src.label');
    expect(BOARD_PAGE_HTML).toContain('没有匹配的任务');
    const fmt = between('function fmtDateTime(iso)', 'function fmtElapsed(iso)');
    expect(fmt).toContain('d.getHours()');
    expect(fmt).not.toContain('toISOString');
  });

  it('puts 现在该做什么 above the tabs with review actions independent of the active tab', () => {
    const nextPos = BOARD_PAGE_HTML.indexOf('id="d-next"');
    const tabsPos = BOARD_PAGE_HTML.indexOf('class="detail-tabs"');
    expect(nextPos).toBeGreaterThan(-1);
    expect(tabsPos).toBeGreaterThan(nextPos);
    const firstScreen = BOARD_PAGE_HTML.slice(nextPos, tabsPos);
    for (const id of ['d-run', 'd-sync', 'd-accept-review', 'd-reject-review', 'd-next-status', 'd-next-gate', 'd-next-artifacts']) {
      expect(firstScreen, id).toContain(`id="${id}"`);
    }
    const setTab = between('function setDetailTab(tab)', 'function gateHtml(');
    expect(setTab).toContain("getElementById('d-save').classList.toggle");
    expect(setTab).not.toContain('d-accept-review');
    expect(setTab).not.toContain('d-reject-review');
    expect(setTab).not.toContain("getElementById('d-run')");
    expect(setTab).not.toContain("getElementById('d-sync')");
    const open = between('function openDetail(id, silent)', 'function closeDetail()');
    expect(open).toContain("state.detailTab = 'detail'");
    // Switching cards clears the previous card's run form (repo/ref/instruction)
    // so a stale repo cannot satisfy the missing-repo prerequisite.
    expect(open).toContain('var switching = state.detailId !== id;');
    expect(open).toContain('repo.value = \'\';');
    expect(open).toContain("document.getElementById('d-ref').value = '';");
    expect(open).toContain("document.getElementById('d-ins').value = '';");
  });

  it('renders per-status first-screen guidance, gates, artifacts and failure retry', () => {
    const next = between('function renderDetailNext(task, diag)', 'function loadDetailExtras(id)');
    for (const status of ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done']) {
      expect(next, status).toContain(`status === '${status}'`);
    }
    expect(next).toContain('missingPrereqs(task)');
    const prereqs = between('function missingPrereqs(task)', 'function readableBoardError(error)');
    expect(prereqs).toContain('缺仓库：在「运行」Tab 填写仓库路径');
    expect(prereqs).toContain('缺负责人：在「详情」Tab 选择 Agent 员工并保存');
    expect(prereqs).toContain('缺运行时');
    expect(next).toContain('重新派发');
    expect(next).toContain('通过并合并');
    expect(next).toContain('驳回退回');
    expect(next).toContain('合并被阻塞：');
    expect(next).toContain('已运行');
    expect(next).toContain('syncBtn.classList.remove');
    expect(next).toContain('if (!personal && status !== \'done\')');
    expect(next).toContain('gateHtml(gate');
    expect(next).toContain('原始输出 / 证据');
    expect(next).toContain('运行输出摘要（末尾）');
    expect(BOARD_PAGE_HTML).toContain('function gateHtml(gate, label)');
    expect(BOARD_PAGE_HTML).toContain("' · ' + passed + '/' + gate.total + ' 通过'");
  });

  it('loads read-only diagnostics from the detail route and renders nudge provenance', () => {
    const extras = between('function loadDetailExtras(id)', 'function openDetail(id, silent)');
    expect(extras).toContain("api('/api/v1/board/tasks/' + encodeURIComponent(id))");
    expect(extras).toContain('state.detailDiagnostics');
    expect(extras).toContain('renderDetailNext(current, state.detailDiagnostics)');
    expect(extras).toContain('renderDetailSource(current, state.detailDiagnostics)');
    const source = between('function renderDetailSource(task, diag)', 'function renderDetailNext(task, diag)');
    for (const field of ['pageUrl', 'element', 'text', 'viewport', 'repo', 'screenshot']) {
      expect(source, field).toContain(`nudge.${field}`);
    }
    expect(BOARD_PAGE_HTML).toContain('id="d-source"');
    expect(source).toContain("getElementById('d-source')");
    // Captured source pages open in the same top-level tab, even when the
    // detail panel lives inside the supervisor's #/board iframe.
    expect(source).toContain('target="_top" rel="noopener noreferrer"');
    expect(BOARD_PAGE_HTML).not.toContain('target="_blank"');
    expect(source).toContain('code-path');
    expect(source).toContain('/^https?:');
    expect(source).toContain('origin 未写入，按描述中的定位/证据结构识别（只读）');
    expect(source).toContain('来源：');
    const open = between('function openDetail(id, silent)', 'function closeDetail()');
    expect(open).toContain('loadDetailExtras(id)');
    expect(open).toContain('loadArtifacts(id)');
    expect(BOARD_PAGE_HTML).toContain('function renderDetailArtifacts()');
  });

  it('lets unassigned personal cards switch to any status from the detail select', () => {
    expect(BOARD_PAGE_HTML).toContain('function isPersonalBoardTask(task)');
    const open = between('function openDetail(id, silent)', 'function closeDetail()');
    expect(open).toContain('var personal = isPersonalBoardTask(task);');
    expect(open).toContain('!personal && col[0] !== task.status');
    expect(open).toContain('个人追踪卡：可任意切换状态');
    const next = between('function renderDetailNext(task, diag)', 'function loadDetailExtras(id)');
    expect(next).toContain('if (personal)');
    expect(next).toContain('个人追踪卡，可用上方状态下拉任意切换');
    expect(next).toContain("if (!personal && status !== 'done')");
  });

  it('explains merge blocks, keeps the dialog open and maps dispatch errors to human words', () => {
    const review = between('function reviewDetail(kind)', 'function syncDetail()');
    expect(review).toContain('isMergeBlocked(error)');
    expect(review).toContain('state.mergeBlocked[id] = error.message');
    expect(review).toContain('state.detailMergeBlocked = state.mergeBlocked[id]');
    expect(review).toContain('合并被阻塞：');
    expect(review).toContain("toast(kind === 'accept' ? '已通过审查并合并到主分支' : '已驳回，卡片回到 Todo')");
    expect(review).toContain('closeDetail()');
    const run = between('function runDetail()', 'function isMergeBlocked(error)');
    expect(run).toContain('missingPrereqs(task)');
    expect(run).toContain("toast('派发失败：' + readableBoardError(error), true)");
    const readable = between('function readableBoardError(error)', 'function renderDetailArtifacts()');
    expect(readable).toContain('缺少仓库');
    expect(readable).toContain('负责人不是 Agent 员工');
    expect(readable).toContain('该员工没有绑定 Agent 运行时');
  });

  it('adds the create-dialog autorun checkbox with prerequisites, defaults and partial-failure feedback', () => {
    const createPos = BOARD_PAGE_HTML.indexOf('id="c-title"');
    const descPos = BOARD_PAGE_HTML.indexOf('id="c-desc"');
    const acceptPos = BOARD_PAGE_HTML.indexOf('id="c-accept"');
    const repoPos = BOARD_PAGE_HTML.indexOf('id="c-repo"');
    const assigneePos = BOARD_PAGE_HTML.indexOf('id="c-assignee"');
    const autorunPos = BOARD_PAGE_HTML.indexOf('id="c-autorun"');
    expect(createPos).toBeGreaterThan(-1);
    expect(descPos).toBeGreaterThan(createPos);
    expect(acceptPos).toBeGreaterThan(descPos);
    expect(repoPos).toBeGreaterThan(acceptPos);
    expect(assigneePos).toBeGreaterThan(repoPos);
    expect(autorunPos).toBeGreaterThan(assigneePos);
    expect(BOARD_PAGE_HTML).toContain('id="c-autorun" type="checkbox" checked');
    const can = between('function createCanAutorun()', 'function syncAutorunHint()');
    expect(can).toContain("picked.type === 'agent'");
    expect(can).toContain("document.getElementById('c-repo').value");
    const hint = between('function syncAutorunHint()', 'function loadRepoCatalogue()');
    expect(hint).toContain('box.disabled = !can');
    expect(hint).toContain('未选择负责人');
    expect(hint).toContain('未选择仓库');
    expect(hint).toContain('当前只建卡');
    const create = between('function createTask()', "document.getElementById('new-btn').addEventListener");
    const postCreate = create.indexOf("api('/api/v1/board/tasks', { method: 'POST', body: body })");
    const clearTitle = create.indexOf("document.getElementById('c-title').value = ''");
    expect(postCreate).toBeGreaterThan(-1);
    expect(clearTitle).toBeGreaterThan(postCreate);
    expect(create).toContain("api('/api/v1/board/tasks/' + encodeURIComponent(created.id) + '/run'");
    expect(create).toContain("toast('已创建 ' + created.id + ' 并开始执行')");
    expect(create).toContain('但自动派发失败：');
    expect(create).toContain('submit.disabled = true');
    const open = between("document.getElementById('new-btn').addEventListener", "document.getElementById('c-repo').addEventListener");
    expect(open).toContain('createAutorunIntent = true');
    expect(open).toContain("createCombo.prefer('doubao')");
    expect(open).toContain('syncAutorunHint()');
    expect(BOARD_PAGE_HTML).toContain("localStorage.getItem('zeus_board_repo')");
    expect(BOARD_PAGE_HTML).toContain('id="c-autorun-hint"');
  });

  it('defaults an embedded phone board to the list view and turns table rows into cards', () => {
    expect(BOARD_PAGE_HTML).toContain("else if (embedded && window.innerWidth <= 640) state.viewMode = 'table';");
    expect(BOARD_PAGE_HTML).toContain('data-label="');
    expect(BOARD_PAGE_HTML).toContain('.task-table thead { display: none; }');
    expect(BOARD_PAGE_HTML).toContain('.task-table tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto;');
    expect(BOARD_PAGE_HTML).toContain('"org new" "search toggle" "view saved" "filters filters"');
  });

  it('supports host embedding by hiding board chrome while keeping the toolbar', () => {
    expect(BOARD_PAGE_HTML).toContain("var embedded = new URLSearchParams(location.search).get('embed') === '1';");
    expect(BOARD_PAGE_HTML).toContain("if (embedded) document.body.classList.add('embedded');");
    expect(BOARD_PAGE_HTML).toContain('body.embedded .top .brand');
    expect(BOARD_PAGE_HTML).toContain('body.embedded .top .nav');
    expect(BOARD_PAGE_HTML).toContain('body.embedded .top #back');
    expect(BOARD_PAGE_HTML).toContain('body.embedded .top #token-btn');
    expect(BOARD_PAGE_HTML).toContain('body.embedded .tools { width: 100%; }');
    expect(BOARD_PAGE_HTML).toContain('id="search"');
    expect(BOARD_PAGE_HTML).toContain('id="new-btn"');
    expect(BOARD_PAGE_HTML).not.toContain('body.embedded .top { display: none');
  });

  it('lets the operator delete a saved filter', () => {
    expect(BOARD_PAGE_HTML).toContain('id="saved-filter-delete"');
    expect(BOARD_PAGE_HTML).toContain('function deleteCurrentFilter()');
    expect(BOARD_PAGE_HTML).toContain('function syncSavedFilterDelete()');
    expect(BOARD_PAGE_HTML).toContain("getElementById('saved-filter-delete')");
    expect(BOARD_PAGE_HTML).toContain("addEventListener('click', deleteCurrentFilter)");
    // Deleting removes only the active filter, persists and re-renders.
    expect(BOARD_PAGE_HTML).toContain('state.savedFilters.filter(function (f) { return f.id !== state.activeSavedFilter; })');
    expect(BOARD_PAGE_HTML).toContain('已删除筛选');
    expect(BOARD_PAGE_HTML).toContain("'Filter deleted'");
  });

  it('sorts the table view by column with a tri-state header toggle and persists the preference', () => {
    expect(BOARD_PAGE_HTML).toContain('function tableHeadHtml()');
    expect(BOARD_PAGE_HTML).toContain('id="table-wrap"');
    expect(BOARD_PAGE_HTML).toContain("event.target.closest('[data-sort]')");
    const head = between('function tableHeadHtml()', 'function toggleSort(key)');
    expect(head).toContain('aria-sort="');
    expect(head).toContain('ascending');
    expect(head).toContain('descending');
    expect(head).toContain('data-sort="');
    const toggle = between('function toggleSort(key)', 'function renderTable(tasks)');
    expect(toggle).toContain("state.sortDir = 'asc'");
    expect(toggle).toContain("state.sortDir = 'desc'");
    expect(toggle).toContain('persistSort()');
    const sortFns = between('function compareTableTasks(a, b)', 'function tableHeadHtml()');
    expect(sortFns).toContain('localeCompare');
    expect(sortFns).toContain('Date.parse(a.updatedAt)');
    expect(sortFns).toContain('statusOrder');
    expect(sortFns).toContain('Blank cells sink to the bottom');
    const table = between('function renderTable(tasks)', 'function updateFilterBadge()');
    expect(table).toContain('sortedTableTasks(tasks)');
    expect(table).toContain('tableHeadHtml()');
    // Table header buttons stay in both the populated and empty states.
    expect(table.match(/tableHeadHtml\(\)/g)?.length).toBe(2);
    // Sort preference survives reloads in localStorage and is loaded before the first render.
    expect(BOARD_PAGE_HTML).toContain("localStorage.getItem('zeus_board_sort')");
    expect(BOARD_PAGE_HTML).toContain("localStorage.setItem('zeus_board_sort'");
    expect(BOARD_PAGE_HTML).toContain('loadSort();');
    expect(BOARD_PAGE_HTML).toContain('.task-table th .th-sort');
  });
});