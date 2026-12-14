/**
 * The scheduled-prompt console.
 *
 * A separate page rather than another panel on the board: the board is a
 * kanban you look at, this is a settings screen you operate. It shares the
 * board's credential handling (hub session or pasted operator token) so a
 * browser that can see cards can also manage what creates them.
 */
export const SCHEDULED_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>定时任务 · zeus</title>
<style>
  :root {
    --bg: #070b16;
    --panel: #0f1626;
    --panel-2: #151f33;
    --line: #22304a;
    --text: #e8eefc;
    --muted: #8ea0bf;
    --accent: #60a5fa;
    --ok: #34d399;
    --warn: #fbbf24;
    --bad: #fb7185;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background:
      radial-gradient(1200px 600px at 15% -10%, rgba(96,165,250,.16), transparent 60%),
      radial-gradient(900px 500px at 110% 10%, rgba(52,211,153,.08), transparent 55%),
      var(--bg);
    color: var(--text);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif;
  }
  .top {
    display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
    padding: 16px 22px; border-bottom: 1px solid rgba(34,48,74,.7);
    background: rgba(7,11,22,.72); backdrop-filter: blur(12px);
    position: sticky; top: 0; z-index: 20;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand .dot {
    width: 32px; height: 32px; border-radius: 10px; flex: none; position: relative;
    background: linear-gradient(135deg, #60a5fa, #34d399);
    box-shadow: 0 0 22px rgba(96,165,250,.45);
  }
  .brand .dot::after { content: ""; position: absolute; inset: 9px; border-radius: 50%; background: #070b16; }
  h1 { margin: 0; font-size: 17px; letter-spacing: .2px; }
  .sub { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
  .nav { display: flex; gap: 4px; margin-left: 8px; }
  .nav a {
    padding: 6px 12px; border-radius: 9px; text-decoration: none;
    color: var(--muted); font-size: 13px; border: 1px solid transparent;
  }
  .nav a:hover { color: var(--text); background: rgba(96,165,250,.08); }
  .nav a.active { color: var(--text); background: var(--panel-2); border-color: var(--line); }
  .tools { display: flex; align-items: center; gap: 8px; margin-left: auto; }
  input, select, textarea, button { font: inherit; color: var(--text); }
  input, select, textarea {
    background: #0b1220; border: 1px solid var(--line); border-radius: 10px;
    padding: 9px 11px; outline: none; width: 100%;
  }
  input:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(96,165,250,.15); }
  textarea { resize: vertical; min-height: 96px; }
  button { cursor: pointer; border-radius: 10px; padding: 9px 14px; border: 1px solid var(--line); background: var(--panel-2); }
  button:hover { border-color: #33507a; }
  button.primary { background: linear-gradient(135deg, #3b82f6, #22d3ee); border: 0; color: #04121f; font-weight: 600; }
  button.ghost { background: transparent; }
  button.danger:hover { border-color: var(--bad); color: var(--bad); }
  button:disabled { opacity: .5; cursor: default; }
  main { max-width: 1080px; margin: 0 auto; padding: 26px 22px 80px; }
  .lede { color: var(--muted); font-size: 13px; margin: 0 0 18px; }
  .lede code { background: var(--panel-2); padding: 2px 6px; border-radius: 6px; font-size: 12px; }
  .row {
    display: flex; gap: 18px; align-items: flex-start;
    background: var(--panel); border: 1px solid var(--line); border-radius: 16px;
    padding: 16px 18px; margin-bottom: 12px;
  }
  .row.off { opacity: .62; }
  .row-main { flex: 1; min-width: 0; }
  .row-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .row-title { font-size: 15px; font-weight: 600; }
  .unread {
    display: inline-block; width: 7px; height: 7px; border-radius: 50%;
    background: var(--accent); margin-right: 7px; vertical-align: 2px;
    box-shadow: 0 0 0 3px rgba(96,165,250,.16);
  }
  .badge {
    font-size: 11px; padding: 2px 8px; border-radius: 999px;
    border: 1px solid var(--line); color: var(--muted);
  }
  .badge.on { color: var(--ok); border-color: rgba(52,211,153,.45); background: rgba(52,211,153,.1); }
  .badge.pause { color: var(--warn); border-color: rgba(251,191,36,.4); background: rgba(251,191,36,.08); }
  .row-prompt { color: var(--muted); font-size: 13px; margin: 8px 0 10px; white-space: pre-wrap; }
  .row-meta { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .row-meta b { color: var(--text); font-weight: 500; }
  .row-last { margin-top: 10px; font-size: 12px; color: var(--muted); }
  .row-last a { color: var(--accent); cursor: pointer; text-decoration: none; border-bottom: 1px dashed rgba(96,165,250,.5); }
  .row-last .err { color: var(--bad); }
  .row-actions { display: flex; flex-direction: column; gap: 6px; flex: none; }
  .row-actions button { padding: 7px 12px; font-size: 13px; white-space: nowrap; }
  .empty {
    border: 1px dashed var(--line); border-radius: 16px; padding: 40px 24px;
    text-align: center; color: var(--muted);
  }
  .empty.hidden { display: none; }
  .overlay {
    position: fixed; inset: 0; background: rgba(4,7,14,.72); backdrop-filter: blur(6px);
    display: flex; align-items: flex-start; justify-content: center; padding: 5vh 16px; z-index: 50;
    overflow: auto;
  }
  .overlay.hidden { display: none; }
  .modal {
    width: min(680px, 100%); background: var(--panel); border: 1px solid var(--line);
    border-radius: 18px; padding: 22px; box-shadow: 0 30px 80px rgba(0,0,0,.55);
  }
  .modal.wide { width: min(860px, 100%); }
  .modal h2 { margin: 0 0 6px; font-size: 17px; }
  .hint { margin: 0 0 16px; color: var(--muted); font-size: 12px; }
  .field { margin-bottom: 14px; }
  .field > label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
  .grid2 { display: flex; gap: 12px; }
  .grid2 > .field { flex: 1; }
  .days { display: flex; gap: 6px; flex-wrap: wrap; }
  .day {
    padding: 7px 11px; border-radius: 9px; border: 1px solid var(--line);
    background: transparent; font-size: 13px; color: var(--muted);
  }
  .day[aria-pressed="true"] { background: rgba(96,165,250,.16); border-color: var(--accent); color: var(--text); }
  .actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 18px; }
  .error { color: var(--bad); font-size: 12px; min-height: 16px; margin-top: 4px; }
  .pre {
    background: #0b1220; border: 1px solid var(--line); border-radius: 12px;
    padding: 12px; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;
    white-space: pre-wrap; word-break: break-word; max-height: 46vh; overflow: auto;
  }
  .toast {
    position: fixed; left: 50%; bottom: 28px; transform: translate(-50%, 20px);
    background: #14203a; border: 1px solid var(--line); border-radius: 12px;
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
  .run .tag { font-size: 11px; border: 1px solid var(--line); border-radius: 999px; padding: 1px 7px; color: var(--muted); flex: none; }
  .run .tag.manual { color: var(--accent); border-color: rgba(96,165,250,.45); }
  .run a { color: var(--accent); cursor: pointer; }
  .run .err { color: var(--bad); }
  .runs .none { color: var(--muted); font-size: 13px; }
  .toast.err { border-color: rgba(251,113,133,.6); color: #ffd7de; }
</style>
</head>
<body>
<header class="top">
  <div class="brand">
    <span class="dot"></span>
    <div>
      <h1>zeus · 定时任务</h1>
      <p class="sub">到点自动建卡并派给 Agent · 结果落在看板可审</p>
    </div>
  </div>
  <nav class="nav">
    <a href="/board">项目看板</a>
    <a href="/scheduled" class="active">定时任务</a>
  </nav>
  <div class="tools">
    <select id="org-select" style="width:auto" hidden></select>
    <button id="token-btn" class="ghost">设置令牌</button>
    <button id="new-btn" class="primary">＋ 新建定时任务</button>
  </div>
</header>

<main>
  <p class="lede">
    每条定时任务 = 一个时间 + 一段指令。到点后 zeus 会用它建一张看板卡并派给所选负责人，
    和手工点的「派发运行」走同一条链路，跑完仍停在待审，不会自己判自己完成。
  </p>
  <section id="list"></section>
  <div id="empty" class="empty hidden">
    还没有定时任务。点右上角「＋ 新建定时任务」，例如：<br>
    「每天晚上 20:00 列出 10 个计算机行业职场常见英语单词及例句」。
  </div>
</main>

<div id="toast" class="toast"></div>

<div id="auth" class="overlay hidden">
  <div class="modal">
    <h2>连接 zeus</h2>
    <p class="hint">输入 zeus 的 operator 令牌（ZEUS_INTERNAL_TOKEN）。令牌只保存在本机浏览器，与看板共用。</p>
    <div class="field"><label>Bearer token</label><input id="auth-token" type="password" placeholder="token"></div>
    <div class="actions"><button id="auth-save" class="primary">连接</button></div>
  </div>
</div>

<div id="editor" class="overlay hidden">
  <div class="modal">
    <h2 id="e-heading">新建定时任务</h2>
    <p class="hint">时间是本时区的墙上时间；进程当时不在线不会补跑。</p>
    <div class="field"><label>名称（同时是卡片标题）</label><input id="e-name" placeholder="每日职场英语单词"></div>
    <div class="field"><label>给 Agent 的指令</label><textarea id="e-prompt" placeholder="列出 10 个计算机行业职场中最常见的英语单词…"></textarea></div>
    <div class="field">
      <label>用一句话说时间（可选，会回填下面的时间与重复）</label>
      <div class="nl">
        <input id="e-nl" placeholder="每天晚上八点 / 工作日早上 9:00 / 每周一三五 20:00">
        <button type="button" id="e-nl-parse">解析</button>
      </div>
    </div>
    <div class="grid2">
      <div class="field"><label>时间</label><input id="e-time" type="time" value="20:00" step="60"></div>
      <div class="field">
        <label>时区</label>
        <select id="e-tz">
          <option value="Asia/Shanghai">Asia/Shanghai（北京）</option>
          <option value="Asia/Tokyo">Asia/Tokyo（东京）</option>
          <option value="Asia/Singapore">Asia/Singapore（新加坡）</option>
          <option value="Europe/London">Europe/London（伦敦）</option>
          <option value="America/Los_Angeles">America/Los_Angeles（洛杉矶）</option>
          <option value="UTC">UTC</option>
        </select>
      </div>
    </div>
    <div class="field">
      <label>重复</label>
      <div class="days">
        <button type="button" class="day" id="e-daily" aria-pressed="true">每天</button>
        <button type="button" class="day" data-day="1">一</button>
        <button type="button" class="day" data-day="2">二</button>
        <button type="button" class="day" data-day="3">三</button>
        <button type="button" class="day" data-day="4">四</button>
        <button type="button" class="day" data-day="5">五</button>
        <button type="button" class="day" data-day="6">六</button>
        <button type="button" class="day" data-day="7">日</button>
      </div>
    </div>
    <div class="grid2">
      <div class="field"><label>负责人</label><select id="e-assignee"></select></div>
      <div class="field"><label>仓库</label><select id="e-repo"></select></div>
    </div>
    <div class="error" id="e-error"></div>
    <div class="actions">
      <button id="e-cancel" class="ghost">取消</button>
      <button id="e-save" class="primary">保存</button>
    </div>
  </div>
</div>

<div id="result" class="overlay hidden">
  <div class="modal wide">
    <h2 id="r-heading">运行结果</h2>
    <p class="hint" id="r-meta"></p>
    <div class="pre" id="r-body">加载中…</div>
    <div class="actions">
      <a id="r-open" class="hint" href="/board" style="margin-right:auto;align-self:center">在看板中查看 ↗</a>
      <button id="r-close" class="ghost">关闭</button>
    </div>
  </div>
</div>

<div id="history" class="overlay hidden">
  <div class="modal wide">
    <h2 id="h-heading">运行历史</h2>
    <p class="hint" id="h-meta">最近 20 次触发 · 定时与手动都记在这里</p>
    <div class="runs" id="h-body">加载中…</div>
    <div class="actions"><button id="h-close" class="ghost">关闭</button></div>
  </div>
</div>

<script>
(function () {
  var WEEK = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  var state = {
    prompts: [],
    participants: [],
    repos: [],
    orgs: Array.isArray(window.__ZEUS_BOARD_ORGS__) ? window.__ZEUS_BOARD_ORGS__ : [],
    orgId: '',
    editingId: null,
    days: [],
    daily: true,
    seen: {},
    historyId: null
  };
  var hubAuth = !!window.__ZEUS_HUB_AUTH__;
  var hubCsrf = '';
  var toastTimer = null;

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

  function token() { return localStorage.getItem('zeus_board_token') || ''; }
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
      return new Intl.DateTimeFormat('zh-CN', {
        timeZone: timezone || 'Asia/Shanghai',
        month: '2-digit', day: '2-digit', weekday: 'short',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).format(new Date(iso));
    } catch (error) {
      return new Date(iso).toLocaleString();
    }
  }
  function timeLabel(p) {
    var hh = String(p.hourLocal).padStart(2, '0');
    var mm = String(p.minuteLocal).padStart(2, '0');
    var days = p.weekdays || [];
    if (!days.length) return '每天 ' + hh + ':' + mm;
    return '每' + days.map(function (d) { return WEEK[d]; }).join('/') + ' ' + hh + ':' + mm;
  }
  function shortRef(ref) {
    if (!ref) return '未指派';
    return ref.indexOf('agent:') === 0 ? '@' + ref.slice(6) : ref;
  }

  function initOrgScope() {
    var select = document.getElementById('org-select');
    if (!state.orgs.length) { select.hidden = true; return; }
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
      if (!select.value || select.value === state.orgId) return;
      state.orgId = select.value;
      localStorage.setItem('zeus_board_org', state.orgId);
      var target = new URL(location.href);
      target.searchParams.set('organizationId', state.orgId);
      history.replaceState(null, '', target);
      boot().catch(function (error) {
        if (error.message !== 'unauthorized') toast(error.message, true);
      });
    });
  }

  function render() {
    var list = document.getElementById('list');
    var empty = document.getElementById('empty');
    list.textContent = '';
    empty.classList.toggle('hidden', state.prompts.length > 0);
    state.prompts.forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'row' + (p.enabled ? '' : ' off');
      var last = '';
      if (p.lastError) {
        last = '<span class="err">上次触发失败：' + esc(p.lastError) + '</span>';
      } else if (p.lastCardId || p.lastFiredAt) {
        var when = p.lastFiredAt ? fmtInZone(p.lastFiredAt, p.timezone) : (p.lastFiredKey || '').replace('T', ' ');
        last = '上次 ' + esc(when) + (p.lastCardId
          ? ' → <a data-open="' + esc(p.lastCardId) + '">' + esc(p.lastCardId) + '</a>'
          : '');
      } else {
        last = '还没跑过';
      }
      row.innerHTML =
        '<div class="row-main">' +
          '<div class="row-head">' + (hasUnread(p) ? '<span class="unread" title="上次跑完还没看"></span>' : '') +
            '<span class="row-title">' + esc(p.name) + '</span>' +
            '<span class="badge ' + (p.enabled ? 'on' : 'pause') + '">' + (p.enabled ? '运行中' : '已暂停') + '</span>' +
          '</div>' +
          '<div class="row-prompt">' + esc(p.prompt.length > 180 ? p.prompt.slice(0, 180) + '…' : p.prompt) + '</div>' +
          '<div class="row-meta">' +
            '<span><b>' + esc(timeLabel(p)) + '</b></span>' +
            '<span>' + esc(p.timezone) + '</span>' +
            '<span>' + (p.nextRunAt ? '下次 <b>' + esc(fmtInZone(p.nextRunAt, p.timezone)) + '</b>' : '已暂停') + '</span>' +
            '<span>负责人 ' + esc(shortRef(p.assignee)) + '</span>' +
            '<span>' + esc(p.repo || '默认仓库') + '</span>' +
          '</div>' +
          '<div class="row-last">' + last + '</div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button data-act="run" data-id="' + esc(p.id) + '">立即运行</button>' +
          '<button data-act="toggle" data-id="' + esc(p.id) + '"' + (state.editingId === p.id ? ' disabled' : '') + '>' + (p.enabled ? '暂停' : '启用') + '</button>' +
          '<button data-act="history" data-id="' + esc(p.id) + '">历史</button>' +
          '<button data-act="edit" data-id="' + esc(p.id) + '">编辑</button>' +
          '<button data-act="delete" data-id="' + esc(p.id) + '" class="danger">删除</button>' +
        '</div>';
      list.append(row);
    });
  }

  function findPrompt(id) {
    return state.prompts.filter(function (p) { return p.id === id; })[0];
  }

  function loadPrompts() {
    return api('/api/v1/scheduled-prompts' + orgQuery()).then(function (body) {
      state.prompts = (body && body.prompts) || [];
      render();
    });
  }
  function loadParticipants() {
    return api('/api/v1/board/participants' + orgQuery()).then(function (body) {
      state.participants = ((body && body.participants) || []).filter(function (p) { return p.type === 'agent'; });
      fillAssigneeOptions();
    }).catch(function (error) {
      state.participants = [];
      fillAssigneeOptions();
      if (error.message !== 'unauthorized') toast('负责人列表读取失败：' + error.message, true);
    });
  }
  function loadRepos() {
    return api('/api/v1/apollo/repos').then(function (body) {
      state.repos = (body && body.repos) || [];
      fillRepoOptions();
    }).catch(function () {
      state.repos = [];
      fillRepoOptions();
    });
  }
  function boot() {
    return Promise.all([loadPrompts(), loadParticipants(), loadRepos()]).then(function () {
      render();
    });
  }

  function fillAssigneeOptions() {
    var select = document.getElementById('e-assignee');
    select.textContent = '';
    if (!state.participants.length) {
      var none = document.createElement('option');
      none.value = '';
      none.textContent = '（当前组织没有 Agent 员工）';
      select.append(none);
      return;
    }
    state.participants.forEach(function (p) {
      var option = document.createElement('option');
      option.value = 'agent:' + p.id;
      option.textContent = p.name + (p.baseAgentId ? ' · ' + p.baseAgentId : '') + '（' + p.id + '）';
      select.append(option);
    });
  }
  function fillRepoOptions() {
    var select = document.getElementById('e-repo');
    select.textContent = '';
    var blank = document.createElement('option');
    blank.value = '';
    blank.textContent = '（用默认仓库）';
    select.append(blank);
    state.repos.forEach(function (repo) {
      var option = document.createElement('option');
      option.value = repo.path;
      var label = repo.name + (repo.branch ? ' · ' + repo.branch : '');
      if (!repo.exists) label += ' · 路径不存在';
      option.textContent = label;
      option.disabled = !repo.exists;
      select.append(option);
    });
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

  function openEditor(prompt) {
    state.editingId = prompt ? prompt.id : null;
    document.getElementById('e-heading').textContent = prompt ? '编辑定时任务' : '新建定时任务';
    document.getElementById('e-name').value = prompt ? prompt.name : '';
    document.getElementById('e-prompt').value = prompt ? prompt.prompt : '';
    var hh = prompt ? prompt.hourLocal : 20;
    var mm = prompt ? prompt.minuteLocal : 0;
    document.getElementById('e-time').value = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    document.getElementById('e-tz').value = prompt ? prompt.timezone : 'Asia/Shanghai';
    if (prompt && !prompt.timezone) document.getElementById('e-tz').value = 'Asia/Shanghai';
    state.days = prompt && prompt.weekdays ? prompt.weekdays.slice() : [];
    state.daily = state.days.length === 0;
    syncDayButtons();
    fillAssigneeOptions();
    if (prompt && prompt.assignee) document.getElementById('e-assignee').value = prompt.assignee;
    fillRepoOptions();
    document.getElementById('e-repo').value = prompt && prompt.repo ? prompt.repo : '';
    document.getElementById('e-nl').value = '';
    document.getElementById('e-error').textContent = '';
    document.getElementById('editor').classList.remove('hidden');
    document.getElementById('e-name').focus();
  }
  function closeEditor() { document.getElementById('editor').classList.add('hidden'); }

  function save() {
    var name = document.getElementById('e-name').value.trim();
    var prompt = document.getElementById('e-prompt').value.trim();
    var time = document.getElementById('e-time').value || '20:00';
    var parts = time.split(':');
    var body = {
      organizationId: state.orgId || undefined,
      name: name,
      prompt: prompt,
      assignee: document.getElementById('e-assignee').value,
      repo: document.getElementById('e-repo').value || undefined,
      hourLocal: Number(parts[0]),
      minuteLocal: Number(parts[1]),
      timezone: document.getElementById('e-tz').value,
      weekdays: state.daily ? [] : state.days.slice()
    };
    var error = document.getElementById('e-error');
    error.textContent = '';
    if (!name) { error.textContent = '名称不能为空'; return; }
    if (!prompt) { error.textContent = '指令不能为空'; return; }
    if (!body.assignee) { error.textContent = '请选择一个 Agent 负责人'; return; }
    if (!state.daily && !body.weekdays.length) { error.textContent = '选了「指定星期」就至少选一天'; return; }
    var saveBtn = document.getElementById('e-save');
    saveBtn.disabled = true;
    var request = state.editingId
      ? api('/api/v1/scheduled-prompts/' + encodeURIComponent(state.editingId), { method: 'PATCH', body: body })
      : api('/api/v1/scheduled-prompts', { method: 'POST', body: body });
    request.then(function () {
      closeEditor();
      toast(state.editingId ? '已保存' : '已创建');
      return boot();
    }).catch(function (thrown) {
      error.textContent = thrown.message;
    }).then(function () { saveBtn.disabled = false; });
  }

  function toggle(id) {
    var prompt = findPrompt(id);
    if (!prompt) return;
    state.editingId = id;
    render();
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'PATCH', body: { enabled: !prompt.enabled } })
      .then(function () {
        toast(prompt.enabled ? '已暂停' : '已启用');
        return loadPrompts();
      })
      .catch(function (error) { toast(error.message, true); })
      .then(function () { state.editingId = null; render(); });
  }

  function runNow(id, button) {
    if (button) { button.disabled = true; button.textContent = '派发中…'; }
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/run', { method: 'POST', body: {} })
      .then(function (body) {
        toast('已派发：卡片 ' + body.cardId);
        return boot();
      })
      .catch(function (error) { toast('触发失败：' + error.message, true); })
      .then(function () {
        if (button) { button.disabled = false; button.textContent = '立即运行'; }
      });
  }

  function remove(id) {
    var prompt = findPrompt(id);
    if (!prompt) return;
    if (!window.confirm('删除「' + prompt.name + '」？已跑出来的卡片不会删。')) return;
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () { toast('已删除'); return boot(); })
      .catch(function (error) { toast(error.message, true); });
  }

  function openHistory(id) {
    var prompt = findPrompt(id);
    if (!prompt) return;
    state.historyId = id;
    document.getElementById('history').classList.remove('hidden');
    document.getElementById('h-heading').textContent = prompt.name + ' · 运行历史';
    document.getElementById('h-body').textContent = '加载中…';
    markSeen(prompt);
    render();
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/runs')
      .then(function (body) {
        var runs = (body && body.runs) || [];
        var host = document.getElementById('h-body');
        host.textContent = '';
        if (!runs.length) {
          var none = document.createElement('div');
          none.className = 'none';
          none.textContent = '还没有跑过。';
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
          tag.className = 'tag' + (run.trigger === 'manual' ? ' manual' : '');
          tag.textContent = run.trigger === 'manual' ? '手动' : '定时';
          row.append(when, tag);
          if (run.cardId) {
            var link = document.createElement('a');
            link.textContent = run.cardId;
            link.setAttribute('data-open', run.cardId);
            row.append(link);
          }
          if (run.error) {
            var err = document.createElement('span');
            err.className = 'err';
            err.textContent = run.error;
            row.append(err);
          }
          if (!run.cardId && !run.error) {
            var blank = document.createElement('span');
            blank.className = 'none';
            blank.textContent = '无输出';
            row.append(blank);
          }
          host.append(row);
        });
      })
      .catch(function (error) {
        document.getElementById('h-body').textContent = '读取失败：' + error.message;
      });
  }
  function closeHistory() {
    document.getElementById('history').classList.add('hidden');
    state.historyId = null;
  }

  function openResult(cardId) {
    // Opening the card counts as reading the run it came from.
    var owner = state.prompts.filter(function (p) { return p.lastCardId === cardId; })[0];
    if (owner) { markSeen(owner); render(); }
    document.getElementById('result').classList.remove('hidden');
    document.getElementById('r-heading').textContent = '卡片 ' + cardId;
    document.getElementById('r-meta').textContent = '';
    document.getElementById('r-body').textContent = '加载中…';
    var link = document.getElementById('r-open');
    link.href = '/board' + (state.orgId ? '?organizationId=' + encodeURIComponent(state.orgId) : '');
    // A card fired in the background keeps the status it had when the trigger
    // returned; syncing first is what turns "in_progress" into the real result.
    api('/api/v1/board/tasks/' + encodeURIComponent(cardId) + '/sync', { method: 'POST', body: {} })
      .catch(function () { return null; })
      .then(function () { return api('/api/v1/board/tasks/' + encodeURIComponent(cardId)); })
      .then(function (task) {
      document.getElementById('r-heading').textContent = task.title || ('卡片 ' + cardId);
      document.getElementById('r-meta').textContent =
        '状态 ' + task.status + ' · 编号 ' + task.id + (task.assignee && task.assignee.name ? ' · 负责人 ' + task.assignee.name : '');
      document.getElementById('r-body').textContent = task.evidence || '（还没有运行摘要）';
    }).catch(function (error) {
      document.getElementById('r-body').textContent = '读取失败：' + error.message;
    });
  }

  function wire() {
    document.getElementById('new-btn').addEventListener('click', function () { openEditor(null); });
    document.getElementById('e-cancel').addEventListener('click', closeEditor);
    document.getElementById('e-save').addEventListener('click', save);
    document.getElementById('r-close').addEventListener('click', function () {
      document.getElementById('result').classList.add('hidden');
    });
    document.getElementById('h-close').addEventListener('click', closeHistory);
    // The drawer reuses the card link handler: a click inside it opens the same
    // result modal the row would.
    document.getElementById('h-body').addEventListener('click', function (event) {
      var open = event.target && event.target.getAttribute && event.target.getAttribute('data-open');
      if (open) openResult(open);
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
          toast('已识别：每' + (parsed.weekdays && parsed.weekdays.length
            ? parsed.weekdays.map(function (d) { return WEEK[d]; }).join('/')
            : '天') + ' ' + hh + ':' + mm);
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
    document.getElementById('list').addEventListener('click', function (event) {
      var target = event.target;
      if (!target) return;
      var open = target.getAttribute && target.getAttribute('data-open');
      if (open) { openResult(open); return; }
      var act = target.getAttribute && target.getAttribute('data-act');
      if (!act) return;
      var id = target.getAttribute('data-id');
      if (act === 'run') runNow(id, target);
      else if (act === 'history') openHistory(id);
      else if (act === 'toggle') toggle(id);
      else if (act === 'edit') openEditor(findPrompt(id));
      else if (act === 'delete') remove(id);
    });
    document.getElementById('auth-save').addEventListener('click', function () {
      localStorage.setItem('zeus_board_token', document.getElementById('auth-token').value.trim());
      hideAuth();
      boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
    });
    document.getElementById('token-btn').addEventListener('click', showAuth);
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      closeEditor();
      closeHistory();
      document.getElementById('result').classList.add('hidden');
    });
  }

  loadSeen();
  wire();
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