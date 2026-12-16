/**
 * The board page: apollo's six-column delivery board, served by zeus at
 * `/board`. Single file, no build step, same-origin fetch to `/api/v1/board`.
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

export const BOARD_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Apollo Board · zeus</title>
${ZEUS_FAVICON_LINK}
<style>
  :root {
    --bg: #070b16;
    --panel: #0f1626;
    --panel-2: #151f33;
    --line: #22304a;
    --text: #e8eefc;
    --muted: #8ea0bf;
    --accent: #60a5fa;
    --backlog: #64748b;
    --todo: #38bdf8;
    --progress: #60a5fa;
    --review: #fbbf24;
    --blocked: #fb7185;
    --done: #34d399;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    background:
      radial-gradient(1200px 600px at 15% -10%, rgba(96,165,250,.16), transparent 60%),
      radial-gradient(900px 500px at 110% 10%, rgba(52,211,153,.08), transparent 55%),
      var(--bg);
    color: var(--text);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif;
    display: flex;
    flex-direction: column;
  }
  .top {
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    padding: 18px 22px; border-bottom: 1px solid rgba(34,48,74,.7);
    background: rgba(7,11,22,.72); backdrop-filter: blur(12px);
    position: sticky; top: 0; z-index: 20;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand .dot {
    width: 34px; height: 34px; border-radius: 11px;
    background: linear-gradient(135deg, #60a5fa, #34d399);
    box-shadow: 0 0 22px rgba(96,165,250,.45);
    position: relative; flex: none;
  }
  .brand .dot::after {
    content: ""; position: absolute; inset: 10px; border-radius: 50%;
    background: #070b16;
  }
  h1 { margin: 0; font-size: 18px; letter-spacing: .2px; }
  .sub { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
  .nav { display: flex; gap: 4px; }
  .nav a {
    padding: 6px 12px; border-radius: 9px; text-decoration: none;
    color: var(--muted); font-size: 13px; border: 1px solid transparent;
  }
  .nav a:hover { color: var(--text); background: rgba(96,165,250,.08); }
  .nav a.active { color: var(--text); background: var(--panel-2); border-color: var(--line); }
  .tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  input, select, textarea, button { font: inherit; color: var(--text); }
  input, select, textarea {
    background: var(--panel); border: 1px solid var(--line); border-radius: 9px;
    padding: 8px 10px; outline: none; transition: border-color .15s, box-shadow .15s;
  }
  input:focus, select:focus, textarea:focus {
    border-color: #3b82f6; box-shadow: 0 0 0 3px rgba(59,130,246,.18);
  }
  input::placeholder, textarea::placeholder { color: #5f7191; }
  /* Scrollbars: the UA default is a light slab that reads as a seam on the
     dark board. Keep a slim translucent thumb, but leave the track width as hit
     area so dragging stays easy; the thumb only firms up on hover.
     The standard properties sit behind a Firefox-only guard: in Blink they win
     over ::-webkit-scrollbar and collapse the bar into a 2px overlay sliver. */
  @supports (-moz-appearance: none) {
    * { scrollbar-width: thin; scrollbar-color: rgba(148,163,184,.30) transparent; }
  }
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: rgba(148,163,184,.22);
    border: 3px solid transparent; border-radius: 999px; background-clip: padding-box;
  }
  ::-webkit-scrollbar-thumb:hover {
    background: rgba(148,163,184,.28); background-clip: padding-box;
  }
  button {
    border: 1px solid var(--line); background: var(--panel-2);
    padding: 8px 12px; border-radius: 9px; cursor: pointer;
    transition: transform .12s, border-color .15s, background .15s;
  }
  button:hover { border-color: #3b5b8c; }
  button:active { transform: translateY(1px); }
  button.primary {
    background: linear-gradient(135deg, #2563eb, #0ea5e9);
    border-color: transparent; font-weight: 600;
    box-shadow: 0 6px 20px rgba(37,99,235,.35);
  }
  button.ghost { background: transparent; }
  /* The supervisor is a separate static shell on another origin, so the way
     back is a plain link travelling in the query string, not shared state. */
  a.back {
    display: inline-flex; align-items: center; gap: 6px;
    border: 1px solid var(--line); background: transparent;
    padding: 8px 12px; border-radius: 9px; text-decoration: none;
    color: inherit; font-size: 13px; white-space: nowrap;
    transition: border-color .15s;
  }
  a.back:hover { border-color: #3b5b8c; }
  a.back[hidden] { display: none; }
  button.danger { color: #fecdd3; border-color: #4c2230; background: #2a1018; }
  .board {
    flex: 1; display: grid; grid-template-columns: repeat(6, minmax(244px, 1fr));
    gap: 14px; padding: 18px 22px 28px; overflow-x: auto; align-items: start;
    scroll-snap-type: x proximity; scroll-padding-inline: 22px;
  }
  .col {
    background: rgba(15,22,38,.72); border: 1px solid rgba(34,48,74,.75);
    border-radius: 14px; min-height: 140px; display: flex; flex-direction: column;
    scroll-snap-align: start;
    transition: border-color .15s, background .15s;
  }
  .col.drop-target { border-color: #3b82f6; background: rgba(37,99,235,.10); }
  .col-head {
    display: flex; align-items: center; gap: 8px; padding: 12px 12px 10px;
    border-bottom: 1px solid rgba(34,48,74,.6);
  }
  .col-head .swatch { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .col-head .name { font-weight: 600; font-size: 13px; letter-spacing: .2px; }
  .col-head .count {
    margin-left: auto; color: var(--muted); font-size: 11px;
    background: rgba(255,255,255,.05); padding: 1px 7px; border-radius: 999px;
  }
  .col-body { display: flex; flex-direction: column; gap: 9px; padding: 10px; min-height: 80px; }
  .card {
    background: linear-gradient(180deg, #131d31, #101828);
    border: 1px solid #22304a; border-radius: 11px; padding: 10px 11px;
    cursor: grab; transition: border-color .15s, transform .12s, box-shadow .15s;
  }
  .card:hover {
    border-color: #35507a; transform: translateY(-1px);
    box-shadow: 0 8px 24px rgba(0,0,0,.28);
  }
  .card:active { cursor: grabbing; }
  .card.dragging { opacity: .4; }
  .card-top { display: flex; align-items: center; gap: 6px; margin-bottom: 5px; }
  .tid { font: 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace; color: #6f84a6; }
  .chip {
    font-size: 10px; padding: 1px 6px; border-radius: 999px;
    border: 1px solid #2b3d5c; color: #a9bcd9; background: rgba(96,165,250,.08);
    max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .chip.agent { color: #bae6fd; border-color: #1e4b66; background: rgba(56,189,248,.10); }
  .chip.role { color: #ddd6fe; border-color: #3b2f66; background: rgba(167,139,250,.10); }
  .card h3 { margin: 0 0 4px; font-size: 13px; font-weight: 600; line-height: 1.35; }
  .card .desc {
    margin: 0; color: #93a6c4; font-size: 12px; display: -webkit-box;
    -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .card-foot {
    display: flex; align-items: center; gap: 6px; margin-top: 8px;
    color: #6f84a6; font-size: 11px;
  }
  .card-foot .run { margin-left: auto; color: #60a5fa; }
  .card-foot .run.linked { color: #34d399; }
  .empty { color: #55688a; font-size: 12px; text-align: center; padding: 18px 0; }
  .overlay {
    position: fixed; inset: 0; background: rgba(3,6,14,.72); backdrop-filter: blur(6px);
    display: flex; align-items: center; justify-content: center; padding: 24px; z-index: 50;
  }
  .hidden { display: none !important; }
  .modal {
    width: min(560px, 100%); max-height: 88vh; overflow: auto;
    background: #0d1424; border: 1px solid #24334d; border-radius: 16px;
    box-shadow: 0 30px 80px rgba(0,0,0,.55); padding: 20px;
  }
  .modal.wide { width: min(720px, 100%); }
  .modal h2 { margin: 0 0 4px; font-size: 17px; }
  .modal .hint { margin: 0 0 16px; color: var(--muted); font-size: 12px; }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 12px; color: #9db0cd; margin-bottom: 5px; }
  .field input, .field select, .field textarea { width: 100%; }
  .field textarea { min-height: 76px; resize: vertical; }
  .row { display: flex; gap: 10px; }
  .row .field { flex: 1; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
  .status-line { display: flex; align-items: center; gap: 8px; margin: 10px 0 14px; }
  .detail-tabs { display: flex; gap: 4px; margin: 0 0 14px; border-bottom: 1px solid var(--line); }
  .detail-tab {
    border: 0; border-bottom: 2px solid transparent; border-radius: 8px 8px 0 0;
    background: transparent; color: var(--muted); padding: 8px 12px; cursor: pointer;
  }
  .detail-tab[aria-selected="true"] { color: var(--text); border-bottom-color: #60a5fa; background: rgba(96,165,250,.08); }
  .tab-panel[hidden] { display: none; }
  .tab-panel .field:last-child { margin-bottom: 0; }
  .run-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .run-grid .field { margin-bottom: 12px; }
  @media (max-width: 640px) { .run-grid { grid-template-columns: 1fr; } }
  .pre {
    background: #080d18; border: 1px solid #1d2a42; border-radius: 10px;
    padding: 10px; white-space: pre-wrap; word-break: break-word;
    font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; color: #b9c9e4;
    max-height: 220px; overflow: auto;
  }
  .comments { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; max-height: min(320px, 42vh); overflow: auto; }
  .comment { border: 1px solid #1d2a42; border-radius: 8px; padding: 8px 10px; background: #0b1322; }
  .comment-meta { font-size: 11px; color: #8ea2c0; margin-bottom: 3px; }
  .comment-body { white-space: pre-wrap; word-break: break-word; font-size: 13px; }
  .comment-row { display: flex; gap: 8px; }
  .comment-row input { flex: 1; }
  .toast {
    position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%) translateY(20px);
    background: #101a2c; border: 1px solid #2a3d5c; color: #dce7fb;
    padding: 10px 16px; border-radius: 10px; font-size: 13px; opacity: 0;
    transition: opacity .18s, transform .18s; pointer-events: none; z-index: 80;
    max-width: 80vw;
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  .toast.err { border-color: #6b2836; color: #ffd7dd; }

  /* Assignee combobox: same structure and scroll feel as nudge's picker, in
     this page's palette. Native selects cannot be searched, and the roster is
     long enough (every adapter plus every position) that typing is the only
     practical way to pick one. */
  .assignee { position: relative; }
  .assignee-btn {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    width: 100%; padding: 8px 10px;
    border: 1px solid var(--line); border-radius: 8px;
    background: var(--panel-2); color: var(--text);
    font: inherit; font-size: 13px; line-height: 1.45; text-align: left; cursor: pointer;
  }
  .assignee-btn:hover { border-color: #2c3d5c; }
  .assignee-btn:focus-visible { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(96,165,250,.18); outline: none; }
  .assignee-btn[aria-expanded="true"] { border-color: var(--accent); }
  .assignee-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .assignee-caret { flex: none; color: var(--muted); font-size: 11px; line-height: 1; }
  .assignee-menu {
    position: fixed; z-index: 90; display: flex; flex-direction: column; gap: 6px;
    padding: 8px; border: 1px solid var(--line); border-radius: 10px;
    background: var(--panel); box-shadow: 0 18px 40px rgba(0,0,0,.55);
  }
  .assignee-menu[hidden] { display: none !important; }
  .filter-assignee { width: 170px; flex: none; }
  .assignee-search {
    flex: 0 0 auto; width: 100%; padding: 6px 9px;
    border: 1px solid var(--line); border-radius: 7px;
    background: var(--bg); color: var(--text); font: inherit; font-size: 11.5px; outline: none;
  }
  .assignee-search:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(96,165,250,.18); }
  .assignee-search::placeholder { color: var(--muted); }
  .assignee-list {
    display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px;
    overflow-y: auto; min-height: 0;
  }
  .assignee-list::-webkit-scrollbar { width: 8px; }
  .assignee-list::-webkit-scrollbar-track { background: transparent; }
  .assignee-list::-webkit-scrollbar-thumb { background: rgba(148,163,184,.28); border-radius: 99px; }
  .assignee-list::-webkit-scrollbar-thumb:hover { background: rgba(148,163,184,.45); }
  .assignee-option {
    display: flex; align-items: center; gap: 6px; width: 100%; min-height: 30px; padding: 7px 8px;
    border: 0; border-radius: 7px; background: transparent; color: #cbd5e1;
    font: inherit; font-size: 11.5px; line-height: 1.4; text-align: left; cursor: pointer;
  }
  .assignee-option:hover, .assignee-option.active { background: rgba(148,163,184,.12); color: #f8fafc; }
  .assignee-mark { flex: none; width: 12px; color: var(--accent); visibility: hidden; }
  .assignee-option[aria-selected="true"] .assignee-mark { visibility: visible; }
  .assignee-option[aria-selected="true"] { color: #f8fafc; }
  .assignee-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .assignee-empty { padding: 6px 8px; font-size: 11.5px; color: var(--muted); }
  /* 定时任务是这个面板里的第二个视图，不整页跳走：切换只是把它显出来，
     看板的 DOM 与筛选状态留在内存里，切回来原样可见。 */
  #view-scheduled { flex: 1; display: flex; min-height: 0; }
  #view-scheduled[hidden] { display: none; }
  #board[hidden] { display: none; }
  .tools[hidden] { display: none; }
  #scheduled-frame { flex: 1; width: 100%; border: 0; min-height: 72vh; }
  @media (max-width: 900px) {
    .top { flex-direction: column; align-items: flex-start; }
    .board { grid-template-columns: repeat(6, 250px); }
  }
</style>
</head>
<body>
<header class="top">
  <a id="back" class="back" href="#" hidden>← 监督台</a>
  <div class="brand">
    <span class="dot"></span>
    <div>
      <h1 id="brand-title">Apollo · 项目看板</h1>
      <p class="sub" id="brand-sub">zeus 交付看板 · 人 + Agent 项目管理</p>
    </div>
  </div>
  <nav class="nav">
    <a href="/board" class="active" id="nav-board">项目看板</a>
    <a href="/scheduled" id="nav-scheduled">定时任务</a>
  </nav>
  <div class="tools">
    <select id="org-select" title="组织" hidden></select>
    <input id="search" placeholder="搜索标题 / ID" style="width: 180px">
    <div id="assignee-filter" class="assignee filter-assignee"></div>
    <button id="new-btn" class="primary">＋ 新建任务</button>
    <button id="token-btn" class="ghost" title="设置访问令牌">设置令牌</button>
  </div>
</header>
<main id="board" class="board"></main>
<section id="view-scheduled" hidden>
  <iframe id="scheduled-frame" title="定时任务"></iframe>
</section>
<div id="toast" class="toast"></div>

<div id="auth" class="overlay hidden">
  <div class="modal">
    <h2>连接 zeus</h2>
    <p class="hint">输入 zeus 的 operator 令牌（ZEUS_INTERNAL_TOKEN）。令牌只保存在本机浏览器。</p>
    <div class="field"><label>Bearer token</label><input id="auth-token" type="password" placeholder="token"></div>
    <div class="actions"><button id="auth-save" class="primary">连接</button></div>
  </div>
</div>

<div id="create" class="overlay hidden">
  <div class="modal">
    <h2>新建任务</h2>
    <p class="hint">卡片先落在 Backlog；指派负责人后进入 Todo。不想切窗口时可以用 nudge 对着页面建卡：它是本地未打包的扩展，加载步骤见 nudge 仓 README 的「分发」一节。</p>
    <div class="field"><label>标题</label><input id="c-title" placeholder="例如：给看板加拖拽排序"></div>
    <div class="field"><label>描述</label><textarea id="c-desc" placeholder="要做什么、边界是什么"></textarea></div>
    <div class="field"><label>验收标准</label><textarea id="c-accept" placeholder="怎样算完成"></textarea></div>
    <div class="field"><label>负责人</label><div id="c-assignee" class="assignee"></div></div>
    <div class="field">
      <label>仓库</label>
      <select id="c-repo"></select>
      <p class="hint" id="c-repo-hint" style="margin:6px 0 0;font-size:12px"></p>
    </div>
    <div class="actions">
      <button id="c-cancel" class="ghost">取消</button>
      <button id="c-submit" class="primary">创建</button>
    </div>
  </div>
</div>

<div id="detail" class="overlay hidden">
  <div class="modal wide">
    <h2 id="d-heading">任务</h2>
    <p class="hint" id="d-meta"></p>
    <div class="status-line">
      <span id="d-swatch" class="swatch" style="width:9px;height:9px;border-radius:50%"></span>
      <select id="d-status" style="width:auto"></select>
      <span id="d-run-chip" class="chip" style="margin-left:auto"></span>
    </div>
    <div class="detail-tabs" role="tablist" aria-label="卡片详情分区">
      <button type="button" class="detail-tab" id="d-tab-detail" role="tab" aria-controls="d-panel-detail" data-tab="detail">详情</button>
      <button type="button" class="detail-tab" id="d-tab-comments" role="tab" aria-controls="d-panel-comments" data-tab="comments">留言</button>
      <button type="button" class="detail-tab" id="d-tab-runs" role="tab" aria-controls="d-panel-runs" data-tab="runs">运行</button>
    </div>

    <section class="tab-panel" id="d-panel-detail" role="tabpanel" aria-labelledby="d-tab-detail">
      <div class="field"><label for="d-title">标题</label><input id="d-title"></div>
      <div class="field"><label for="d-desc">描述</label><textarea id="d-desc"></textarea></div>
      <div class="field"><label for="d-accept">验收标准</label><textarea id="d-accept"></textarea></div>
      <div class="field"><label>负责人</label><div id="d-assignee" class="assignee"></div></div>
    </section>

    <section class="tab-panel" id="d-panel-comments" role="tabpanel" aria-labelledby="d-tab-comments" hidden>
      <div class="field">
        <label>留言</label>
        <div id="d-comments" class="comments">还没有留言</div>
        <div class="comment-row">
          <input id="d-comment-input" placeholder="写留言…（人和 agent 都能在这张卡上留言）">
          <button id="d-comment-send" class="ghost">留言</button>
        </div>
      </div>
    </section>

    <section class="tab-panel" id="d-panel-runs" role="tabpanel" aria-labelledby="d-tab-runs" hidden>
      <div class="field"><label>证据 / 运行摘要</label><div id="d-evidence" class="pre">还没有运行记录</div></div>
      <div class="field"><label>产物（门报告，可下载）</label><div id="d-artifacts" class="pre">暂无</div></div>
      <div class="field"><label for="d-repo">运行：仓库路径</label><input id="d-repo" placeholder="/Users/you/code/repo"></div>
      <div class="run-grid">
        <div class="field"><label for="d-ref">Base ref</label><input id="d-ref" placeholder="HEAD"></div>
        <div class="field"><label for="d-ins">本次指令（可选）</label><input id="d-ins" placeholder="覆盖描述，只用于本次运行"></div>
      </div>
      <div class="field"><label><input id="d-review" type="checkbox" checked> 跑完进入待审（不由 Agent 直接判定完成）</label></div>
    </section>

    <div class="actions">
      <button id="d-close" class="ghost">关闭</button>
      <span style="flex:1"></span>
      <button id="d-accept-review" class="hidden">通过审查</button>
      <button id="d-reject-review" class="ghost hidden">打回</button>
      <button id="d-sync" class="hidden">同步运行状态</button>
      <button id="d-save">保存</button>
      <button id="d-run" class="primary hidden">派发运行</button>
    </div>
  </div>
</div>

<script>
(function () {
  /* 视图切换：定时任务是这个面板里的一个菜单，点开在面板内展开，
     不整页跳走；看板的 DOM、筛选与滚动位都留在内存里。 */
  var VIEWS = {
    board: ['zeus 交付看板 · 人 + Agent 项目管理', 'Apollo · 项目看板'],
    scheduled: ['到点出文本 · 不进看板', 'zeus · 定时任务']
  };
  function showView(name) {
    var sched = name === 'scheduled';
    var v = VIEWS[sched ? 'scheduled' : 'board'];
    document.getElementById('board').hidden = sched;
    document.querySelector('.tools').hidden = sched;
    document.getElementById('view-scheduled').hidden = !sched;
    document.getElementById('nav-board').classList.toggle('active', !sched);
    document.getElementById('nav-scheduled').classList.toggle('active', sched);
    document.getElementById('brand-title').textContent = v[1];
    document.getElementById('brand-sub').textContent = v[0];
    if (sched) {
      var f = document.getElementById('scheduled-frame');
      if (!f.getAttribute('src')) f.setAttribute('src', '/scheduled?embed=1');
    }
    var want = sched ? '/board#scheduled' : '/board';
    if (location.pathname + location.hash !== want) history.replaceState(null, '', want);
  }
  function viewFromHash() { return location.hash === '#scheduled' ? 'scheduled' : 'board'; }
  document.getElementById('nav-scheduled').addEventListener('click', function (e) {
    e.preventDefault();
    showView('scheduled');
  });
  document.getElementById('nav-board').addEventListener('click', function (e) {
    e.preventDefault();
    showView('board');
  });
  window.addEventListener('hashchange', function () { showView(viewFromHash()); });
  if (location.hash === '#scheduled') showView('scheduled');
  var COLS = [
    ['backlog', 'Backlog', '#64748b'],
    ['todo', 'Todo', '#38bdf8'],
    ['in_progress', 'In Progress', '#60a5fa'],
    ['in_review', 'In Review', '#fbbf24'],
    ['blocked', 'Blocked', '#fb7185'],
    ['done', 'Done', '#34d399']
  ];
  var TRANS = {
    backlog: ['todo'],
    todo: ['in_progress', 'blocked'],
    in_progress: ['in_review', 'todo', 'blocked'],
    in_review: ['done', 'in_progress', 'blocked'],
    blocked: ['todo', 'in_progress'],
    done: []
  };
  var state = {
    tasks: [], participants: [], search: '', assignee: '', detailId: null,
    detailTab: 'detail', detailReviewable: false,
    // Organizations are injected by the server; the page always talks to one
    // org at a time so cards from different orgs never share a column.
    orgs: Array.isArray(window.__ZEUS_BOARD_ORGS__) ? window.__ZEUS_BOARD_ORGS__ : [],
    orgId: ''
  };
  var boardEl = document.getElementById('board');
  var toastTimer = null;
  // Hub mode: the cookie is the credential and /api/auth/me hands over the
  // CSRF half. Token mode stays exactly as it was.
  var hubAuth = !!window.__ZEUS_HUB_AUTH__;
  var hubCsrf = '';

  function token() { return window.__ZEUS_PAGE_TOKEN__ || localStorage.getItem('zeus_board_token') || ''; }

  function orgQuery() {
    return state.orgId ? '?organizationId=' + encodeURIComponent(state.orgId) : '';
  }

  // Scope the page to one organization. Resolution order: explicit
  // ?organizationId= link, then the last org this browser used, then the
  // first org the server injected. With no injected orgs (memory mode) the
  // page keeps the historical global view.
  function initOrgScope() {
    var select = document.getElementById('org-select');
    var params = new URLSearchParams(location.search);
    var asked = params.get('organizationId') || '';
    if (!state.orgs.length) {
      select.hidden = true;
      state.orgId = asked;
      return;
    }
    var known = state.orgs.some(function (org) { return org.id === asked; });
    var remembered = localStorage.getItem('zeus_board_org') || '';
    var valid = state.orgs.some(function (org) { return org.id === remembered; });
    state.orgId = known ? asked : (valid ? remembered : state.orgs[0].id);
    state.orgs.forEach(function (org) {
      var option = document.createElement('option');
      option.value = org.id;
      option.textContent = org.name + (org.code ? ' · ' + org.code : '');
      select.append(option);
    });
    select.value = state.orgId;
    select.hidden = false;
    select.addEventListener('change', function () {
      if (!select.value || select.value === state.orgId) return;
      state.orgId = select.value;
      localStorage.setItem('zeus_board_org', state.orgId);
      var target = new URL(location.href);
      target.searchParams.set('organizationId', state.orgId);
      history.replaceState(null, '', target);
      state.detailId = null;
      closeDetail();
      loadAll().catch(function (error) {
        if (error.message !== 'unauthorized') toast(error.message, true);
      });
    });
  }

  // The way back is carried in the query string by whoever linked here. Only
  // http and https are honoured: a javascript: href would run in this origin.
  function wireBackLink() {
    var from = new URLSearchParams(location.search).get('from');
    if (!from) return;
    var target;
    try { target = new URL(from, location.href); } catch (error) { return; }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return;
    var link = document.getElementById('back');
    link.href = target.href;
    link.hidden = false;
  }
  function authed() { return hubAuth ? !!hubCsrf : !!token(); }
  function loginUrl() {
    return '/auth/model-hub/login?return_to=' + encodeURIComponent('/board');
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return esc(iso);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
      + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function toast(message, isError) {
    var el = document.getElementById('toast');
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 3600);
  }
  function showAuth() {
    document.getElementById('auth-token').value = token();
    document.getElementById('auth').classList.remove('hidden');
  }
  function hideAuth() { document.getElementById('auth').classList.add('hidden'); }

  function api(path, options) {
    options = options || {};
    var headers = { 'content-type': 'application/json' };
    if (hubAuth) {
      // A cookie rides along by itself; the CSRF header is what proves the
      // request came from this page rather than another tab's form post.
      if (hubCsrf) headers['x-zeus-csrf'] = hubCsrf;
    } else {
      headers.authorization = 'Bearer ' + token();
    }
    return fetch(path, {
      method: options.method || 'GET',
      headers: headers,
      body: (options.method && options.method !== 'GET')
        ? JSON.stringify(options.body || {})
        : undefined
    }).then(function (res) {
      if (res.status === 401) {
        if (hubAuth) { window.location.href = loginUrl(); throw new Error('unauthorized'); }
        showAuth(); throw new Error('unauthorized');
      }
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) throw new Error(body.message || ('HTTP ' + res.status));
        return body;
      });
    });
  }

  function participantLabel(ref) {
    if (!ref) return '未分配';
    var prefix = ref.type === 'agent' ? '@' : ref.type === 'role' ? '岗位 ' : '';
    var label = prefix + (ref.name || ref.id);
    // A Profile is listed as an agent; the suffix says which CLI will run.
    return ref.baseAgentId ? label + ' · ' + ref.baseAgentId : label;
  }

  function render() {
    var query = state.search.trim().toLowerCase();
    boardEl.innerHTML = COLS.map(function (col) {
      var key = col[0];
      var tasks = state.tasks.filter(function (task) {
        if (task.status !== key) return false;
        if (state.assignee && (!task.assignee || task.assignee.id !== state.assignee)) return false;
        if (!query) return true;
        return (task.title + ' ' + task.id + ' ' + (task.description || '')).toLowerCase().indexOf(query) >= 0;
      });
      var cards = tasks.map(function (task) {
        var chip = task.assignee
          ? '<span class="chip ' + esc(task.assignee.type) + '">' + esc(participantLabel(task.assignee)) + '</span>'
          : '';
        var run = task.execution
          ? '<span class="run linked">↗ ' + esc(task.execution.runtimeId) + '</span>'
          : '<span class="run">未运行</span>';
        return '<article class="card" draggable="true" data-id="' + esc(task.id) + '">'
          + '<div class="card-top"><span class="tid">' + esc(task.id) + '</span>' + chip + '</div>'
          + '<h3>' + esc(task.title) + '</h3>'
          + (task.description ? '<p class="desc">' + esc(task.description) + '</p>' : '')
          + '<div class="card-foot"><span>' + (task.execution ? esc(task.execution.baseRef) : '') + '</span>' + run + '</div>'
          + '</article>';
      }).join('');
      return '<section class="col" data-status="' + key + '">'
        + '<div class="col-head"><span class="swatch" style="background:' + col[2] + '"></span>'
        + '<span class="name">' + col[1] + '</span><span class="count">' + tasks.length + '</span></div>'
        + '<div class="col-body">' + (cards || '<div class="empty">暂无任务</div>') + '</div>'
        + '</section>';
    }).join('');
    bindDrag();
  }

  /**
   * Assignee picker: a searchable list instead of a native select. The roster
   * mixes adapter ids and positions, and a plain select gives no way to type a
   * name, no check mark on the current pick and a scrollbar that ignores the
   * page's palette. Structure and keyboard model follow nudge's combobox.
   */
  function createAssigneeCombo(config) {
    var host = document.getElementById(config.hostId);
    host.textContent = '';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'assignee-btn';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    var value = document.createElement('span');
    value.className = 'assignee-value';
    value.textContent = config.emptyLabel;
    var caret = document.createElement('span');
    caret.className = 'assignee-caret';
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = '▾';
    button.append(value, caret);

    var menu = document.createElement('div');
    menu.className = 'assignee-menu';
    menu.hidden = true;
    var search = document.createElement('input');
    search.type = 'text';
    search.className = 'assignee-search';
    search.placeholder = '搜索负责人…';
    search.autocomplete = 'off';
    search.spellcheck = false;
    var list = document.createElement('div');
    list.className = 'assignee-list';
    list.setAttribute('role', 'listbox');
    menu.append(search, list);
    host.append(button);
    // The popover lives on <body>, not in the toolbar: header.top carries a
    // backdrop-filter, which turns it into the containing block for fixed
    // descendants and clips them to the 84px bar — the menu rendered as a 6px
    // white sliver. Anchored to the viewport it also escapes the detail dialog's
    // own stacking context.
    document.body.append(menu);

    var picked = null;
    var visible = [];
    var activeRow = 0;

    function render() {
      var term = search.value.trim().toLowerCase();
      visible = term
        ? state.participants.filter(function (p) { return participantLabel(p).toLowerCase().indexOf(term) >= 0; })
        : state.participants.slice();
      var offset = term ? 0 : 1;
      activeRow = Math.max(0, Math.min(activeRow, visible.length + offset - 1));
      list.textContent = '';

      if (offset) {
        var clearRow = document.createElement('button');
        clearRow.type = 'button';
        clearRow.className = 'assignee-option' + (activeRow === 0 ? ' active' : '');
        clearRow.dataset.clear = '1';
        clearRow.setAttribute('role', 'option');
        clearRow.setAttribute('aria-selected', String(picked === null));
        var clearMark = document.createElement('span');
        clearMark.className = 'assignee-mark';
        clearMark.textContent = '✓';
        var clearName = document.createElement('span');
        clearName.className = 'assignee-name';
        clearName.textContent = config.emptyLabel;
        clearRow.append(clearMark, clearName);
        list.append(clearRow);
      }

      if (!visible.length) {
        var empty = document.createElement('div');
        empty.className = 'assignee-empty';
        empty.textContent = term ? '没有匹配的负责人' : '还没有角色：先到「运行时」基于 CLI 建角色';
        list.append(empty);
        return;
      }

      visible.forEach(function (participant, index) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'assignee-option' + (index + offset === activeRow ? ' active' : '');
        row.dataset.index = String(index);
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(picked !== null && participant.type === picked.type && participant.id === picked.id));
        var mark = document.createElement('span');
        mark.className = 'assignee-mark';
        mark.textContent = '✓';
        var name = document.createElement('span');
        name.className = 'assignee-name';
        name.textContent = participantLabel(participant);
        row.append(mark, name);
        list.append(row);
      });
    }

    function position() {
      var rect = button.getBoundingClientRect();
      // The field is full width, but a 670px popover reads as a panel rather
      // than a picker; cap it and keep the trigger width as the floor.
      var width = Math.min(Math.max(rect.width, 220), 360, window.innerWidth - 16);
      menu.style.width = width + 'px';
      menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
      var below = window.innerHeight - rect.bottom - 12;
      var above = rect.top - 12;
      menu.style.maxHeight = Math.max(140, Math.min(252, Math.max(below, above))) + 'px';
      if (below >= 150 || below >= above) {
        menu.style.top = (rect.bottom + 6) + 'px';
        menu.style.bottom = '';
      } else {
        menu.style.top = '';
        menu.style.bottom = (window.innerHeight - rect.top + 6) + 'px';
      }
    }

    function scrollActiveIntoView() {
      var row = list.querySelector('.assignee-option.active');
      if (row) row.scrollIntoView({ block: 'nearest' });
    }

    function open() {
      search.value = '';
      activeRow = 0;
      if (picked) {
        for (var i = 0; i < state.participants.length; i++) {
          if (state.participants[i].type === picked.type && state.participants[i].id === picked.id) { activeRow = i + 1; break; }
        }
      }
      render();
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      position();
      search.focus();
      search.select();
      scrollActiveIntoView();
    }

    function close() {
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }

    function select(participant, silent) {
      picked = participant;
      value.textContent = participant ? participantLabel(participant) : config.emptyLabel;
      if (silent) return;
      close();
      button.focus();
      if (config.onChange) config.onChange(participant);
    }

    button.addEventListener('click', function () { if (menu.hidden) open(); else close(); });
    search.addEventListener('input', function () { activeRow = 0; render(); scrollActiveIntoView(); });

    menu.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); button.focus(); return; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        var rowCount = visible.length + (search.value.trim() ? 0 : 1);
        if (!rowCount) return;
        event.preventDefault();
        var step = event.key === 'ArrowDown' ? 1 : -1;
        activeRow = (activeRow + step + rowCount) % rowCount;
        render();
        scrollActiveIntoView();
        return;
      }
      if (event.key === 'Enter') {
        var offset = search.value.trim() ? 0 : 1;
        if (offset && activeRow === 0) { event.preventDefault(); select(null); return; }
        var participant = visible[activeRow - offset];
        if (!participant) return;
        event.preventDefault();
        select(participant);
      }
    });

    list.addEventListener('click', function (event) {
      var row = event.target.closest ? event.target.closest('.assignee-option') : null;
      if (!row) return;
      if (row.dataset.clear) { select(null); return; }
      var participant = visible[Number(row.dataset.index)];
      if (participant) select(participant);
    });

    document.addEventListener('pointerdown', function (event) {
      if (menu.hidden) return;
      var path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (path.indexOf(host) >= 0 || path.indexOf(menu) >= 0) return;
      if (host.contains(event.target) || menu.contains(event.target)) return;
      close();
    });
    window.addEventListener('resize', close);
    // scrollIntoView on the active row scrolls the list itself; a capture-phase
    // listener that ignores the host would close the menu the moment it opens.
    window.addEventListener('scroll', function (event) {
      if (menu.hidden) return;
      var target = event.target;
      if (target && target.nodeType === 1 && (host.contains(target) || menu.contains(target))) return;
      close();
    }, true);

    return {
      select: function (participant, silent) { select(participant, silent); },
      selected: function () { return picked; },
      reset: function () { picked = null; value.textContent = config.emptyLabel; },
      /**
       * Pre-pick an agent by name when nothing is chosen yet. The create dialog
       * uses this for the roster default: filing a card should not need a second
       * click just to name the obvious runner. A renamed employee silently falls
       * back to unassigned rather than pinning a stale id.
       */
      prefer: function (name) {
        if (picked) return;
        var want = String(name || '').toLowerCase();
        if (!want) return;
        for (var i = 0; i < state.participants.length; i += 1) {
          var person = state.participants[i];
          if (person.type === 'agent' && String(person.name || '').toLowerCase() === want) {
            picked = person;
            value.textContent = participantLabel(person);
            render();
            return;
          }
        }
      },
      close: close,
    };
  }

  // The detail panel picks who will run a card; the toolbar picks whose cards
  // are shown; the create dialog picks an assignee up front. Same widget, so the
  // three can never drift apart again.
  var assigneeCombo = createAssigneeCombo({ hostId: 'd-assignee', emptyLabel: '未分配' });
  var createCombo = createAssigneeCombo({ hostId: 'c-assignee', emptyLabel: '未分配' });
  var filterCombo = createAssigneeCombo({
    hostId: 'assignee-filter',
    emptyLabel: '全部负责人',
    onChange: function (participant) {
      state.assignee = participant ? participant.id : '';
      render();
    },
  });

  /**
   * The toolbar combo reads state.participants live, so a refresh only has to
   * drop a selection whose participant disappeared (a deleted position, a
   * runtime removed from the registry) rather than rebuild an option list.
   */
  function syncFilterCombo() {
    if (!state.assignee) return;
    var alive = false;
    for (var i = 0; i < state.participants.length; i++) {
      if (state.participants[i].id === state.assignee) { alive = true; break; }
    }
    if (alive) return;
    state.assignee = '';
    filterCombo.reset();
  }

  /**
   * Cards whose run is still marked running are the ones whose org task may
   * already have settled. Nothing in the org layer pushes back to the board, so
   * without this the card sits on In Progress until a human presses sync, and a
   * finished run reads as a hung one. The sync itself is cheap: the route reads
   * the org task and only writes when the status or the evidence text changed.
   */
  function syncLiveCards(tasks) {
    var live = tasks.filter(function (task) { return task.status === 'in_progress' && task.execution; });
    if (!live.length) return Promise.resolve(false);
    return Promise.all(live.map(function (task) {
      return api('/api/v1/board/tasks/' + encodeURIComponent(task.id) + '/sync', { method: 'POST', body: {} })
        .then(function () { return true; })
        .catch(function () { return false; });
    })).then(function (results) {
      return results.some(function (moved) { return moved; });
    });
  }

  function paint(tasks, participants) {
    state.tasks = tasks;
    state.participants = participants;
    syncFilterCombo();
    render();
    if (state.detailId) openDetail(state.detailId, true);
  }

  function loadAll() {
    return Promise.all([
      api('/api/v1/board/tasks' + orgQuery()),
      api('/api/v1/board/participants' + orgQuery())
    ]).then(function (res) {
      var tasks = res[0].tasks || [];
      var participants = res[1].participants || [];
      return syncLiveCards(tasks).then(function (moved) {
        if (!moved) { paint(tasks, participants); return; }
        // Re-read so the columns show the settled statuses the sync just wrote.
        return api('/api/v1/board/tasks' + orgQuery()).then(function (again) {
          paint(again.tasks || tasks, participants);
        });
      });
    });
  }

  function bindDrag() {
    var cards = boardEl.querySelectorAll('.card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].addEventListener('dragstart', function (event) {
        event.dataTransfer.setData('text/plain', this.getAttribute('data-id'));
        this.classList.add('dragging');
      });
      cards[i].addEventListener('dragend', function () { this.classList.remove('dragging'); });
      cards[i].addEventListener('click', function () { openDetail(this.getAttribute('data-id')); });
    }
    var cols = boardEl.querySelectorAll('.col');
    for (var j = 0; j < cols.length; j++) {
      cols[j].addEventListener('dragover', function (event) {
        event.preventDefault();
        this.classList.add('drop-target');
      });
      cols[j].addEventListener('dragleave', function () { this.classList.remove('drop-target'); });
      cols[j].addEventListener('drop', function (event) {
        event.preventDefault();
        this.classList.remove('drop-target');
        var id = event.dataTransfer.getData('text/plain');
        var to = this.getAttribute('data-status');
        moveTask(id, to);
      });
    }
  }

  function moveTask(id, to) {
    api('/api/v1/board/tasks/' + encodeURIComponent(id) + '/move', { method: 'POST', body: { status: to } })
      .then(function () { toast('已移动到 ' + to); return loadAll(); })
      .catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  function loadArtifacts(id) {
    var el = document.getElementById('d-artifacts');
    el.textContent = '加载中…';
    api('/api/v1/board/tasks/' + encodeURIComponent(id) + '/artifacts').then(function (res) {
      var items = (res && res.artifacts) || [];
      if (!items.length) { el.textContent = '暂无（该 run 未产生门报告）'; return; }
      el.innerHTML = items.map(function (a) {
        var size = a.bytes ? ' · ' + Math.max(1, Math.round(a.bytes / 1024)) + ' KB' : '';
        var href = '/api/v1/board/tasks/' + encodeURIComponent(id) + '/artifacts/' + encodeURIComponent(a.name);
        return '<a href="' + href + '" download="' + a.name + '">' + a.name + '</a>' + size;
      }).join('<br>');
    }).catch(function () { el.textContent = '加载失败'; });
  }

  function loadComments(id) {
    var el = document.getElementById('d-comments');
    if (!el) return;
    api('/api/v1/board/tasks/' + encodeURIComponent(id) + '/comments').then(function (data) {
      if (state.detailId !== id) return;
      var list = (data && data.comments) || [];
      if (!list.length) { el.textContent = '还没有留言'; return; }
      el.innerHTML = list.map(function (c) {
        var who = c.authorKind === 'agent' ? c.authorName + ' · agent' : c.authorName;
        return '<div class="comment"><div class="comment-meta">' + esc(who) + ' · ' + fmtDateTime(c.createdAt) + '</div>'
          + '<div class="comment-body">' + esc(c.content) + '</div></div>';
      }).join('');
      el.scrollTop = el.scrollHeight;
    }).catch(function () { el.textContent = '加载失败'; });
  }

  function sendComment() {
    if (!state.detailId) return;
    var input = document.getElementById('d-comment-input');
    var content = input.value.trim();
    if (!content) return;
    api('/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/comments', {
      method: 'POST',
      body: { content: content, authorKind: 'human', authorId: 'operator' }
    }).then(function () {
      input.value = '';
      loadComments(state.detailId);
    }).catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  function setDetailTab(tab) {
    var allowed = ['detail', 'comments', 'runs'];
    if (allowed.indexOf(tab) < 0) tab = 'detail';
    state.detailTab = tab;
    allowed.forEach(function (name) {
      var selected = name === tab;
      var panel = document.getElementById('d-panel-' + name);
      var trigger = document.getElementById('d-tab-' + name);
      if (panel) panel.hidden = !selected;
      if (trigger) trigger.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    document.getElementById('d-save').classList.toggle('hidden', tab !== 'detail');
    document.getElementById('d-sync').classList.toggle('hidden', tab !== 'runs');
    document.getElementById('d-run').classList.toggle('hidden', tab !== 'runs');
    document.getElementById('d-accept-review').classList.toggle('hidden', !(tab === 'runs' && state.detailReviewable));
    document.getElementById('d-reject-review').classList.toggle('hidden', !(tab === 'runs' && state.detailReviewable));
  }

  function openDetail(id, silent) {
    var task = null;
    for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].id === id) task = state.tasks[i];
    if (!task) return;
    state.detailId = id;
    document.getElementById('d-heading').textContent = id + ' · ' + task.title;
    document.getElementById('d-meta').textContent = '创建 ' + fmtDateTime(task.createdAt) + ' · 更新 ' + fmtDateTime(task.updatedAt);
    document.getElementById('d-title').value = task.title;
    document.getElementById('d-desc').value = task.description || '';
    document.getElementById('d-accept').value = task.acceptance || '';
    var dot = document.getElementById('d-swatch');
    for (var c = 0; c < COLS.length; c++) if (COLS[c][0] === task.status) dot.style.background = COLS[c][2];
    var statusSelect = document.getElementById('d-status');
    statusSelect.innerHTML = COLS.map(function (col) {
      var disabled = col[0] !== task.status && TRANS[task.status].indexOf(col[0]) < 0;
      return '<option value="' + col[0] + '"' + (disabled ? ' disabled' : '') + '>' + col[1] + '</option>';
    }).join('');
    statusSelect.value = task.status;
    var held = task.assignee;
    var roster = null;
    for (var pi = 0; pi < state.participants.length; pi++) {
      var candidate = state.participants[pi];
      if (held && candidate.type === held.type && candidate.id === held.id) { roster = candidate; break; }
    }
    // A silent repaint comes from the 8s poll. Closing here would slam the
    // picker shut while the user is scrolling it.
    assigneeCombo.select(roster || (held ? { type: held.type, id: held.id, name: held.name || held.id } : null), silent);
    document.getElementById('d-evidence').textContent = task.evidence || '还没有运行记录';
    loadArtifacts(id);
    loadComments(id);
    var reviewable = task.status === 'in_review' && !!task.execution;
    state.detailReviewable = reviewable;
    var chip = document.getElementById('d-run-chip');
    if (task.execution) {
      chip.style.display = '';
      chip.textContent = 'run ' + task.execution.orgTaskId + ' · ' + task.execution.runtimeId;
    } else {
      chip.style.display = 'none';
    }
    var repo = document.getElementById('d-repo');
    if (!repo.value) {
      repo.value = task.repo || localStorage.getItem('zeus_board_repo') || (task.execution ? task.execution.repo : '');
    }
    if (task.execution && !document.getElementById('d-ref').value) {
      document.getElementById('d-ref').value = task.execution.baseRef;
    }
    if (!silent) {
      state.detailTab = reviewable ? 'runs' : 'detail';
      document.getElementById('detail').classList.remove('hidden');
    }
    setDetailTab(state.detailTab);
  }

  function closeDetail() {
    state.detailId = null;
    state.detailReviewable = false;
    state.detailTab = 'detail';
    assigneeCombo.close();
    document.getElementById('detail').classList.add('hidden');
  }

  function saveDetail() {
    if (!state.detailId) return;
    var pickedAssignee = assigneeCombo.selected();
    var assignee = pickedAssignee ? '@' + pickedAssignee.type + ':' + pickedAssignee.id : '';
    api('/api/v1/board/tasks/' + encodeURIComponent(state.detailId), {
      method: 'PATCH',
      body: {
        title: document.getElementById('d-title').value,
        description: document.getElementById('d-desc').value,
        acceptance: document.getElementById('d-accept').value,
        assignee: assignee || null
      }
    }).then(function () { toast('已保存'); return loadAll(); })
      .catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  function runDetail() {
    if (!state.detailId) return;
    var repo = document.getElementById('d-repo').value.trim();
    if (!repo) { toast('先填仓库路径', true); return; }
    localStorage.setItem('zeus_board_repo', repo);
    api('/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/run', {
      method: 'POST',
      body: {
        repo: repo,
        baseRef: document.getElementById('d-ref').value.trim() || undefined,
        instruction: document.getElementById('d-ins').value.trim() || undefined,
        review: document.getElementById('d-review').checked
      }
    }).then(function (task) {
      toast('已派发 ' + (task.execution ? task.execution.orgTaskId : ''));
      return loadAll();
    }).catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  function reviewDetail(kind) {
    if (!state.detailId) return;
    var body = kind === 'reject' ? { note: 'board review rejected' } : {};
    var url = kind === 'reject'
      ? '/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/review/reject'
      : '/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/review/accept';
    api(url, {
      method: 'POST',
      body: body
    }).then(function (res) {
      toast(kind === 'accept' ? '已通过审查' : '已打回，运行回到待办');
      document.getElementById('detail').classList.add('hidden');
      return loadAll();
    }).catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  function syncDetail() {
    if (!state.detailId) return;
    api('/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/sync', { method: 'POST' })
      .then(function (res) {
        toast('运行状态：' + res.orgStatus);
        return loadAll();
      })
      .catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  // The repo menu is the kernel's allow-list, not a copy kept here: a repo the
  // worktree manager would refuse must not be selectable. A path configured but
  // missing on disk stays visible (disabled) so the typo is visible too.
  var repoCatalogue = [];

  function renderRepoOptions() {
    var select = document.getElementById('c-repo');
    select.textContent = '';
    var blank = document.createElement('option');
    blank.value = '';
    blank.textContent = '（暂不指定，运行前再填）';
    select.append(blank);
    repoCatalogue.forEach(function (repo) {
      var option = document.createElement('option');
      option.value = repo.path;
      var label = repo.name + (repo.branch ? ' · ' + repo.branch : '');
      if (!repo.exists) label += ' · 路径不存在';
      else if (repo.dirty) label += ' · 有未提交改动';
      option.textContent = label;
      option.disabled = !repo.exists;
      select.append(option);
    });
    var last = localStorage.getItem('zeus_board_repo') || '';
    var usable = repoCatalogue.some(function (repo) { return repo.path === last && repo.exists; });
    if (usable) select.value = last;
    syncRepoHint();
  }

  function syncRepoHint() {
    var hint = document.getElementById('c-repo-hint');
    var chosen = document.getElementById('c-repo').value;
    var repo = repoCatalogue.filter(function (entry) { return entry.path === chosen; })[0];
    // A worktree is cut from HEAD, so uncommitted work in the base repo never
    // reaches the task. Saying it here is cheaper than debugging it later.
    hint.textContent = repo && repo.dirty
      ? '该仓有未提交改动，worktree 从 ' + (repo.branch || 'HEAD') + ' 的 HEAD 拉出，这些改动不会带进去。'
      : '';
  }

  function loadRepoCatalogue() {
    return api('/api/v1/apollo/repos')
      .then(function (data) {
        repoCatalogue = (data && data.repos) || [];
        renderRepoOptions();
      })
      .catch(function (error) {
        repoCatalogue = [];
        renderRepoOptions();
        if (error.message !== 'unauthorized') toast('仓库列表读取失败：' + error.message, true);
      });
  }

  function createTask() {
    var title = document.getElementById('c-title').value.trim();
    var repo = document.getElementById('c-repo').value;
    if (!title) { toast('标题不能为空', true); return; }
    var body = {
      title: title,
      description: document.getElementById('c-desc').value.trim() || undefined,
      acceptance: document.getElementById('c-accept').value.trim() || undefined,
      assignee: createCombo.selected()
        ? '@' + createCombo.selected().type + ':' + createCombo.selected().id
        : undefined
    };
    if (state.orgId) body.organizationId = state.orgId;
    if (repo) body.repo = repo;
    api('/api/v1/board/tasks', { method: 'POST', body: body }).then(function () {
      if (repo) localStorage.setItem('zeus_board_repo', repo);
      document.getElementById('create').classList.add('hidden');
      document.getElementById('c-title').value = '';
      document.getElementById('c-desc').value = '';
      document.getElementById('c-accept').value = '';
      createCombo.reset();
      createCombo.close();
      toast('已创建');
      return loadAll();
    }).catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  document.getElementById('new-btn').addEventListener('click', function () {
    createCombo.reset();
    createCombo.prefer('doubao');
    document.getElementById('create').classList.remove('hidden');
    document.getElementById('c-title').focus();
    // Refreshed on every open: a repo added to the allow-list since the page
    // loaded should be selectable without a reload.
    loadRepoCatalogue();
  });
  document.getElementById('c-repo').addEventListener('change', syncRepoHint);
  document.getElementById('c-cancel').addEventListener('click', function () {
    createCombo.close();
    document.getElementById('create').classList.add('hidden');
  });
  document.getElementById('c-submit').addEventListener('click', createTask);
  document.getElementById('d-close').addEventListener('click', closeDetail);
  document.querySelectorAll('.detail-tab').forEach(function (tabButton) {
    tabButton.addEventListener('click', function () {
      setDetailTab(tabButton.dataset.tab);
    });
  });
  document.getElementById('d-save').addEventListener('click', saveDetail);
  document.getElementById('d-run').addEventListener('click', runDetail);
  document.getElementById('d-sync').addEventListener('click', syncDetail);
  document.getElementById('d-comment-send').addEventListener('click', sendComment);
  document.getElementById('d-comment-input').addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendComment();
    }
  });
  document.getElementById('d-accept-review').addEventListener('click', function () { reviewDetail('accept'); });
  document.getElementById('d-reject-review').addEventListener('click', function () { reviewDetail('reject'); });
  document.getElementById('d-status').addEventListener('change', function () {
    if (!state.detailId) return;
    moveTask(state.detailId, this.value);
  });
  document.getElementById('search').addEventListener('input', function () {
    state.search = this.value;
    render();
  });
  // Escape closes the topmost panel. The detail panel goes through closeDetail
  // so state.detailId is cleared; hiding it alone would let the 8s refresh
  // reopen it.
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (!document.getElementById('detail').classList.contains('hidden')) { closeDetail(); return; }
    var panels = ['agent', 'create'];
    for (var i = 0; i < panels.length; i++) {
      var el = document.getElementById(panels[i]);
      if (el && !el.classList.contains('hidden')) {
        el.classList.add('hidden');
        // The popovers live on <body>, so hiding their dialog does not take the
        // open menu with it.
        assigneeCombo.close();
        createCombo.close();
        return;
      }
    }
  });

  document.getElementById('token-btn').addEventListener('click', showAuth);
  document.getElementById('auth-save').addEventListener('click', function () {
    localStorage.setItem('zeus_board_token', document.getElementById('auth-token').value.trim());
    hideAuth();
    loadAll().catch(function (error) {
      if (error.message !== 'unauthorized') toast(error.message, true);
    });
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      closeDetail();
      document.getElementById('create').classList.add('hidden');
      hideAuth();
    }
  });

  setInterval(function () {
    if (!authed() || state.detailId || document.hidden) return;
    loadAll().catch(function () {});
  }, 8000);

  initOrgScope();
  wireBackLink();

  if (hubAuth) {
    // Hide the token controls: pasting a bearer into localStorage while a
    // session is active would only make the two credentials disagree.
    document.getElementById('token-btn').style.display = 'none';
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (body) {
        if (!body || !body.csrf) { window.location.href = loginUrl(); return; }
        hubCsrf = body.csrf;
        hideAuth();
        loadAll().catch(function (error) {
          if (error.message !== 'unauthorized') toast(error.message, true);
        });
      })
      .catch(function () { showAuth(); });
  } else if (!token()) showAuth();
  else loadAll().catch(function (error) {
    if (error.message !== 'unauthorized') toast(error.message, true);
  });
})();
</script>
</body>
</html>`;
