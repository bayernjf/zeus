/**
 * The scheduled-prompt console.
 *
 * A separate page rather than another panel on the board: the board is a
 * kanban you look at, this is a settings screen you operate. It shares the
 * board's credential handling (hub session or pasted operator token) so a
 * browser that can see cards can also manage what creates them.
 */
import { ZEUS_FAVICON_LINK } from './page-icon.js';
import { readInlineClientScript } from './client-script.js';
const SCHEDULED_CLIENT_SCRIPT = readInlineClientScript('scheduled');

export const SCHEDULED_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title data-en="Scheduled · zeus">定时任务 · zeus</title>
${ZEUS_FAVICON_LINK}
<link rel="stylesheet" href="/zeus-tokens.css">
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100dvh;
    background: var(--bg);
    color: var(--text);
    font: 14px/1.5 var(--sans);
  }
  .top {
    display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
    padding: 14px 22px; border-bottom: 1px solid var(--line);
    background: var(--panel);
    position: sticky; top: 0; z-index: 20;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand .dot {
    width: 32px; height: 32px; border-radius: 10px; flex: none;
    background: var(--panel-2); border: 1px solid var(--line);
    display: flex; align-items: center; justify-content: center;
  }
  .brand .dot::after { content: ""; width: 11px; height: 11px; border-radius: 50%; background: var(--accent); }
  h1 { margin: 0; font-size: 17px; letter-spacing: .2px; }
  .sub { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
  .hint { margin: 6px 0 0; color: var(--muted); font-size: 12px; }
  .nav { display: flex; gap: 4px; margin-left: 8px; }
  .nav a {
    padding: 6px 12px; border-radius: 9px; text-decoration: none;
    color: var(--muted); font-size: 13px; border: 1px solid transparent;
  }
  .nav a:hover { color: var(--text); background: color-mix(in srgb, var(--accent) 10%, transparent); }
  .nav a.active { color: var(--text); background: var(--panel-2); border-color: var(--line); }
  .tools { display: flex; align-items: center; gap: 8px; margin-left: auto; }
  .top.embedded { position: static; padding: 6px 12px 0; border-bottom: 0; background: transparent; justify-content: flex-end; }
  .top.host-toolbar { display: none; }
  .top.embedded .brand, .top.embedded .nav, .top.embedded #token-btn { display: none; }
  .top.embedded .tools { width: 100%; margin-left: 0; justify-content: flex-end; }
  input, select, textarea, button { font: inherit; color: var(--text); }
  input, select, textarea {
    background: var(--panel-2); border: 1px solid var(--control-border); border-radius: var(--radius-md);
    padding: 9px 11px; outline: none; width: 100%;
  }
  input:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
  textarea { resize: vertical; min-height: 96px; }
  button { cursor: pointer; border-radius: var(--radius-md); padding: 9px 14px; border: 1px solid var(--control-border); background: var(--panel-2); }
  button:hover { border-color: var(--accent); }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible, [role="button"]:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring); outline-offset: var(--focus-ring-offset);
  }
  button.primary { background: var(--btn-primary-bg); border-color: var(--btn-primary-line); color: var(--text); font-weight: 600; }
  button.ghost { background: transparent; }
  button.danger { color: var(--btn-danger-text); border-color: var(--btn-danger-line); background: color-mix(in srgb, var(--bad) 10%, transparent); }
  button.danger:hover { border-color: var(--bad); color: var(--bad); background: color-mix(in srgb, var(--bad) 16%, transparent); }
  button:disabled { opacity: .5; cursor: default; }
  main { max-width: 1080px; margin: 0 auto; padding: 18px 22px 80px; }
  .lede { color: var(--muted); font-size: 13px; margin: 0 0 18px; }
  .lede code { background: var(--panel-2); padding: 2px 6px; border-radius: 6px; font-size: 12px; }
  .row {
    display: flex; gap: 18px; align-items: flex-start;
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-lg);
    padding: 16px 18px; margin-bottom: 12px;
  }
  .row.off { opacity: .62; }
  .row-main { flex: 1; min-width: 0; }
  .row-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .row-title { font-size: 15px; font-weight: 600; }
  .unread {
    display: inline-block; width: 7px; height: 7px; border-radius: 50%;
    background: var(--accent); margin-right: 7px; vertical-align: 2px;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent);
  }
  .badge {
    font-size: 12px; padding: 2px 8px; border-radius: 999px;
    border: 1px solid var(--line); color: var(--muted);
  }
  .badge.on { color: var(--ok); border-color: var(--st-ok-line); background: color-mix(in srgb, var(--ok) 12%, transparent); }
  .badge.pause { color: var(--warn); border-color: var(--st-warn-line); background: color-mix(in srgb, var(--warn) 12%, transparent); }
  .badge.pending { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .badge.failing { color: var(--bad); border-color: var(--st-bad-line); background: color-mix(in srgb, var(--bad) 12%, transparent); }
  .row-prompt { color: var(--muted); font-size: 13px; margin: 8px 0 10px; white-space: pre-wrap; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
  .row-meta { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .row-meta b { color: var(--text); font-weight: 500; }
  .row-last { margin-top: 10px; font-size: 12px; color: var(--muted); }
  .row-last a { color: var(--accent); cursor: pointer; text-decoration: none; border-bottom: 1px dashed color-mix(in srgb, var(--accent) 55%, transparent); display: inline-flex; align-items: center; min-height: 32px; padding: 0 4px; }
  .row-last .err { color: var(--bad); }
  .row-last .running { color: var(--accent); }
  .run .running { color: var(--accent); font-size: 12px; }
  .row-actions { display: flex; flex-direction: column; gap: 6px; flex: none; width: 136px; }
  .row-actions button { padding: 8px 12px; font-size: 13px; white-space: nowrap; }
  .row-actions button.danger { margin-top: 0; }
  .row-more { position: relative; }
  .row-more summary { list-style: none; display: flex; align-items: center; justify-content: center; padding: 8px 12px; font-size: 13px; border: 1px solid var(--control-border); border-radius: var(--radius-md); background: var(--panel-2); cursor: pointer; white-space: nowrap; }
  .row-more summary::-webkit-details-marker { display: none; }
  .row-more summary:hover { border-color: var(--accent); }
  .row-more-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 15; min-width: 148px; display: flex; flex-direction: column; gap: 4px; padding: 6px; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-md); box-shadow: 0 12px 32px var(--shadow); }
  .row-more-menu button { width: 100%; text-align: left; }
  .empty {
    border: 1px dashed var(--line); border-radius: var(--radius-lg); padding: 40px 24px;
    text-align: center; color: var(--muted);
  }
  .empty.hidden { display: none; }
  .overlay {
    position: fixed; inset: 0; background: var(--mask-bg); backdrop-filter: blur(6px);
    display: flex; align-items: flex-start; justify-content: center; padding: 5vh 16px; z-index: 50;
    overflow: auto;
  }
  .overlay.hidden { display: none; }
  /* The result pane opens on top of the history drawer: viewing a run from
     history must leave the copy button clickable. */
  #result { z-index: 60; }
  .modal {
    width: min(680px, 100%); background: var(--panel); border: 1px solid var(--line);
    border-radius: var(--radius-lg); padding: 22px; box-shadow: 0 24px 64px var(--shadow);
  }
  .modal.wide { width: min(1180px, 100%); }
  .modal h2 { margin: 0 0 6px; font-size: 17px; }
  .hint { margin: 0 0 16px; color: var(--muted); font-size: 12px; }
  .field { margin-bottom: 14px; }
  .field > label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
  .grid2 { display: flex; gap: 12px; }
  .grid2 > .field { flex: 1; }
  .days { display: flex; gap: 6px; flex-wrap: wrap; }
  .day {
    padding: 7px 11px; border-radius: 9px; border: 1px solid var(--control-border);
    background: transparent; font-size: 13px; color: var(--muted);
  }
  .day[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 16%, transparent); border-color: var(--accent); color: var(--text); }
  .actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 18px; }
  .error { color: var(--bad); font-size: 12px; min-height: 16px; margin: 0 0 12px; }
  .error:not(:empty) { padding: 8px 10px; border: 1px solid var(--st-bad-line); border-radius: var(--radius-md); background: color-mix(in srgb, var(--bad) 10%, transparent); }
  #editor [aria-invalid="true"] { border-color: var(--bad); }
  #editor { align-items: center; overflow: hidden; }
  #editor .editor-modal { width: min(680px, 100%); max-height: calc(100dvh - 10vh - 4px); padding: 0; display: flex; flex-direction: column; overflow: hidden; }
  #editor .editor-head { flex: none; padding: 22px 22px 0; }
  #editor .editor-head .hint { margin-bottom: 12px; }
  /* The trigger switch hides the clock fields; an explicit rule keeps the
     attribute from being overridden by any future display declaration. */
  #e-when[hidden], #e-event-field[hidden], #e-webhook-field[hidden], #e-dom-field[hidden],
  #e-interval-field[hidden], #e-cron-field[hidden], #e-time-field[hidden], #e-holidays-field[hidden] { display: none; }
  #editor .editor-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 22px 6px; }
  #editor .editor-modal > .actions { flex: none; margin-top: 0; padding: 12px 22px 18px; border-top: 1px solid var(--line-soft); background: var(--panel); }
  .pre {
    background: var(--code-bg); border: 1px solid var(--line); border-radius: var(--radius-md);
    padding: 12px; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;
    white-space: pre-wrap; word-break: break-word; max-height: 46vh; overflow: auto;
  }
  #r-body { font: 13px/1.75 -apple-system, "PingFang SC", system-ui, sans-serif; white-space: normal; }
  #r-body p { margin: 0 0 10px; }
  #r-body h1, #r-body h2, #r-body h3 { font-size: 14px; margin: 14px 0 8px; }
  #r-body table { border-collapse: collapse; width: max-content; min-width: 100%; margin: 6px 0 12px; }
  #r-body th, #r-body td { border: 1px solid var(--line); padding: 6px 9px; text-align: left; vertical-align: top; }
  #r-body th { background: color-mix(in srgb, var(--accent) 12%, transparent); font-weight: 600; }
  #r-body code { background: var(--code-bg); border-radius: 4px; padding: 1px 5px; font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  #r-body ul, #r-body ol { margin: 0 0 10px; padding-left: 20px; }
  .toast {
    position: fixed; left: 50%; bottom: 28px; transform: translate(-50%, 20px);
    background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--radius-md);
    padding: 10px 16px; font-size: 13px; opacity: 0; pointer-events: none;
    transition: all .18s ease; z-index: 90; max-width: 80vw;
  }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }
  .nl { display: flex; gap: 8px; }
  .nl input { flex: 1; }
  .nl button { flex: none; white-space: nowrap; }
  .runs { display: flex; flex-direction: column; gap: 8px; max-height: 54vh; overflow: auto; }
  .run { display: flex; gap: 10px; align-items: baseline; font-size: 13px; border-bottom: 1px dashed var(--line); padding-bottom: 8px; }
  .run .when { color: var(--muted); flex: none; width: 156px; }
  .run .tag { font-size: 12px; border: 1px solid var(--line); border-radius: 999px; padding: 1px 7px; color: var(--muted); flex: none; }
  .run .tag.manual { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
  .run .tag.webhook { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
  .run a { color: var(--accent); cursor: pointer; }
  .run .err { color: var(--bad); }
  .deliveries-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--muted); letter-spacing: .04em; }
  .deliveries-head .d-cancel-all, .run .d-cancel { padding: 3px 9px; font-size: 12px; line-height: 1.4; border-radius: 999px; }
  .run .d-cancel { margin-left: auto; }
  .run.delivery { flex-wrap: wrap; row-gap: 2px; }
  .run .tag.d-running { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
  .run .tag.d-done { color: var(--done); border-color: color-mix(in srgb, var(--done) 45%, transparent); }
  .run .tag.d-failed, .run .tag.d-dropped { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
  .run .tag.d-cancelled { color: var(--muted); border-style: dashed; }
  .run .d-due, .run .d-attempts { color: var(--muted); font-size: 12px; }
  .runs .none { color: var(--muted); font-size: 13px; }
  .toast.err { border-color: var(--st-bad-line); color: var(--btn-danger-text); }
  .filters { display: flex; flex-direction: column; gap: 8px; margin: 0 0 14px; }
  .filters.hidden { display: none; }
  .filter-line { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .filter-label { font-size: 12px; color: var(--muted); flex: none; width: 30px; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip {
    padding: 4px 10px; border-radius: 999px; border: 1px solid var(--control-border);
    background: transparent; font-size: 12px; color: var(--muted); cursor: pointer;
  }
  .chip[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 16%, transparent); border-color: var(--accent); color: var(--text); }
  .group-head {
    margin: 18px 0 8px; font-size: 12px; color: var(--muted); letter-spacing: .04em;
    display: flex; align-items: baseline; gap: 8px;
  }
  .group-head b { color: var(--text); font-size: 13px; font-weight: 600; letter-spacing: 0; }
  .group-head:first-child { margin-top: 0; }
  .group-badge {
    font-size: 12px; border: 1px solid var(--line); border-radius: 999px;
    padding: 1px 8px; color: var(--accent); border-color: color-mix(in srgb, var(--accent) 40%, transparent); flex: none;
  }
  .tag { font-size: 12px; color: var(--muted); opacity: .9; }
  .check { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; color: var(--muted); cursor: pointer; }
  .check input { margin-top: 2px; }

  @media (max-width: 640px) {
    .top { padding: 10px 12px; gap: 8px; }
    main { padding: 16px 12px 64px; }
    .lede { font-size: 12px; line-height: 1.55; margin-bottom: 10px; }
    .row { flex-direction: column; gap: 10px; padding: 14px; }
    .row-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(88px, 1fr)); gap: var(--touch-target-gap); width: 100%; }
    .row-actions button, .row-more summary { width: 100%; min-width: 0; min-height: var(--touch-target-size); white-space: normal; }
    .row-more { min-width: 0; }
    .row-more summary { width: 100%; }
    .row-more-menu { left: 0; right: 0; min-width: 0; }
    .row-more-menu button { min-height: 44px; }
    .top.embedded { padding: 8px 10px; border-bottom: 0; }
    .top.embedded .tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; width: 100%; align-items: center; }
    .top.embedded #org-select { width: 100% !important; max-width: none; }
    .top.embedded #new-btn { width: auto; min-height: 44px; padding: 8px 12px; white-space: nowrap; }
    .row-last a { display: inline-flex; align-items: center; min-height: 44px; }
    .grid2 { flex-direction: column; gap: 0; }
    .overlay { padding: 16px 10px; }
    .modal { padding: 16px; }
    #editor { align-items: center; }
    #editor .editor-modal { max-height: calc(100dvh - 32px); }
    #editor .editor-head { padding: 16px 16px 0; }
    #editor .editor-scroll { padding: 0 16px 4px; }
    #editor .editor-modal > .actions { padding: 10px 16px 14px; }
    .days { gap: var(--touch-target-gap); }
    .day { min-width: 44px; min-height: 44px; padding: 7px 0; }
    .check { min-height: 44px; align-items: center; }
    .check input[type=checkbox] { width: 18px; height: 18px; min-height: 0; }
    button, input:not([type=checkbox]), select { min-height: 44px; }
    textarea { min-height: 96px; }
    input, select, textarea { font-size: 16px; }
    .check input[type=checkbox] { min-height: 0; }
    .actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--touch-target-gap); }
    .actions > :only-child { grid-column: 1 / -1; }
    .actions .btn, .actions button { width: 100%; min-width: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  }
