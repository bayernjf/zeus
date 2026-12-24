/**
 * The scheduled-prompt console.
 *
 * A separate page rather than another panel on the board: the board is a
 * kanban you look at, this is a settings screen you operate. It shares the
 * board's credential handling (hub session or pasted operator token) so a
 * browser that can see cards can also manage what creates them.
 */
import { ZEUS_FAVICON_LINK } from './page-icon.js';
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
  #e-when[hidden], #e-event-field[hidden], #e-webhook-field[hidden] { display: none; }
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
    .row-actions { flex-direction: row; flex-wrap: wrap; width: 100%; }
    .row-actions button, .row-more summary { flex: 1 1 auto; min-height: 44px; }
    .row-more { flex: 1 1 auto; }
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
    .days { gap: 4px; }
    .day { min-width: 44px; min-height: 44px; padding: 7px 0; }
    .check { min-height: 44px; align-items: center; }
    .check input[type=checkbox] { width: 18px; height: 18px; min-height: 0; }
    button, input:not([type=checkbox]), select { min-height: 44px; }
    textarea { min-height: 96px; }
    input, select, textarea { font-size: 16px; }
    .check input[type=checkbox] { min-height: 0; }
    .actions .btn, .actions button { flex: 1 1 auto; }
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
  <p class="lede" data-en-html="Each scheduled task = a time + an instruction + a runtime. When due, zeus asks the runtime to answer the instruction and stores the answer here for reading. No board card, no approval, no repository.">每条定时任务 = 一个时间 + 一段指令 + 一个运行时。到点后 zeus 直接让运行时回答这条指令，
    答案就存在这里，点开即可读全文。不建看板卡、不进审批、不占仓库。</p>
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
        <input id="e-nl" aria-label="用一句话说时间" data-en-aria="Describe the time in one sentence" placeholder="每天晚上八点 / 工作日早上 9:00 / 每周一三五 20:00 / 纽约时间早上 9 点" data-en-ph="Every day at 8pm / Weekdays at 9:00 / Mon Wed Fri 20:00 / 9am New York time">
        <button type="button" id="e-nl-parse" data-en="Parse">解析</button>
      </div>
    </div>
    <div class="grid2">
      <div class="field"><label for="e-time" data-en="Time">时间</label><input id="e-time" type="time" value="20:00" step="60"></div>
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
        <button type="button" class="day" data-day="1" data-en="Mon">一</button>
        <button type="button" class="day" data-day="2" data-en="Tue">二</button>
        <button type="button" class="day" data-day="3" data-en="Wed">三</button>
        <button type="button" class="day" data-day="4" data-en="Thu">四</button>
        <button type="button" class="day" data-day="5" data-en="Fri">五</button>
        <button type="button" class="day" data-day="6" data-en="Sat">六</button>
        <button type="button" class="day" data-day="7" data-en="Sun">日</button>
      </div>
    </div>
    <div class="field">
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

