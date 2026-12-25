/**
 * The board page: apollo's six-column delivery board, served by zeus at
 * `/board`. No build step: markup lives here, the stylesheet in
 * `board-page-style.ts`, the browser script in `client/board.js`; same-origin
 * fetch to `/api/v1/board`.
 *
 * Auth: two modes, decided by the server.
 *   - hub mode: the server injects `window.__ZEUS_HUB_AUTH__` when it has a
 *     model-hub client. The page asks /api/auth/me, keeps the CSRF half of the
 *     sealed session cookie, and never prompts; an unauthenticated visitor is
 *     sent to /auth/model-hub/login.
 *   - token mode: no hub client, so the page asks for the operator bearer token
 *     once and keeps it in localStorage. Service credentials are not usable
 *     from a browser, so this page is for the local operator.
 */
import { ZEUS_FAVICON_LINK } from './page-icon.js';
import { readInlineClientScript } from './client-script.js';
import { BOARD_PAGE_STYLE } from './board-page-style.js';

const BOARD_CLIENT_SCRIPT = readInlineClientScript('board');

export const BOARD_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Apollo Board · zeus</title>
${ZEUS_FAVICON_LINK}
<link rel="stylesheet" href="/zeus-tokens.css">
<style>
${BOARD_PAGE_STYLE}
</style>
</head>
<body>
<header class="top">
  <a id="back" class="back" href="#" hidden data-en="← Supervisor">← 监督台</a>
  <div class="brand">
    <span class="dot"></span>
    <div>
      <h1 id="brand-title">Apollo · 项目看板</h1>
      <p class="sub" id="brand-sub">zeus 交付看板 · 人 + Agent 项目管理</p>
    </div>
  </div>
  <nav class="nav">
    <a href="/board" class="active" id="nav-board" data-en="Project board">项目看板</a>
    <a href="/scheduled" id="nav-scheduled" data-en="Scheduled">定时任务</a>
  </nav>
  <div class="tools">
    <select id="org-select" title="组织" data-en-title="Organization" hidden></select>
    <input id="search" placeholder="搜索标题 / ID / 描述 / 来源" data-en-ph="Search title / ID / description / source" data-en-aria="Search tasks" aria-label="搜索任务" style="width: 200px">
    <button type="button" id="filters-toggle" aria-expanded="false" aria-controls="board-filters" data-en="Filters">筛选 <span id="filters-count" class="filter-count" hidden></span></button>
    <div id="board-filters" class="board-filters">
      <div id="assignee-filter" class="assignee filter-assignee"></div>
      <select id="runtime-filter" title="按运行时过滤" data-en-title="Filter by runtime"><option value="" data-en="All runtimes">全部运行时</option></select>
      <select id="repo-filter" title="按仓库过滤" data-en-title="Filter by repository"><option value="" data-en="All repositories">全部仓库</option></select>
    </div>
    <div class="view-switch" role="group" aria-label="视图" data-en-aria="View">
      <button type="button" id="view-board-btn" data-view-btn="board" aria-pressed="true" data-en="Board">看板</button>
      <button type="button" id="view-table-btn" data-view-btn="table" aria-pressed="false" data-en="Table">表格</button>
    </div>
    <select id="saved-filter-select" title="保存的筛选" data-en-title="Saved filters"></select>
    <button type="button" id="saved-filter-delete" class="ghost" title="删除当前筛选" data-en-title="Delete current filter" data-en="Delete" hidden>删除</button>
    <button id="new-btn" class="primary" data-en="＋ New task">＋ 新建任务</button>
    <button id="token-btn" class="ghost" title="设置访问令牌" data-en-title="Set access token" data-en="Set token">设置令牌</button>
  </div>
</header>
<div id="col-nav-wrap" class="col-nav-wrap">
  <button type="button" class="col-nav-arrow" id="col-nav-prev" aria-label="向左查看更多列" data-en-aria="Scroll columns left">‹</button>
  <nav id="col-nav" class="col-nav" aria-label="看板列" data-en-aria="Board columns"></nav>
  <button type="button" class="col-nav-arrow" id="col-nav-next" aria-label="向右查看更多列" data-en-aria="Scroll columns right">›</button>
