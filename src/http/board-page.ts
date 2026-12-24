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
<link rel="stylesheet" href="/zeus-tokens.css">
<style>
  * { box-sizing: border-box; }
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
    .tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "org new" "search toggle" "filters filters" "view saved"; gap: 6px; width: 100%; }
    body.embedded .tools { display: grid; width: 100%; }
    #org-select { grid-area: org; width: 100% !important; min-width: 0; }
    #new-btn { grid-area: new; min-height: 44px; white-space: nowrap; padding: 8px 12px; }
    #search { grid-area: search; min-width: 0; width: 100% !important; }
    #filters-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 6px; grid-area: toggle; min-height: 44px; white-space: nowrap; }
    .board-filters { grid-area: filters; display: none; grid-template-columns: 1fr 1fr; gap: 6px; }
    .board-filters.open { display: grid; }
    .board-filters .filter-assignee { grid-column: 1 / -1; width: auto; min-width: 0; }
    .board-filters #runtime-filter, .board-filters #repo-filter { width: auto; min-width: 0; }
    .view-switch { grid-area: view; justify-self: start; }
    .view-switch button { min-width: 44px; min-height: 44px; }
    #saved-filter-select { grid-area: saved; width: 100%; min-width: 0; max-width: 190px; justify-self: end; }
    #token-btn { display: none; }
    input, select, textarea, button, .assignee-btn { min-height: 44px; }
    input, select, textarea { font-size: 16px; }
    .assignee-option { min-height: 40px; }
    .modal { padding: 16px; }
    .detail-tabs { overflow-x: auto; }
    .task-table-wrap { padding: 12px; }
    .task-table td { padding: 12px 10px; }
    .task-table tbody tr { min-height: 44px; }
    .field label.check-field { min-height: 44px; align-items: center; }
    .field label.check-field input { margin-top: 0; width: 18px; height: 18px; }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  }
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
    if (ev.data.type === 'zeus-refresh') window.dispatchEvent(new Event('zeus-refresh'));
    if (ev.data.type === 'zeus-board-new') {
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
  try {
    if (window.parent && window.parent !== window) {
      applyTheme(window.parent.document.documentElement.dataset.theme);
      setPageLang(window.parent.document.documentElement.lang === 'en' ? 'en' : 'zh-CN');
    }
  } catch (e) {}
})();
(function () {
  /* Embedded in the supervisor's #/board view: keep the board's own toolbar
     but drop its title/nav/back-link so there are not two shells. */
  var embedded = new URLSearchParams(location.search).get('embed') === '1';
  if (embedded) document.body.classList.add('embedded');
  var pageLang = window.__ZEUS_PAGE_LANG__ === 'en' ? 'en' : 'zh-CN';
  function T(zh, en) { return pageLang === 'en' ? en : zh; }

  /* 视图切换：定时任务是这个面板里的一个菜单，点开在面板内展开，
     不整页跳走；看板的 DOM、筛选与滚动位都留在内存里。 */
  function viewLabels(name) {
    return name === 'scheduled'
      ? [T('到点出文本 · 不进看板', 'Text on schedule · not on the board'), T('zeus · 定时任务', 'zeus · Scheduled')]
      : [T('zeus 交付看板 · 人 + Agent 项目管理', 'zeus delivery board · human + Agent project management'), T('Apollo · 项目看板', 'Apollo · Project board')];
  }
  function showView(name) {
    var sched = name === 'scheduled';
    var v = viewLabels(sched ? 'scheduled' : 'board');
    var tableMode = !sched && state.viewMode === 'table';
    document.getElementById('board').hidden = sched || tableMode;
    var tableWrap = document.getElementById('table-wrap');
    if (tableWrap) tableWrap.hidden = sched || !tableMode;
    var colNav = document.getElementById('col-nav');
    if (colNav) colNav.hidden = sched || tableMode;
    var colNavWrap = document.getElementById('col-nav-wrap');
    if (colNavWrap) colNavWrap.hidden = sched || tableMode;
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
    ['backlog', '待处理', 'var(--backlog)'],
    ['todo', '待办', 'var(--todo)'],
    ['in_progress', '进行中', 'var(--progress)'],
    ['in_review', '待审查', 'var(--review)'],
    ['blocked', '阻塞', 'var(--blocked)'],
    ['done', '已完成', 'var(--done)']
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
    tasks: [], participants: [], search: '', assignee: '', runtime: '', repo: '',
    viewMode: 'board', savedFilters: [], activeSavedFilter: '', sortKey: '', sortDir: '',
    detailId: null, detailTab: 'detail', detailReviewable: false,
    detailTask: null, detailDiagnostics: null, detailArtifacts: null, detailMergeBlocked: null,
    mergeBlocked: {},
    // Organizations are injected by the server; the page always talks to one
    // org at a time so cards from different orgs never share a column.
    orgs: Array.isArray(window.__ZEUS_BOARD_ORGS__) ? window.__ZEUS_BOARD_ORGS__ : [],
    orgId: ''
  };
  var COL_LABEL = {};
  COLS.forEach(function (col) { COL_LABEL[col[0]] = col[1]; });
  var COL_EN = {
    backlog: 'Backlog', todo: 'Todo', in_progress: 'In Progress',
    in_review: 'In Review', blocked: 'Blocked', done: 'Done'
  };
  function colLabel(key) { return pageLang === 'en' ? (COL_EN[key] || key) : (COL_LABEL[key] || key); }
  function moveLabels() {
    return {
      backlog: { todo: T('移到 Todo', 'Move to Todo') },
      todo: { blocked: T('标记阻塞', 'Mark blocked') },
      in_progress: { in_review: T('提交评审', 'Submit for review'), todo: T('移回 Todo', 'Move back to Todo'), blocked: T('标记阻塞', 'Mark blocked') },
      in_review: { in_progress: T('退回进行中', 'Return to In Progress'), blocked: T('标记阻塞', 'Mark blocked') },
      blocked: { todo: T('移回 Todo', 'Move back to Todo'), in_progress: T('移到进行中', 'Move to In Progress') }
    };
  }
  var boardEl = document.getElementById('board');
  var toastTimer = null;
  // Hub mode: the cookie is the credential and /api/auth/me hands over the
  // CSRF half. Token mode stays exactly as it was.
  var hubAuth = !!window.__ZEUS_HUB_AUTH__;
  var hubCsrf = '';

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
    document.querySelectorAll('[data-en-title]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-title')) el.setAttribute('data-zh-title', el.getAttribute('title') || '');
      el.setAttribute('title', en ? el.getAttribute('data-en-title') : el.getAttribute('data-zh-title'));
    });
    document.querySelectorAll('[data-en-aria]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-aria')) el.setAttribute('data-zh-aria', el.getAttribute('aria-label') || '');
      el.setAttribute('aria-label', en ? el.getAttribute('data-en-aria') : el.getAttribute('data-zh-aria'));
    });
    document.querySelectorAll('[data-en-html]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-html')) el.setAttribute('data-zh-html', el.innerHTML);
      el.innerHTML = en ? el.getAttribute('data-en-html') : el.getAttribute('data-zh-html');
    });
    document.title = T('Apollo Board · zeus', 'Apollo Board · zeus');
  }
  function applyPageLanguage(next) {
    pageLang = next === 'en' ? 'en' : 'zh-CN';
    document.documentElement.lang = pageLang;
    translateStatic();
    showView(location.hash === '#scheduled' ? 'scheduled' : 'board');
    if (state.tasks.length) render();
    if (typeof renderSavedFilters === 'function') renderSavedFilters();
    if (state.detailId) openDetail(state.detailId, true);
    if (state.participants.length) {
      var filterPick = filterCombo.selected();
      filterCombo.reset();
      if (filterPick && state.assignee) filterCombo.select(filterPick, true);
      var detailPick = assigneeCombo.selected();
      assigneeCombo.select(detailPick, true);
      var createPick = createCombo.selected();
      createCombo.select(createPick, true);
    }
  }
  window.__ZEUS_ON_LANG__ = applyPageLanguage;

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
    if (Number.isNaN(d.getTime())) return String(iso);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
      + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtShort(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtElapsed(iso) {
    if (!iso) return '—';
    var t = new Date(iso).getTime();
    if (Number.isNaN(t)) return '—';
    var seconds = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (seconds < 60) return T('刚刚', 'just now');
    if (seconds < 3600) return Math.floor(seconds / 60) + T(' 分钟', 'm');
    if (seconds < 86400) return Math.floor(seconds / 3600) + T(' 小时', 'h');
    return Math.floor(seconds / 86400) + T(' 天', 'd');
  }
  function fmtDuration(ms) {
    if (typeof ms !== 'number' || Number.isNaN(ms)) return '';
    var seconds = Math.max(0, Math.round(ms / 1000));
    if (seconds < 60) return seconds + T(' 秒', 's');
    if (seconds < 3600) return Math.floor(seconds / 60) + T(' 分 ', 'm ') + (seconds % 60) + T(' 秒', 's');
    return Math.floor(seconds / 3600) + T(' 小时 ', 'h ') + Math.floor((seconds % 3600) / 60) + T(' 分', 'm');
  }
  function toast(message, isError) {
    var el = document.getElementById('toast');
    if (pageLang === 'en') {
      if (message.indexOf('已创建 ') === 0 && message.indexOf(' 并开始执行') > 0) {
        message = 'Created ' + message.slice(4, message.indexOf(' 并开始执行')) + ' and started';
      } else if (message === '已通过审查并合并到主分支') message = 'Approved and merged into the main branch';
      else if (message === '已驳回，卡片回到 Todo') message = 'Rejected; card returned to Todo';
      else if (message.indexOf('派发失败：') === 0) message = 'Dispatch failed: ' + message.slice(5);
      else if (message.indexOf('合并被阻塞：') === 0) message = 'Merge blocked: ' + message.slice(6);
      else if (message.indexOf('运行状态：') === 0) message = 'Run status: ' + message.slice(5);
      else if (message.indexOf('仓库列表读取失败：') === 0) message = 'Failed to load repositories: ' + message.slice(9);
      else if (message.indexOf('已创建 ') === 0 && message.indexOf('，但自动派发失败：') > 0) {
        var at = message.indexOf('，但自动派发失败：');
        message = 'Created ' + message.slice(4, at) + ', but auto-dispatch failed: ' + message.slice(at + 9);
      } else if (message === '标题不能为空') message = 'Title is required';
    }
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
        if (!res.ok) {
          var error = new Error(body.message || ('HTTP ' + res.status));
          error.status = res.status;
          error.code = body.code || '';
          error.details = body.details || null;
          throw error;
        }
        return body;
      });
    });
  }

  function participantLabel(ref) {
    if (!ref) return T('未分配', 'Unassigned');
    var prefix = ref.type === 'agent' ? '@' : ref.type === 'role' ? T('岗位 ', 'role ') : '';
    var label = prefix + (ref.name || ref.id);
    // A Profile is listed as an agent; the suffix says which CLI will run.
    return ref.baseAgentId ? label + ' · ' + ref.baseAgentId : label;
  }

  function runtimeOf(task) {
    return (task.execution && task.execution.runtimeId) || (task.assignee && task.assignee.baseAgentId) || '';
  }
  function repoOf(task) {
    return task.repo || (task.execution && task.execution.repo) || '';
  }
  function shortRepo(path) {
    var parts = String(path || '').split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(path || '');
  }
  function shortAssignee(ref) {
    if (!ref) return '';
    var prefix = ref.type === 'agent' ? '@' : ref.type === 'role' ? T('岗位 ', 'role ') : '';
    return prefix + (ref.name || ref.id);
  }
  function localSource(task) {
    var origin = task.origin;
    if (origin) {
      if (/nudge/i.test(origin.id || '') || /nudge/i.test(origin.name || '')) return { kind: 'nudge', label: 'nudge' };
      return { kind: 'origin', label: origin.name || origin.id };
    }
    var d = task.description || '';
    if (/只修改 zeus 当前隔离 worktree|Change only the current isolated zeus worktree/i.test(d)
      || (/^##\\s+(定位|Where)\\s*$/m.test(d) && /^##\\s+(证据|Evidence)\\s*$/m.test(d))) {
      return { kind: 'nudge', label: 'nudge' };
    }
    return { kind: 'none', label: '' };
  }
  function failureBrief(task) {
    var ev = task.evidence || '';
    if (/audit gate failed/i.test(ev)) {
      var m = /audit gate failed[^\\n]*/i.exec(ev);
      return T('门禁失败', 'Gate failed') + (m ? T('：', ': ') + m[0].slice(0, 80) : '');
    }
    if (/dispatch failed/i.test(ev)) return T('派发失败', 'Dispatch failed');
    if (/timed out|timeout/i.test(ev)) return T('运行超时', 'Run timed out');
    var exit = /exited with code\\s+(\\d+)/i.exec(ev);
    if (exit) return T('CLI 退出码 ', 'CLI exit code ') + exit[1];
    return T('运行失败', 'Run failed');
  }
  function cardStatus(task) {
    if (task.status === 'in_review' && state.mergeBlocked[task.id]) {
      return { cls: 'merge', label: T('合并阻塞', 'Merge blocked'), title: T('合并被阻塞：打开卡片查看原因', 'Merge blocked: open the card for details') };
    }
    if (task.status === 'in_progress') return { cls: 'running', label: T('运行中', 'Running'), title: T('运行中', 'Running') };
    if (task.status === 'in_review') return { cls: 'review', label: T('待审', 'In review'), title: T('等待评审', 'Awaiting review') };
    if (task.status === 'blocked') {
      var brief = failureBrief(task);
      return { cls: 'failed', label: T('失败', 'Failed'), title: brief };
    }
    return null;
  }
  function fillFilterSelect(id, blankLabel, values, labeler) {
    var select = document.getElementById(id);
    if (!select) return '';
    var previous = state[id === 'runtime-filter' ? 'runtime' : 'repo'];
    select.textContent = '';
    var blank = document.createElement('option');
    blank.value = '';
    blank.textContent = blankLabel;
    select.append(blank);
    values.forEach(function (value) {
      var option = document.createElement('option');
      option.value = value;
      option.textContent = labeler ? labeler(value) : value;
      option.title = value;
      select.append(option);
    });
    select.value = values.indexOf(previous) >= 0 ? previous : '';
    return select.value;
  }
  function renderFilterOptions() {
    var runtimes = [];
    var repos = [];
    state.tasks.forEach(function (task) {
      var rt = runtimeOf(task);
      if (rt && runtimes.indexOf(rt) < 0) runtimes.push(rt);
      var repo = repoOf(task);
      if (repo && repos.indexOf(repo) < 0) repos.push(repo);
    });
    runtimes.sort();
    repos.sort();
    state.runtime = fillFilterSelect('runtime-filter', T('全部运行时', 'All runtimes'), runtimes);
    state.repo = fillFilterSelect('repo-filter', T('全部仓库', 'All repositories'), repos, shortRepo);
  }
  function matchesFilters(task, query) {
    if (state.assignee && (!task.assignee || task.assignee.id !== state.assignee)) return false;
    if (state.runtime && runtimeOf(task) !== state.runtime) return false;
    if (state.repo && repoOf(task) !== state.repo) return false;
    if (!query) return true;
    var src = localSource(task);
    var hay = [
      task.title, task.id, task.description || '', src.label,
      runtimeOf(task), repoOf(task), shortRepo(repoOf(task))
    ].join(' ').toLowerCase();
    return hay.indexOf(query) >= 0;
  }
  var ICON_RUNTIME = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9l3 3-3 3M13 15h3"/></svg>';
  var ICON_USER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
  function displayTitle(title) {
    // Keep cards scannable: long ISO timestamps embedded in seeded titles wrap
    // mid-token. Trim the year/seconds in the visible copy; the full title stays
    // in the tooltip and detail dialog.
    return String(title || '').replace(/(?:^|\\s)(?:20\\d{2})-(\\d{2})-(\\d{2})T(\\d{2}:\\d{2})(?::\\d{2})?(?:\\.\\d+)?Z?/g, function (m, mo, d, hm) {
      return m.charAt(0).trim() ? ' ' + mo + '-' + d + ' ' + hm : mo + '-' + d + ' ' + hm;
    });
  }
  function cardHtml(task) {
    if (state.mergeBlocked[task.id] && task.status !== 'in_review') delete state.mergeBlocked[task.id];
    var src = localSource(task);
    var rt = runtimeOf(task);
    var dot = cardStatus(task);
    var top = '<span class="tid">' + esc(task.id) + '</span>';
    if (src.kind === 'nudge') {
      top += '<span class="chip source nudge" title="' + T('来自 nudge 页面标注', 'Reported from the nudge page') + '">nudge</span>';
    } else if (src.kind === 'origin' && src.label !== rt) {
      top += '<span class="chip source" title="' + T('来源', 'Source') + '">' + esc(src.label) + '</span>';
    }
    if (rt) {
      var rtTitle = src && src.label === rt ? T('运行时 / 来源', 'Runtime / source') : T('运行时', 'Runtime');
      top += '<span class="chip runtime chip-runtime" title="' + esc(rtTitle) + '：' + esc(rt) + '">' + ICON_RUNTIME + '<span>' + esc(rt) + '</span></span>';
    }
    if (dot) {
      top += '<span class="card-status ' + dot.cls + '" title="' + esc(dot.title) + '"><i class="dot"></i>' + esc(dot.label) + '</span>';
    }
    var assignee = task.assignee
      ? '<span class="chip ' + esc(task.assignee.type) + ' chip-assignee" title="' + T('负责人', 'Assignee') + '：' + esc(shortAssignee(task.assignee)) + '">' + ICON_USER + '<span>' + esc(shortAssignee(task.assignee)) + '</span></span>'
      : '<span class="card-assignee muted">' + T('未指派', 'Unassigned') + '</span>';
    var time = '<span class="card-time" title="' + T('更新于 ', 'Updated ') + esc(fmtDateTime(task.updatedAt)) + '">'
      + esc(fmtShort(task.updatedAt)) + T(' · 停留 ', ' · idle ') + esc(fmtElapsed(task.updatedAt)) + '</span>';
    return '<article class="card" tabindex="0" role="button" data-id="' + esc(task.id) + '">'
      + '<div class="card-top">' + top + '</div>'
      + '<h3 title="' + esc(task.title) + '">' + esc(displayTitle(task.title)) + '</h3>'
      + '<div class="card-foot">' + assignee + time + '</div>'
      + '</article>';
  }
  function renderColNav(counts) {
    var nav = document.getElementById('col-nav');
    if (!nav) return;
    nav.innerHTML = COLS.map(function (col) {
      var key = col[0];
      return '<button type="button" data-col-jump="' + key + '">' + esc(colLabel(key))
        + '<span class="count">' + (counts && counts[key] != null ? counts[key] : 0) + '</span></button>';
    }).join('');
    nav.removeAttribute('data-active-col');
    updateColNavArrows();
  }
  function updateColNavArrows() {
    var nav = document.getElementById('col-nav');
    var wrap = document.getElementById('col-nav-wrap');
    if (!nav || !wrap) return;
    var max = Math.max(0, nav.scrollWidth - nav.clientWidth);
    var canLeft = nav.scrollLeft > 8;
    var canRight = max - nav.scrollLeft > 8;
    wrap.classList.toggle('can-left', canLeft);
    wrap.classList.toggle('can-right', canRight);
    var prev = document.getElementById('col-nav-prev');
    var next = document.getElementById('col-nav-next');
    if (prev) prev.disabled = !canLeft;
    if (next) next.disabled = !canRight;
  }
  function syncColNav(key) {
    var nav = document.getElementById('col-nav');
    if (!nav || nav.hidden) return;
    if (nav.getAttribute('data-active-col') === key) return;
    nav.setAttribute('data-active-col', key);
    var buttons = nav.querySelectorAll('[data-col-jump]');
    var activeBtn = null;
    for (var j = 0; j < buttons.length; j++) {
      var match = buttons[j].getAttribute('data-col-jump') === key;
      buttons[j].classList.toggle('active', match);
      if (match) { buttons[j].setAttribute('aria-current', 'true'); activeBtn = buttons[j]; }
      else buttons[j].removeAttribute('aria-current');
    }
    if (activeBtn && nav.scrollWidth > nav.clientWidth) {
      var left = activeBtn.offsetLeft;
      if (left < nav.scrollLeft) nav.scrollLeft = left;
      else if (left + activeBtn.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = left + activeBtn.offsetWidth - nav.clientWidth;
    }
  }
  // ===== Table view column sorting =====
  var TABLE_SORT_COLS = [
    ['id', 'ID', 'ID'],
    ['status', '状态', 'Status'],
    ['title', '标题', 'Title'],
    ['assignee', '负责人', 'Assignee'],
    ['runtime', '运行时', 'Runtime'],
    ['repo', '仓库', 'Repository'],
    ['updated', '更新', 'Updated']
  ];
  function statusOrder(status) {
    for (var i = 0; i < COLS.length; i++) if (COLS[i][0] === status) return i;
    return COLS.length;
  }
  function localeLang() { return pageLang === 'en' ? 'en' : 'zh-CN'; }
  function sortValue(task, key) {
    if (key === 'status') return colLabel(task.status);
    if (key === 'title') return displayTitle(task.title);
    if (key === 'assignee') return task.assignee ? shortAssignee(task.assignee) : '';
    if (key === 'runtime') return runtimeOf(task) || '';
    if (key === 'repo') return repoOf(task) ? shortRepo(repoOf(task)) : '';
    if (key === 'updated') return task.updatedAt || '';
    return task.id || '';
  }
  function compareTableTasks(a, b) {
    var key = state.sortKey;
    if (!key) return 0;
    var dir = state.sortDir === 'desc' ? -1 : 1;
    var cmp = 0;
    if (key === 'status') {
      // Follow the board's column order, not the localized label.
      return (statusOrder(a.status) - statusOrder(b.status)) * dir || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }
    if (key === 'updated') {
      cmp = (Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0);
    } else {
      var av = String(sortValue(a, key) || ''), bv = String(sortValue(b, key) || '');
      // Blank cells sink to the bottom whichever way the column is sorted.
      if (!av && !bv) cmp = 0;
      else if (!av) return 1;
      else if (!bv) return -1;
      else cmp = av.localeCompare(bv, localeLang(), { numeric: true, sensitivity: 'base' });
    }
    if (cmp === 0) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    return cmp * dir;
  }
  function sortedTableTasks(tasks) {
    if (!state.sortKey) return tasks;
    return tasks.slice().sort(compareTableTasks);
  }
  function tableHeadHtml() {
    return '<thead><tr>' + TABLE_SORT_COLS.map(function (col) {
      var key = col[0];
      var active = state.sortKey === key;
      var dir = active ? (state.sortDir === 'desc' ? 'descending' : 'ascending') : 'none';
      var arrow = active ? (state.sortDir === 'desc' ? '↓' : '↑') : '↕';
      return '<th scope="col" aria-sort="' + dir + '"' + (active ? ' class="sorted"' : '') + '>'
        + '<button type="button" class="th-sort" data-sort="' + key + '" title="' + esc(T('按此列排序', 'Sort by this column')) + '">'
        + esc(T(col[1], col[2])) + '<span class="sort-arrow" aria-hidden="true">' + arrow + '</span></button></th>';
    }).join('') + '</tr></thead>';
  }
  function toggleSort(key) {
    if (state.sortKey !== key) { state.sortKey = key; state.sortDir = 'asc'; }
    else if (state.sortDir === 'asc') state.sortDir = 'desc';
    else { state.sortKey = ''; state.sortDir = ''; }
    persistSort();
    if (state.tasks.length) render();
    else renderTable([]);
    var again = document.querySelector('#table-wrap [data-sort="' + key + '"]');
    if (again) { try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); } }
  }
  function loadSort() {
    try {
      var raw = JSON.parse(localStorage.getItem('zeus_board_sort') || 'null');
      if (!raw || !raw.key) return;
      var known = TABLE_SORT_COLS.some(function (col) { return col[0] === raw.key; });
      if (!known) return;
      state.sortKey = raw.key;
      state.sortDir = raw.dir === 'desc' ? 'desc' : 'asc';
    } catch (e) { /* private mode */ }
  }
  function persistSort() {
    try {
      if (!state.sortKey) localStorage.removeItem('zeus_board_sort');
      else localStorage.setItem('zeus_board_sort', JSON.stringify({ key: state.sortKey, dir: state.sortDir }));
    } catch (e) { /* private mode */ }
  }
  function renderTable(tasks) {
    var wrap = document.getElementById('table-wrap');
    if (!wrap) return;
    if (!tasks.length) {
      wrap.innerHTML = '<table class="task-table">' + tableHeadHtml() + '<tbody><tr><td colspan="7" class="empty-row">' + (hasAnyFilter(currentFilter()) ? T('没有匹配的任务', 'No matching tasks') : T('暂无任务', 'No tasks')) + '</td></tr></tbody></table>';
      return;
    }
    var rows = sortedTableTasks(tasks).map(function (task) {
      var repo = repoOf(task);
      return '<tr tabindex="0" role="button" data-id="' + esc(task.id) + '">'
        + '<td class="mono">' + esc(task.id) + '</td>'
        + '<td>' + esc(colLabel(task.status)) + '</td>'
        + '<td class="tt-title">' + esc(displayTitle(task.title)) + '</td>'
        + '<td>' + esc(task.assignee ? shortAssignee(task.assignee) : '—') + '</td>'
        + '<td>' + esc(runtimeOf(task) || '—') + '</td>'
        + '<td class="tt-meta">' + esc(repo ? shortRepo(repo) : '—') + '</td>'
        + '<td class="tt-meta">' + esc(fmtShort(task.updatedAt)) + '</td>'
        + '</tr>';
    }).join('');
    wrap.innerHTML = '<table class="task-table">' + tableHeadHtml() + '<tbody>' + rows + '</tbody></table>';
  }
  function updateFilterBadge() {
    var badge = document.getElementById('filters-count');
    if (!badge) return;
    var count = (state.assignee ? 1 : 0) + (state.runtime ? 1 : 0) + (state.repo ? 1 : 0);
    badge.hidden = count === 0;
    badge.textContent = String(count);
  }
  function render() {
    renderFilterOptions();
    var query = state.search.trim().toLowerCase();
    var activeFilter = !!(query || state.assignee || state.runtime || state.repo);
    var visible = state.tasks.filter(function (task) { return matchesFilters(task, query); });
    var counts = {};
    boardEl.innerHTML = COLS.map(function (col) {
      var key = col[0];
      var tasks = visible.filter(function (task) { return task.status === key; });
      counts[key] = tasks.length;
      var cards = tasks.map(cardHtml).join('');
      return '<section class="col" data-status="' + key + '">'
        + '<div class="col-head"><span class="swatch" style="background:' + col[2] + '"></span>'
        + '<span class="name">' + esc(colLabel(key)) + '</span><span class="count">' + tasks.length + '</span></div>'
        + '<div class="col-body">' + (cards || '<div class="empty">' + (activeFilter ? T('没有匹配的任务', 'No matching tasks') : T('暂无任务', 'No tasks')) + '</div>') + '</div>'
        + '</section>';
    }).join('');
    renderColNav(counts);
    renderTable(visible);
    updateFilterBadge();
    updateActiveColNav();
  }
  function updateActiveColNav() {
    var nav = document.getElementById('col-nav');
    if (!nav || nav.hidden) return;
    var boardRect = boardEl.getBoundingClientRect();
    var cols = boardEl.querySelectorAll('.col');
    var best = null, bestDist = Infinity;
    for (var i = 0; i < cols.length; i++) {
      var r = cols[i].getBoundingClientRect();
      var d = Math.abs(r.left - boardRect.left - 12);
      if (d < bestDist) { bestDist = d; best = cols[i]; }
    }
    if (!best) return;
    syncColNav(best.getAttribute('data-status'));
  }
  // ===== Saved filters + board/table view switch =====
  function currentFilter() {
    return { search: state.search.trim(), assignee: state.assignee || '', runtime: state.runtime || '', repo: state.repo || '' };
  }
  function hasAnyFilter(f) {
    return !!(f && (f.search || f.assignee || f.runtime || f.repo));
  }
  function loadSavedFilters() {
    try {
      var raw = JSON.parse(localStorage.getItem('zeus_board_saved_filters') || '[]');
      return Array.isArray(raw) ? raw.filter(function (item) { return item && item.id && item.name; }).slice(0, 5) : [];
    } catch (e) { return []; }
  }
  function persistSavedFilters() {
    try { localStorage.setItem('zeus_board_saved_filters', JSON.stringify(state.savedFilters)); } catch (e) { /* private mode */ }
  }
  function renderSavedFilters() {
    var sel = document.getElementById('saved-filter-select');
    if (!sel) return;
    var html = '<option value="">' + esc(T('保存的筛选…', 'Saved filters…')) + '</option>'
      + '<option value="__save">' + esc(T('＋ 保存当前筛选', '＋ Save current filter')) + '</option>';
    state.savedFilters.forEach(function (item) {
      html += '<option value="' + esc(item.id) + '">' + esc(item.name) + '</option>';
    });
    sel.innerHTML = html;
    sel.value = state.activeSavedFilter || '';
    syncSavedFilterDelete();
  }
  function clearActiveSavedFilter() {
    state.activeSavedFilter = '';
    var sel = document.getElementById('saved-filter-select');
    if (sel && sel.value !== '__save') sel.value = '';
    syncSavedFilterDelete();
  }
  function syncSavedFilterDelete() {
    var del = document.getElementById('saved-filter-delete');
    if (!del) return;
    var active = false;
    for (var i = 0; i < state.savedFilters.length; i++) {
      if (state.savedFilters[i].id === state.activeSavedFilter) { active = true; break; }
    }
    del.hidden = !active;
  }
  function deleteCurrentFilter() {
    if (!state.activeSavedFilter) return;
    state.savedFilters = state.savedFilters.filter(function (f) { return f.id !== state.activeSavedFilter; });
    state.activeSavedFilter = '';
    persistSavedFilters();
    renderSavedFilters();
    toast(T('已删除筛选', 'Filter deleted'));
  }
  function saveCurrentFilter() {
    var f = currentFilter();
    if (!hasAnyFilter(f)) {
      toast(T('先设置筛选条件再保存', 'Set a filter first'), true);
      renderSavedFilters();
      return;
    }
    var parts = [];
    if (f.assignee) parts.push('@' + f.assignee);
    if (f.runtime) parts.push(f.runtime);
    if (f.repo) parts.push(shortRepo(f.repo));
    if (f.search) parts.push('“' + f.search.slice(0, 18) + '”');
    var item = { id: 'f' + Date.now().toString(36), name: parts.join(' · ') || T('我的筛选', 'My filter'), search: f.search, assignee: f.assignee, runtime: f.runtime, repo: f.repo };
    state.savedFilters.unshift(item);
    state.savedFilters = state.savedFilters.slice(0, 5);
    state.activeSavedFilter = item.id;
    persistSavedFilters();
    renderSavedFilters();
    toast(T('已保存筛选', 'Filter saved'));
  }
  function applySavedFilter(id) {
    var f = null;
    for (var i = 0; i < state.savedFilters.length; i++) if (state.savedFilters[i].id === id) { f = state.savedFilters[i]; break; }
    if (!f) return;
    state.search = f.search || '';
    state.runtime = f.runtime || '';
    state.repo = f.repo || '';
    state.assignee = f.assignee || '';
    var searchEl = document.getElementById('search');
    if (searchEl) searchEl.value = state.search;
    var person = null;
    if (state.assignee) {
      for (var j = 0; j < state.participants.length; j++) {
        if (state.participants[j].id === state.assignee) { person = state.participants[j]; break; }
      }
    }
    if (person) filterCombo.select(person, true); else filterCombo.reset();
    state.activeSavedFilter = id;
    renderSavedFilters();
    render();
  }
  function applyViewMode(mode, silent) {
    state.viewMode = mode === 'table' ? 'table' : 'board';
    document.querySelectorAll('[data-view-btn]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-view-btn') === state.viewMode));
    });
    if (!silent) {
      try { localStorage.setItem('zeus_board_view', state.viewMode); } catch (e) { /* private mode */ }
      persistSort();
    }
    showView(location.hash === '#scheduled' ? 'scheduled' : 'board');
    if (state.tasks.length) render();
  }
  function initBoardUi() {
    try {
      var savedMode = localStorage.getItem('zeus_board_view');
      if (savedMode === 'table' || savedMode === 'board') state.viewMode = savedMode;
    } catch (e) { /* private mode */ }
    state.savedFilters = loadSavedFilters();
    loadSort();
    applyViewMode(state.viewMode, true);
    renderSavedFilters();
    var toggle = document.getElementById('filters-toggle');
    var panel = document.getElementById('board-filters');
    if (toggle && panel) toggle.addEventListener('click', function () {
      var open = !panel.classList.contains('open');
      panel.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });
    document.querySelectorAll('[data-view-btn]').forEach(function (btn) {
      btn.addEventListener('click', function () { applyViewMode(btn.getAttribute('data-view-btn')); });
    });
    var savedSel = document.getElementById('saved-filter-select');
    if (savedSel) savedSel.addEventListener('change', function () {
      var value = this.value;
      if (!value) return;
      if (value === '__save') { saveCurrentFilter(); return; }
      applySavedFilter(value);
    });
    var delBtn = document.getElementById('saved-filter-delete');
    if (delBtn) delBtn.addEventListener('click', deleteCurrentFilter);
    var tableWrap = document.getElementById('table-wrap');
    if (tableWrap) {
      tableWrap.addEventListener('click', function (event) {
        var sortBtn = event.target && event.target.closest ? event.target.closest('[data-sort]') : null;
        if (sortBtn) { toggleSort(sortBtn.getAttribute('data-sort')); return; }
        var row = event.target && event.target.closest ? event.target.closest('tr[data-id]') : null;
        if (row) openDetail(row.getAttribute('data-id'));
      });
      tableWrap.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        var row = event.target && event.target.closest ? event.target.closest('tr[data-id]') : null;
        if (!row) return;
        event.preventDefault();
        openDetail(row.getAttribute('data-id'));
      });
    }
  }
  var colScrollQueued = false;
  var colNavArrowQueued = false;
  var detailReturnFocus = null;
  var detailReturnId = null;
  var createReturnFocus = null;
  boardEl.addEventListener('scroll', function () {
    if (colScrollQueued) return;
    colScrollQueued = true;
    requestAnimationFrame(function () { colScrollQueued = false; updateActiveColNav(); });
  }, { passive: true });
  document.getElementById('col-nav').addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-col-jump]') : null;
    if (!btn) return;
    var key = btn.getAttribute('data-col-jump');
    var col = boardEl.querySelector('.col[data-status="' + key + '"]');
    if (!col) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    col.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
  });
  document.getElementById('col-nav').addEventListener('scroll', function () {
    if (colNavArrowQueued) return;
    colNavArrowQueued = true;
    requestAnimationFrame(function () { colNavArrowQueued = false; updateColNavArrows(); });
  }, { passive: true });
  function scrollColNav(direction) {
    var nav = document.getElementById('col-nav');
    if (!nav) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    nav.scrollBy({ left: direction * Math.max(120, nav.clientWidth * 0.72), behavior: reduce ? 'auto' : 'smooth' });
    setTimeout(updateColNavArrows, 320);
  }
  document.getElementById('col-nav-prev').addEventListener('click', function () { scrollColNav(-1); });
  document.getElementById('col-nav-next').addEventListener('click', function () { scrollColNav(1); });
  window.addEventListener('resize', function () { updateColNavArrows(); });

  /**
   * Assignee picker: a searchable list instead of a native select. The roster
   * mixes adapter ids and positions, and a plain select gives no way to type a
   * name, no check mark on the current pick and a scrollbar that ignores the
   * page's palette. Structure and keyboard model follow nudge's combobox.
   */
  function createAssigneeCombo(config) {
    function emptyText() { return typeof config.emptyLabel === 'function' ? config.emptyLabel() : config.emptyLabel; }
    var host = document.getElementById(config.hostId);
    host.textContent = '';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'assignee-btn';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    var value = document.createElement('span');
    value.className = 'assignee-value';
    value.textContent = emptyText();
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
    search.placeholder = T('搜索负责人…', 'Search assignees…');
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
        clearName.textContent = emptyText();
        clearRow.append(clearMark, clearName);
        list.append(clearRow);
      }

      if (!visible.length) {
        var empty = document.createElement('div');
        empty.className = 'assignee-empty';
        empty.textContent = term ? T('没有匹配的负责人', 'No matching assignees') : T('还没有角色：先到「运行时」基于 CLI 建角色', 'No roles yet: create one from a CLI under Runtimes');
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
      value.textContent = participant ? participantLabel(participant) : emptyText();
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
      reset: function () { picked = null; value.textContent = emptyText(); },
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
  var assigneeCombo = createAssigneeCombo({ hostId: 'd-assignee', emptyLabel: function () { return T('未分配', 'Unassigned'); } });
  var createCombo = createAssigneeCombo({
    hostId: 'c-assignee',
    emptyLabel: function () { return T('未分配', 'Unassigned'); },
    onChange: function () { syncAutorunHint(); },
  });
  var filterCombo = createAssigneeCombo({
    hostId: 'assignee-filter',
    emptyLabel: function () { return T('全部负责人', 'All assignees'); },
    onChange: function (participant) {
      state.assignee = participant ? participant.id : '';
      clearActiveSavedFilter();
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

  function moveTask(id, to) {
    api('/api/v1/board/tasks/' + encodeURIComponent(id) + '/move', { method: 'POST', body: { status: to } })
      .then(function () { toast(T('已移动到 ', 'Moved to ') + colLabel(to)); return loadAll(); })
      .catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  window.addEventListener('zeus-refresh', function () {
    loadAll().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  });
  function loadArtifacts(id) {
    var el = document.getElementById('d-artifacts');
    el.textContent = T('加载中…', 'Loading…');
    api('/api/v1/board/tasks/' + encodeURIComponent(id) + '/artifacts').then(function (res) {
      if (state.detailId !== id) return;
      var items = (res && res.artifacts) || [];
      state.detailArtifacts = items;
      renderDetailArtifacts();
      if (!items.length) { el.textContent = T('暂无（该 run 未产生门报告）', 'None (this run produced no gate reports)'); return; }
      el.innerHTML = items.map(function (a) {
        var size = a.bytes ? ' · ' + Math.max(1, Math.round(a.bytes / 1024)) + ' KB' : '';
        var href = '/api/v1/board/tasks/' + encodeURIComponent(id) + '/artifacts/' + encodeURIComponent(a.name);
        return '<a href="' + href + '" download="' + a.name + '">' + a.name + '</a>' + size;
      }).join('<br>');
    }).catch(function () { el.textContent = T('加载失败', 'Failed to load'); });
  }

  function loadComments(id) {
    var el = document.getElementById('d-comments');
    if (!el) return;
    api('/api/v1/board/tasks/' + encodeURIComponent(id) + '/comments').then(function (data) {
      if (state.detailId !== id) return;
      var list = (data && data.comments) || [];
      if (!list.length) { el.textContent = T('还没有留言', 'No comments yet'); return; }
      el.innerHTML = list.map(function (c) {
        var who = c.authorKind === 'agent' ? c.authorName + ' · agent' : c.authorName;
        return '<div class="comment"><div class="comment-meta">' + esc(who) + ' · ' + fmtDateTime(c.createdAt) + '</div>'
          + '<div class="comment-body">' + esc(c.content) + '</div></div>';
      }).join('');
      el.scrollTop = el.scrollHeight;
    }).catch(function () { el.textContent = T('加载失败', 'Failed to load'); });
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
    // T0-M10e: run/sync/review actions live in the first-screen「现在该做什么」
    // card and deliberately do NOT depend on which tab is open.
  }

  function gateHtml(gate, label) {
    if (!gate) return '';
    var text = (label || T('门禁', 'Gate')) + T('：', ': ') + gate.profile + ' · ' + gate.status;
    if (typeof gate.total === 'number') {
      var passed = typeof gate.passed === 'number'
        ? gate.passed
        : Math.max(0, gate.total - (typeof gate.failed === 'number' ? gate.failed : 0));
      text += ' · ' + passed + '/' + gate.total + ' 通过';
      if (typeof gate.failed === 'number') text += ' · ' + gate.failed + ' 失败';
    }
    if (gate.exitCode !== undefined && gate.exitCode !== null) text += ' · 退出码 ' + gate.exitCode;
    if (pageLang === 'en') {
      text = text.replace(/ 通过/g, ' passed').replace(/ 失败/g, ' failed').replace(/退出码 /g, 'exit code ');
    }
    if (gate.error) text += ' · ' + gate.error;
    var cls = gate.status === 'passed' ? ' passed' : gate.status === 'failed' ? ' failed' : '';
    return '<div class="next-gate' + cls + '">' + esc(text) + '</div>';
  }

  function effectiveRepo(task) {
    var repo = repoOf(task);
    if (!repo && task && state.detailId === task.id) {
      var input = document.getElementById('d-repo');
      if (input && input.value.trim()) repo = input.value.trim();
    }
    return repo;
  }

  function missingPrereqs(task) {
    var list = [];
    var who = task && task.assignee;
    if (!who) list.push(T('缺负责人：在「详情」Tab 选择 Agent 员工并保存', 'Missing assignee: pick an Agent employee in the Details tab and save'));
    else if (who.type !== 'agent') list.push(T('负责人不是 Agent 员工（当前：', 'Assignee is not an Agent employee (current: ') + shortAssignee(who) + T('），无法派发运行', '); cannot dispatch'));
    else if (!runtimeOf(task)) list.push(T('缺运行时：请确认该员工绑定了 Agent 运行时', 'Missing runtime: make sure the employee has an Agent runtime bound'));
    if (!effectiveRepo(task)) list.push(T('缺仓库：在「运行」Tab 填写仓库路径，或新建任务时选择仓库', 'Missing repository: fill in the path in the Runs tab, or choose a repository when creating the task'));
    return list;
  }

  function isPersonalBoardTask(task) {
    return !!(task && !task.assignee && !task.execution);
  }

  function readableBoardError(error) {
    var msg = (error && error.message) || T('未知错误', 'Unknown error');
    if (/repo is required/i.test(msg)) return T('缺少仓库：请填写仓库路径后再派发', 'Missing repository: enter a repository path before dispatching');
    if (/card has no assignee/i.test(msg)) return T('缺负责人：先选择 Agent 员工并保存', 'Missing assignee: pick an Agent employee and save first');
    if (/cannot run/i.test(msg) || /is human; assign an agent/i.test(msg)) return T('负责人不是 Agent 员工：请改派 Agent 后再派发', 'Assignee is not an Agent employee: reassign an Agent before dispatching');
    if (/is not a roster employee/i.test(msg)) return T('负责人已不在员工名册：请重新选择负责人', 'Assignee is not in the roster: pick another assignee');
    if (/is disabled/i.test(msg)) return T('负责人已停用：请启用或改派其他 Agent', 'Assignee is disabled: enable it or assign another Agent');
    if (/no profile\.runtimeId/i.test(msg)) return T('该员工没有绑定 Agent 运行时：先补 runtimeId', 'This employee has no Agent runtime bound: set runtimeId first');
    if (/repo path|allow-list|not allowed/i.test(msg)) return T('仓库不在允许列表或路径不可用：请重新选择仓库', 'Repository is not allow-listed or the path is unavailable: choose another repository');
    return msg;
  }

  function renderDetailArtifacts() {
    var el = document.getElementById('d-next-artifacts');
    if (!el) return;
    var items = state.detailArtifacts;
    if (!items) { el.textContent = ''; return; }
    if (!items.length) { el.textContent = T('产物：暂无（该 run 未产生门报告）', 'Artifacts: none (this run produced no gate reports)'); return; }
    el.innerHTML = '<b>' + T('产物：', 'Artifacts:') + '</b>' + items.map(function (a) {
      var size = a.bytes ? ' (' + Math.max(1, Math.round(a.bytes / 1024)) + ' KB)' : '';
      var href = '/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/artifacts/' + encodeURIComponent(a.name);
      return '<a href="' + esc(href) + '" download="' + esc(a.name) + '">' + esc(a.name) + '</a>' + esc(size);
    }).join(' · ');
  }

  function renderDetailSource(task, diag) {
    var box = document.getElementById('d-source');
    if (!box) return;
    var info = (diag && diag.source) || (task ? localSource(task) : null);
    if (!info || info.kind === 'none') {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    var nudge = diag && diag.nudge;
    var rows = [];
    function addRow(label, value, asCode) {
      if (!value) return;
      var html = asCode ? '<span class="code-path">' + esc(value) + '</span>' : esc(value);
      rows.push('<dt>' + esc(label) + '</dt><dd>' + html + '</dd>');
    }
    if (nudge) {
      if (nudge.pageUrl) {
        var safeUrl = /^https?:\\/\\//i.test(nudge.pageUrl) ? nudge.pageUrl : '';
        var pageHtml = safeUrl
          ? '<a href="' + esc(safeUrl) + '" target="_top" rel="noopener noreferrer">' + esc(nudge.pageUrl) + '</a>'
          : esc(nudge.pageUrl);
        rows.push('<dt>' + T('页面', 'Page') + '</dt><dd>' + pageHtml + '</dd>');
      }
      addRow(T('元素', 'Element'), nudge.element, true);
      addRow(T('文本', 'Text'), nudge.text, false);
      addRow(T('视口', 'Viewport'), nudge.viewport, false);
      addRow(T('仓库', 'Repository'), nudge.repo, true);
      addRow(T('截图', 'Screenshot'), nudge.screenshot, true);
    }
    var originName = task && task.origin ? (task.origin.name || task.origin.id) : '';
    var head = '<div class="source-head"><span class="chip source' + (info.kind === 'nudge' ? ' nudge' : '') + '">' + T('来源：', 'Source: ')
      + esc(info.label || info.kind) + '</span>'
      + (info.kind === 'nudge' && originName && !/nudge/i.test(originName) ? '<span>origin ' + esc(originName) + '</span>' : '')
      + (info.implicit ? '<span class="source-note">' + T('origin 未写入，按描述中的定位/证据结构识别（只读）', 'origin not recorded; inferred from the Where/Evidence headings in the description (read-only)') + '</span>' : '')
      + (info.kind === 'nudge' && !nudge ? '<span class="source-note">' + T('卡片描述未包含可解析的定位字段', 'Card description has no parseable locator fields') + '</span>' : '')
      + '</div>';
    box.innerHTML = head + (rows.length ? '<dl class="source-grid">' + rows.join('') + '</dl>' : '');
    box.classList.remove('hidden');
  }

  function renderDetailNext(task, diag) {
    if (!task) return;
    diag = diag || null;
    var nextStatus = document.getElementById('d-next-status');
    var detail = document.getElementById('d-next-detail');
    var pre = document.getElementById('d-next-pre');
    var mergeEl = document.getElementById('d-next-merge');
    var gateEl = document.getElementById('d-next-gate');
    var outputEl = document.getElementById('d-next-output');
    var movesEl = document.getElementById('d-next-moves');
    var runBtn = document.getElementById('d-run');
    var syncBtn = document.getElementById('d-sync');
    var acceptBtn = document.getElementById('d-accept-review');
    var rejectBtn = document.getElementById('d-reject-review');
    if (!nextStatus || !detail) return;

    pre.innerHTML = '';
    mergeEl.classList.add('hidden');
    mergeEl.textContent = '';
    gateEl.innerHTML = '';
    outputEl.innerHTML = '';
    movesEl.innerHTML = '';

    runBtn.classList.add('hidden');
    runBtn.disabled = false;
    runBtn.textContent = T('派发运行', 'Dispatch run');
    runBtn.title = '';
    syncBtn.classList.add('hidden');
    acceptBtn.classList.add('hidden');
    rejectBtn.classList.add('hidden');

    var status = task.status;
    var execution = task.execution;
    var gate = diag && diag.gate;
    var failure = diag && diag.failure;
    var run = diag && diag.run;
    var missing = missingPrereqs(task);
    var who = task.assignee ? participantLabel(task.assignee) : T('未指派', 'Unassigned');
    var rt = runtimeOf(task) || T('未设置', 'Not set');
    var repo = repoOf(task) || T('未设置', 'Not set');
    var rows = [];
    function addRow(label, value) {
      if (!value) return;
      rows.push('<div class="kv"><b>' + esc(label) + '</b><span>' + esc(value) + '</span></div>');
    }
    function missingHtml() {
      if (!missing.length) return '';
      return '<ul class="next-list">' + missing.map(function (item) {
        return '<li>' + esc(item) + '</li>';
      }).join('') + '</ul>';
    }

    var personal = isPersonalBoardTask(task);
    if (personal) {
      nextStatus.textContent = T('未指派：个人追踪卡，可用上方状态下拉任意切换', 'Unassigned: personal tracking card — use the status dropdown above to switch freely');
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('仓库', 'Repository'), repo);
      addRow(T('运行时', 'Runtime'), rt);
      detail.innerHTML = rows.join('');
    } else if (status === 'backlog') {
      nextStatus.textContent = T('等待整理：补全信息后移到 Todo', 'Waiting to be refined: fill in the details, then move to Todo');
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('仓库', 'Repository'), repo);
      addRow(T('运行时', 'Runtime'), rt);
      detail.innerHTML = rows.join('');
    } else if (status === 'todo') {
      nextStatus.textContent = missing.length ? T('下一步：先补齐派发前置条件', 'Next: complete the dispatch prerequisites') : T('下一步：派发运行', 'Next: dispatch a run');
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('仓库', 'Repository'), repo);
      addRow(T('运行时', 'Runtime'), rt);
      if (execution) addRow(T('上次运行', 'Last run'), execution.orgTaskId + ' · ' + execution.runtimeId);
      detail.innerHTML = rows.join('') + missingHtml();
      runBtn.classList.remove('hidden');
      runBtn.textContent = T('派发运行', 'Dispatch run');
      runBtn.disabled = missing.length > 0;
      runBtn.title = missing.join(T('；', '; '));
    } else if (status === 'in_progress') {
      nextStatus.textContent = T('正在运行：可同步状态，或提交评审 / 移回待办', 'Running: sync status, submit for review, or move back to Todo');
      if (execution) addRow('Run', execution.orgTaskId);
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('运行时', 'Runtime'), rt);
      var started = run && run.startedAt ? run.startedAt : '';
      addRow(T('已运行', 'Running for'), started ? fmtElapsed(started) : '—');
      if (execution) addRow('Base ref', execution.baseRef);
      detail.innerHTML = rows.join('');
      var wt = run && run.worktree ? run.worktree : '';
      if (wt) {
        detail.innerHTML += '<div class="kv"><b>Worktree</b><span class="code-path">' + esc(wt) + '</span></div>';
      }
      syncBtn.classList.remove('hidden');
    } else if (status === 'in_review') {
      nextStatus.textContent = state.detailReviewable
        ? T('等待评审：通过并合并，或驳回退回', 'Awaiting review: approve and merge, or reject and return')
        : T('等待评审（缺少运行记录，无法通过/驳回）', 'Awaiting review (no run record; cannot approve/reject)');
      if (execution) addRow('Run', execution.orgTaskId);
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('运行时', 'Runtime'), rt);
      if (run && typeof run.durationMs === 'number') addRow(T('运行耗时', 'Duration'), fmtDuration(run.durationMs));
      detail.innerHTML = rows.join('');
      gateEl.innerHTML = gateHtml(gate, T('门禁结果', 'Gate result'));
      var blockedMsg = state.mergeBlocked[task.id] || state.detailMergeBlocked;
      if (blockedMsg) {
        mergeEl.textContent = T('合并被阻塞：', 'Merge blocked: ') + blockedMsg
          + T('。处理方式：worktree 已保留，解决冲突后再次点「通过并合并」，或先驳回退回 / 退回进行中重新运行。', '. How to proceed: the worktree is preserved; resolve the conflict and click “Approve and merge” again, or reject / return to In Progress and re-run.');
        mergeEl.classList.remove('hidden');
      }
      if (gate && gate.status === 'failed') {
        gateEl.innerHTML += '<div class="next-alert">' + T('门禁未通过：', 'Gate failed: ')
          + esc(failure ? failure.detail : T('查看运行输出或产物中的门禁报告，修复后重新派发。', 'Check the run output or gate report in the artifacts, fix the issue, then dispatch again.')) + '</div>';
      }
      if (state.detailReviewable) {
        acceptBtn.classList.remove('hidden');
        rejectBtn.classList.remove('hidden');
        acceptBtn.textContent = T('通过并合并', 'Approve & merge');
        rejectBtn.textContent = T('驳回退回', 'Reject & return');
      }
      var tail = run && run.outputTail ? run.outputTail : '';
      if (tail) {
        outputEl.innerHTML = '<details class="next-output"><summary>' + T('运行输出摘要（末尾）', 'Run output tail') + '</summary>'
          + '<pre class="pre">' + esc(tail) + '</pre></details>';
      }
    } else if (status === 'blocked') {
      nextStatus.textContent = T('已阻塞：查看原因，处理后重新派发', 'Blocked: check the cause, resolve it, then dispatch again');
      if (failure) {
        var raw = failure.raw || (run && run.outputTail) || '';
        pre.innerHTML = '<div class="next-failure"><div class="ftitle">' + esc(failure.title || T('运行失败', 'Run failed')) + '</div>'
          + (failure.detail ? '<div class="fdetail">' + esc(failure.detail) + '</div>' : '')
          + (failure.hint ? '<div class="fhint">' + esc(failure.hint) + '</div>' : '')
          + '</div>'
          + (raw ? '<details class="next-output"><summary>' + T('原始输出 / 证据', 'Raw output / evidence') + '</summary><pre class="pre">' + esc(raw) + '</pre></details>' : '');
      } else {
        pre.innerHTML = '<div class="next-failure"><div class="ftitle">' + T('卡片被阻塞', 'Card blocked') + '</div>'
          + '<div class="fdetail">' + esc(task.evidence || T('暂无运行失败记录。', 'No failure record yet.')) + '</div>'
          + '<div class="fhint">' + T('补充负责人与仓库后可重新派发。', 'Fill in assignee and repository, then dispatch again.') + '</div></div>';
      }
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('仓库', 'Repository'), repo);
      if (run && typeof run.attempts === 'number') addRow(T('尝试次数', 'Attempts'), String(run.attempts));
      detail.innerHTML = rows.join('') + missingHtml();
      gateEl.innerHTML = gateHtml(gate, T('上次门禁结果', 'Last gate result'));
      runBtn.classList.remove('hidden');
      runBtn.textContent = T('重新派发', 'Dispatch again');
      runBtn.disabled = missing.length > 0;
      runBtn.title = missing.join(T('；', '; '));
    } else if (status === 'done') {
      nextStatus.textContent = T('已完成：结果、证据与产物', 'Done: results, evidence and artifacts');
      if (execution) addRow('Run', execution.orgTaskId);
      addRow(T('负责人', 'Assignee'), who);
      addRow(T('运行时', 'Runtime'), rt);
      if (run && typeof run.durationMs === 'number') addRow(T('运行耗时', 'Duration'), fmtDuration(run.durationMs));
      detail.innerHTML = rows.join('');
      gateEl.innerHTML = gateHtml(gate, T('门禁结果', 'Gate result'));
      if (task.evidence) {
        outputEl.innerHTML = '<details class="next-output"><summary>' + T('证据 / 运行摘要', 'Evidence / run summary') + '</summary>'
          + '<pre class="pre">' + esc(task.evidence) + '</pre></details>';
      }
    }

    if (!personal && status !== 'done') {
      var moves = moveLabels()[status] || {};
      Object.keys(moves).forEach(function (to) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = moves[to];
        btn.addEventListener('click', function () { moveTask(task.id, to); });
        movesEl.append(btn);
      });
    }
    renderDetailArtifacts();
  }

  function loadDetailExtras(id) {
    return api('/api/v1/board/tasks/' + encodeURIComponent(id)).then(function (detail) {
      if (state.detailId !== id) return;
      state.detailDiagnostics = (detail && detail.diagnostics) || null;
      if (detail) state.detailTask = detail;
      var current = detail || state.detailTask;
      renderDetailNext(current, state.detailDiagnostics);
      renderDetailSource(current, state.detailDiagnostics);
    }).catch(function () {
      if (state.detailId === id && state.detailTask) {
        renderDetailNext(state.detailTask, state.detailDiagnostics);
      }
    });
  }

  function openDetail(id, silent) {
    var task = null;
    for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].id === id) task = state.tasks[i];
    if (!task) return;
    var detailHost = document.getElementById('detail');
    if (!silent && detailHost && detailHost.classList.contains('hidden')) {
      detailReturnId = id;
      var opener = document.activeElement;
      detailReturnFocus = opener && opener !== document.body && opener.closest && opener.closest('#board, #table-wrap') ? opener : null;
    }
    var switching = state.detailId !== id;
    state.detailId = id;
    state.detailTask = task;
    state.detailDiagnostics = null;
    state.detailArtifacts = null;
    state.detailMergeBlocked = state.mergeBlocked[id] || null;
    document.getElementById('d-heading').textContent = id + ' · ' + task.title;
    document.getElementById('d-meta').textContent = T('创建 ', 'Created ') + fmtDateTime(task.createdAt) + T(' · 更新 ', ' · updated ') + fmtDateTime(task.updatedAt);
    document.getElementById('d-title').value = task.title;
    document.getElementById('d-desc').value = task.description || '';
    document.getElementById('d-accept').value = task.acceptance || '';
    var dot = document.getElementById('d-swatch');
    for (var c = 0; c < COLS.length; c++) if (COLS[c][0] === task.status) dot.style.background = COLS[c][2];
    var statusSelect = document.getElementById('d-status');
    var personal = isPersonalBoardTask(task);
    statusSelect.title = personal ? T('个人追踪卡：可任意切换状态', 'Personal tracking card: any status can be selected') : '';
    statusSelect.innerHTML = COLS.map(function (col) {
      var disabled = !personal && col[0] !== task.status && TRANS[task.status].indexOf(col[0]) < 0;
      return '<option value="' + col[0] + '"' + (disabled ? ' disabled' : '') + '>' + colLabel(col[0]) + '</option>';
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
    document.getElementById('d-evidence').textContent = task.evidence || T('还没有运行记录', 'No run record yet');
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
    if (switching) {
      // Never let the previous card's repo / base ref / instruction leak into
      // this card's run form: a stale repo would satisfy the "repo missing"
      // prerequisite and dispatch against the wrong directory.
      repo.value = '';
      document.getElementById('d-ref').value = '';
      document.getElementById('d-ins').value = '';
    }
    if (switching || !repo.value) {
      repo.value = task.repo || localStorage.getItem('zeus_board_repo') || (task.execution ? task.execution.repo : '');
    }
    if (task.execution && (switching || !document.getElementById('d-ref').value)) {
      document.getElementById('d-ref').value = task.execution.baseRef;
    }
    renderDetailNext(task, null);
    renderDetailSource(task, null);
    loadDetailExtras(id);
    if (!silent) {
      state.detailTab = 'detail';
      var detailEl = document.getElementById('detail');
      detailEl.classList.remove('hidden');
      var modalEl = detailEl.querySelector('.modal');
      if (modalEl) {
        // Focus the dialog itself at scrollTop 0. Focusing the footer close
        // button scrolled the whole dialog to the bottom and hid the title.
        modalEl.scrollTop = 0;
        try { modalEl.focus({ preventScroll: true }); } catch (e) { modalEl.focus(); }
        modalEl.scrollTop = 0;
      }
    }
    setDetailTab(state.detailTab);
  }

  function closeDetail() {
    var detailEl = document.getElementById('detail');
    if (!detailEl || detailEl.classList.contains('hidden')) return;
    state.detailId = null;
    state.detailTask = null;
    state.detailDiagnostics = null;
    state.detailArtifacts = null;
    state.detailMergeBlocked = null;
    state.detailReviewable = false;
    state.detailTab = 'detail';
    assigneeCombo.close();
    detailEl.classList.add('hidden');
    var returnTo = detailReturnFocus;
    var returnId = detailReturnId;
    detailReturnFocus = null;
    detailReturnId = null;
    if (returnTo && returnTo.isConnected && returnTo.offsetParent !== null) {
      returnTo.focus();
      return;
    }
    if (returnId) {
      var openers = document.querySelectorAll('.card[data-id], tr[data-id]');
      for (var oi = 0; oi < openers.length; oi++) {
        if (openers[oi].getAttribute('data-id') === String(returnId) && openers[oi].offsetParent !== null) {
          openers[oi].focus();
          break;
        }
      }
    }
  }
  function closeCreate(restoreFocus) {
    var el = document.getElementById('create');
    if (!el || el.classList.contains('hidden')) return;
    el.classList.add('hidden');
    createCombo.close();
    var returnTo = createReturnFocus;
    createReturnFocus = null;
    if (restoreFocus !== false && returnTo && returnTo.isConnected && returnTo.offsetParent !== null) returnTo.focus();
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
    }).then(function () { toast(T('已保存', 'Saved')); return loadAll(); })
      .catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }

  function runDetail() {
    if (!state.detailId) return;
    var task = state.detailTask || state.tasks.filter(function (item) { return item.id === state.detailId; })[0];
    var missing = task ? missingPrereqs(task) : [];
    if (missing.length) { toast(missing[0], true); return; }
    var repo = repoOf(task) || document.getElementById('d-repo').value.trim();
    if (!repo) { toast(T('先填仓库路径', 'Enter a repository path first'), true); return; }
    var detailRepo = document.getElementById('d-repo').value.trim();
    if (detailRepo) repo = detailRepo;
    // Remember what the operator ran with so the card can default the next run.
    if (detailRepo && task && detailRepo !== repoOf(task)) {
      api('/api/v1/board/tasks/' + encodeURIComponent(state.detailId), {
        method: 'PATCH', body: { repo: detailRepo }
      }).catch(function () {});
    }
    localStorage.setItem('zeus_board_repo', repo);
    api('/api/v1/board/tasks/' + encodeURIComponent(state.detailId) + '/run', {
      method: 'POST',
      body: {
        repo: repo,
        baseRef: document.getElementById('d-ref').value.trim() || undefined,
        instruction: document.getElementById('d-ins').value.trim() || undefined,
        review: document.getElementById('d-review').checked
      }
    }).then(function (dispatched) {
      delete state.mergeBlocked[state.detailId];
      state.detailMergeBlocked = null;
      toast(T('已派发 ', 'Dispatched ') + (dispatched.execution ? dispatched.execution.orgTaskId : ''));
      return loadAll();
    }).catch(function (error) {
      if (error.message !== 'unauthorized') toast('派发失败：' + readableBoardError(error), true);
      loadAll().catch(function () {});
    });
  }

  function isMergeBlocked(error) {
    return !!(error && ((error.details && error.details.workspaceMerge) || /merge blocked/i.test(error.message || '')));
  }

  function reviewDetail(kind) {
    if (!state.detailId) return;
    var id = state.detailId;
    var body = kind === 'reject' ? { note: 'board review rejected' } : {};
    var url = kind === 'reject'
      ? '/api/v1/board/tasks/' + encodeURIComponent(id) + '/review/reject'
      : '/api/v1/board/tasks/' + encodeURIComponent(id) + '/review/accept';
    api(url, {
      method: 'POST',
      body: body
    }).then(function () {
      delete state.mergeBlocked[id];
      toast(kind === 'accept' ? '已通过审查并合并到主分支' : '已驳回，卡片回到 Todo');
      closeDetail();
      return loadAll();
    }).catch(function (error) {
      if (error.message === 'unauthorized') return;
      if (kind === 'accept' && isMergeBlocked(error)) {
        state.mergeBlocked[id] = error.message || T('merge blocked', 'merge blocked');
        if (state.detailId === id) state.detailMergeBlocked = state.mergeBlocked[id];
        render();
        renderDetailNext(state.detailTask, state.detailDiagnostics);
        toast('合并被阻塞：' + state.mergeBlocked[id], true);
        return;
      }
      toast(error.message, true);
    });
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
    blank.textContent = T('（暂不指定，运行前再填）', '(Leave unset; fill in before running)');
    select.append(blank);
    repoCatalogue.forEach(function (repo) {
      var option = document.createElement('option');
      option.value = repo.path;
      var label = repo.name + (repo.branch ? ' · ' + repo.branch : '');
      if (!repo.exists) label += T(' · 路径不存在', ' · path does not exist');
      else if (repo.dirty) label += T(' · 有未提交改动', ' · uncommitted changes');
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
      ? T('该仓有未提交改动，worktree 从 ', 'This repository has uncommitted changes; the worktree is cut from HEAD of ') + (repo.branch || 'HEAD') + T(' 的 HEAD 拉出，这些改动不会带进去。', ' and those changes are not carried over.')
      : '';
    syncAutorunHint();
  }

  var createAutorunIntent = true;

  function createCanAutorun() {
    var picked = createCombo.selected();
    var repo = document.getElementById('c-repo').value;
    return !!(picked && picked.type === 'agent' && repo);
  }

  function syncAutorunHint() {
    var box = document.getElementById('c-autorun');
    var hint = document.getElementById('c-autorun-hint');
    if (!box || !hint) return;
    var picked = createCombo.selected();
    var repo = document.getElementById('c-repo').value;
    var can = createCanAutorun();
    var reason = '';
    if (!picked) reason = T('未选择负责人：当前只建卡，卡片先落 Backlog', 'No assignee selected: the card is created only and starts in Backlog');
    else if (picked.type !== 'agent') reason = T('负责人不是 Agent 员工：当前只建卡，无法派发运行', 'Assignee is not an Agent employee: the card is created only and cannot be dispatched');
    else if (!repo) reason = T('未选择仓库：当前只建卡，卡片进入 Todo 等待派发', 'No repository selected: the card is created only and enters Todo to wait for dispatch');
    box.disabled = !can;
    box.checked = can && createAutorunIntent;
    hint.textContent = reason || (box.checked
      ? T('创建成功后会自动调用派发运行，卡片进入 In Progress。', 'After creation, dispatch runs automatically and the card enters In Progress.')
      : T('已关闭自动派发：只建卡，之后可在卡片详情里手动派发。', 'Auto-dispatch is off: the card is created only; dispatch manually from the card details later.'));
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
    var picked = createCombo.selected();
    var autorun = document.getElementById('c-autorun').checked && picked && picked.type === 'agent' && !!repo;
    var body = {
      title: title,
      description: document.getElementById('c-desc').value.trim() || undefined,
      acceptance: document.getElementById('c-accept').value.trim() || undefined,
      assignee: picked ? '@' + picked.type + ':' + picked.id : undefined
    };
    if (state.orgId) body.organizationId = state.orgId;
    if (repo) body.repo = repo;
    var submit = document.getElementById('c-submit');
    submit.disabled = true;
    api('/api/v1/board/tasks', { method: 'POST', body: body }).then(function (created) {
      if (repo) localStorage.setItem('zeus_board_repo', repo);
      closeCreate();
      document.getElementById('c-title').value = '';
      document.getElementById('c-desc').value = '';
      document.getElementById('c-accept').value = '';
      createAutorunIntent = true;
      createCombo.reset();
      createCombo.close();
      if (!autorun || !created || !created.id) {
        toast(created && created.id ? T('已创建 ', 'Created ') + created.id : T('已创建', 'Created'));
        return loadAll();
      }
      return api('/api/v1/board/tasks/' + encodeURIComponent(created.id) + '/run', {
        method: 'POST', body: {}
      }).then(function () {
        toast('已创建 ' + created.id + ' 并开始执行');
        return loadAll();
      }).catch(function (startError) {
        if (startError.message !== 'unauthorized') {
          toast('已创建 ' + created.id + '，但自动派发失败：' + readableBoardError(startError), true);
        }
        return loadAll();
      });
    }).catch(function (error) {
      if (error.message !== 'unauthorized') toast(readableBoardError(error), true);
    }).then(function () { submit.disabled = false; });
  }

  document.getElementById('new-btn').addEventListener('click', function () {
    createReturnFocus = this;
    createAutorunIntent = true;
    createCombo.reset();
    createCombo.prefer('doubao');
    syncAutorunHint();
    document.getElementById('create').classList.remove('hidden');
    document.getElementById('c-title').focus();
    // Refreshed on every open: a repo added to the allow-list since the page
    // loaded should be selectable without a reload.
    loadRepoCatalogue();
  });
  document.getElementById('c-repo').addEventListener('change', syncRepoHint);
  document.getElementById('c-autorun').addEventListener('change', function () {
    if (!this.disabled) createAutorunIntent = this.checked;
    syncAutorunHint();
  });
  document.getElementById('d-repo').addEventListener('input', function () {
    if (state.detailId && state.detailTask) renderDetailNext(state.detailTask, state.detailDiagnostics);
  });
  boardEl.addEventListener('click', function (event) {
    var card = event.target && event.target.closest ? event.target.closest('.card') : null;
    if (card) openDetail(card.getAttribute('data-id'));
  });
  boardEl.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    var card = event.target && event.target.closest ? event.target.closest('.card') : null;
    if (!card) return;
    event.preventDefault();
    openDetail(card.getAttribute('data-id'));
  });
  document.getElementById('runtime-filter').addEventListener('change', function () {
    state.runtime = this.value;
    clearActiveSavedFilter();
    render();
  });
  document.getElementById('repo-filter').addEventListener('change', function () {
    state.repo = this.value;
    clearActiveSavedFilter();
    render();
  });
  document.getElementById('c-cancel').addEventListener('click', function () {
    closeCreate();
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
    clearActiveSavedFilter();
    render();
  });
  // Escape closes the topmost panel. The detail panel goes through closeDetail
  // so state.detailId is cleared; hiding it alone would let the 8s refresh
  // reopen it.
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
    if (!document.getElementById('detail').classList.contains('hidden')) { closeDetail(); return; }
    var panels = ['agent', 'create'];
    for (var i = 0; i < panels.length; i++) {
      var el = document.getElementById(panels[i]);
      if (el && !el.classList.contains('hidden')) {
        if (panels[i] === 'create') { closeCreate(); return; }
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
      closeCreate();
      hideAuth();
    }
  });

  setInterval(function () {
    if (!authed() || state.detailId || document.hidden) return;
    loadAll().catch(function () {});
  }, 8000);

  initOrgScope();
  initBoardUi();
  wireBackLink();
  applyPageLanguage(window.__ZEUS_PAGE_LANG__ || (document.documentElement.lang === 'en' ? 'en' : 'zh-CN'));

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