</style>
</head>
<body>
<header class="top">
  <div class="brand">
    <span class="dot"></span>
    <div>
      <h1 data-en="zeus · Scheduled">zeus · 定时任务</h1>
      <p class="sub" data-en="Runs answer on schedule · answers are saved here">到点让运行时回答 · 答案存在这里，随点随看</p>
    </div>
  </div>
  <nav class="nav">
    <a href="/board" data-en="Project board">项目看板</a>
    <a href="/scheduled" class="active" data-en="Scheduled">定时任务</a>
  </nav>
  <div class="tools">
    <select id="org-select" style="width:auto" hidden></select>
    <button id="token-btn" class="ghost" data-en="Set token">设置令牌</button>
    <button id="new-btn" class="primary" data-en="＋ New scheduled task">＋ 新建定时任务</button>
  </div>
</header>

<main>
  <p class="lede" data-en-html="Each scheduled task = a time + an instruction + a runtime. When due, zeus asks the runtime to answer the instruction and stores the answer here for reading. No board card, no approval, no repository. The separate goal scheduler (API-only, no console; org tasks that go through dispatch and review gates) is not this page; the two share no state.">每条定时任务 = 一个时间 + 一段指令 + 一个运行时。到点后 zeus 直接让运行时回答这条指令，
    答案就存在这里，点开即可读全文。不建看板卡、不进审批、不占仓库。另一套定时——组织「目标」（仅有 API、没有控制台；由组织调度器按 UTC 窗口建 org 任务并走派单与门禁）——不在这页，两者互不相通。</p>
  <section id="filters" class="filters hidden">
    <div class="filter-line"><span class="filter-label" data-en="Group">分组</span><div class="chips" id="group-chips"></div></div>
    <div class="filter-line"><span class="filter-label" data-en="Tag">标签</span><div class="chips" id="tag-chips"></div></div>
  </section>
  <section id="list"></section>
  <div id="empty" class="empty hidden" data-en-html="No scheduled tasks yet. Click 「＋ New scheduled task」 at the top right, for example:<br>「Every day at 20:00, list 10 common English words for the tech workplace with example sentences」.">还没有定时任务。点右上角「＋ 新建定时任务」，例如：<br>「每天晚上 20:00 列出 10 个计算机行业职场常见英语单词及例句」。</div>
  <div id="no-match" class="empty hidden" data-en="No scheduled tasks match the current group / tag.">当前分组 / 标签下没有匹配的定时任务。</div>