</div>
<main id="board" class="board"></main>
<div id="table-wrap" class="task-table-wrap" hidden></div>
<section id="view-scheduled" hidden>
  <iframe id="scheduled-frame" title="定时任务" data-en-title="Scheduled"></iframe>
</section>
<div id="toast" class="toast"></div>

<div id="auth" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="auth-title">
  <div class="modal">
    <h2 id="auth-title" data-en="Connect to zeus">连接 zeus</h2>
    <p class="hint" data-en="Enter the zeus operator token (ZEUS_INTERNAL_TOKEN). It is stored only in this browser.">输入 zeus 的 operator 令牌（ZEUS_INTERNAL_TOKEN）。令牌只保存在本机浏览器。</p>
    <div class="field"><label for="auth-token">Bearer token</label><input id="auth-token" type="password" placeholder="token"></div>
    <div class="actions"><button id="auth-save" class="primary" data-en="Connect">连接</button></div>
  </div>
</div>

<div id="create" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="create-title">
  <div class="modal">
    <h2 id="create-title" data-en="New task">新建任务</h2>
    <p class="hint" data-en="Unassigned cards are personal tracking cards whose status can change freely. Assign an Agent employee and a repository to enter Todo; tick “Dispatch after creation” to start immediately, or just create the card and dispatch later.">未指派时可作为个人追踪卡，随时自由切换状态；指派 Agent 员工并填好仓库后进入 Todo，可勾选「创建后立即派发」建卡即开工，也可以只建卡稍后再派发。</p>
    <div class="field"><label for="c-title" data-en="Title">标题</label><input id="c-title" placeholder="例如：给看板加上时间本地化" data-en-ph="e.g. Add time localization to the board"></div>
    <div class="field"><label for="c-desc" data-en="Description">描述</label><textarea id="c-desc" placeholder="要做什么、边界是什么" data-en-ph="What to do and where the boundaries are"></textarea></div>
    <div class="field"><label for="c-accept" data-en="Acceptance criteria">验收标准</label><textarea id="c-accept" placeholder="怎样算完成" data-en-ph="What counts as done"></textarea></div>
    <div class="field">
      <label for="c-repo" data-en="Repository">仓库</label>
      <select id="c-repo"></select>
      <p class="hint" id="c-repo-hint"></p>
    </div>
    <div class="field"><label data-en="Assignee">负责人</label><div id="c-assignee" class="assignee"></div></div>
    <div class="field">
      <label class="check-field"><input id="c-autorun" type="checkbox" checked> <span data-en="Dispatch after creation (start execution as soon as the card is created)">创建后立即派发（建卡即进入执行）</span></label>
      <p class="hint" id="c-autorun-hint"></p>
    </div>
    <div class="actions">
      <button id="c-cancel" class="ghost" data-en="Cancel">取消</button>
      <button id="c-submit" class="primary" data-en="Create">创建</button>
    </div>
  </div>
</div>