<script>
(function () {
  function applyTheme(th) { if (th === 'light' || th === 'dark') document.documentElement.dataset.theme = th; }
  try { applyTheme(new URLSearchParams(location.search).get('theme')); } catch (e) {}
  try { if (window.parent && window.parent !== window) applyTheme(window.parent.document.documentElement.dataset.theme); } catch (e) {}
  function setPageLang(lang) {
    var next = lang === 'en' ? 'en' : 'zh-CN';
    window.__ZEUS_PAGE_LANG__ = next;
    document.documentElement.lang = next;
    if (window.__ZEUS_ON_LANG__) window.__ZEUS_ON_LANG__(next);
  }
  window.addEventListener('message', function (ev) {
    if (ev.origin !== location.origin || !ev.data) return;
    if (ev.data.type === 'zeus-theme') applyTheme(ev.data.theme);
    if (ev.data.type === 'zeus-lang') setPageLang(ev.data.lang);
  });
  try {
    if (window.parent && window.parent !== window) {
      applyTheme(window.parent.document.documentElement.dataset.theme);
      setPageLang(window.parent.document.documentElement.lang === 'en' ? 'en' : 'zh-CN');
    }
  } catch (e) {}
})();
(function () {
  /* 被看板以 ?embed=1 嵌进“定时任务”视图时，收掉自己的页头与菜单——
     标题与切换由宿主面板提供，这里只留内容，避免两层导航。
     当宿主用 ?embed=1&hostToolbar=1 接管工具条时，整条 iframe 页头都隐藏，
     组织选择与新建按钮由宿主 Topbar 通过 postMessage 双向同步。 */
  var bootParams = new URLSearchParams(location.search);
  var hostToolbar = bootParams.has('embed') && bootParams.has('hostToolbar');
  if (bootParams.has('embed')) {
    var top = document.querySelector('header.top');
    if (top) top.classList.add(hostToolbar ? 'host-toolbar' : 'embedded');
  }
  var WEEK = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  var state = {
    prompts: [],
    runtimes: [],
    events: [],
    runs: [],
    orgs: Array.isArray(window.__ZEUS_BOARD_ORGS__) ? window.__ZEUS_BOARD_ORGS__ : [],
    orgId: '',
    editingId: null,
    days: [],
    daily: true,
    groupFilter: '',
    tagFilter: '',
    seen: {},
    historyId: null,
    currentOutput: '',
    currentPromptId: null,
    currentRunId: null
  };
  var hubAuth = !!window.__ZEUS_HUB_AUTH__;
  var editorReturnFocus = null;
  var historyReturnFocus = null;
  var historyReturnId = null;
  var resultReturnFocus = null;
  var resultReturnId = null;
  var hubCsrf = '';
  var toastTimer = null;
  var pageLang = window.__ZEUS_PAGE_LANG__ === 'en' ? 'en' : 'zh-CN';
  function T(zh, en) { return pageLang === 'en' ? en : zh; }
  function translateStatic() {
    var en = pageLang === 'en';
    document.querySelectorAll('[data-en]').forEach(function (el) {
      if (!el.hasAttribute('data-zh')) el.setAttribute('data-zh', el.textContent);
      el.textContent = en ? el.getAttribute('data-en') : el.getAttribute('data-zh');
    });
    document.querySelectorAll('[data-en-ph]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-ph')) el.setAttribute('data-zh-ph', el.getAttribute('placeholder') || '');
      el.setAttribute('placeholder', en ? el.getAttribute('data-en-ph') : el.getAttribute('data-zh-ph'));
    });
    document.querySelectorAll('[data-en-aria]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-aria')) el.setAttribute('data-zh-aria', el.getAttribute('aria-label') || '');
      el.setAttribute('aria-label', en ? el.getAttribute('data-en-aria') : el.getAttribute('data-zh-aria'));
    });
    document.querySelectorAll('[data-en-html]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-html')) el.setAttribute('data-zh-html', el.innerHTML);
      el.innerHTML = en ? el.getAttribute('data-en-html') : el.getAttribute('data-zh-html');
    });
    document.title = T('定时任务 · zeus', 'Scheduled · zeus');
  }
  function applyPageLanguage(next) {
    pageLang = next === 'en' ? 'en' : 'zh-CN';
    document.documentElement.lang = pageLang;
    translateStatic();
    var heading = document.getElementById('e-heading');
    if (heading) heading.textContent = state.editingId ? T('编辑定时任务', 'Edit scheduled task') : T('新建定时任务', 'New scheduled task');
    if (state.prompts.length) render();
    postHostToolbar();
  }
  window.__ZEUS_ON_LANG__ = applyPageLanguage;

  var SEEN_KEY = 'zeus_sched_seen';
  function loadSeen() {
    try {
      var raw = localStorage.getItem(SEEN_KEY);
      state.seen = raw ? (JSON.parse(raw) || {}) : {};
    } catch (e) { state.seen = {}; }
  }
  function markSeen(prompt) {
    if (!prompt || !prompt.lastFiredAt) return;
    if (state.seen[prompt.id] === prompt.lastFiredAt) return;
    state.seen[prompt.id] = prompt.lastFiredAt;
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(state.seen)); } catch (e) { /* private mode */ }
  }
  function hasUnread(prompt) {
    return !!(prompt.lastFiredAt && state.seen[prompt.id] !== prompt.lastFiredAt);
  }

  function token() { return window.__ZEUS_PAGE_TOKEN__ || localStorage.getItem('zeus_board_token') || ''; }
  function authed() { return hubAuth ? !!hubCsrf : !!token(); }
  function loginUrl() { return '/auth/model-hub/login?return_to=' + encodeURIComponent('/scheduled'); }
  function orgQuery() { return state.orgId ? '?organizationId=' + encodeURIComponent(state.orgId) : ''; }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(message, isError) {
    var el = document.getElementById('toast');
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 3800);
  }
  var confirmResolve = null;
  function confirmDialog(message, options) {
    var o = options || {};
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      document.getElementById('confirm-title').textContent = o.title || T('删除定时任务', 'Delete scheduled task');
      document.getElementById('confirm-ok').textContent = o.confirmLabel || T('删除', 'Delete');
      document.getElementById('confirm-body').textContent = message;
      document.getElementById('confirm').classList.remove('hidden');
      document.getElementById('confirm-cancel').focus();
    });
  }
  function closeConfirm(result) {
    var box = document.getElementById('confirm');
    if (box.classList.contains('hidden')) return;
    box.classList.add('hidden');
    var resolve = confirmResolve;
    confirmResolve = null;
    if (resolve) resolve(result);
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
      if (hubCsrf) headers['x-zeus-csrf'] = hubCsrf;
    } else {
      headers.authorization = 'Bearer ' + token();
    }
    return fetch(path, {
      method: options.method || 'GET',
      headers: headers,
      body: (options.method && options.method !== 'GET') ? JSON.stringify(options.body || {}) : undefined
    }).then(function (res) {
      if (res.status === 401) {
        if (hubAuth) { window.location.href = loginUrl(); throw new Error('unauthorized'); }
        showAuth(); throw new Error('unauthorized');
      }
      if (res.status === 204) return {};
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) throw new Error(body.message || ('HTTP ' + res.status));
        return body;
      });
    });
  }

  // Wall clock in the prompt's own zone: "20:00" means the zone the operator
  // picked, not whatever this browser happens to be set to.
  function fmtInZone(iso, timezone) {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat(pageLang === 'en' ? 'en-US' : 'zh-CN', {
        timeZone: timezone || 'Asia/Shanghai',
        month: '2-digit', day: '2-digit', weekday: 'short',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).format(new Date(iso));
    } catch (error) {
      return new Date(iso).toLocaleString();
    }
  }
  function timeLabel(p) {
    // An event prompt has no wall clock; its label is the event it waits for.
    if (p.triggerKind === 'event') return T('事件 · ', 'Event · ') + eventLabel(p.eventName);
    if (p.triggerKind === 'webhook') return T('Webhook', 'Webhook');
    var hh = String(p.hourLocal).padStart(2, '0');
    var mm = String(p.minuteLocal).padStart(2, '0');
    var days = p.weekdays || [];
    var weekdays = pageLang === 'en' ? ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : WEEK;
    var base = !days.length
      ? T('每天 ', 'Daily ') + hh + ':' + mm
      : days.map(function (d) { return weekdays[d]; }).join('/') + ' ' + hh + ':' + mm;
    return p.skipHolidays ? base + T(' · 跳过法定节假日', ' · skips public holidays') : base;
  }
  function parseTagsInput(raw) {
    return String(raw || '').split(/[,，]/).map(function (item) { return item.trim(); })
      .filter(function (item) { return item.length > 0; });
  }
  // The catalog is server-owned; the page only remembers which name is which.
  function eventLabel(name) {
    var found = state.events.filter(function (event) { return event.name === name; })[0];
    if (found) return found.label;
    return name || T('事件', 'event');
  }
  function fillEventOptions(selected) {
    var select = document.getElementById('e-event');
    select.textContent = '';
    state.events.forEach(function (event) {
      var option = document.createElement('option');
      option.value = event.name;
      option.textContent = event.label;
      select.append(option);
    });
    if (selected && Array.prototype.some.call(select.options, function (opt) { return opt.value === selected; })) {
      select.value = selected;
    }
    updateEventHint();
  }
  function updateEventHint() {
    var select = document.getElementById('e-event');
    var hint = document.getElementById('e-event-hint');
    if (!hint) return;
    var found = state.events.filter(function (event) { return event.name === select.value; })[0];
    hint.textContent = found ? found.description : '';
  }
  // Time fields, the event picker and the webhook URL are mutually exclusive:
  // a prompt waits either for a moment, for an event or for an inbound call.
  function updateWebhookUrl(prompt) {
    var input = document.getElementById('e-webhook-url');
    if (!input) return;
    input.value = prompt && prompt.id
      ? location.origin + '/api/v1/scheduled-webhooks/' + encodeURIComponent(prompt.id)
      : T('保存后生成', 'Generated after saving');
  }
  function applyTriggerVisibility() {
    var kind = document.getElementById('e-trigger').value;
    var when = document.getElementById('e-when');
    var eventField = document.getElementById('e-event-field');
    var webhookField = document.getElementById('e-webhook-field');
    if (when) when.hidden = kind !== 'schedule';
    if (eventField) eventField.hidden = kind !== 'event';
    if (webhookField) webhookField.hidden = kind !== 'webhook';
    if (kind === 'event') updateEventHint();
    if (kind === 'webhook') updateWebhookUrl(state.editingId ? findPrompt(state.editingId) : null);
  }
  function renderFilterChips(hostId, kind, all, current) {
    var host = document.getElementById(hostId);
    host.textContent = '';
    var values = [{ value: '', label: T('全部', 'All') }].concat(all.map(function (name) {
      return { value: name, label: name };
    }));
    values.forEach(function (item) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.setAttribute('data-filter-kind', kind);
      chip.setAttribute('data-filter-val', item.value);
      chip.setAttribute('aria-pressed', current === item.value ? 'true' : 'false');
      chip.textContent = item.label;
      host.append(chip);
    });
  }
  function renderFilters() {
    var box = document.getElementById('filters');
    if (!state.prompts.length) { box.classList.add('hidden'); return; }
    var groups = {};
    var tags = {};
    state.prompts.forEach(function (p) {
      if (p.group) groups[p.group] = true;
      (p.tags || []).forEach(function (tag) { tags[tag] = true; });
    });
    var groupList = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    var tagList = Object.keys(tags).sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    if (!groupList.length && !tagList.length) { box.classList.add('hidden'); return; }
    if (state.groupFilter && groupList.indexOf(state.groupFilter) < 0) state.groupFilter = '';
    if (state.tagFilter && tagList.indexOf(state.tagFilter) < 0) state.tagFilter = '';
    renderFilterChips('group-chips', 'group', groupList, state.groupFilter);
    renderFilterChips('tag-chips', 'tag', tagList, state.tagFilter);
    document.getElementById('group-chips').parentNode.style.display = groupList.length ? '' : 'none';
    document.getElementById('tag-chips').parentNode.style.display = tagList.length ? '' : 'none';
    box.classList.remove('hidden');
  }
  function shortRef(ref) {
    if (!ref) return T('未指派', 'Unassigned');
    return ref.indexOf('agent:') === 0 ? '@' + ref.slice(6) : ref;
  }

  function postHostToolbar() {
    if (!hostToolbar || !window.parent || window.parent === window) return;
    var select = document.getElementById('org-select');
    var orgs = select ? Array.prototype.map.call(select.options, function (option) {
      return { value: option.value, text: option.textContent };
    }) : [];
    window.parent.postMessage({ type: 'zeus-scheduled-toolbar', orgs: orgs, orgId: state.orgId }, location.origin);
  }
  function setOrgId(next) {
    if (!next || next === state.orgId) return;
    var select = document.getElementById('org-select');
    state.orgId = next;
    if (select) select.value = next;
    localStorage.setItem('zeus_board_org', state.orgId);
    var target = new URL(location.href);
    target.searchParams.set('organizationId', state.orgId);
    history.replaceState(null, '', target);
    postHostToolbar();
    boot().catch(function (error) {
      if (error.message !== 'unauthorized') toast(error.message, true);
    });
  }
  function initOrgScope() {
    var select = document.getElementById('org-select');
    if (!state.orgs.length) { select.hidden = true; postHostToolbar(); return; }
    var params = new URLSearchParams(location.search);
    var asked = params.get('organizationId') || '';
    var remembered = localStorage.getItem('zeus_board_org') || '';
    var known = state.orgs.some(function (org) { return org.id === asked; });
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
      setOrgId(select.value);
    });
    postHostToolbar();
  }

  function render() {
    renderFilters();
    var list = document.getElementById('list');
    var empty = document.getElementById('empty');
    var noMatch = document.getElementById('no-match');
    list.textContent = '';
    empty.classList.toggle('hidden', state.prompts.length > 0);
    var visible = state.prompts.filter(function (p) {
      if (state.groupFilter && (p.group || '') !== state.groupFilter) return false;
      if (state.tagFilter && (p.tags || []).indexOf(state.tagFilter) < 0) return false;
      return true;
    });
    noMatch.classList.toggle('hidden', !(state.prompts.length > 0 && visible.length === 0));
    var grouping = !state.groupFilter && !state.tagFilter;
    if (!grouping) {
      visible.forEach(function (p) { list.append(buildRow(p)); });
      return;
    }
    var buckets = {};
    var order = [];
    visible.forEach(function (p) {
      var key = p.group || '';
      if (!Object.prototype.hasOwnProperty.call(buckets, key)) { buckets[key] = []; order.push(key); }
      buckets[key].push(p);
    });
    var named = order.filter(function (key) { return key !== ''; }).sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    if (Object.prototype.hasOwnProperty.call(buckets, '')) named.push('');
    named.forEach(function (key) {
      var head = document.createElement('div');
      head.className = 'group-head';
      head.innerHTML = '<b>' + esc(key || T('未分组', 'Ungrouped')) + '</b><span>' + buckets[key].length + T(' 条', buckets[key].length === 1 ? ' item' : ' items') + '</span>';
      list.append(head);
      buckets[key].forEach(function (p) { list.append(buildRow(p)); });
    });
  }

  function buildRow(p) {
      var row = document.createElement('div');
      row.className = 'row' + (p.enabled ? '' : ' off');
      row.dataset.id = p.id;
      var last = '';
      if (p.runningSince) {
        // A fire is in flight: say so instead of showing the previous run.
        last = '<span class="running">' + T('运行中 · ', 'Running · ') +
          esc(fmtInZone(p.runningSince, p.timezone)) + '</span>';
      } else if (p.lastError) {
        last = '<span class="err">' + T('上次触发失败：', 'Last run failed: ') + esc(p.lastError) + '</span>';
      } else if (p.lastFiredAt || p.lastCardId) {
        var when = p.lastFiredAt ? fmtInZone(p.lastFiredAt, p.timezone) : (p.lastFiredKey || '').replace('T', ' ');
        last = T('上次 ', 'Last ') + esc(when) + ' · <a data-open="' + esc(p.id) + '">' + T('查看结果', 'View result') + '</a>';
      } else {
        last = T('还没跑过', 'Never run');
      }
      var tagsHtml = (p.tags || []).map(function (tag) { return '<span class="tag">#' + esc(tag) + '</span>'; }).join('');
      row.innerHTML =
        '<div class="row-main">' +
          '<div class="row-head">' + (hasUnread(p) ? '<span class="unread" title="' + T('上次跑完还没看', 'Finished since last viewed') + '"></span>' : '') +
            '<span class="row-title">' + esc(p.name) + '</span>' +
            (p.group ? '<span class="group-badge">' + esc(p.group) + '</span>' : '') +
            '<span class="badge ' + (p.enabled ? 'on' : 'pause') + '">' + (p.enabled ? T('已启用', 'Enabled') : T('已暂停', 'Paused')) + '</span>' +
          '</div>' +
          '<div class="row-prompt">' + esc(p.prompt.length > 180 ? p.prompt.slice(0, 180) + '…' : p.prompt) + '</div>' +
          '<div class="row-meta">' +
            '<span><b>' + esc(timeLabel(p)) + '</b></span>' +
            (p.triggerKind === 'event'
              ? '<span>' + T('事件触发，无下次时间', 'Event trigger, no next time') + '</span>'
              : p.triggerKind === 'webhook'
                ? '<span>' + T('Webhook 触发，无下次时间', 'Webhook trigger, no next time') + '</span>'
                : '<span>' + esc(p.timezone) + '</span>' +
                  '<span>' + (p.nextRunAt ? T('下次 ', 'Next ') + '<b>' + esc(fmtInZone(p.nextRunAt, p.timezone)) + '</b>' : T('已暂停', 'Paused')) + '</span>') +
            '<span>' + T('运行时 ', 'Runtime ') + esc(p.runtime || T('默认', 'default')) + '</span>' +
            tagsHtml +
          '</div>' +
          '<div class="row-last">' + last + '</div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button class="primary" data-act="run" data-id="' + esc(p.id) + '">' + T('立即运行', 'Run now') + '</button>' +
          '<button data-act="edit" data-id="' + esc(p.id) + '">' + T('编辑', 'Edit') + '</button>' +
          '<details class="row-more"><summary aria-label="' + T('更多操作', 'More actions') + '">' + T('更多', 'More') + '</summary>' +
            '<div class="row-more-menu">' +
              '<button data-act="toggle" data-id="' + esc(p.id) + '"' + (state.editingId === p.id ? ' disabled' : '') + '>' + (p.enabled ? T('暂停', 'Pause') : T('启用', 'Enable')) + '</button>' +
              '<button data-act="history" data-id="' + esc(p.id) + '">' + T('历史', 'History') + '</button>' +
              '<button data-act="delete" data-id="' + esc(p.id) + '" class="danger">' + T('删除', 'Delete') + '</button>' +
            '</div>' +
          '</details>' +
        '</div>';
      return row;
  }

  function findPrompt(id) {
    return state.prompts.filter(function (p) { return p.id === id; })[0];
  }

  function loadPrompts() {
    return api('/api/v1/scheduled-prompts' + orgQuery()).then(function (body) {
      state.prompts = (body && body.prompts) || [];
      if (body && body.runtimes && body.runtimes.length) state.runtimes = body.runtimes;
      // The event catalog ships with the list, so the editor offers the events
      // the server actually knows instead of names hard-coded in the page.
      if (body && body.events) state.events = body.events;
      render();
      syncRunningPoll();
    });
  }
  function boot() { return loadPrompts(); }

  // A run that is working is only interesting while it works. The page polls
  // the list while some prompt is running, so the answer appears without the
  // operator reloading, and stops polling as soon as nothing is running.
  var runningPoll = null;
  function syncRunningPoll() {
    var busy = state.prompts.some(function (p) { return !!p.runningSince; });
    if (busy && runningPoll === null) {
      runningPoll = setTimeout(function () {
        runningPoll = null;
        loadPrompts().then(syncRunningPoll);
      }, 3000);
    }
    if (!busy && runningPoll !== null) {
      clearTimeout(runningPoll);
      runningPoll = null;
    }
  }

  // The registry is the source of truth for what can answer; the list route
  // ships its ids so the editor never invents a runtime the server cannot spawn.
  function fillRuntimeOptions(selected) {
    var select = document.getElementById('e-runtime');
    select.textContent = '';
    if (!state.runtimes.length) {
      var none = document.createElement('option');
      none.value = '';
      none.textContent = T('（还没读到运行时列表）', '(No runtimes loaded yet)');
      select.append(none);
      return;
    }
    state.runtimes.forEach(function (id) {
      var option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      select.append(option);
    });
    // doubao is the cheapest everyday answerer; keep it the default pick.
    var fallback = state.runtimes.indexOf('doubao') >= 0 ? 'doubao' : state.runtimes[0];
    select.value = selected && state.runtimes.indexOf(selected) >= 0 ? selected : fallback;
  }

  function syncDayButtons() {
    var daily = document.getElementById('e-daily');
    daily.setAttribute('aria-pressed', state.daily ? 'true' : 'false');
    var chips = document.querySelectorAll('.day[data-day]');
    for (var i = 0; i < chips.length; i++) {
      var day = Number(chips[i].getAttribute('data-day'));
      chips[i].setAttribute('aria-pressed', (!state.daily && state.days.indexOf(day) >= 0) ? 'true' : 'false');
    }
  }

  var editorSnapshot = '';
  function serializeEditor() {
    return JSON.stringify({
      name: document.getElementById('e-name').value,
      prompt: document.getElementById('e-prompt').value,
      group: document.getElementById('e-group').value,
      tags: document.getElementById('e-tags').value,
      time: document.getElementById('e-time').value,
      tz: document.getElementById('e-tz').value,
      days: state.daily ? [] : state.days.slice(),
      holidays: document.getElementById('e-holidays').checked,
      trigger: document.getElementById('e-trigger').value,
      event: document.getElementById('e-event').value,
      runtime: document.getElementById('e-runtime').value,
      nl: document.getElementById('e-nl').value
    });
  }
  function setEditorError(message, fieldId) {
    var error = document.getElementById('e-error');
    error.textContent = message || '';
    ['e-name', 'e-prompt'].forEach(function (id) {
      var field = document.getElementById(id);
      if (!field) return;
      if (id === fieldId) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
    });
    if (fieldId) {
      var target = document.getElementById(fieldId);
      if (target) target.focus();
    }
  }
  function openEditor(prompt, trigger) {
    if (document.getElementById('editor').classList.contains('hidden')) {
      var opener = trigger || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
      editorReturnFocus = opener || document.getElementById('new-btn');
    }
    state.editingId = prompt ? prompt.id : null;
    document.getElementById('e-heading').textContent = prompt ? T('编辑定时任务', 'Edit scheduled task') : T('新建定时任务', 'New scheduled task');
    document.getElementById('e-name').value = prompt ? prompt.name : '';
    document.getElementById('e-prompt').value = prompt ? prompt.prompt : '';
    var hh = prompt ? prompt.hourLocal : 20;
    var mm = prompt ? prompt.minuteLocal : 0;
    document.getElementById('e-time').value = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    var tzSel = document.getElementById('e-tz');
    var wantedTz = prompt && prompt.timezone ? prompt.timezone : 'Asia/Shanghai';
    if (!Array.prototype.some.call(tzSel.options, function (opt) { return opt.value === wantedTz; })) {
      var extra = document.createElement('option');
      extra.value = wantedTz;
      extra.textContent = wantedTz;
      tzSel.append(extra);
    }
    tzSel.value = wantedTz;
    document.getElementById('e-group').value = prompt && prompt.group ? prompt.group : '';
    document.getElementById('e-tags').value = prompt && prompt.tags ? prompt.tags.join(', ') : '';
    document.getElementById('e-holidays').checked = !!(prompt && prompt.skipHolidays);
    state.days = prompt && prompt.weekdays ? prompt.weekdays.slice() : [];
    state.daily = state.days.length === 0;
    syncDayButtons();
    // Trigger model v2: schedule keeps the clock, event waits for an event,
    // webhook waits for an inbound authenticated request.
    var kind = prompt && prompt.triggerKind === 'webhook'
      ? 'webhook'
      : prompt && prompt.triggerKind === 'event' ? 'event' : 'schedule';
    document.getElementById('e-trigger').value = kind;
    fillEventOptions(prompt && prompt.eventName ? prompt.eventName : '');
    updateWebhookUrl(prompt);
    applyTriggerVisibility();
    fillRuntimeOptions(prompt && prompt.runtime ? prompt.runtime : '');
    document.getElementById('e-nl').value = '';
    setEditorError('', null);
    document.getElementById('editor').classList.remove('hidden');
    var scroll = document.querySelector('#editor .editor-scroll');
    if (scroll) scroll.scrollTop = 0;
    editorSnapshot = serializeEditor();
    document.getElementById('e-name').focus();
  }
  function restoreEditorFocus() {
    var returnTo = editorReturnFocus;
    editorReturnFocus = null;
    if (returnTo && returnTo.isConnected && returnTo.offsetParent !== null) {
      returnTo.focus();
      return;
    }
    if (hostToolbar && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'zeus-scheduled-focus' }, location.origin);
      return;
    }
    var newBtn = document.getElementById('new-btn');
    if (newBtn && newBtn.offsetParent !== null) newBtn.focus();
  }
  function closeEditor() {
    document.getElementById('editor').classList.add('hidden');
    editorSnapshot = '';
    restoreEditorFocus();
  }
  function requestCloseEditor() {
    if (document.getElementById('editor').classList.contains('hidden')) return;
    if (editorSnapshot && serializeEditor() !== editorSnapshot) {
      confirmDialog(T('有未保存的修改，确定放弃吗？', 'Discard unsaved changes?'), { title: T('放弃修改', 'Discard changes'), confirmLabel: T('放弃', 'Discard') }).then(function (ok) {
        if (ok) closeEditor();
      });
      return;
    }
    closeEditor();
  }

  function save() {
    var name = document.getElementById('e-name').value.trim();
    var prompt = document.getElementById('e-prompt').value.trim();
    var triggerValue = document.getElementById('e-trigger').value;
    var kind = triggerValue === 'event' ? 'event' : triggerValue === 'webhook' ? 'webhook' : 'schedule';
    var time = document.getElementById('e-time').value || '20:00';
    var parts = time.split(':');
    var body = {
      organizationId: state.orgId || undefined,
      name: name,
      prompt: prompt,
      runtime: document.getElementById('e-runtime').value || undefined,
      triggerKind: kind,
      // An event prompt names its event; a schedule prompt must not (the
      // server rejects an event name on a clock prompt).
      eventName: kind === 'event' ? document.getElementById('e-event').value : null,
      hourLocal: Number(parts[0]),
      minuteLocal: Number(parts[1]),
      timezone: document.getElementById('e-tz').value,
      weekdays: state.daily ? [] : state.days.slice(),
      group: document.getElementById('e-group').value.trim(),
      tags: parseTagsInput(document.getElementById('e-tags').value),
      skipHolidays: document.getElementById('e-holidays').checked
    };
    setEditorError('', null);
    if (!name) { setEditorError(T('名称不能为空', 'Name is required'), 'e-name'); return; }
    if (!prompt) { setEditorError(T('指令不能为空', 'Instruction is required'), 'e-prompt'); return; }
    if (kind === 'event' && !body.eventName) { setEditorError(T('请选择事件', 'Pick an event'), 'e-event'); return; }
    if (kind === 'schedule' && !state.daily && !body.weekdays.length) { setEditorError(T('选了「指定星期」就至少选一天', 'Select at least one day when using specific weekdays'), null); return; }
    var saveBtn = document.getElementById('e-save');
    saveBtn.disabled = true;
    var request = state.editingId
      ? api('/api/v1/scheduled-prompts/' + encodeURIComponent(state.editingId), { method: 'PATCH', body: body })
      : api('/api/v1/scheduled-prompts', { method: 'POST', body: body });
    request.then(function () {
      closeEditor();
      toast(state.editingId ? T('已保存', 'Saved') : T('已创建', 'Created'));
      return boot();
    }).catch(function (thrown) {
      setEditorError(thrown.message, null);
    }).then(function () { saveBtn.disabled = false; });
  }

  function toggle(id) {
    var prompt = findPrompt(id);
    if (!prompt) return;
    state.editingId = id;
    render();
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'PATCH', body: { enabled: !prompt.enabled } })
      .then(function () {
        toast(prompt.enabled ? T('已暂停', 'Paused') : T('已启用', 'Enabled'));
        return loadPrompts();
      })
      .catch(function (error) { toast(error.message, true); })
      .then(function () { state.editingId = null; render(); });
  }

  // The route answers 202 immediately; a runtime may think for minutes, and a
  // closed tab must not lose the answer. Poll the run history, then open it.
  function waitForRun(id, clickedAt, button) {
    var deadline = Date.now() + 11 * 60 * 1000;
    function tick() {
      return api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/runs').then(function (body) {
        var runs = (body && body.runs) || [];
        var fresh = runs.filter(function (run) { return Date.parse(run.firedAt) >= clickedAt - 2000; })[0];
        if (!fresh) {
          if (Date.now() > deadline) {
            toast(T('超过 11 分钟还没结果，去历史里看看', 'No result after 11 minutes — check the history'), true);
            if (button) { button.disabled = false; button.textContent = T('立即运行', 'Run now'); }
            return null;
          }
          return new Promise(function (resolve) { setTimeout(resolve, 2000); }).then(tick);
        }
        state.runs = runs;
        if (button) { button.disabled = false; button.textContent = T('立即运行', 'Run now'); }
        return boot().then(function () {
          if (fresh.error) toast(T('运行失败', 'Run failed') + (fresh.failureLabel ? ' (' + fresh.failureLabel + ')' : '') + T('：', ': ') + fresh.error, true);
          else toast(T('已生成 ', 'Generated ') + (fresh.output || '').length + T(' 字', ' chars'));
          openRunOutput(id, fresh.id);
          return null;
        });
      });
    }
    return tick();
  }

  function runNow(id, button) {
    var clickedAt = Date.now();
    if (button) { button.disabled = true; button.textContent = T('运行中…', 'Running…'); }
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/run', { method: 'POST', body: {} })
      .then(function () {
        toast(T('已开始运行，完成后自动打开', 'Run started — result opens automatically when done'));
        return waitForRun(id, clickedAt, button);
      })
      .catch(function (error) {
        toast(T('触发失败：', 'Trigger failed: ') + error.message, true);
        if (button) { button.disabled = false; button.textContent = T('立即运行', 'Run now'); }
      });
  }

  function remove(id) {
    var prompt = findPrompt(id);
    if (!prompt) return;
    confirmDialog(T('删除「' + prompt.name + '」？它的运行历史会一起删掉。', 'Delete "' + prompt.name + '"? Its run history will be removed too.')).then(function (ok) {
      if (!ok) return;
      return api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'DELETE' })
        .then(function () { toast(T('已删除', 'Deleted')); return boot(); })
        .catch(function (error) { toast(error.message, true); });
    });
  }

  function openHistory(id, trigger) {
    var prompt = findPrompt(id);
    if (!prompt) return;
    state.historyId = id;
    historyReturnFocus = trigger || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null) || document.getElementById('new-btn');
    historyReturnId = id;
    document.getElementById('history').classList.remove('hidden');
    document.getElementById('h-heading').textContent = prompt.name + T(' · 运行历史', ' · Run history');
    document.getElementById('h-body').textContent = T('加载中…', 'Loading…');
    markSeen(prompt);
    render();
    var hClose = document.getElementById('h-close');
    if (hClose) hClose.focus();
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/runs')
      .then(function (body) {
        var runs = (body && body.runs) || [];
        state.runs = runs;
        var host = document.getElementById('h-body');
        host.textContent = '';
        if (!runs.length) {
          var none = document.createElement('div');
          none.className = 'none';
          none.textContent = T('还没有跑过。', 'No runs yet.');
          host.append(none);
          return;
        }
        runs.forEach(function (run) {
          var row = document.createElement('div');
          row.className = 'run';
          var when = document.createElement('span');
          when.className = 'when';
          when.textContent = fmtInZone(run.firedAt, prompt.timezone);
          var tag = document.createElement('span');
          tag.className = 'tag' + (run.trigger === 'manual' ? ' manual' : run.trigger === 'webhook' ? ' webhook' : '');
          tag.textContent = run.trigger === 'manual'
            ? T('手动', 'Manual')
            : run.trigger === 'event' ? T('事件', 'Event') : run.trigger === 'webhook' ? T('Webhook', 'Webhook') : T('定时', 'Scheduled');
          row.append(when, tag);
          if (run.status === 'running') {
            var live = document.createElement('span');
            live.className = 'running';
            live.textContent = T('运行中', 'Running');
            row.append(live);
          }
          if (run.output || run.error) {
            var link = document.createElement('a');
            // A failed run used to be dead text: the hint lived only in the
            // hover title, and the dialog's failure branch was unreachable from
            // history. Both kinds open the same pane now.
            link.textContent = run.output
              ? T('查看 ', 'View ') + run.output.length + T(' 字', ' chars') + (run.runtime ? ' · ' + run.runtime : '')
              : T('查看失败详情', 'View failure details') + (run.failureLabel ? ' (' + run.failureLabel + ')' : '');
            link.setAttribute('data-run', run.id);
            row.append(link);
          }
          if (run.error) {
            var err = document.createElement('span');
            err.className = 'err';
            // The kind is the part the reader acts on; the raw message is the
            // evidence. Both live in the row, the hint on hover.
            if (run.failureHint) err.title = run.failureHint;
            err.textContent = (run.failureLabel ? '[' + run.failureLabel + '] ' : '') + run.error;
            row.append(err);
          }
          if (!run.output && !run.error && run.status !== 'running') {
            var blank = document.createElement('span');
            blank.className = 'none';
            // Rows written before 0029 only carry the card they used to create.
            blank.textContent = run.cardId ? T('旧版卡片运行 · ', 'Legacy card run · ') + run.cardId : T('无输出', 'No output');
            row.append(blank);
          }
          host.append(row);
        });
      })
      .catch(function (error) {
        document.getElementById('h-body').textContent = T('读取失败：', 'Failed to load: ') + error.message;
      });
  }
  function restoreRowFocus(trigger, id) {
    if (trigger && trigger.isConnected && trigger.offsetParent !== null) {
      trigger.focus();
      return true;
    }
    var row = trigger && trigger.closest ? trigger.closest('.row') : null;
    if ((!row || !row.isConnected) && id) {
      var rows = document.querySelectorAll('.row[data-id]');
      for (var ri = 0; ri < rows.length; ri++) {
        if (rows[ri].getAttribute('data-id') === String(id)) { row = rows[ri]; break; }
      }
    }
    var summary = row && row.querySelector('.row-more summary');
    if (summary && summary.offsetParent !== null) {
      summary.focus();
      return true;
    }
    var newBtn = document.getElementById('new-btn');
    if (newBtn && newBtn.offsetParent !== null) { newBtn.focus(); return true; }
    return false;
  }
  function closeHistory() {
    var el = document.getElementById('history');
    if (!el || el.classList.contains('hidden')) return;
    el.classList.add('hidden');
    state.historyId = null;
    var returnTo = historyReturnFocus;
    var returnId = historyReturnId;
    historyReturnFocus = null;
    historyReturnId = null;
    restoreRowFocus(returnTo, returnId);
  }

  // Runtimes answer in Markdown. Rendering headings and tables makes the text
  // readable at a glance; every cell is escaped first, so an answer can never
  // inject markup into this console.
  function splitRow(line) {
    var text = String(line).trim();
    if (!text || text.charAt(0) !== '|') return null;
    var cells = text.replace(/^\\|/, '').replace(/\\|$/, '').split('|').map(function (cell) { return cell.trim(); });
    return cells.length > 1 ? cells : null;
  }
  function isDivider(line) {
    return /^\\s*\\|?[\\s:-]*-[\\s|:-]*\\|?\\s*$/.test(String(line));
  }
  function inlineMd(text) {
    return esc(text)
      .replace(/\\*\\*([^*]+)\\*\\*/g, '<b>$1</b>')
      .replace(/\`([^\`]+)\`/g, '<code>$1</code>');
  }
  function renderMarkdownLite(text) {
    var lines = String(text).split('\\n');
    var html = '';
    var para = [];
    function flush() {
      if (!para.length) return;
      html += '<p>' + para.map(inlineMd).join('<br>') + '</p>';
      para = [];
    }
    for (var i = 0; i < lines.length; i++) {
      var cells = splitRow(lines[i]);
      if (cells && i + 1 < lines.length && isDivider(lines[i + 1])) {
        flush();
        html += '<table><thead><tr>' + cells.map(function (cell) {
          return '<th>' + inlineMd(cell) + '</th>';
        }).join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length) {
          var row = splitRow(lines[i]);
          if (!row) break;
          html += '<tr>' + row.map(function (cell) { return '<td>' + inlineMd(cell) + '</td>'; }).join('') + '</tr>';
          i += 1;
        }
        html += '</tbody></table>';
        i -= 1;
        continue;
      }
      var head = /^(#{1,6})\\s+(.*)$/.exec(String(lines[i]).trim());
      if (head) { flush(); html += '<h3>' + inlineMd(head[2]) + '</h3>'; continue; }
      if (!String(lines[i]).trim()) { flush(); continue; }
      var bullet = /^\\s*[-*]\\s+(.*)$/.exec(lines[i]);
      if (bullet) {
        flush();
        var items = [];
        while (i < lines.length) {
          var hit = /^\\s*[-*]\\s+(.*)$/.exec(lines[i]);
          if (!hit) break;
          items.push('<li>' + inlineMd(hit[1]) + '</li>');
          i += 1;
        }
        html += '<ul>' + items.join('') + '</ul>';
        i -= 1;
        continue;
      }
      para.push(lines[i]);
    }
    flush();
    return html || '<p>' + T('（无输出）', '(No output)') + '</p>';
  }

  // A run's answer lives on the run row, so reading it needs no board round-trip:
  // open the newest run, or the one the history row named.
  function openRunOutput(promptId, runId, trigger) {
    var prompt = findPrompt(promptId);
    if (!prompt) return;
    if (document.getElementById('result').classList.contains('hidden')) {
      resultReturnFocus = trigger || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null) || document.getElementById('new-btn');
      resultReturnId = promptId;
    }
    markSeen(prompt);
    render();
    document.getElementById('result').classList.remove('hidden');
    var rClose = document.getElementById('r-close');
    if (rClose) rClose.focus();
    document.getElementById('r-heading').textContent = prompt.name;
    document.getElementById('r-meta').textContent = '';
    document.getElementById('r-body').textContent = T('加载中…', 'Loading…');
    function pick(runs) {
      var run = runId
        ? runs.filter(function (r) { return r.id === runId; })[0]
        : runs[0];
      if (!run) {
        document.getElementById('r-body').textContent = T('还没有跑过。', 'No runs yet.');
        state.currentRunId = null;
        document.getElementById('r-export').disabled = true;
        return;
      }
      state.currentRunId = run.id;
      // A run that is still working has no answer to download yet.
      document.getElementById('r-export').disabled = run.status === 'running';
      document.getElementById('r-meta').textContent =
        fmtInZone(run.firedAt, prompt.timezone) + ' · ' + (run.trigger === 'manual' ? T('手动', 'Manual') : run.trigger === 'event' ? T('事件', 'Event') : run.trigger === 'webhook' ? T('Webhook', 'Webhook') : T('定时', 'Scheduled')) +
        (run.runtime ? ' · ' + run.runtime : '') +
        (run.durationMs != null ? ' · ' + Math.round(run.durationMs / 1000) + T(' 秒', 's') : '');
      state.currentOutput = run.output || '';
      state.currentPromptId = promptId;
      document.getElementById('r-body').innerHTML = run.status === 'running'
        ? '<p>' + T('这次运行还在进行中，运行时回答完就会出现。', 'This run is still working; the answer appears when the runtime finishes.') + '</p>'
        : run.error
          ? '<p>' + T('运行失败', 'Run failed') + (run.failureLabel ? ' (' + esc(run.failureLabel) + ')' : '') +
            T('：', ': ') + esc(run.error) + '</p>' +
            (run.failureHint ? '<p class="hint">' + T('怎么处理：', 'How to fix: ') + esc(run.failureHint) + '</p>' : '')
          : renderMarkdownLite(state.currentOutput);
      var retry = document.getElementById('r-retry');
      var canSwap = !!run.error && (prompt.runtime || 'doubao') !== 'doubao';
      retry.hidden = !canSwap;
      retry.textContent = T('换 doubao 重跑', 'Retry with doubao');
    }
    var cached = state.runs.filter(function (r) { return r.promptId === promptId; });
    if (cached.length) { pick(cached); return; }
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/runs')
      .then(function (body) {
        var runs = (body && body.runs) || [];
        state.runs = runs;
        pick(runs);
      })
      .catch(function (error) {
        document.getElementById('r-body').textContent = T('读取失败：', 'Failed to load: ') + error.message;
      });
  }

  function closeResult(restoreFocus) {
    var el = document.getElementById('result');
    if (!el || el.classList.contains('hidden')) return;
    el.classList.add('hidden');
    var returnTo = resultReturnFocus;
    var returnId = resultReturnId;
    resultReturnFocus = null;
    resultReturnId = null;
    if (restoreFocus !== false) restoreRowFocus(returnTo, returnId);
  }

  function wire() {
    document.getElementById('new-btn').addEventListener('click', function () { openEditor(null, this); });
    document.getElementById('e-cancel').addEventListener('click', requestCloseEditor);
    document.getElementById('e-save').addEventListener('click', save);
    document.getElementById('e-trigger').addEventListener('change', applyTriggerVisibility);
    document.getElementById('e-event').addEventListener('change', updateEventHint);
    ['e-name', 'e-prompt'].forEach(function (id) {
      var field = document.getElementById(id);
      if (!field) return;
      field.addEventListener('input', function () {
        field.removeAttribute('aria-invalid');
        if (document.getElementById('e-error').textContent) setEditorError('', null);
      });
    });
    document.getElementById('editor').addEventListener('click', function (event) {
      if (event.target === this) requestCloseEditor();
    });
    document.getElementById('r-close').addEventListener('click', function () {
      closeResult();
    });
    document.getElementById('r-retry').addEventListener('click', function () {
      var id = state.currentPromptId;
      if (!id) return;
      closeResult(false);
      api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'PATCH', body: { runtime: 'doubao' } })
        .then(function () { toast(T('已切到 doubao，开始重跑', 'Switched to doubao — retrying')); return loadPrompts(); })
        .then(function () { runNow(id, null); })
        .catch(function (error) { toast(error.message, true); });
    });
    document.getElementById('r-copy').addEventListener('click', function () {
      var text = state.currentOutput || '';
      if (!text) return;
      var done = function () { toast(T('已复制 ', 'Copied ') + text.length + T(' 字', ' chars')); };
      // 三层兜底：clipboard API → execCommand → 选中正文等用户自己按 ⌘C。
      var fallback = function () {
        try {
          var box = document.createElement('textarea');
          box.value = text;
          box.setAttribute('readonly', 'readonly');
          box.style.position = 'fixed';
          box.style.top = '-1000px';
          box.style.opacity = '0';
          document.body.appendChild(box);
          box.focus();
          box.select();
          var ok = document.execCommand && document.execCommand('copy');
          document.body.removeChild(box);
          if (ok) { done(); return; }
        } catch (error) { /* fall through to selection */ }
        try {
          var range = document.createRange();
          range.selectNodeContents(document.getElementById('r-body'));
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } catch (error) { /* nothing else to try */ }
        toast(T('已选中正文，按 ⌘/Ctrl+C 复制', 'Body text selected — press ⌘/Ctrl+C to copy'), true);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        fallback();
      }
    });
    // The file comes from the server so the name and the header travel with it:
    // a markdown body the browser re-encodes would be a second implementation.
    document.getElementById('r-export').addEventListener('click', function () {
      var promptId = state.currentPromptId;
      var runId = state.currentRunId;
      if (!promptId || !runId) return;
      var headers = {};
      if (hubAuth) {
        if (hubCsrf) headers['x-zeus-csrf'] = hubCsrf;
      } else {
        headers.authorization = 'Bearer ' + token();
      }
      fetch('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/runs/' + encodeURIComponent(runId) + '/export', { headers: headers })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var name = 'scheduled-run.md';
          var disposition = res.headers.get('content-disposition') || '';
          var star = /filename\\*=UTF-8''([^;]+)/i.exec(disposition);
          if (star) {
            try { name = decodeURIComponent(star[1]); } catch (error) { /* keep fallback */ }
          }
          return res.blob().then(function (blob) { return { blob: blob, name: name }; });
        })
        .then(function (file) {
          var url = URL.createObjectURL(file.blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = file.name;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
          toast(T('已下载 ', 'Downloaded ') + file.name);
        })
        .catch(function (error) { toast(T('下载失败：', 'Download failed: ') + error.message, true); });
    });
    document.getElementById('h-close').addEventListener('click', closeHistory);
    // A history row opens that exact run's answer.
    document.getElementById('h-body').addEventListener('click', function (event) {
      var run = event.target && event.target.getAttribute && event.target.getAttribute('data-run');
      if (run && state.historyId) openRunOutput(state.historyId, run, event.target);
    });
    document.getElementById('e-nl-parse').addEventListener('click', function () {
      var text = document.getElementById('e-nl').value.trim();
      if (!text) return;
      api('/api/v1/scheduled-prompts/parse', { method: 'POST', body: { text: text } })
        .then(function (parsed) {
          var hh = String(parsed.hourLocal).padStart(2, '0');
          var mm = String(parsed.minuteLocal).padStart(2, '0');
          document.getElementById('e-time').value = hh + ':' + mm;
          if (parsed.weekdays && parsed.weekdays.length) {
            state.daily = false;
            state.days = parsed.weekdays.slice();
          } else {
            state.daily = true;
            state.days = [];
          }
          syncDayButtons();
          if (parsed.timezone) {
            var tzSel = document.getElementById('e-tz');
            if (!Array.prototype.some.call(tzSel.options, function (opt) { return opt.value === parsed.timezone; })) {
              var tzOption = document.createElement('option');
              tzOption.value = parsed.timezone;
              tzOption.textContent = parsed.timezone;
              tzSel.append(tzOption);
            }
            tzSel.value = parsed.timezone;
          }
          document.getElementById('e-holidays').checked = !!parsed.skipHolidays;
          toast(T('已识别：', 'Parsed: ') + (parsed.weekdays && parsed.weekdays.length
            ? parsed.weekdays.map(function (d) { return WEEK[d]; }).join('/')
            : T('每天', 'Daily')) + ' ' + hh + ':' + mm +
            (parsed.timezone ? ' · ' + parsed.timezone : '') +
            (parsed.skipHolidays ? T(' · 跳过法定节假日', ' · skips public holidays') : ''));
        })
        .catch(function (error) { toast(error.message, true); });
    });
    document.getElementById('e-daily').addEventListener('click', function () {
      state.daily = true; state.days = []; syncDayButtons();
    });
    var chips = document.querySelectorAll('.day[data-day]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function () {
        var day = Number(this.getAttribute('data-day'));
        if (state.daily) { state.daily = false; state.days = []; }
        var at = state.days.indexOf(day);
        if (at >= 0) state.days.splice(at, 1); else state.days.push(day);
        state.days.sort(function (a, b) { return a - b; });
        if (!state.days.length) state.daily = true;
        syncDayButtons();
      });
    }
    document.getElementById('filters').addEventListener('click', function (event) {
      var target = event.target;
      var kind = target && target.getAttribute && target.getAttribute('data-filter-kind');
      if (!kind) return;
      var val = target.getAttribute('data-filter-val') || '';
      if (kind === 'group') state.groupFilter = state.groupFilter === val ? '' : val;
      if (kind === 'tag') state.tagFilter = state.tagFilter === val ? '' : val;
      render();
    });
    document.getElementById('list').addEventListener('click', function (event) {
      var target = event.target;
      if (!target) return;
      var open = target.getAttribute && target.getAttribute('data-open');
      if (open) { openRunOutput(open, null, target); return; }
      var act = target.getAttribute && target.getAttribute('data-act');
      if (!act) return;
      var id = target.getAttribute('data-id');
      var details = target.closest ? target.closest('details.row-more') : null;
      if (details) details.removeAttribute('open');
      if (act === 'run') runNow(id, target);
      else if (act === 'history') openHistory(id, target);
      else if (act === 'toggle') toggle(id);
      else if (act === 'edit') openEditor(findPrompt(id), target);
      else if (act === 'delete') remove(id);
    });
    document.getElementById('auth-save').addEventListener('click', function () {
      localStorage.setItem('zeus_board_token', document.getElementById('auth-token').value.trim());
      hideAuth();
      boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
    });
    document.getElementById('token-btn').addEventListener('click', showAuth);
    document.addEventListener('click', function (event) {
      Array.prototype.forEach.call(document.querySelectorAll('details.row-more[open]'), function (details) {
        if (!details.contains(event.target)) details.removeAttribute('open');
      });
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Tab') {
        var openOverlays = Array.prototype.slice.call(document.querySelectorAll('.overlay:not(.hidden)'));
        if (!openOverlays.length) return;
        var topOverlay = openOverlays[openOverlays.length - 1];
        var focusItems = Array.prototype.slice.call(topOverlay.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(function (el) { return el.offsetParent !== null; });
        if (!focusItems.length) return;
        var firstItem = focusItems[0], lastItem = focusItems[focusItems.length - 1];
        if (event.shiftKey && (document.activeElement === firstItem || !topOverlay.contains(document.activeElement))) { event.preventDefault(); lastItem.focus(); }
        else if (!event.shiftKey && (document.activeElement === lastItem || !topOverlay.contains(document.activeElement))) { event.preventDefault(); firstItem.focus(); }
        return;
      }
      if (event.key !== 'Escape') return;
      if (!document.getElementById('confirm').classList.contains('hidden')) { closeConfirm(false); return; }
      if (!document.getElementById('editor').classList.contains('hidden')) { requestCloseEditor(); return; }
      closeHistory();
      closeResult();
    });
  }

  document.getElementById('confirm-cancel').addEventListener('click', function () { closeConfirm(false); });
  document.getElementById('confirm-ok').addEventListener('click', function () { closeConfirm(true); });
  document.getElementById('confirm').addEventListener('click', function (event) { if (event.target === document.getElementById('confirm')) closeConfirm(false); });
  window.addEventListener('message', function (ev) {
    if (ev.origin !== location.origin || !ev.data) return;
    if (ev.data.type === 'zeus-refresh') boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
    else if (ev.data.type === 'zeus-scheduled-org') setOrgId(ev.data.orgId);
    else if (ev.data.type === 'zeus-scheduled-new') {
      var newBtn = document.getElementById('new-btn');
      if (newBtn) newBtn.click();
    }
  });
  document.addEventListener('keydown', function (ev) {
    if ((ev.metaKey || ev.ctrlKey) && String(ev.key).toLowerCase() === 'k' && window.parent && window.parent !== window) {
      ev.preventDefault();
      window.parent.postMessage({ type: 'zeus-command-open' }, location.origin);
    }
  });
  loadSeen();
  wire();
  applyPageLanguage(window.__ZEUS_PAGE_LANG__ || (document.documentElement.lang === 'en' ? 'en' : 'zh-CN'));
  initOrgScope();
  if (hubAuth) {
    document.getElementById('token-btn').style.display = 'none';
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (body) {
        if (!body || !body.csrf) { window.location.href = loginUrl(); return; }
        hubCsrf = body.csrf;
        hideAuth();
        boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
      })
      .catch(function () { showAuth(); });
  } else if (!token()) {
    showAuth();
  } else {
    boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }
})();
</script>
</body>
</html>`;