</main>

<div id="toast" class="toast" role="status" aria-live="polite"></div>

<div id="auth" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="auth-title">
  <div class="modal">
    <h2 id="auth-title" data-en="Connect to zeus">连接 zeus</h2>
    <p class="hint" data-en="Enter the zeus operator token (ZEUS_INTERNAL_TOKEN). It is stored only in this browser and shared with the board.">输入 zeus 的 operator 令牌（ZEUS_INTERNAL_TOKEN）。令牌只保存在本机浏览器，与看板共用。</p>
    <div class="field"><label for="auth-token">Bearer token</label><input id="auth-token" type="password" placeholder="token"></div>
    <div class="actions"><button id="auth-save" class="primary" data-en="Connect">连接</button></div>
  </div>
</div>

<div id="editor" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="e-heading">
  <div class="modal editor-modal">
    <div class="editor-head">
      <h2 id="e-heading">新建定时任务</h2>
      <p class="hint" data-en="Times use the wall clock of the chosen timezone; missed runs while offline are not backfilled.">时间是本时区的墙上时间；进程当时不在线不会补跑。</p>
    </div>
    <div class="editor-scroll">
    <div class="error" id="e-error" role="alert" aria-live="assertive"></div>
    <div class="field"><label for="e-name" data-en="Name">名称</label><input id="e-name" placeholder="每日职场英语单词" data-en-ph="Daily workplace English words"></div>
    <div class="field"><label for="e-prompt" data-en="Instruction for the Agent">给 Agent 的指令</label><textarea id="e-prompt" placeholder="列出 10 个计算机行业职场中最常见的英语单词…" data-en-ph="List the 10 most common English words in the tech workplace…"></textarea></div>
    <div class="grid2">
      <div class="field"><label for="e-group" data-en="Group (optional)">分组（可选）</label><input id="e-group" placeholder="例如：学习 / 工作 / 周报" data-en-ph="e.g. Learning / Work / Weekly"></div>
      <div class="field"><label for="e-tags" data-en="Tags (optional, comma-separated)">标签（可选，逗号分隔）</label><input id="e-tags" placeholder="例如：英语, 每日" data-en-ph="e.g. English, daily"></div>
    </div>
    <div class="field">
      <label for="e-trigger" data-en="Trigger">触发方式</label>
      <select id="e-trigger">
        <option value="schedule" data-en="At a time (daily / weekly)">定时（按时间）</option>
        <option value="event" data-en="On an event">事件（按事件）</option>
        <option value="webhook" data-en="On an inbound webhook">Webhook（外部调用）</option>
      </select>
    </div>
    <div class="field" id="e-event-field" hidden>
      <label for="e-event" data-en="Event">事件</label>
      <select id="e-event"></select>
      <p class="hint" id="e-event-hint"></p>
    </div>
    <div class="field" id="e-webhook-field" hidden>
      <label for="e-webhook-url" data-en="Webhook URL">Webhook 地址</label>
      <input id="e-webhook-url" readonly placeholder="保存后生成">
      <p class="hint" data-en="POST JSON to this URL with X-Zeus-Scheduled-Webhook-Token and a required Idempotency-Key header. Body is optional: {&quot;summary&quot;: &quot;…&quot;, &quot;details&quot;: {&quot;repo&quot;: &quot;…&quot;}}.">向该地址 POST JSON，带请求头 X-Zeus-Scheduled-Webhook-Token 与必填的 Idempotency-Key。请求体可选：{&quot;summary&quot;: &quot;…&quot;, &quot;details&quot;: {&quot;repo&quot;: &quot;…&quot;}}。</p>
    </div>
    <div id="e-when">
    <div class="field">
      <label for="e-nl" data-en="Describe the time in one sentence (optional, fills time and repeat below)">用一句话说时间（可选，会回填下面的时间与重复）</label>
      <div class="nl">
        <input id="e-nl" aria-label="用一句话说时间" data-en-aria="Describe the time in one sentence" placeholder="每天晚上八点 / 工作日早上 9:00 / 每周一三五 20:00 / 每月 1 号 9:00 / 每隔 30 分钟 / 纽约时间早上 9 点" data-en-ph="Every day at 8pm / Weekdays at 9:00 / Mon Wed Fri 20:00 / Monthly on the 1st at 9:00 / Every 30 minutes / 9am New York time">
        <button type="button" id="e-nl-parse" data-en="Parse">解析</button>
      </div>
    </div>
    <div class="grid2">
      <div class="field" id="e-time-field"><label for="e-time" data-en="Time">时间</label><input id="e-time" type="time" value="20:00" step="60"></div>
      <div class="field">
        <label for="e-tz" data-en="Timezone">时区</label>
        <select id="e-tz">
          <option value="Asia/Shanghai" data-en="Asia/Shanghai (Beijing)">Asia/Shanghai（北京）</option>
          <option value="Asia/Tokyo" data-en="Asia/Tokyo (Tokyo)">Asia/Tokyo（东京）</option>
          <option value="Asia/Singapore" data-en="Asia/Singapore (Singapore)">Asia/Singapore（新加坡）</option>
          <option value="Europe/London" data-en="Europe/London (London)">Europe/London（伦敦）</option>
          <option value="America/New_York" data-en="America/New_York (New York)">America/New_York（纽约）</option>
          <option value="America/Los_Angeles" data-en="America/Los_Angeles (Los Angeles)">America/Los_Angeles（洛杉矶）</option>
          <option value="UTC">UTC</option>
        </select>
      </div>
    </div>
    <div class="field">
      <label data-en="Repeat">重复</label>
      <div class="days">
        <button type="button" class="day" id="e-daily" aria-pressed="true" data-en="Daily">每天</button>
        <button type="button" class="day" id="e-monthly" aria-pressed="false" data-en="Monthly">每月</button>
        <button type="button" class="day" id="e-interval" aria-pressed="false" data-en="Interval">按间隔</button>
        <button type="button" class="day" id="e-cron" aria-pressed="false" data-en="Cron">Cron</button>
        <button type="button" class="day" data-day="1" data-en="Mon">一</button>
        <button type="button" class="day" data-day="2" data-en="Tue">二</button>
        <button type="button" class="day" data-day="3" data-en="Wed">三</button>
        <button type="button" class="day" data-day="4" data-en="Thu">四</button>
        <button type="button" class="day" data-day="5" data-en="Fri">五</button>
        <button type="button" class="day" data-day="6" data-en="Sat">六</button>
        <button type="button" class="day" data-day="7" data-en="Sun">日</button>
      </div>
    </div>
    <div class="field" id="e-dom-field" hidden>
      <label for="e-dom" data-en="Day of month">每月几号</label>
      <select id="e-dom">
          <option value="1">1</option>
          <option value="2">2</option>
          <option value="3">3</option>
          <option value="4">4</option>
          <option value="5">5</option>
          <option value="6">6</option>
          <option value="7">7</option>
          <option value="8">8</option>
          <option value="9">9</option>
          <option value="10">10</option>
          <option value="11">11</option>
          <option value="12">12</option>
          <option value="13">13</option>
          <option value="14">14</option>
          <option value="15">15</option>
          <option value="16">16</option>
          <option value="17">17</option>
          <option value="18">18</option>
          <option value="19">19</option>
          <option value="20">20</option>
          <option value="21">21</option>
          <option value="22">22</option>
          <option value="23">23</option>
          <option value="24">24</option>
          <option value="25">25</option>
          <option value="26">26</option>
          <option value="27">27</option>
          <option value="28">28</option>
          <option value="29">29</option>
          <option value="30">30</option>
          <option value="31">31</option>
      </select>
    </div>
    <div class="field" id="e-interval-field" hidden>
      <label for="e-interval-minutes" data-en="Repeat every">按间隔重复</label>
      <select id="e-interval-minutes">
        <option value="5" data-en="Every 5 minutes">每 5 分钟</option>
        <option value="10" data-en="Every 10 minutes">每 10 分钟</option>
        <option value="15" data-en="Every 15 minutes">每 15 分钟</option>
        <option value="30" data-en="Every 30 minutes">每 30 分钟</option>
        <option value="60" data-en="Every hour">每 1 小时</option>
        <option value="120" data-en="Every 2 hours">每 2 小时</option>
        <option value="180" data-en="Every 3 hours">每 3 小时</option>
        <option value="360" data-en="Every 6 hours">每 6 小时</option>
        <option value="720" data-en="Every 12 hours">每 12 小时</option>
      </select>
    </div>
    <div class="field" id="e-cron-field" hidden>
      <label for="e-cron-expr" data-en="Cron expression (5 fields)">Cron 表达式（5 段）</label>
      <input id="e-cron-expr" type="text" placeholder="0 9 * * 1-5" spellcheck="false" autocomplete="off">
      <p class="hint" data-en="minute hour day-of-month month day-of-week, e.g. 0 9 * * 1-5 = 09:00 Mon–Fri; evaluated in the timezone above">分 时 日 月 周，例如 0 9 * * 1-5 = 周一至周五 09:00；按上面的时区计算</p>
    </div>
    <div class="field" id="e-holidays-field">
      <label class="check"><input type="checkbox" id="e-holidays"> <span data-en="Skip Chinese public holidays (follows the State Council calendar: no run on holidays, runs on make-up workdays)">跳过中国法定节假日（按国务院放假安排：放假日不跑，调休补班日照常跑）</span></label>
    </div>
    </div>
    <div class="field">
      <label for="e-runtime" data-en="Runtime (who answers)">运行时（谁来回答）</label>
      <select id="e-runtime"></select>
    </div>
    </div>
    <div class="actions">
      <button id="e-cancel" class="ghost" data-en="Cancel">取消</button>
      <button id="e-save" class="primary" data-en="Save">保存</button>
    </div>
  </div>