<div id="detail" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="d-heading">
  <div class="modal wide" tabindex="-1">
    <h2 id="d-heading">任务</h2>
    <p class="hint" id="d-meta"></p>
    <div class="status-line">
      <span id="d-swatch" class="swatch" style="width:9px;height:9px;border-radius:50%"></span>
      <select id="d-status" style="width:auto"></select>
      <span id="d-run-chip" class="chip" style="margin-left:auto"></span>
    </div>

    <section class="next-step" id="d-next" aria-live="polite">
      <div class="next-title" data-en="What to do now">现在该做什么</div>
      <div class="next-status" id="d-next-status">—</div>
      <div class="next-detail" id="d-next-detail"></div>
      <div id="d-next-pre"></div>
      <div id="d-next-merge" class="next-alert hidden"></div>
      <div id="d-next-gate"></div>
      <div id="d-next-output"></div>
      <div id="d-next-artifacts" class="next-artifacts"></div>
      <div class="next-actions">
        <button type="button" id="d-run" class="primary hidden">派发运行</button>
        <button type="button" id="d-sync" class="hidden">同步运行状态</button>
        <button type="button" id="d-accept-review" class="primary hidden">通过并合并</button>
        <button type="button" id="d-reject-review" class="ghost hidden">驳回退回</button>
      </div>
      <div class="next-moves" id="d-next-moves"></div>
    </section>

    <div class="detail-tabs" role="tablist" aria-label="卡片详情分区" data-en-aria="Card detail sections">
      <button type="button" class="detail-tab" id="d-tab-detail" role="tab" aria-controls="d-panel-detail" data-tab="detail" data-en="Details">详情</button>
      <button type="button" class="detail-tab" id="d-tab-comments" role="tab" aria-controls="d-panel-comments" data-tab="comments" data-en="Comments">留言</button>
      <button type="button" class="detail-tab" id="d-tab-runs" role="tab" aria-controls="d-panel-runs" data-tab="runs" data-en="Runs">运行</button>
    </div>

    <section class="tab-panel" id="d-panel-detail" role="tabpanel" aria-labelledby="d-tab-detail">
      <div id="d-source" class="source-box hidden"></div>
      <div class="field"><label for="d-title" data-en="Title">标题</label><input id="d-title"></div>
      <div class="field"><label for="d-desc" data-en="Description">描述</label><textarea id="d-desc"></textarea></div>
      <div class="field"><label for="d-accept" data-en="Acceptance criteria">验收标准</label><textarea id="d-accept"></textarea></div>
      <div class="field"><label data-en="Assignee">负责人</label><div id="d-assignee" class="assignee"></div></div>
    </section>

    <section class="tab-panel" id="d-panel-comments" role="tabpanel" aria-labelledby="d-tab-comments" hidden>
      <div class="field">
        <label data-en="Comments">留言</label>
        <div id="d-comments" class="comments">还没有留言</div>
        <div class="comment-row">
          <input id="d-comment-input" aria-label="写留言（人和 agent 都能在这张卡上留言）" data-en-aria="Write a comment (humans and agents can both comment on this card)" placeholder="写留言…（人和 agent 都能在这张卡上留言）" data-en-ph="Write a comment… (humans and agents can both comment)">
          <button id="d-comment-send" class="ghost" data-en="Comment">留言</button>
        </div>
      </div>
    </section>

    <section class="tab-panel" id="d-panel-runs" role="tabpanel" aria-labelledby="d-tab-runs" hidden>
      <div class="field"><label data-en="Evidence / run summary">证据 / 运行摘要</label><div id="d-evidence" class="pre">还没有运行记录</div></div>
      <div class="field"><label data-en="Artifacts (gate reports, downloadable)">产物（门报告，可下载）</label><div id="d-artifacts" class="pre">暂无</div></div>
      <div class="field"><label for="d-repo" data-en="Run: repository path">运行：仓库路径</label><input id="d-repo" placeholder="/Users/you/code/repo"></div>
      <div class="run-grid">
        <div class="field"><label for="d-ref">Base ref</label><input id="d-ref" placeholder="HEAD"></div>
        <div class="field"><label for="d-ins" data-en="Instruction for this run (optional)">本次指令（可选）</label><input id="d-ins" placeholder="覆盖描述，只用于本次运行" data-en-ph="Overrides the description for this run only"></div>
      </div>
      <div class="field"><label><input id="d-review" type="checkbox" checked> <span data-en="Require review after the run (the Agent cannot mark it done directly)">跑完进入待审（不由 Agent 直接判定完成）</span></label></div>
    </section>

    <div class="actions">
      <button id="d-close" class="ghost" data-en="Close">关闭</button>
      <span style="flex:1"></span>
      <button id="d-save" data-en="Save">保存</button>
    </div>
  </div>
</div>

<script>
${BOARD_CLIENT_SCRIPT}
</script>
</body>
</html>`;
