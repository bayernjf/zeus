/**
 * Stylesheet of the `/board` page shell, kept as a string fragment so the page
 * module reads as markup instead of one 400-line template. Byte-identical to
 * the block that used to be inline; `BOARD_PAGE_HTML` interpolates it inside
 * `<style>` (no build step, same output).
 */
export const BOARD_PAGE_STYLE = `  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    min-height: 100dvh;
    background: var(--bg);
    color: var(--text);
    font: 14px/1.5 var(--sans);
    display: flex;
    flex-direction: column;
  }
  .top {
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    padding: 14px 22px; border-bottom: 1px solid var(--line);
    background: var(--panel);
    position: sticky; top: 0; z-index: 20;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand .dot {
    width: 34px; height: 34px; border-radius: 10px;
    background: var(--panel-2); border: 1px solid var(--line);
    display: flex; align-items: center; justify-content: center;
    position: relative; flex: none;
  }
  .brand .dot::after {
    content: ""; width: 12px; height: 12px; border-radius: 50%;
    background: var(--warn);
  }
  h1 { margin: 0; font-size: 18px; letter-spacing: .2px; }
  .sub { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
  .nav { display: flex; gap: 4px; }
  .nav a {
    padding: 6px 12px; border-radius: 9px; text-decoration: none;
    color: var(--muted); font-size: 13px; border: 1px solid transparent;
  }
  .nav a:hover { color: var(--text); background: color-mix(in srgb, var(--accent) 10%, transparent); }
  .nav a.active { color: var(--text); background: var(--panel-2); border-color: var(--line); }
  .tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  /* Embedded inside the supervisor's #/board view: the host already supplies
     the page title and navigation, so board drops its own header chrome but
     keeps the toolbar (org/search/filters/new task) — hiding header.top whole
     would take those controls with it. */
  body.embedded .top { padding: 10px 14px; }
  body.embedded .top .brand,
  body.embedded .top .nav,
  body.embedded .top #back,
  body.embedded .top #token-btn { display: none; }
  body.embedded .tools { width: 100%; }
  body.embedded .tools #search { flex: 1; min-width: 160px; width: auto !important; }
  input, select, textarea, button { font: inherit; color: var(--text); }
  input, select, textarea {
    background: var(--panel); border: 1px solid var(--control-border); border-radius: var(--radius-md);
    padding: 8px 10px; outline: none; transition: border-color .15s, box-shadow .15s;
  }
  input:focus, select:focus, textarea:focus {
    border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
  }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, [role="button"]:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring); outline-offset: var(--focus-ring-offset);
  }
  input::placeholder, textarea::placeholder { color: var(--text-3); }
  button {
    border: 1px solid var(--control-border); background: var(--panel-2);
    padding: 8px 12px; border-radius: var(--radius-md); cursor: pointer;
    transition: transform .12s, border-color .15s, background .15s;
  }
  button:hover { border-color: var(--accent); }
  button:active { transform: translateY(1px); }
  button.primary {
    background: var(--btn-primary-bg);
    border-color: var(--btn-primary-line); color: var(--text); font-weight: 600;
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
  a.back:hover { border-color: var(--accent); }
  a.back[hidden] { display: none; }
  button.danger { color: var(--btn-danger-text); border-color: var(--btn-danger-line); background: color-mix(in srgb, var(--bad) 12%, transparent); }
  .board {
    flex: 1; display: grid; grid-template-columns: repeat(6, minmax(200px, 1fr));
    gap: 12px; padding: 16px 22px 24px; overflow-x: auto; align-items: start;
    scroll-snap-type: x proximity; scroll-padding-inline: 22px;
  }
  .col {
    background: var(--panel-2); border: 1px solid var(--line);
    border-radius: var(--radius-lg); min-height: 140px; display: flex; flex-direction: column;
    scroll-snap-align: start;
  }
  .col-head {
    display: flex; align-items: center; gap: 8px; padding: 11px 12px 10px;
    border-bottom: 1px solid var(--line-soft);
  }
  .col-head .swatch { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .col-head .name { font-weight: 600; font-size: 13px; letter-spacing: .2px; }
  .col-head .count {
    margin-left: auto; color: var(--text-3); font-size: 12px;
    background: var(--panel); padding: 1px 7px; border-radius: 999px;
  }
  .col-body { display: flex; flex-direction: column; gap: 8px; padding: 9px; min-height: 80px; }
  .card {
    background: var(--panel);
    border: 1px solid var(--line); border-radius: var(--radius-md); padding: 11px;
    cursor: pointer; transition: border-color .15s, transform .12s, box-shadow .15s;
    display: flex; flex-direction: column; gap: 7px;
  }
  .card:hover, .card:focus-visible {
    border-color: var(--accent); transform: translateY(-1px);
    box-shadow: 0 2px 8px var(--shadow);
  }
  .card:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent); }
  .card-top { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; row-gap: 4px; }
  .tid { font: 12px/1 var(--mono); color: var(--text-3); }
  .chip {
    font-size: 12px; padding: 1px 6px; border-radius: 999px;
    border: 1px solid var(--line); color: var(--text-2); background: var(--panel);
    max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .chip.agent { color: var(--text); background: color-mix(in srgb, var(--todo) 14%, var(--panel)); }
  .chip.role { color: var(--text); background: color-mix(in srgb, var(--progress) 14%, var(--panel)); }
  .chip.source.nudge { color: var(--text); border-color: var(--st-warn-line); background: color-mix(in srgb, var(--warn) 14%, var(--panel)); }
  .chip.runtime { color: var(--text-2); font-family: var(--mono); }
  .card-status { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-2); white-space: nowrap; }
  .card-status .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--backlog); flex: none; }
  .card-status.running .dot { background: var(--progress); box-shadow: 0 0 0 3px color-mix(in srgb, var(--progress) 20%, transparent); }
  .card-status.review .dot { background: var(--review); }
  .card-status.failed .dot { background: var(--blocked); }
  .card-status.merge .dot { background: var(--blocked); }
  .card h3 {
    margin: 0; font-size: 13px; font-weight: 600; line-height: 1.4;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    overflow: hidden; word-break: break-word;
  }
  .card-foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; row-gap: 3px; color: var(--text-3); font-size: 12px; }
  .card-foot .card-assignee { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-foot .card-assignee.muted { color: var(--text-3); }
  .card-foot .card-time { margin-left: auto; white-space: nowrap; color: var(--text-3); }
  .chip svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  .chip-runtime, .chip-assignee { display: inline-flex; align-items: center; gap: 4px; }
  .chip-runtime > span, .chip-assignee > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .empty { color: var(--text-3); font-size: 12px; text-align: center; padding: 18px 0; }
  .overlay {
    position: fixed; inset: 0; background: var(--mask-bg); backdrop-filter: blur(6px);
    display: flex; align-items: center; justify-content: center; padding: 24px; z-index: 50;
  }
  .hidden { display: none !important; }
  .modal {
    width: min(560px, 100%); max-height: 88vh; overflow: auto;
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-lg);
    box-shadow: 0 24px 64px var(--shadow); padding: 20px;
  }
  .modal.wide { width: min(720px, 100%); }
  .modal:focus { outline: none; }
  .modal h2 { margin: 0 0 4px; font-size: 17px; }
  .modal .hint { margin: 0 0 16px; color: var(--text-2); font-size: 12px; }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 12px; color: var(--text-2); margin-bottom: 5px; }
  .field input, .field select, .field textarea { width: 100%; }
  .field input[type="checkbox"] { width: auto; }
  .field label.check-field { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--text); cursor: pointer; margin-bottom: 0; }
  .field label.check-field input { margin-top: 3px; flex: none; }
  .field .hint { margin: 6px 0 0; font-size: 12px; color: var(--text-2); }
  .field textarea { min-height: 76px; resize: vertical; }
  .row { display: flex; gap: 10px; }
  .row .field { flex: 1; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
  .status-line { display: flex; align-items: center; gap: 8px; margin: 10px 0 12px; }
  .next-step {
    border: 1px solid var(--line); border-radius: var(--radius-md); padding: 12px; margin: 0 0 14px;
    background: var(--panel-2);
  }
  .next-title { font-size: 12px; letter-spacing: .08em; color: var(--text-3); margin-bottom: 4px; }
  .next-status { font-size: 14px; font-weight: 600; line-height: 1.45; }
  .next-detail { margin-top: 6px; font-size: 12.5px; color: var(--text-2); display: flex; flex-direction: column; gap: 5px; }
  .next-detail .kv { display: flex; gap: 8px; flex-wrap: wrap; align-items: baseline; }
  .next-detail .kv b { color: var(--text-2); font-weight: 500; flex: none; }
  .next-line { font-size: 12.5px; color: var(--text-2); }
  .code-path {
    font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
    background: var(--code-bg); border: 1px solid var(--line); border-radius: 6px;
    padding: 1px 5px; color: var(--text); word-break: break-all;
  }
  .next-field { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
  .next-field label { font-size: 12px; color: var(--text-2); margin: 0; }
  .next-field input { width: 100%; }
  .next-list { margin: 8px 0 0; padding-left: 18px; color: var(--review); font-size: 12.5px; display: flex; flex-direction: column; gap: 3px; }
  .next-list li.ok { color: var(--ok); list-style: none; margin-left: -16px; }
  .next-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; align-items: center; }
  .next-actions button:disabled { opacity: .45; cursor: not-allowed; transform: none; }
  .next-moves { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .next-moves button { padding: 4px 9px; font-size: 12px; border-radius: 7px; color: var(--text-2); background: transparent; }
  .next-alert {
    border: 1px solid var(--st-bad-line); background: color-mix(in srgb, var(--bad) 16%, transparent); color: var(--text);
    border-radius: 9px; padding: 9px 10px; margin-top: 8px; font-size: 12.5px; line-height: 1.5;
  }
  .next-alert.warn { border-color: var(--st-warn-line); background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); }
  .next-failure {
    border: 1px solid var(--btn-danger-line); background: color-mix(in srgb, var(--bad) 16%, transparent);
    border-radius: 10px; padding: 10px; margin-top: 8px;
  }
  .next-failure .ftitle { font-weight: 600; color: var(--text); font-size: 13px; }
  .next-failure .fdetail { margin-top: 3px; color: var(--text-2); font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
  .next-failure .fhint { margin-top: 5px; color: var(--text); font-size: 12px; }
  .next-output { margin-top: 8px; }
  .next-output summary { cursor: pointer; color: var(--text-2); font-size: 12px; }
  .next-output .pre { margin-top: 6px; max-height: 200px; }
  .next-gate { margin-top: 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: color-mix(in srgb, var(--bg) 60%, transparent); font-size: 12.5px; color: var(--text-2); }
  .next-gate.passed { border-color: var(--st-ok-line); color: var(--ok); }
  .next-gate.failed { border-color: var(--st-bad-line); color: var(--text); }
  .next-artifacts { margin-top: 6px; font-size: 12.5px; color: var(--text-2); }
  .next-artifacts a { color: var(--accent); }
  .source-box {
    border: 1px solid var(--line); border-radius: 10px; padding: 10px 11px;
    margin-bottom: 12px; background: var(--panel-2);
  }
  .source-box .source-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 12.5px; margin-bottom: 6px; color: var(--text); }
  .source-box .source-grid { display: grid; grid-template-columns: 72px 1fr; gap: 5px 10px; font-size: 12px; color: var(--text-2); margin: 0; }
  .source-box .source-grid dt { color: var(--text-3); }
  .source-box .source-grid dd { margin: 0; word-break: break-word; }
  .source-note { font-size: 12px; color: var(--text-3); }
  .source-box .source-head .source-note { margin: 0; }
  #runtime-filter, #repo-filter { width: 128px; }
  #filters-toggle { display: none; }
  .board-filters { display: contents; }
  .view-switch { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--control-border); border-radius: var(--radius-md); background: var(--panel-2); }
  .view-switch button { border: 0; background: transparent; padding: 5px 9px; font-size: 12px; border-radius: 6px; color: var(--text-2); }
  .view-switch button[aria-pressed="true"] { background: var(--panel); color: var(--text); box-shadow: 0 1px 2px var(--shadow); }
  #saved-filter-select { width: 118px; }
  .filter-count { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px; background: var(--accent); color: var(--bg); font: 12px/1 var(--mono); }
  .task-table-wrap { padding: 16px 22px 24px; overflow-x: auto; }
  .task-table { width: 100%; min-width: 760px; border-collapse: collapse; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius-lg); overflow: hidden; }
  .task-table th { text-align: left; font-size: 12px; color: var(--text-3); font-weight: 500; padding: 0; border-bottom: 1px solid var(--line); background: var(--panel-2); }
  .task-table th .th-sort { display: flex; align-items: center; gap: 4px; width: 100%; padding: 10px 12px; border: 0; border-radius: 0; background: transparent; color: inherit; font: inherit; text-align: left; white-space: nowrap; }
  .task-table th .th-sort:hover { background: var(--panel); color: var(--text); }
  .task-table th .th-sort:focus-visible { outline-offset: -2px; }
  .task-table th .sort-arrow { opacity: .38; }
  .task-table th.sorted .th-sort { color: var(--text); }
  .task-table th.sorted .sort-arrow { color: var(--accent); opacity: 1; }
  .task-table td { padding: 10px 12px; border-bottom: 1px solid var(--line-soft); font-size: 13px; vertical-align: top; }
  .task-table tr:last-child td { border-bottom: 0; }
  .task-table tbody tr { cursor: pointer; }
  .task-table tbody tr:hover, .task-table tbody tr:focus-visible { background: var(--panel-2); outline: none; }
  .task-table .tt-title { font-weight: 600; min-width: 220px; }
  .task-table td:nth-child(1), .task-table td:nth-child(2), .task-table td:nth-child(4), .task-table td:nth-child(7) { white-space: nowrap; }
  .task-table th:nth-child(1), .task-table td:nth-child(1) { width: 76px; }
  .task-table th:nth-child(2), .task-table td:nth-child(2) { width: 78px; }
  .task-table th:nth-child(4), .task-table td:nth-child(4) { width: 108px; }
  .task-table th:nth-child(5), .task-table td:nth-child(5) { width: 96px; }
  .task-table th:nth-child(6), .task-table td:nth-child(6) { width: 128px; }
  .task-table th:nth-child(7), .task-table td:nth-child(7) { width: 100px; }
  .task-table .tt-meta { color: var(--text-3); font-size: 12px; }
  .task-table .empty-row { text-align: center; color: var(--text-3); padding: 24px; }
  .task-table-wrap[hidden], .board[hidden] { display: none; }

  .detail-tabs { display: flex; gap: 4px; margin: 0 0 14px; border-bottom: 1px solid var(--line); }
  .detail-tab {
    border: 0; border-bottom: 2px solid transparent; border-radius: 8px 8px 0 0;
    background: transparent; color: var(--muted); padding: 8px 12px; cursor: pointer;
  }
  .detail-tab[aria-selected="true"] { color: var(--text); border-bottom-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
  .tab-panel[hidden] { display: none; }
  .tab-panel .field:last-child { margin-bottom: 0; }
  .run-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .run-grid .field { margin-bottom: 12px; }
  @media (max-width: 640px) { .run-grid { grid-template-columns: 1fr; } }
  .pre {
    background: var(--code-bg); border: 1px solid var(--line); border-radius: 10px;
    padding: 10px; white-space: pre-wrap; word-break: break-word;
    font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text);
    max-height: 220px; overflow: auto;
  }
  .comments { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; max-height: min(320px, 42vh); overflow: auto; }
  .comment { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; background: var(--code-bg); }
  .comment-meta { font-size: 12px; color: var(--text-2); margin-bottom: 3px; }
  .comment-body { white-space: pre-wrap; word-break: break-word; font-size: 13px; }
  .comment-row { display: flex; gap: 8px; }
  .comment-row input { flex: 1; }
  .toast {
    position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%) translateY(20px);
    background: var(--panel-2); border: 1px solid var(--line); color: var(--text);
    padding: 10px 16px; border-radius: 10px; font-size: 13px; opacity: 0;
    transition: opacity .18s, transform .18s; pointer-events: none; z-index: 80;
    max-width: 80vw;
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  .toast.err { border-color: var(--st-bad-line); color: var(--text); }

  /* Assignee combobox: same structure and scroll feel as nudge's picker, in
     this page's palette. Native selects cannot be searched, and the roster is
     long enough (every adapter plus every position) that typing is the only
     practical way to pick one. */
  .assignee { position: relative; }
  .assignee-btn {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    width: 100%; padding: 8px 10px;
    border: 1px solid var(--control-border); border-radius: 8px;
    background: var(--panel-2); color: var(--text);
    font: inherit; font-size: 13px; line-height: 1.45; text-align: left; cursor: pointer;
  }
  .assignee-btn:hover { border-color: var(--line); }
  .assignee-btn:focus-visible { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); outline: var(--focus-ring-width) solid var(--focus-ring); outline-offset: var(--focus-ring-offset); }
  .assignee-btn[aria-expanded="true"] { border-color: var(--accent); }
  .assignee-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .assignee-caret { flex: none; color: var(--muted); font-size: 12px; line-height: 1; }
  .assignee-menu {
    position: fixed; z-index: 90; display: flex; flex-direction: column; gap: 6px;
    padding: 8px; border: 1px solid var(--line); border-radius: 10px;
    background: var(--panel); box-shadow: 0 18px 40px var(--shadow);
  }
  .assignee-menu[hidden] { display: none !important; }
  .filter-assignee { width: 170px; flex: none; }
  .assignee-search {
    flex: 0 0 auto; width: 100%; padding: 6px 9px;
    border: 1px solid var(--control-border); border-radius: 7px;
    background: var(--bg); color: var(--text); font: inherit; font-size: 12px; outline: none;
  }
  .assignee-search:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
  .assignee-search::placeholder { color: var(--muted); }
  .assignee-list {
    display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px;
    overflow-y: auto; min-height: 0;
  }
  .assignee-list::-webkit-scrollbar { width: 8px; }
  .assignee-list::-webkit-scrollbar-track { background: transparent; }
  .assignee-list::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--text-3) 40%, transparent); border-radius: 99px; }
  .assignee-list::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, var(--text-3) 60%, transparent); }
  .assignee-option {
    display: flex; align-items: center; gap: 6px; width: 100%; min-height: 30px; padding: 7px 8px;
    border: 0; border-radius: 7px; background: transparent; color: var(--text);
    font: inherit; font-size: 12px; line-height: 1.4; text-align: left; cursor: pointer;
  }
  .assignee-option:hover, .assignee-option.active { background: color-mix(in srgb, var(--text-3) 16%, transparent); color: var(--text); }
  .assignee-mark { flex: none; width: 12px; color: var(--accent); visibility: hidden; }
  .assignee-option[aria-selected="true"] .assignee-mark { visibility: visible; }
  .assignee-option[aria-selected="true"] { color: var(--text); }
  .assignee-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .assignee-empty { padding: 6px 8px; font-size: 12px; color: var(--muted); }
  /* 定时任务是这个面板里的第二个视图，不整页跳走：切换只是把它显出来，
     看板的 DOM 与筛选状态留在内存里，切回来原样可见。 */
  #view-scheduled { flex: 1; display: flex; min-height: 0; }
  #view-scheduled[hidden] { display: none; }
  #board[hidden] { display: none; }
  .tools[hidden] { display: none; }
  #scheduled-frame { flex: 1; width: 100%; border: 0; min-height: 72vh; }
  .col-nav-wrap { display: none; }
  .col-nav-wrap[hidden] { display: none; }
  .col-nav { display: flex; gap: 6px; padding: 2px 4px; overflow-x: auto; flex: 1 1 auto; min-width: 0; scrollbar-width: none; scroll-snap-type: x proximity; }
  .col-nav::-webkit-scrollbar { display: none; }
  .col-nav button { display: inline-flex; align-items: center; gap: 5px; min-height: 44px; padding: 6px 10px; border-radius: 999px; background: var(--panel); font-size: 12px; white-space: nowrap; flex: none; scroll-snap-align: start; }
  .col-nav button.active { border-color: var(--accent); color: var(--text); background: color-mix(in srgb, var(--accent) 14%, var(--panel)); }
  .col-nav .count { color: var(--text-3); font: 12px/1 var(--mono); }
  @media (max-width: 640px) {
    .col-nav-wrap { display: flex; align-items: center; gap: 2px; padding: 7px 2px 5px; border-bottom: 1px solid var(--line); background: var(--panel); position: relative; flex: none; }
    .col-nav-arrow { flex: none; width: 44px; min-width: 44px; min-height: 44px; padding: 0; border: 0; border-radius: 999px; background: transparent; color: var(--text); font-size: 22px; line-height: 1; cursor: pointer; }
    .col-nav-arrow:hover:not(:disabled) { background: var(--panel-2); }
    .col-nav-arrow:disabled { opacity: .28; cursor: default; }
  }
  /* 1366px laptops: 6 columns of 200px + gaps + padding overflowed by 42px.
     Shrink the column floor while keeping the six-column board intact. */
  @media (max-width: 1400px) and (min-width: 901px) {
    .board { grid-template-columns: repeat(6, minmax(168px, 1fr)); }
  }
  @media (max-width: 900px) {
    .top { flex-direction: column; align-items: flex-start; }
    .board { grid-template-columns: repeat(6, 250px); }
  }

  @media (max-width: 640px) {
    .board { grid-template-columns: repeat(6, minmax(240px, 82vw)); padding: 12px 12px 22px; scroll-padding-inline: 12px; }
    body.embedded .top { padding: 8px 10px; }
    .tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "org new" "search toggle" "view saved" "filters filters"; gap: var(--touch-target-gap); width: 100%; }
    body.embedded .tools { display: grid; width: 100%; }
    #org-select { grid-area: org; width: 100% !important; min-width: 0; }
    #new-btn { grid-area: new; min-height: 44px; white-space: nowrap; padding: 8px 12px; }
    #search { grid-area: search; min-width: 0; width: 100% !important; }
    #filters-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 6px; grid-area: toggle; min-height: 44px; white-space: nowrap; }
    .board-filters { grid-area: filters; display: none; grid-template-columns: 1fr 1fr; gap: var(--touch-target-gap); }
    .board-filters.open { display: grid; }
    .board-filters .filter-assignee { grid-column: 1 / -1; width: auto; min-width: 0; }
    .board-filters #runtime-filter, .board-filters #repo-filter { width: auto; min-width: 0; }
    .view-switch { grid-area: view; justify-self: start; }
    .view-switch button { min-width: 44px; min-height: 44px; }
    #saved-filter-select { grid-area: saved; width: 100%; min-width: 0; max-width: 190px; justify-self: end; }
    #token-btn { display: none; }
    input, select, textarea, button, .assignee-btn { min-height: 44px; }
    input, select, textarea { font-size: 16px; }
    .assignee-option { min-height: var(--touch-target-size); }
    .modal { padding: 16px; }
    .detail-tabs { overflow-x: auto; }
    .task-table-wrap { padding: 12px; overflow: visible; }
    .task-table { min-width: 0; width: 100%; border: 0; border-radius: 0; background: transparent; overflow: visible; }
    .task-table thead { display: none; }
    .task-table tbody, .task-table tr, .task-table td { display: block; }
    .task-table tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 10px; min-height: 44px; margin-bottom: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); }
    .task-table td { padding: 0; border: 0; white-space: normal !important; word-break: normal; overflow-wrap: anywhere; }
    .task-table td::before { content: attr(data-label); display: block; margin-bottom: 2px; font-family: var(--sans); font-size: 12px; letter-spacing: .04em; color: var(--text-3); }
    .task-table td.tt-title { grid-column: 1 / -1; order: -1; min-width: 0; font-size: 15px; font-weight: 650; line-height: 1.4; }
    .task-table td.tt-title::before { display: none; }
    .task-table td.empty-row { grid-column: 1 / -1; padding: 24px 12px; text-align: center; color: var(--text-3); }
    .task-table td.empty-row::before { display: none; }
    .field label.check-field { min-height: 44px; align-items: center; }
    .field label.check-field input { margin-top: 0; width: 18px; height: 18px; }
    .actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--touch-target-gap); }
    .actions > :only-child { grid-column: 1 / -1; }
    .actions button { width: 100%; min-width: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  }`;