</div>

<div id="result" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="r-heading">
  <div class="modal wide">
    <h2 id="r-heading" data-en="Run result">运行结果</h2>
    <p class="hint" id="r-meta"></p>
    <div class="pre" id="r-body" data-en="Loading…">加载中…</div>
    <div class="actions">
      <button id="r-copy" class="ghost" style="margin-right:auto" data-en="Copy all">复制全文</button>
      <button id="r-export" class="ghost" data-en="Download .md">下载 .md</button>
      <button id="r-retry" class="ghost" hidden>换 doubao 重跑</button>
      <button id="r-close" class="ghost" data-en="Close">关闭</button>
    </div>
  </div>
</div>

<div id="history" class="overlay hidden" role="dialog" aria-modal="true" aria-labelledby="h-heading">
  <div class="modal wide">
    <h2 id="h-heading">运行历史</h2>
    <p class="hint" id="h-meta" data-en="Latest 20 runs · scheduled and manual runs are both recorded here">最近 20 次触发 · 定时与手动都记在这里</p>
    <div class="runs" id="h-body" data-en="Loading…">加载中…</div>
    <div class="actions"><button id="h-close" class="ghost" data-en="Close">关闭</button></div>
  </div>
</div>

<div id="confirm" class="overlay hidden" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body">
  <div class="modal" style="width:min(440px,100%)">
    <h2 id="confirm-title" data-en="Delete scheduled task">删除定时任务</h2>
    <p class="hint" id="confirm-body"></p>
    <div class="actions">
      <button id="confirm-cancel" class="ghost" data-en="Cancel">取消</button>
      <button id="confirm-ok" class="primary" data-en="Delete">删除</button>
    </div>
  </div>
</div>

<script>${SCHEDULED_CLIENT_SCRIPT}
</script>
</body>
</html>`;